import { describe, expect, it } from "vitest"
import { PREFIX_EXPORTS, parsePort, safeName, type ExportOptions } from "@/lib/cidr-export"
import { parseCidrList } from "@/lib/cidr-list"
import {
  formatCount,
  percentOf,
  runOperation,
  suggestParent,
  type OperationInput,
} from "@/lib/cidr-workbench"
import { formatBlock, parsePrefix, type Block } from "@/lib/net/cidr"

const list = (...lines: string[]) => parseCidrList(lines.join("\n")).entries
const input = (a: string[], b: string[] = [], rest: Partial<OperationInput> = {}) => ({
  a: list(...a),
  b: list(...b),
  parent: null,
  length: null,
  ...rest,
})
function block(text: string): Block {
  const parsed = parsePrefix(text, { 4: 32, 6: 128 })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.block
}
const names = (blocks: Block[]) => blocks.map(formatBlock)

describe("merge", () => {
  it("says how much shorter the list got and what was redundant", () => {
    const result = runOperation(
      "merge",
      input(["10.0.0.0/24", "10.0.1.0/24", "10.0.1.128/25", "10.0.0.0/24"])
    )
    expect(result.sentence).toBe("4 entries merge into 1 prefix, 3 fewer, covering 512 addresses.")
    expect(result.details).toEqual([
      "2 entries added nothing, because the rest of the list already covered them.",
    ])
    expect(names(result.groups[0].blocks)).toEqual(["10.0.0.0/23"])
  })

  it("does not call a list with a duplicate as short as it gets", () => {
    const { sentence } = runOperation(
      "merge",
      input(["10.0.0.0/24", "10.0.0.0/24", "10.0.5.0-10.0.5.2"])
    )
    expect(sentence).toBe("3 entries need 3 prefixes to cover 259 addresses exactly.")
  })

  it("does not claim a saving when a range needs more prefixes", () => {
    expect(runOperation("merge", input(["10.0.0.1-10.0.0.6"])).sentence).toBe(
      "1 entry needs 4 prefixes to cover 6 addresses exactly."
    )
  })

  it("keeps the two families apart when it counts", () => {
    expect(runOperation("merge", input(["10.0.0.0/24", "2001:db8::/48"])).sentence).toBe(
      "This list is already as short as it gets: 2 prefixes covering 256 IPv4 addresses and 65,536 IPv6 /64 networks."
    )
  })
})

describe("exclude", () => {
  it("takes b out of a", () => {
    const result = runOperation("exclude", input(["10.0.0.0/24"], ["10.0.0.64/26", "192.0.2.0/24"]))
    expect(result.sentence).toBe(
      "A without B is 2 prefixes covering 192 addresses. 64 addresses came out."
    )
    expect(result.details).toEqual(["1 entry in B is not in A at all."])
  })

  it("says when b misses, and when nothing is left", () => {
    expect(runOperation("exclude", input(["10.0.0.0/24"], ["192.0.2.0/24"])).sentence).toMatch(
      /does not touch A/
    )
    expect(runOperation("exclude", input(["10.0.0.0/24"], ["10.0.0.0/8"])).sentence).toMatch(
      /covers all of A/
    )
  })
})

describe("compare", () => {
  it("splits the space three ways and lists entries that only partly match", () => {
    const result = runOperation(
      "compare",
      input(["10.0.0.0/24", "10.0.1.0/24"], ["10.0.0.0/24", "10.0.1.0/25", "10.0.2.0/24"])
    )
    expect(result.sentence).toBe(
      "A and B share 384 addresses. Only in A: 128 addresses. Only in B: 256 addresses."
    )
    expect(result.groups.map((group) => names(group.blocks))).toEqual([
      ["10.0.1.128/25"],
      ["10.0.2.0/24"],
      ["10.0.0.0/24", "10.0.1.0/25"],
    ])
    expect(result.overlaps).toMatchObject({ total: 1, rows: [{ relation: "contains" }] })
  })

  it("still lists a partial match when hundreds of entries are identical", () => {
    const shared = Array.from({ length: 700 }, (_, i) => `10.${i >> 8}.${i & 255}.0/24`)
    const { overlaps } = runOperation(
      "compare",
      input([...shared, "10.200.0.0/24"], [...shared, "10.200.0.0/25"])
    )
    expect(overlaps).toMatchObject({ total: 1, rows: [{ first: { text: "10.200.0.0/24" } }] })
  })

  it("calls differently written lists equal when they cover the same space", () => {
    expect(
      runOperation("compare", input(["10.0.0.0/23"], ["10.0.1.0/24", "10.0.0.0/24"])).sentence
    ).toBe("A and B cover exactly the same 512 addresses.")
  })
})

