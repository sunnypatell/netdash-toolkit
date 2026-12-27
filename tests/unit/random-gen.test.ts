import { describe, expect, it } from "vitest"
import { specialUseScope } from "@/lib/ip-formats"
import { classifyIPv6 } from "@/lib/ipv6-address"
import { addressToBigInt, contains, rangeOf } from "@/lib/net/cidr"
import { ipv4ToInt } from "@/lib/network-utils"
import { blockOf } from "@/lib/ipv6-address"
import {
  LEGACY_POOLS,
  MAC_KINDS,
  applyMacKind,
  drawPorts,
  drawUnique,
  macPoolSize,
  randomBelow,
  randomBits,
  randomInt,
  randomMac,
  randomUla,
  randomUuid,
  readMacPrefix,
  readPool,
  readPorts,
  type MacOptions,
  type Pool,
} from "@/lib/random-gen"

// these values go into lab configs, so "random" must be uniform and "public" globally routable

const poolOf = (text: string): Pool => {
  const pool = readPool(text)
  if ("error" in pool) throw new Error(pool.error)
  return pool
}
const draws = (text: string, count: number) =>
  Array.from({ length: count }, () => poolOf(text).draw())

describe("randomInt is uniform, not folded", () => {
  it("discards a draw in the biased tail rather than taking it modulo", () => {
    // size 3: limit = 4294967295; folding it returns 0, rejecting it and redrawing gives 7 % 3 = 1
    const values = [4294967295, 7]
    let i = 0
    const value = randomInt(0, 2, (buffer) => {
      buffer[0] = values[i++]
    })
    expect(value).toBe(1)
    expect(i).toBe(2)
  })

  it("offsets by min without changing the span", () => {
    expect(randomInt(10, 12, (buffer) => (buffer[0] = 43))).toBe(11)
    expect(randomInt(5, 5, () => undefined)).toBe(5)
  })

  it("refuses nonsense bounds", () => {
    expect(() => randomInt(5, 1)).toThrow(/max must be >= min/)
    expect(() => randomInt(0.5, 3)).toThrow(/bounds must be integers/)
  })

  it("passes a chi-square goodness-of-fit test over a range that is not a power of two", () => {
    // 100 does not divide 2^32, so folding over-represents the low buckets; df = 99, 0.999 is ~148
    const buckets = new Array(100).fill(0)
    const total = 200_000
    for (let i = 0; i < total; i++) buckets[randomInt(0, 99)]++
    const expected = total / buckets.length
    const chiSquare = buckets.reduce((acc, n) => acc + (n - expected) ** 2 / expected, 0)
    expect(chiSquare).toBeLessThan(148)
  })
})

describe("wide draws", () => {
  it("takes exactly the bits asked for", () => {
    const ones = (buffer: Uint32Array) => (buffer[0] = 0xffffffff)
    expect(randomBits(40, ones)).toBe((1n << 40n) - 1n)
    expect(randomBits(128, ones)).toBe((1n << 128n) - 1n)
    expect(randomBits(1, () => {})).toBe(0n)
  })

  it("rejects a value past the end instead of wrapping it", () => {
    const values = [7, 6, 2]
    expect(randomBelow(5n, (buffer) => (buffer[0] = values.shift()!))).toBe(2n)
    expect(randomBelow(1n)).toBe(0n)
    expect(() => randomBelow(0n)).toThrow()
  })

  it("draws from both ends of a range, and not from those of a prefix", () => {
    expect(poolOf("10.0.0.4-10.0.0.7").size).toBe(4n)
    expect(poolOf("10.0.0.4/30").size).toBe(2n)
  })

  it("reaches every value of a small pool about equally", () => {
    const seen = new Map<bigint, number>()
    for (let i = 0; i < 30_000; i++) {
      const value = randomBelow(3n)
      seen.set(value, (seen.get(value) ?? 0) + 1)
    }
    expect([...seen.keys()].sort()).toEqual([0n, 1n, 2n])
    for (const count of seen.values()) expect(Math.abs(count - 10_000)).toBeLessThan(500)
  })
})

describe("addresses come from the prefix they were asked for", () => {
  it.each(["10.0.0.0/8", "192.168.1.0/28", "172.16.0.0/12", "10.0.0.5-10.0.0.9"])("%s", (text) => {
    const range = text.includes("-")
      ? {
          version: 4 as const,
          start: addressToBigInt("10.0.0.5")!.value,
          end: addressToBigInt("10.0.0.9")!.value,
        }
      : rangeOf({
          version: 4,
          base: addressToBigInt(text.split("/")[0])!.value,
          prefix: Number(text.split("/")[1]),
        })
    for (const address of draws(text, 500)) {
      const { value } = addressToBigInt(address)!
      expect(contains(range, { version: 4, start: value, end: value }), address).toBe(true)
    }
  })

  it("never hands out a network or broadcast address", () => {
    expect(new Set(draws("10.0.0.0/30", 300))).toEqual(new Set(["10.0.0.1", "10.0.0.2"]))
    expect(new Set(draws("10.0.0.0/31", 300))).toEqual(new Set(["10.0.0.0", "10.0.0.1"]))
  })

  it("stays in an ipv6 prefix and writes it compressed", () => {
    for (const address of draws("2001:db8:1::/48", 200)) {
      expect(address).toMatch(/^2001:db8:1:/)
      expect(address).not.toMatch(/(^|:)0[0-9a-f]/)
    }
  })

  it("keeps public addresses out of every special block", () => {
    for (const address of draws("public ipv4", 3000)) {
      expect(specialUseScope(ipv4ToInt(address)).name, address).toBe("Public")
    }
    const firsts = new Set(draws("public", 20_000).map((address) => Number(address.split(".")[0])))
    // the first filter dropped 173 to 191 and all of 192, which are ordinary public space
    expect([...firsts].some((first) => first >= 173 && first <= 191)).toBe(true)
    expect(firsts.has(192)).toBe(true)
    const v6 = draws("public ipv6", 2000)
    for (const address of v6) expect(classifyIPv6(address).prefix, address).toBe("2000::/3")
    expect(v6.some((address) => address.startsWith("3"))).toBe(true)
  })

  it("still understands every kind an old link can name", () => {
    for (const kinds of Object.values(LEGACY_POOLS)) {
      for (const text of Object.values(kinds)) expect("error" in readPool(text), text).toBe(false)
    }
    expect(draws(LEGACY_POOLS.ipv6["link-local"], 20).every((ip) => /^fe80::/.test(ip))).toBe(true)
  })

  it("says what is wrong with anything else", () => {
    expect(readPool("banana")).toMatchObject({ error: expect.stringContaining("10.0.0.0/8") })
  })
})

