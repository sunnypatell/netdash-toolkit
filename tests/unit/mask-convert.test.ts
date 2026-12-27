import { describe, expect, it } from "vitest"
import { explainWildcard, maskInfo, readMask, usableHostsFor } from "@/lib/mask-convert"
import { ipv4ToInt } from "@/lib/network-utils"
import { SUBNET_MASKS } from "@/lib/reference/subnet-masks"

const ALL_PREFIXES = Array.from({ length: 33 }, (_, index) => index)

const prefixOf = (text: string) => {
  const read = readMask(text)
  return read?.kind === "mask" ? read.prefix : read?.kind
}

describe("prefix to mask to wildcard, across the whole range", () => {
  it("agrees with the reference table for every prefix 0 to 32", () => {
    for (const prefix of ALL_PREFIXES) {
      const info = maskInfo(prefix)
      const reference = SUBNET_MASKS.find((entry) => entry.prefix === prefix)
      expect(reference, `/${prefix} missing from SUBNET_MASKS`).toBeDefined()
      expect(info.netmask, `/${prefix} mask`).toBe(reference!.mask)
      expect(info.wildcard, `/${prefix} wildcard`).toBe(reference!.wildcard)
      expect(info.usableHosts, `/${prefix} usable hosts`).toBe(reference!.usableHosts)
    }
  })

  it("makes mask and wildcard exact complements", () => {
    for (const prefix of ALL_PREFIXES) {
      const info = maskInfo(prefix)
      const wildcard = info.wildcard.split(".")
      const sums = info.netmask.split(".").map((octet, i) => Number(octet) + Number(wildcard[i]))
      expect(sums, `/${prefix}`).toEqual([255, 255, 255, 255])
    }
  })

  it("puts exactly `prefix` one bits at the top of the binary form", () => {
    for (const prefix of ALL_PREFIXES) {
      const bits = maskInfo(prefix).binary.replace(/\./g, "")
      expect(bits).toBe("1".repeat(prefix) + "0".repeat(32 - prefix))
    }
  })

  it("counts addresses, and blocks of a size tile the whole space", () => {
    for (const prefix of ALL_PREFIXES) {
      const info = maskInfo(prefix)
      expect(info.totalAddresses).toBe(2 ** (32 - prefix))
      expect(info.blocksInIPv4Space * info.totalAddresses).toBe(2 ** 32)
    }
  })

  it("reads every form it writes back to the same prefix", () => {
    for (const prefix of ALL_PREFIXES) {
      const info = maskInfo(prefix)
      for (const text of [
        `/${prefix}`,
        String(prefix),
        info.netmask,
        info.hex,
        info.hex.slice(2).match(/../g)!.join(":"),
        info.binary,
        info.binary.replace(/\./g, ""),
      ]) {
        expect(prefixOf(text), `${text} for /${prefix}`).toBe(prefix)
      }
      if (prefix > 0) expect(prefixOf(String(info.decimal))).toBe(prefix)
      // 0.0.0.0 and 255.255.255.255 read as masks, everything between is unambiguous
      if (prefix > 0 && prefix < 32) expect(prefixOf(info.wildcard)).toBe(prefix)
    }
  })
})

describe("RFC 3021 /31 and /32 edge cases", () => {
  it("counts usable addresses at the boundaries", () => {
    expect(usableHostsFor(32)).toBe(1)
    expect(usableHostsFor(31)).toBe(2)
    expect(usableHostsFor(30)).toBe(2)
    expect(usableHostsFor(29)).toBe(6)
    expect(usableHostsFor(0)).toBe(4294967294)
  })
})