describe("overlaps", () => {
  it("points at both lines", () => {
    const result = runOperation("overlaps", input(["10.0.4.0/24", "10.0.0.0/16", "10.0.4.0/24"]))
    expect(result.sentence).toBe("3 overlaps among 3 entries.")
    expect(
      result.overlaps!.rows.map((row) => [row.first.line, row.relation, row.second.line]).sort()
    ).toEqual([
      [1, "inside", 2],
      [1, "same", 3],
      [2, "contains", 3],
    ])
    expect(result.details).toEqual(["1 entry repeats an earlier one."])
  })

  it("gives a clean list a clean answer", () => {
    expect(runOperation("overlaps", input(["10.0.0.0/24", "10.0.1.0/24"])).sentence).toBe(
      "No overlaps: all 2 entries are separate."
    )
  })
})

describe("free space", () => {
  it("lists what is left and the next free block of a size", () => {
    const result = runOperation(
      "free",
      input(["10.0.0.0/24", "10.0.2.0/24", "192.0.2.0/24"], [], {
        parent: block("10.0.0.0/22"),
        length: 25,
      })
    )
    expect(result.sentence).toBe(
      "10.0.0.0/22 has 512 addresses free, 50.0% of it. The largest free block is 10.0.1.0/24."
    )
    expect(result.details).toEqual([
      "The next free /25 is 10.0.1.0/25.",
      "1 entry reaches outside 10.0.0.0/22; only the part inside counts.",
    ])
    expect(
      runOperation("free", input(["10.0.0.0/24"], [], { parent: block("10.0.0.0/22"), length: 22 }))
        .details[0]
    ).toBe("There is no free /22: the largest free block is a /23.")
  })

  it("does not offer an ipv6 size inside ipv4", () => {
    const { details } = runOperation(
      "free",
      input(["10.0.0.0/24", "10.0.4.0/24"], [], { length: 64 })
    )
    expect(details).toEqual(["IPv4 has no /64: its smallest size is /32."])
  })

  it("says full only when it is", () => {
    expect(
      runOperation("free", input(["10.0.0.0/8"], [], { parent: block("10.0.0.0/24") })).sentence
    ).toBe("10.0.0.0/24 is full.")
  })

  it("suggests a parent near the first entry, not one that spans the internet", () => {
    expect(formatBlock(suggestParent(list("10.0.0.0/24", "10.0.3.0/24", "192.168.0.0/24"))!)).toBe(
      "10.0.0.0/22"
    )
  })
})

describe("convert and split", () => {
  it("converts each entry on its own, without joining neighbours", () => {
    const result = runOperation("convert", input(["10.0.0.0/24", "10.0.1.0-10.0.1.255"]))
    expect(names(result.groups[0].blocks)).toEqual(["10.0.0.0/24", "10.0.1.0/24"])
    expect(runOperation("convert", input(["10.0.0.0-10.0.0.255"])).sentence).toBe(
      "This is exactly 10.0.0.0/24, 256 addresses."
    )
  })

  it("splits, counts what could not be cut, and says when the list stops short", () => {
    expect(runOperation("split", input(["10.0.0.0/22"], [], { length: 24 })).sentence).toBe(
      "10.0.0.0/22 splits into 4 prefixes of /24 size."
    )
    expect(
      runOperation("split", input(["10.0.0.0/22", "10.9.0.0/26"], [], { length: 24 })).details
    ).toEqual(["1 prefix cannot be cut to /24 and is listed unchanged."])
    const huge = runOperation("split", input(["10.0.0.0/8"], [], { length: 32 }))
    expect(huge.sentence).toBe("10.0.0.0/8 splits into 16,777,216 prefixes of /32 size.")
    expect(huge.groups[0].blocks).toHaveLength(65_536)
    expect(huge.details[0]).toMatch(/Only the first 65,536/)
  })
})

describe("numbers", () => {
  it("never rounds a share to nothing or everything", () => {
    expect(percentOf(1n, 1n << 32n)).toBe("under 0.1%")
    expect(percentOf((1n << 32n) - 1n, 1n << 32n)).toBe("over 99.9%")
    expect(percentOf(1n, 4n)).toBe("25.0%")
  })

  it("keeps long counts readable", () => {
    expect(formatCount(16777216)).toBe("16,777,216")
    expect(formatCount(1n << 80n)).toBe("2^80")
    expect(formatCount((1n << 80n) + 5n)).toBe("about 2^80")
    expect(formatCount((1n << 64n) - 1n)).toBe("about 2^64")
  })
})