describe("repeats", () => {
  it("draws different values, and all of them when the pool is small", () => {
    const pool = poolOf("10.0.0.0/29")
    expect(drawUnique(100, pool.size, pool.draw)).toHaveLength(6)
    const wide = poolOf("10.0.0.0/20")
    expect(new Set(drawUnique(4000, wide.size, wide.draw)).size).toBe(4000)
  })

  it("comes back when overlapping entries hold less than they count", () => {
    const pool = poolOf("10.0.0.0/30, 10.0.0.0/30")
    expect(drawUnique(50, pool.size, pool.draw).sort()).toEqual(["10.0.0.1", "10.0.0.2"])
  })

  it("deals ports without repeating one", () => {
    const ports = readPorts("8000-8009, 9000")!
    expect(drawPorts(50, ports).map(Number).sort()).toEqual(ports)
    expect(new Set(drawPorts(5, ports)).size).toBe(5)
    expect(readPorts("0-10")).toBeNull()
    expect(readPorts("1024-65535")).toHaveLength(64512)
  })
})

describe("mac address bits follow IEEE Std 802", () => {
  const base: MacOptions = { kind: "local", prefix: "", format: "bare", upper: false }

  it("sets only the two low bits of the first octet", () => {
    for (let octet = 0; octet < 256; octet++) {
      expect(applyMacKind(octet, "local")).toBe((octet & 0xfc) | 2)
      expect(applyMacKind(octet, "universal")).toBe(octet & 0xfc)
      expect(applyMacKind(octet, "multicast")).toBe(octet | 1)
      expect(applyMacKind(octet, "any")).toBe(octet)
    }
  })

  it("holds across many addresses", () => {
    for (let i = 0; i < 1000; i++) {
      expect(parseInt(randomMac(base).slice(0, 2), 16) & 3).toBe(2)
      expect(parseInt(randomMac({ ...base, kind: "multicast" }).slice(0, 2), 16) & 1).toBe(1)
    }
  })

  it("keeps a vendor prefix exactly, whatever the kind says", () => {
    expect(readMacPrefix("00:50:56")).toBe("005056")
    expect(readMacPrefix("8c1f.6400.a")).toBe("8C1F6400A")
    expect(readMacPrefix("zz")).toBeNull()
    expect(readMacPrefix("001122334455")).toBeNull()
    for (const kind of MAC_KINDS) {
      const mac = randomMac({ ...base, kind, prefix: "005056", format: "cisco" })
      expect(mac).toMatch(/^0050\.56[0-9a-f]{2}\.[0-9a-f]{4}$/)
    }
    expect(macPoolSize({ ...base, prefix: "005056" })).toBe(16777216n)
    expect(macPoolSize(base)).toBe(1n << 46n)
  })
})

describe("unique local prefixes", () => {
  it("are fd and 40 random bits, per rfc 4193", () => {
    const block = blockOf("fd00::/8")
    const seen = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const prefix = randomUla()
      expect(prefix).toMatch(/^fd[0-9a-f]{2}(:[0-9a-f]{1,4}){0,2}::\/48$/)
      expect(contains(rangeOf(block), rangeOf(blockOf(prefix)))).toBe(true)
      seen.add(prefix)
    }
    expect(seen.size).toBe(500)
    expect(randomUla((buffer) => (buffer[0] = 0xffffffff))).toBe("fdff:ffff:ffff::/48")
  })
})

describe("uuids per rfc 9562", () => {
  const now = Date.UTC(2026, 11, 24)

  it("sets the version and variant and nothing else", () => {
    const ones = (buffer: Uint32Array) => (buffer[0] = 0xffffffff)
    expect(randomUuid({ version: "4", style: "plain" }, now, ones)).toBe(
      "ffffffff-ffff-4fff-bfff-ffffffffffff"
    )
    // the worked example in rfc 9562 appendix a.6
    const example = randomUuid({ version: "7", style: "plain" }, 0x017f22e279b0, ones)
    expect(example).toBe("017f22e2-79b0-7fff-bfff-ffffffffffff")
  })

  it("matches the shape in every style", () => {
    const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-([47])[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    for (let i = 0; i < 500; i++) {
      for (const version of ["4", "7"] as const) {
        expect(shape.exec(randomUuid({ version, style: "plain" }, now))?.[1]).toBe(version)
      }
    }
    expect(randomUuid({ version: "4", style: "braces" }, now)).toMatch(/^\{.{36}\}$/)
    expect(randomUuid({ version: "4", style: "bare" }, now)).toMatch(/^[0-9a-f]{32}$/)
    const urn = randomUuid({ version: "7", style: "urn" }, now)
    expect(urn).toMatch(/^urn:uuid:/)
    expect(Number.parseInt(urn.slice(9).replaceAll("-", "").slice(0, 12), 16)).toBe(now)
  })
})
