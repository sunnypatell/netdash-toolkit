import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
  aggregate,
  blockSize,
  commonParent,
  contains,
  excludeRanges,
  formatBlock,
  gapsIn,
  halvesOf,
  intersectRanges,
  lastAddress,
  bigIntToAddress,
  mergeRanges,
  neighbours,
  overlapPairs,
  overlaps,
  parentOf,
  parsePrefix,
  rangeOf,
  rangeToBlocks,
  relationOf,
  reverseZones,
  splitBlock,
  splitCount,
  type AddressRange,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { summarizeCIDRs } from "@/lib/network-utils"

const BARE = { 4: 24, 6: 64 }

function block(text: string): Block {
  const parsed = parsePrefix(text, BARE)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.block
}

describe("parsePrefix", () => {
  it.each([
    ["10.1.1.7/26", "10.1.1.0/26"],
    ["10.1.1.7 255.255.255.192", "10.1.1.0/26"],
    ["10.1.1.7/255.255.255.192", "10.1.1.0/26"],
    ["  10.1.1.7 / 26 ", "10.1.1.0/26"],
    ["10.1.1.7", "10.1.1.0/24"],
    ["2001:db8:abcd::1/48", "2001:db8:abcd::/48"],
    ["2001:db8::1", "2001:db8::/64"],
    ["0.0.0.0/0", "0.0.0.0/0"],
    ["::/0", "::/0"],
  ])("reads %j as %s", (text, expected) => {
    expect(formatBlock(block(text))).toBe(expected)
  })

  it.each([
    ["999.1.1.1/24", "address"],
    ["", "address"],
    ["10.0.0.1/24 extra", "address"],
    ["fe80::1%eth0/64", "address"],
    ["10.0.0.1/33", "prefix"],
    ["10.0.0.1/24abc", "prefix"],
    ["10.0.0.1/2e1", "prefix"],
    ["2001:db8::1/129", "prefix"],
    ["2001:db8::1/255.255.255.0", "prefix"],
    ["10.0.0.1/255.0.255.0", "prefix"],
  ])("rejects %j and blames the %s", (text, field) => {
    expect(parsePrefix(text, BARE)).toMatchObject({ ok: false, field })
  })
})

describe("blocks around a block", () => {
  it("steps to the networks either side", () => {
    const { previous, next } = neighbours(block("10.0.1.0/24"))
    expect([previous, next].map((b) => b && formatBlock(b))).toEqual(["10.0.0.0/24", "10.0.2.0/24"])
  })

  it("stops at both ends of the address space", () => {
    expect(neighbours(block("0.0.0.0/8")).previous).toBeNull()
    expect(neighbours(block("255.0.0.0/8")).next).toBeNull()
    expect(neighbours(block("::/0"))).toEqual({ previous: null, next: null })
  })

  it("finds the parent and splits in half", () => {
    expect(formatBlock(parentOf(block("10.0.1.0/24"))!)).toBe("10.0.0.0/23")
    expect(parentOf(block("0.0.0.0/0"))).toBeNull()
    expect(halvesOf(block("2001:db8::/32"))!.map(formatBlock)).toEqual([
      "2001:db8::/33",
      "2001:db8:8000::/33",
    ])
    expect(halvesOf(block("10.0.0.1/32"))).toBeNull()
  })

  it("ends an ipv6 block on its last address", () => {
    expect(bigIntToAddress(lastAddress(block("2001:db8::/126")), 6)).toBe("2001:db8::3")
  })
})

describe("reverseZones", () => {
  it.each([
    ["192.0.2.0/24", ["2.0.192.in-addr.arpa"]],
    ["10.0.0.0/8", ["10.in-addr.arpa"]],
    ["2001:db8::/32", ["8.b.d.0.1.0.0.2.ip6.arpa"]],
  ])("names one zone for %s", (text, zones) => {
    expect(reverseZones(block(text))).toEqual(zones)
  })

  it("lists every zone a length off the boundary covers", () => {
    expect(reverseZones(block("10.20.28.0/22"))).toEqual([
      "28.20.10.in-addr.arpa",
      "29.20.10.in-addr.arpa",
      "30.20.10.in-addr.arpa",
      "31.20.10.in-addr.arpa",
    ])
    expect(reverseZones(block("2001:db8::/30"))).toHaveLength(4)
  })
})