describe("exports", () => {
  const blocks = ["0.0.0.0/0", "10.0.0.0/8", "192.0.2.7/32", "2001:db8::/32"].map(block)
  const build = (id: string, options: Partial<ExportOptions> = {}, from = blocks) =>
    PREFIX_EXPORTS.find((item) => item.id === id)!.build(from, {
      name: "Office VPN",
      action: "allow",
      port: "443",
      ...options,
    })

  it("writes each cisco form", () => {
    expect(build("prefix-list")).toBe(
      [
        "ip prefix-list Office_VPN seq 5 permit 0.0.0.0/0",
        "ip prefix-list Office_VPN seq 10 permit 10.0.0.0/8",
        "ip prefix-list Office_VPN seq 15 permit 192.0.2.7/32",
        "ipv6 prefix-list Office_VPN seq 5 permit 2001:db8::/32",
        "",
      ].join("\n")
    )
    expect(build("acl")).toBe(
      [
        "ip access-list standard Office_VPN",
        " permit any",
        " permit 10.0.0.0 0.255.255.255",
        " permit host 192.0.2.7",
        "ipv6 access-list Office_VPN-V6",
        " permit ipv6 2001:db8::/32 any",
        "",
      ].join("\n")
    )
  })

  it("lets the rest through on a cisco deny list, which ends in an implicit deny", () => {
    const denied = blocks.slice(1)
    expect(build("acl", { action: "deny" }, denied)).toContain("\n permit any\n")
    expect(build("acl", { action: "deny" }, denied)).toContain("\n permit ipv6 any any\n")
    expect(build("prefix-list", { action: "deny" }, denied)).toContain("permit 0.0.0.0/0 le 32")
    expect(build("prefix-list", { action: "deny" }, denied)).toContain("permit ::/0 le 128")
  })

  it("closes an nginx allow list and leaves a deny list open", () => {
    expect(build("nginx")).toMatch(/allow 2001:db8::\/32;\ndeny all;\n$/)
    expect(build("nginx", { action: "deny" })).not.toContain("all;")
  })

  it("keeps ipset inside its own limits", () => {
    const text = build("ipset", { name: "a-very-long-name-for-an-address-set" })
    expect(text).toContain("add -exist a-very-long-name-for-an-add_v4 0.0.0.0/1")
    expect(text).toContain("add -exist a-very-long-name-for-an-add_v4 128.0.0.0/1")
    const sets = [...text.matchAll(/ipset create -exist (\S+)/g)]
    expect(sets).toHaveLength(2)
    for (const [, set] of sets) {
      expect(set.length).toBeLessThanOrEqual(31)
    }
    expect(text).toContain("ip6tables -I INPUT")
  })

  it("writes one nftables set per family, and only for families present", () => {
    expect(build("nftables")).toContain("ip6 saddr @Office_VPN_v6 accept")
    expect(build("nftables", {}, [block("10.0.0.0/8")])).not.toContain("ipv6_addr")
  })

  it("never touches the policy of an existing nftables chain", () => {
    expect(build("nftables")).toMatch(/^table inet Office_VPN \{/)
  })

  it("does not pass off an accept rule as a closed list", () => {
    for (const id of ["ipset", "nftables"]) {
      const { note } = PREFIX_EXPORTS.find((item) => item.id === id)!
      expect(note!(blocks, { name: "x", action: "allow", port: "443" })).toMatch(/blocks nothing/)
    }
  })

  it("names a repeated prefix once for aws, which refuses duplicates", () => {
    const twice = [block("10.0.0.0/8"), block("10.0.0.0/8")]
    expect(JSON.parse(build("aws", {}, twice))[0].IpRanges).toHaveLength(1)
  })

  it("writes aws permissions that parse, and warns past the rule quota", () => {
    expect(JSON.parse(build("aws", { port: "8000-8100" }))).toMatchObject([
      {
        IpProtocol: "tcp",
        FromPort: 8000,
        ToPort: 8100,
        IpRanges: [{ CidrIp: "0.0.0.0/0" }, { CidrIp: "10.0.0.0/8" }, { CidrIp: "192.0.2.7/32" }],
        Ipv6Ranges: [{ CidrIpv6: "2001:db8::/32" }],
      },
    ])
    const many = Array.from({ length: 61 }, (_, i) => block(`10.0.${i}.0/24`))
    const aws = PREFIX_EXPORTS.find((item) => item.id === "aws")!
    expect(aws.note!(many, { name: "x", action: "allow", port: "443" })).toMatch(/61 rules/)
  })

  it("writes terraform and csv", () => {
    expect(build("terraform", {}, [block("10.0.0.0/8")])).toBe(
      'cidr_blocks = [\n  "10.0.0.0/8",\n]\n'
    )
    expect(build("csv", {}, [block("10.0.0.0/8")]).split("\r\n")[1]).toBe(
      "10.0.0.0/8,10.0.0.0,10.255.255.255,16777216,255.0.0.0"
    )
  })

  it("cleans names and ports", () => {
    expect(safeName("  office vpn! ")).toBe("office_vpn_")
    expect(safeName("10 net")).toBe("L_10_net")
    expect(safeName("***")).toBe("PREFIXES")
    expect(parsePort("443")).toEqual({ from: 443, to: 443 })
    expect(parsePort("9-1")).toBeNull()
    expect(parsePort("70000")).toBeNull()
  })
})