describe("reading", () => {
  it.each([
    ["500 hosts", 23],
    ["500", 23],
    ["1,000", 22],
    ["254", 24],
    ["255", 23],
    ["2 hosts", 31],
    ["1 host", 32],
    ["24 hosts", 27],
  ])("sizes %j", (text, prefix) => {
    expect(readMask(text)).toMatchObject({ kind: "mask", form: "hosts", prefix })
  })

  it.each([
    ["10.1.2.3/22", 22],
    ["ip address 10.0.0.1 255.255.255.128", 25],
    ["permit 10.0.0.0 0.0.3.255", 22],
    ["10.0.0.0 255.255.0.0 192.0.2.1", 16],
    ["ff.ff.ff.80", 25],
    ["FFFFFF00", 24],
    ["10.0.0.0/255.255.252.0", 22],
    ["netmask 255.255.255.0", 24],
    ["inet 10.0.0.5 netmask 0xffffff80", 25],
    ["inet 10.0.0.5 netmask 0xffffff80 broadcast 10.0.0.127", 25],
    ["inet 10.0.0.5/25 brd 10.0.0.127 scope global eth0", 25],
    ["inet addr:10.0.0.5  Bcast:10.0.0.127  Mask:255.255.255.128", 25],
    ["10.0.0.0     0.0.0.0     255.255.255.128   U   0 0 0 eth0", 25],
    ["0b11111111111111111111111100000000", 24],
    // the 0/1 of an interface is not a prefix length
    ["interface GigabitEthernet0/1 ip address 10.0.0.1 255.255.255.0", 24],
    ["GigabitEthernet0/1 10.0.0.1 255.255.255.0", 24],
    ["ip route 10.0.0.0 255.255.0.0 GigabitEthernet0/1 192.0.2.1", 16],
    ["mask /24", 24],
    ["netmask 25", 25],
    ["inet 10.0.0.5 netmask ffffff80 broadcast 10.0.0.127", 25],
    ["permit udp 10.0.0.0 0.0.255.255 host 255.255.255.255 eq 67", 16],
    ["10.0.0.5 255.255.255.255", 32],
    ["192.0.2.1 mask-length 24", 24],
    ["access-list 1 permit 10.0.0.0 3.255.255.255", 6],
    // a numeric keypad with a comma where the dot should be
    ["255,255,255,0", 24],
    ["0,0,0,255", 24],
  ])("finds the mask in %j", (text, prefix) => {
    expect(prefixOf(text)).toBe(prefix)
  })

  it("names the form it read", () => {
    const form = (text: string) => {
      const read = readMask(text)
      return read?.kind === "mask" ? read.form : null
    }
    expect(["/24", "255.255.255.0", "0.0.0.255", "0xffffff00", "4294967040"].map(form)).toEqual([
      "prefix",
      "netmask",
      "wildcard",
      "hex",
      "decimal",
    ])
  })

  it("does not call a mask with gaps a mask", () => {
    for (const text of ["255.0.255.0", "255.255.0.255", "0.255.0.255", "255.254.255.0"]) {
      expect(readMask(text), text).toEqual({ kind: "gaps", value: ipv4ToInt(text) })
    }
  })

  it.each([
    ["/33", /run from \/0 to \/32/],
    ["255.255.255.256", /256 is above 255/],
    ["1.2.3", /four numbers/],
    ["24.5", /four numbers/],
    ["192.168.1.1", /looks like an address/],
    ["3.0.0.0 3.255.255.255", /looks like an address/],
    ["1111111111111111", /has 16/],
    ["0 hosts", /between 1 and/],
    ["5000000000", /between 1 and/],
    ["-1", /Not a mask/],
    ["12,24", /Not a mask/],
    ["abc", /Not a mask/],
  ])("explains %j", (text, message) => {
    expect(readMask(text)).toMatchObject({ kind: "error", message: expect.stringMatching(message) })
  })

  it("has nothing to say about an empty field", () => {
    expect(readMask("")).toBeNull()
    expect(readMask("   ")).toBeNull()
  })
})

describe("a wildcard with gaps", () => {
  it("says what each octet compares", () => {
    const read = explainWildcard(ipv4ToInt("0.0.254.255"))
    expect(read).toMatchObject({ comparedBits: 17, matches: 32768 })
    expect(read.octets.map((octet) => octet.meaning)).toEqual([
      "Must match the address",
      "Must match the address",
      "128 values: with 0 in the address, 0, 2, 4, 6 and so on up to 254",
      "Can be anything",
    ])
  })
})
