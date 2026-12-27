import { describe, expect, it } from "vitest"
import {
  classifyIPv6,
  describeIPv6,
  eui64Address,
  eui64InterfaceId,
  groupMac,
  lengthOf,
  linkLocalFromMac,
  multicastGroupName,
  planLengths,
  readIPv6Input,
  readInterfaceId,
  solicitedNode,
  subnetAt,
} from "@/lib/ipv6-address"
import { compressIPv6, expandIPv6, ipv6NetworkPrefix } from "@/lib/network-utils"

describe("address types follow the iana registry", () => {
  it.each([
    ["::", "Unspecified"],
    ["::1", "Loopback"],
    ["::ffff:192.0.2.1", "IPv4-mapped"],
    ["::192.0.2.1", "IPv4-compatible (deprecated)"],
    ["64:ff9b::192.0.2.33", "NAT64 well-known prefix"],
    ["64:ff9b:1::1", "NAT64 local-use prefix"],
    ["100::1", "Discard-only"],
    ["100:0:0:1::1", "Dummy prefix"],
    ["ff02::1", "Multicast"],
    ["fe80::1", "Link-local unicast"],
    // fe80::/10 runs to febf, so febf::1 is still link-local
    ["febf::1", "Link-local unicast"],
    ["fec0::1", "Site-local (deprecated)"],
    ["fc00::1", "Unique local (ULA)"],
    ["fd12:3456::1", "Unique local, self-assigned"],
    ["2001::1", "Teredo"],
    ["2001:2::1", "Benchmarking"],
    ["2001:5::1", "IETF protocol assignments"],
    ["2001:20::1", "ORCHIDv2"],
    ["2001:db8::1", "Documentation"],
    ["3fff::1", "Documentation"],
    ["3fff:1000::1", "Global unicast"],
    ["5f00::1", "SRv6 segment identifiers"],
    ["2002:c000:204::1", "6to4 (deprecated)"],
    ["2001:4860:4860::8888", "Global unicast"],
    // outside 2000::/3 and unnamed: rfc 4291 leaves it reserved
    ["4000::1", "Reserved by IETF"],
    ["200::1", "Reserved by IETF"],
  ])("%s is %s", (address, type) => {
    expect(classifyIPv6(address).type).toBe(type)
  })
})

const partsOf = (address: string) =>
  Object.fromEntries(describeIPv6(address).parts.map((part) => [part.label, part.meaning]))