describe("known answers", () => {
  const texts = (blocks: Block[]) => blocks.map(formatBlock)
  const spans = (...prefixes: string[]) => prefixes.map((prefix) => rangeOf(block(prefix)))
  const span = (first: string, last: string): AddressRange => ({
    version: 4,
    start: block(`${first}/32`).base,
    end: block(`${last}/32`).base,
  })

  it("aggregates neighbours, duplicates and nested prefixes", () => {
    expect(
      texts(aggregate(spans("10.0.1.0/24", "10.0.0.0/24", "10.0.0.0/24", "10.0.1.128/25")))
    ).toEqual(["10.0.0.0/23"])
    // 10.0.1.0/24 and 10.0.2.0/24 touch but are not one aligned block
    expect(texts(aggregate(spans("10.0.1.0/24", "10.0.2.0/24")))).toEqual([
      "10.0.1.0/24",
      "10.0.2.0/24",
    ])
    expect(texts(aggregate(spans("2001:db8:1::/48", "10.0.0.0/8", "2001:db8::/48")))).toEqual([
      "10.0.0.0/8",
      "2001:db8::/47",
    ])
  })

  it("covers a range exactly", () => {
    expect(texts(rangeToBlocks(span("10.0.0.1", "10.0.0.10")))).toEqual([
      "10.0.0.1/32",
      "10.0.0.2/31",
      "10.0.0.4/30",
      "10.0.0.8/31",
      "10.0.0.10/32",
    ])
    expect(texts(rangeToBlocks(span("0.0.0.0", "255.255.255.255")))).toEqual(["0.0.0.0/0"])
    expect(texts(rangeToBlocks(rangeOf(block("::/0"))))).toEqual(["::/0"])
  })

  it("carves a hole out of a block", () => {
    expect(
      texts(excludeRanges(spans("10.0.0.0/24"), spans("10.0.0.64/26")).flatMap(rangeToBlocks))
    ).toEqual(["10.0.0.0/26", "10.0.0.128/25"])
    expect(gapsIn(block("10.0.0.0/24"), spans("10.0.0.0/8"))).toEqual([])
    // the other family is not touched
    expect(
      texts(excludeRanges(spans("2001:db8::/48"), spans("0.0.0.0/0")).flatMap(rangeToBlocks))
    ).toEqual(["2001:db8::/48"])
  })

  it("splits without building more than it was asked for", () => {
    expect(texts(splitBlock(block("10.0.0.0/22"), 24))).toEqual([
      "10.0.0.0/24",
      "10.0.1.0/24",
      "10.0.2.0/24",
      "10.0.3.0/24",
    ])
    expect(splitCount(block("::/0"), 128)).toBe(1n << 128n)
    expect(splitBlock(block("::/0"), 128, 3)).toHaveLength(3)
    expect(texts(splitBlock(block("10.0.0.0/24"), 22))).toEqual(["10.0.0.0/24"])
  })

  it("finds the smallest block around a list", () => {
    expect(formatBlock(commonParent(spans("10.0.0.0/24", "10.0.3.0/24"))!)).toBe("10.0.0.0/22")
    expect(formatBlock(commonParent(spans("10.0.0.0/24"))!)).toBe("10.0.0.0/24")
    expect(commonParent([])).toBeNull()
  })

  it("names how two ranges relate", () => {
    const [big, small, other] = spans("10.0.0.0/16", "10.0.4.0/24", "10.1.0.0/16")
    expect(relationOf(small, big)).toBe("inside")
    expect(relationOf(big, small)).toBe("contains")
    expect(relationOf(big, big)).toBe("same")
    expect(relationOf(big, other)).toBe("apart")
    expect(relationOf(span("10.0.0.0", "10.0.0.9"), span("10.0.0.5", "10.0.0.20"))).toBe("partial")
  })
})

// 48 addresses at either edge of each family, small enough to check one by one
const SPACE = 48n
const edges: Array<[IpVersion, bigint]> = [
  [4, 0n],
  [4, (1n << 32n) - SPACE],
  [6, 0n],
  [6, (1n << 128n) - SPACE],
]

const someRange = fc
  .tuple(fc.constantFrom(...edges), fc.nat(Number(SPACE) - 1), fc.nat(Number(SPACE) - 1))
  .map(([[version, base], a, b]): AddressRange => ({
    version,
    start: base + BigInt(Math.min(a, b)),
    end: base + BigInt(Math.max(a, b)),
  }))
const someRanges = fc.array(someRange, { maxLength: 12 })

function members(ranges: readonly AddressRange[]): Set<string> {
  const all = new Set<string>()
  for (const range of ranges) {
    for (let at = range.start; at <= range.end; at++) all.add(`${range.version}:${at}`)
  }
  return all
}

const sorted = (set: Iterable<string>) => [...set].sort()

