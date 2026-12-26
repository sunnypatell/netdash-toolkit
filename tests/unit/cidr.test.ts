import { describe, expect, it } from "vitest"
import {
  formatBlock,
  halvesOf,
  lastAddress,
  bigIntToAddress,
  neighbours,
  parentOf,
  parsePrefix,
  reverseZones,
  type Block,
} from "@/lib/net/cidr"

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