describe("data carried inside an address", () => {
  it("unpacks a teredo address, whose client is stored inverted", () => {
    const address = "2001:0:4136:e378:8000:63bf:3fff:fdd2"
    expect(describeIPv6(address).embedded).toEqual([
      { label: "Client IPv4 address", address: "192.0.2.45" },
      { label: "Teredo server", address: "65.54.227.120" },
    ])
    expect(partsOf(address)["Client port"]).toContain("UDP 40000")
    expect(partsOf(address).Flags).toBe("Behind a cone NAT")
    expect(describeIPv6(address).interfaceId).toBeNull()
  })

  it.each([
    ["2002:c000:204::1", "192.0.2.4"],
    ["64:ff9b::c000:221", "192.0.2.33"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
  ])("finds the ipv4 address in %s", (address, expected) => {
    expect(describeIPv6(address).embedded[0].address).toBe(expected)
  })

  it("covers all 128 bits once in every breakdown", () => {
    for (const address of [
      "2001:db8::1",
      "fd12:3456:789a:1::1",
      "fe80::1",
      "fec0::1",
      "2002:c000:204::1",
      "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "64:ff9b::1",
      "64:ff9b:1::1",
      "2001:20::1",
      "ff02::1",
      "ff02::1:ff00:1",
      "ff3e:40:2001:db8:1:1:0:1234",
      "ff7e:140:2001:db8:beef:feed::1234",
    ]) {
      const { parts } = describeIPv6(address)
      expect(parts[0].from, address).toBe(0)
      expect(parts.at(-1)?.to, address).toBe(128)
      parts.slice(1).forEach((part, index) => expect(part.from, address).toBe(parts[index].to))
    }
  })
})

describe("where an interface id came from", () => {
  it.each([
    ["fe80::211:22ff:fe33:4455", "eui-64"],
    ["2001:db8::", "anycast"],
    ["2001:db8::fdff:ffff:ffff:fffe", "anycast"],
    // rfc 2464 section 4 starts from the address of an interface, and these would be groups
    ["fe80::fdff:ffff:feff:ffff", "by-hand"],
    ["fe80::300:5eff:fe00:fb", "by-hand"],
    ["fe80::200:5efe:c000:22d", "isatap"],
    ["2001:db8::192:168:1:1", "written-ipv4"],
    ["2001:db8::53", "low"],
    ["2a03:2880:f12f:83:face:b00c:0:25de", "by-hand"],
    ["2001:db8::a1b2:c3d4:e5f6:1789", "random"],
  ])("%s is %s", (address, kind) => {
    expect(readInterfaceId(address).kind).toBe(kind)
  })

  it("gives back the mac an eui-64 address was made from", () => {
    for (const mac of ["00:11:22:33:44:55", "02:42:ac:11:00:02", "34:ab:cd:ef:01:23"]) {
      expect(readInterfaceId(linkLocalFromMac(mac)).mac).toBe(mac)
    }
  })

  it("does not judge the base address of a network", () => {
    expect(describeIPv6("2001:db8::", 32).interfaceId).toBeNull()
    expect(describeIPv6("2001:db8::", 32).solicitedNode).toBeNull()
  })
})

describe("a network", () => {
  it("is what a length asks about only when the address is its first one", () => {
    const length = (text: string) => {
      const input = readIPv6Input(text)
      return input.ok && input.address && lengthOf(input.address)
    }
    expect(length("fc00::/6")).toBe(6)
    expect(length("::/0")).toBe(0)
    expect(length("::1/64")).toBe(128)
    expect(length("2001:db8::")).toBe(128)
  })

  it.each([
    ["2001::", 16, "2000::/3", "Global unicast"],
    ["2001::", 23, "2001::/23", "IETF protocol assignments"],
    ["2001:db8::", 29, "2000::/3", "Global unicast"],
    ["2001:db8::", 48, "2001:db8::/32", "Documentation"],
    ["::", 0, "::/0", "Several blocks"],
    ["::", 96, "::/96", "IPv4-compatible (deprecated)"],
    ["fe80::", 9, "::/0", "Several blocks"],
    ["6000::", 3, "::/0", "Reserved by IETF"],
    ["4000::", 3, "::/0", "Reserved by IETF"],
    ["100::", 8, "::/0", "Reserved by IETF"],
  ])("%s/%i is only in a block that can hold it", (address, length, range, name) => {
    expect(describeIPv6(address, length).kind).toMatchObject({ range, name })
  })

  it.each([
    // rfc 3849, rfc 9637 and rfc 3056 blocks sit inside these
    ["2001:db8::", 29, "Varies"],
    ["3fff::", 16, "Varies"],
    ["2002::", 15, "Varies"],
    ["::", 0, "Varies"],
    ["2600::", 12, "Yes"],
    ["2001:db8::", 32, "No"],
    ["4000::", 3, "No"],
  ])("%s/%i is routed: %s", (address, length, routable) => {
    expect(describeIPv6(address, length).routable).toBe(routable)
  })

  it("has no fields or embedded addresses in the bits it leaves open", () => {
    expect(describeIPv6("2001::", 32).embedded).toEqual([])
    expect(describeIPv6("2001::", 32).parts.map((part) => part.label)).toEqual(["Prefix"])
    expect(describeIPv6("2002:c000:204::", 48).embedded).toEqual([
      { label: "Site IPv4 address", address: "192.0.2.4" },
    ])
    expect(describeIPv6("ff00::", 8)).toMatchObject({ scope: "Varies", routable: "Varies" })
  })
})

describe("multicast", () => {
  it("names a group at the scope it was sent with", () => {
    expect(multicastGroupName("ff02::1")?.name).toBe("All nodes")
    expect(multicastGroupName("ff05::fb")?.name).toBe("mDNS")
    expect(multicastGroupName("ff02::1:ff12:3456")?.name).toBe("Solicited-node")
    // ff08::1 is not registered, and a temporary group never is
    expect(multicastGroupName("ff08::1")).toBeNull()
    expect(multicastGroupName("ff12::fb")).toBeNull()
  })

  it("reads flags, scope and the embedded prefix", () => {
    expect(partsOf("ff02::1").Scope).toContain("Link-local")
    expect(partsOf("ff02::1").Flags).toContain("Permanent")
    // rfc 3306 s4 layout: prefix length 64, then the prefix
    expect(partsOf("ff3e:40:2001:db8:1:1:0:1234")["Network prefix"]).toContain("2001:db8:1:1::/64")
    expect(partsOf("ff3e::8000:1")["Network prefix"]).toContain("RFC 4607")
    expect(describeIPv6("ff0e::1").routable).toBe("Varies")
    expect(describeIPv6("ff02::1").routable).toBe("No")
  })

  it("maps a group onto its ethernet address, and gives it no solicited-node group", () => {
    // rfc 2464 s7
    expect(groupMac("ff02::1:ff33:4455")).toBe("33:33:ff:33:44:55")
    expect(describeIPv6("ff02::1").groupMac).toBe("33:33:00:00:00:01")
    expect(describeIPv6("ff02::1").solicitedNode).toBeNull()
  })
})

describe("subnet plan", () => {
  it("counts up from the base of the block", () => {
    const block = { version: 6 as const, base: 0x20010db8000000000000000000000000n, prefix: 48 }
    expect(subnetAt(block, 64, 0n)).toMatchObject({ cidr: "2001:db8::/64", first: "2001:db8::1" })
    expect(subnetAt(block, 64, 255n).cidr).toBe("2001:db8:0:ff::/64")
    expect(subnetAt(block, 56, 1n).cidr).toBe("2001:db8:0:100::/56")
    expect(planLengths(48)).toEqual([52, 56, 60, 64])
    expect(planLengths(56)).toEqual([60, 64])
    expect(planLengths(64)).toEqual([])
  })
})

describe("eui-64 interface identifiers", () => {
  it("inverts the u/l bit, not some other bit", () => {
    // rfc 4291 appendix a: 00:11:22:33:44:55 -> 0211:22ff:fe33:4455
    expect(eui64InterfaceId("00:11:22:33:44:55")).toBe("0211:22ff:fe33:4455")
    // a locally administered mac has u/l already set, so it clears
    expect(eui64InterfaceId("02:11:22:33:44:55")).toBe("0011:22ff:fe33:4455")
    // only 0x02 changes: 0x34 -> 0x36, and the other bits survive
    expect(eui64InterfaceId("34:ab:cd:ef:01:23")).toBe("36ab:cdff:feef:0123")
  })

  it("accepts the mac spellings the rest of the toolkit parses", () => {
    const expected = "0211:22ff:fe33:4455"
    expect(eui64InterfaceId("00-11-22-33-44-55")).toBe(expected)
    expect(eui64InterfaceId("0011.2233.4455")).toBe(expected)
    expect(eui64InterfaceId("001122334455")).toBe(expected)
    expect(eui64InterfaceId("0:11:22:33:44:55")).toBe(expected)
  })

  it("rejects a mac that is not 48 bits", () => {
    expect(() => eui64InterfaceId("00:11:22:33:44")).toThrow()
    expect(() => eui64InterfaceId("")).toThrow()
  })

  it("builds a link-local address from a mac", () => {
    expect(linkLocalFromMac("00:11:22:33:44:55")).toBe("fe80::211:22ff:fe33:4455")
    expect(linkLocalFromMac("00:50:56:12:34:56")).toBe("fe80::250:56ff:fe12:3456")
  })

  it("combines a prefix with the interface identifier", () => {
    expect(eui64Address("2001:db8::", "00:11:22:33:44:55", 64)).toBe("2001:db8::211:22ff:fe33:4455")
    expect(eui64Address("2001:db8:abcd:1234::", "00:11:22:33:44:55", 64)).toBe(
      "2001:db8:abcd:1234:211:22ff:fe33:4455"
    )
  })

  it("refuses a prefix longer than /64, which leaves no room for the iid", () => {
    expect(() => eui64Address("2001:db8::", "00:11:22:33:44:55", 96)).toThrow(/64/)
  })
})

describe("network prefix masking", () => {
  it.each([
    ["2001:db8:abcd:1234::1", 64, "2001:0db8:abcd:1234:0000:0000:0000:0000"],
    ["2001:db8:abcd:1234::1", 48, "2001:0db8:abcd:0000:0000:0000:0000:0000"],
    ["2001:db8:abcd:1234::1", 56, "2001:0db8:abcd:1200:0000:0000:0000:0000"],
    ["2001:db8:abcd:1234::1", 0, "0000:0000:0000:0000:0000:0000:0000:0000"],
    ["2001:db8:abcd:1234::1", 128, "2001:0db8:abcd:1234:0000:0000:0000:0001"],
    ["2001:db8:abcd:1234::1", 3, "2000:0000:0000:0000:0000:0000:0000:0000"],
  ])("%s /%i", (address, prefix, expected) => {
    expect(ipv6NetworkPrefix(address, prefix)).toBe(expected)
  })

  it("rejects a prefix outside 0-128", () => {
    expect(() => ipv6NetworkPrefix("2001:db8::1", 129)).toThrow()
    expect(() => ipv6NetworkPrefix("2001:db8::1", -1)).toThrow()
  })
})

describe("solicited-node multicast per rfc 4291 2.7.1", () => {
  it.each([
    ["2001:db8::1", "ff02::1:ff00:1"],
    ["fe80::211:22ff:fe33:4455", "ff02::1:ff33:4455"],
    ["2001:db8::", "ff02::1:ff00:0"],
    ["2001:db8::ff00:0", "ff02::1:ff00:0"],
    ["2001:db8:0:0:0:0:abcd:ef01", "ff02::1:ffcd:ef01"],
  ])("%s -> %s", (address, expected) => {
    expect(solicitedNode(address)).toBe(expected)
  })

  it("sits inside ff02::1:ff00:0/104 and carries the low 24 bits", () => {
    const address = "2001:db8::a1b2:c3d4"
    const groups = expandIPv6(solicitedNode(address)).split(":")
    expect(groups.slice(0, 6).join(":")).toBe("ff02:0000:0000:0000:0000:0001")
    expect(groups[6].slice(0, 2)).toBe("ff")

    const target = expandIPv6(address).split(":")
    expect(groups[6].slice(2)).toBe(target[6].slice(2))
    expect(groups[7]).toBe(target[7])
  })

  it("suppresses leading zeros as rfc 5952 4.1 requires", () => {
    // ff02::1:ff00:0001 is the same address but the wrong text form
    expect(solicitedNode("2001:db8::1")).not.toContain("0001")
    expect(solicitedNode("2001:db8::1")).toBe(compressIPv6("ff02:0:0:0:0:1:ff00:1"))
  })
})

describe("rfc 5952 compression rules the reference panel documents", () => {
  it("uses :: for the longest run and only once", () => {
    expect(compressIPv6("2001:0db8:0000:0000:0001:0000:0000:0001")).toBe("2001:db8::1:0:0:1")
  })

  it("shortens the first run when two runs tie, per 4.2.3", () => {
    expect(compressIPv6("2001:0db8:0000:0000:0001:0000:0000:0002")).toBe("2001:db8::1:0:0:2")
  })

  it("never uses :: for a single zero group, per 4.2.2", () => {
    expect(compressIPv6("2001:0db8:0000:0001:0001:0001:0001:0001")).toBe("2001:db8:0:1:1:1:1:1")
  })

  it("emits lowercase hex, per 4.3", () => {
    expect(compressIPv6("2001:0DB8:AAAA:0000:0000:0000:0000:00FF")).toBe("2001:db8:aaaa::ff")
  })
})