describe("range algebra matches counting address by address", () => {
  it("merges to the same addresses, sorted, with a gap between neighbours", () => {
    fc.assert(
      fc.property(someRanges, (ranges) => {
        const merged = mergeRanges(ranges)
        expect(sorted(members(merged))).toEqual(sorted(members(ranges)))
        for (let i = 1; i < merged.length; i++) {
          if (merged[i].version !== merged[i - 1].version) continue
          expect(merged[i].start > merged[i - 1].end + 1n).toBe(true)
        }
      })
    )
  })

  it("subtracts and intersects", () => {
    fc.assert(
      fc.property(someRanges, someRanges, (a, b) => {
        const left = members(a)
        const right = members(b)
        expect(sorted(members(excludeRanges(a, b)))).toEqual(
          sorted([...left].filter((at) => !right.has(at)))
        )
        expect(sorted(members(intersectRanges(a, b)))).toEqual(
          sorted([...left].filter((at) => right.has(at)))
        )
      })
    )
  })

  it("aggregates into aligned, separate blocks that no two of which could join", () => {
    fc.assert(
      fc.property(someRanges, (ranges) => {
        const blocks = aggregate(ranges)
        expect(sorted(members(blocks.map(rangeOf)))).toEqual(sorted(members(ranges)))
        for (const item of blocks) expect(item.base % blockSize(item)).toBe(0n)
        const names = new Set(blocks.map(formatBlock))
        for (const item of blocks) {
          const [low, high] = item.prefix === 0 ? [null, null] : halvesOf(parentOf(item)!)!
          const pair = low && high && names.has(formatBlock(low)) && names.has(formatBlock(high))
          expect(pair, `${formatBlock(item)} still has its other half`).toBeFalsy()
        }
      })
    )
  })

  it("counts and lists every overlapping pair", () => {
    fc.assert(
      fc.property(someRanges, someRanges, (a, b) => {
        const within = a.flatMap((x, i) =>
          a.slice(i + 1).flatMap((y, j) => (overlaps(x, y) ? [`${i},${i + 1 + j}`] : []))
        )
        const inside = overlapPairs(a, null)
        expect(inside.total).toBe(within.length)
        expect(sorted(inside.pairs.map(([i, j]) => `${Math.min(i, j)},${Math.max(i, j)}`))).toEqual(
          sorted(within)
        )
        const across = a.flatMap((x, i) =>
          b.flatMap((y, j) => (overlaps(x, y) ? [`${i},${j}`] : []))
        )
        const between = overlapPairs(a, b)
        expect(between.total).toBe(across.length)
        expect(sorted(between.pairs.map(String))).toEqual(sorted(across))
      })
    )
  })

  it("puts every range inside its common parent and in only one of its halves at most", () => {
    fc.assert(
      fc.property(fc.array(someRange, { minLength: 1, maxLength: 6 }), (ranges) => {
        const family = ranges.filter((range) => range.version === ranges[0].version)
        const parent = commonParent(ranges)!
        for (const range of family) expect(contains(rangeOf(parent), range)).toBe(true)
        const halves = halvesOf(parent)
        if (!halves) return
        for (const half of halves) {
          expect(family.every((range) => contains(rangeOf(half), range))).toBe(false)
        }
      })
    )
  })

  it("agrees with the older ipv4 summary on real prefixes", () => {
    const prefix = fc
      .tuple(fc.integer({ min: 0, max: 0xffff }), fc.integer({ min: 16, max: 28 }))
      .map(([low, length]) => `10.0.${low >>> 8}.${low & 255}/${length}`)
    fc.assert(
      fc.property(fc.array(prefix, { maxLength: 30 }), (list) => {
        expect(aggregate(list.map((text) => rangeOf(block(text)))).map(formatBlock)).toEqual(
          summarizeCIDRs(list)
        )
      })
    )
  })
})

describe("size", () => {
  it("handles 100,000 prefixes against 100,000 more", () => {
    const list = (step: bigint, offset: bigint) =>
      Array.from({ length: 100_000 }, (_, i): AddressRange => {
        const start = offset + BigInt((i * 7919) % 100_000) * step
        return { version: 4, start, end: start + 255n }
      })
    const a = list(1024n, 0n)
    const b = list(1024n, 128n)
    const started = performance.now()
    expect(aggregate(a)).toHaveLength(100_000)
    expect(excludeRanges(a, b)).toHaveLength(100_000)
    expect(overlapPairs(a, b, 10)).toMatchObject({ total: 100_000 })
    // generous: it takes about a second, and a quadratic version would take minutes
    expect(performance.now() - started).toBeLessThan(15_000)
  }, 30_000)
})
