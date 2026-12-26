import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
  blockSize,
  contains,
  excludeRanges,
  formatBlock,
  overlapPairs,
  parsePrefix,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import {
  parseRequests,
  planSentence,
  planSubnets,
  type Plan,
  type PlanOptions,
  type SubnetRequest,
} from "@/lib/vlsm-utils"

// a silently invalid plan is worse than a failure: no overlap, every block on its own boundary

function parent(text: string): Block {
  const parsed = parsePrefix(text, { 4: 24, 6: 64 })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.block
}

const PLAIN: PlanOptions = { growth: 0, gateway: "none" }
const hosts = (...counts: number[]): SubnetRequest[] =>
  counts.map((count, index) => ({ name: `net${index}`, hosts: count }))

function plan(base: string, requests: SubnetRequest[], options = PLAIN): Plan {
  const result = planSubnets(parent(base), requests, options)
  if (!result.ok) throw new Error(result.reason)
  return result.plan
}

function failure(base: string, requests: SubnetRequest[], options = PLAIN) {
  const result = planSubnets(parent(base), requests, options)
  if (result.ok) throw new Error("expected this not to fit")
  return result
}

const cidrs = (result: Plan) => result.subnets.map((subnet) => formatBlock(subnet.block))

function checkSound(result: Plan) {
  const ranges = result.subnets.map((subnet) => rangeOf(subnet.block))
  expect(overlapPairs(ranges, null).total).toBe(0)
  for (const subnet of result.subnets) {
    expect(subnet.block.base % blockSize(subnet.block), `${subnet.name} is not aligned`).toBe(0n)
    expect(contains(rangeOf(result.parent), rangeOf(subnet.block))).toBe(true)
    if (subnet.usable !== null && subnet.needed !== undefined && !subnet.fixed) {
      expect(subnet.usable).toBeGreaterThanOrEqual(subnet.needed)
      expect(subnet.spare).toBe(subnet.usable - subnet.needed)
    }
  }
  // used and free together are the parent, with nothing counted twice
  const free = result.free.map(rangeOf)
  expect(overlapPairs([...ranges, ...free], null).total).toBe(0)
  expect(excludeRanges([rangeOf(result.parent)], [...ranges, ...free])).toEqual([])
  const freeSize = result.free.reduce((sum, block) => sum + blockSize(block), 0n)
  expect(result.used + freeSize).toBe(blockSize(result.parent))
}

describe("allocation is disjoint, aligned and accounts for every address", () => {
  it.each([
    ["10.0.0.0/20", [500, 120, 50, 10, 5]],
    ["192.168.0.0/16", [1000, 1000, 500, 250, 120, 60, 30, 14, 6, 2, 1]],
    ["172.16.8.0/21", [300, 300, 300, 100]],
    ["10.10.10.0/24", [1, 1, 1, 2, 2, 6, 14]],
  ])("%s", (base, counts) => {
    checkSound(plan(base, hosts(...counts)))
  })

  it("holds for any list, fits exactly when the sizes add up, and never otherwise", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 600 }), { minLength: 1, maxLength: 14 }),
        fc.constantFrom("first" as const, "last" as const, "none" as const),
        fc.constantFrom(0, 20, 100),
        (counts, gateway, growth) => {
          const result = planSubnets(parent("10.0.0.0/21"), hosts(...counts), { gateway, growth })
          const sizes = result.ok
            ? result.plan.subnets.map((subnet) => blockSize(subnet.block))
            : result.needs.map((need) => 1n << BigInt(32 - need.prefix))
          const total = sizes.reduce((sum, size) => sum + size, 0n)
          expect(result.ok).toBe(total <= 2048n)
          if (result.ok) checkSound(result.plan)
        }
      )
    )
  })

  it("works around subnets that already exist", () => {
    const { requests } = parseRequests("Old 10.0.0.64/26\nNew 100\nLink /31 x2\nTiny 5")
    const result = plan("10.0.0.0/24", requests)
    checkSound(result)
    expect(cidrs(result)).toEqual([
      "10.0.0.0/29",
      "10.0.0.8/31",
      "10.0.0.10/31",
      "10.0.0.64/26",
      "10.0.0.128/25",
    ])
  })

  it("allocates largest first so alignment never wastes a gap", () => {
    const result = plan("10.0.0.0/22", [
      { name: "small", hosts: 10 },
      { name: "big", hosts: 500 },
      { name: "mid", hosts: 100 },
    ])
    expect(result.subnets.map((subnet) => subnet.name)).toEqual(["big", "mid", "small"])
    expect(result.subnets.map((subnet) => subnet.block.prefix)).toEqual([23, 25, 28])
  })

  it("normalises a parent that is not the network address", () => {
    expect(cidrs(plan("10.0.0.37/24", hosts(10)))).toEqual(["10.0.0.0/28"])
  })
})

describe("prefix selection", () => {
  const prefixFor = (count: number, options = PLAIN) =>
    plan("10.0.0.0/16", hosts(count), options).subnets[0].block.prefix

  it("picks the smallest block that fits, honouring the /31 and /32 cases", () => {
    expect(prefixFor(1)).toBe(32) // one address
    expect(prefixFor(2)).toBe(31) // rfc 3021
    expect(prefixFor(6)).toBe(29) // 8 - 2
    expect(prefixFor(7)).toBe(28) // 16 - 2, because a /29 only gives 6
    expect(prefixFor(254)).toBe(24)
    expect(prefixFor(255)).toBe(23)
  })

  it("adds the gateway on top of the hosts, and never puts one in a /31", () => {
    const gateway: PlanOptions = { growth: 0, gateway: "first" }
    expect(prefixFor(1, gateway)).toBe(30)
    expect(prefixFor(5, gateway)).toBe(29)
    expect(prefixFor(6, gateway)).toBe(28)
    expect(prefixFor(253, gateway)).toBe(24)
    expect(prefixFor(254, gateway)).toBe(23)
  })

  it("adds growth to host counts only, rounded up", () => {
    const result = plan(
      "10.0.0.0/20",
      [
        { name: "a", hosts: 51 },
        { name: "b", prefix: 26 },
      ],
      { growth: 20, gateway: "none" }
    )
    expect(
      result.subnets.map((subnet) => [subnet.name, subnet.needed, subnet.block.prefix])
    ).toEqual([
      ["a", 62, 26],
      ["b", undefined, 26],
    ])
  })

  it("puts the gateway where it was asked for, and nowhere on a link", () => {
    const at = (gateway: PlanOptions["gateway"], request: SubnetRequest) => {
      const [subnet] = plan("10.0.0.0/24", [request], { growth: 0, gateway }).subnets
      return subnet.gateway === null ? null : Number(subnet.gateway - subnet.block.base)
    }
    expect(at("first", { name: "a", prefix: 25 })).toBe(1)
    expect(at("last", { name: "a", prefix: 25 })).toBe(126)
    expect(at("none", { name: "a", prefix: 25 })).toBeNull()
    expect(at("first", { name: "a", prefix: 31 })).toBeNull()
    expect(at("first", { name: "a", prefix: 32 })).toBeNull()
  })
})

describe("ipv6", () => {
  it("gives every lan a /64 whatever its host count, and keeps explicit sizes", () => {
    const { requests } = parseRequests("Office 50\nCampus 4000\nSite /56\nLink /127")
    const result = plan("2001:db8::/48", requests, { growth: 100, gateway: "first" })
    checkSound(result)
    expect(cidrs(result)).toEqual([
      "2001:db8::/56",
      "2001:db8:0:100::/64",
      "2001:db8:0:101::/64",
      "2001:db8:0:102::/127",
    ])
    expect(result.subnets.map((subnet) => subnet.gateway !== null)).toEqual([
      true,
      true,
      true,
      false,
    ])
  })
})

describe("a plan that does not fit says why, and by how much", () => {
  it("counts the shortfall and names the parent that would hold it", () => {
    // a /24 holds two /25s; three of them cannot fit
    const result = failure("10.0.0.0/24", hosts(120, 120, 120))
    expect(result.reason).toBe(
      "These subnets need 384 addresses and 10.0.0.0/24 has 256: 128 addresses short."
    )
    expect(formatBlock(result.parent!)).toBe("10.0.0.0/23")
    expect(result.needs.map((need) => need.placed)).toEqual([true, true, false])
  })

  it("does not grow a private parent into public space", () => {
    const moved = failure("192.168.0.0/16", hosts(60000, 20000))
    expect(moved.ways).toEqual([
      "A /15 would hold everything, but 192.168.0.0/15 runs past private address space. 10.0.0.0/15 does not.",
    ])
    expect(formatBlock(moved.parent!)).toBe("10.0.0.0/15")

    const pinned = [{ name: "old", at: parent("192.168.4.0/24") }, ...hosts(60000, 20000)]
    expect(failure("192.168.0.0/16", pinned).parent).toBeNull()
    expect(failure("10.0.0.0/8", hosts(2 ** 24)).parent).toBeNull()
    expect(formatBlock(failure("203.0.113.0/24", hosts(300)).parent!)).toBe("203.0.112.0/23")
  })

  it("counts the hosts of an existing subnet against its size", () => {
    const { requests } = parseRequests("Old 10.0.0.0/26 70")
    const result = plan("10.0.0.0/24", requests, { growth: 0, gateway: "first" })
    expect(result.subnets[0]).toMatchObject({ fixed: true, hosts: 70, needed: 71, spare: -9 })
    expect(planSentence(result)).toMatch(/Old is already there and too small/)
  })

  it("succeeds on the exact fit just below that", () => {
    const result = plan("10.0.0.0/24", hosts(120, 120))
    expect(cidrs(result)).toEqual(["10.0.0.0/25", "10.0.0.128/25"])
    expect(result.used).toBe(256n)
    expect(result.free).toEqual([])
  })

  it("names a single subnet larger than the parent", () => {
    expect(failure("192.168.0.0/25", hosts(200)).reason).toBe(
      "net0 needs a /24, which is larger than 192.168.0.0/25 itself."
    )
  })

  it("says when less growth would do", () => {
    const result = failure("10.0.0.0/24", hosts(110, 110), { growth: 50, gateway: "none" })
    expect(result.ways).toEqual(["A /23 would hold everything.", "It fits with 10% growth."])
  })

  it("tells fragmentation from a real shortage", () => {
    const { requests } = parseRequests("Old 10.0.0.64/26\nOther 10.0.0.128/26\nNew 100")
    expect(failure("10.0.0.0/24", requests).reason).toBe(
      "10.0.0.0/24 has enough free space in total, but no free block of /25 for New: the existing subnets are in the way."
    )
  })

  it("refuses an existing subnet that is outside, overlapping or the wrong family", () => {
    const why = (text: string) => failure("10.0.0.0/24", parseRequests(text).requests).reason
    expect(why("A 10.1.0.0/26")).toBe("A at 10.1.0.0/26 is outside 10.0.0.0/24.")
    expect(why("A 10.0.0.0/25\nB 10.0.0.64/26")).toMatch(/A at 10.0.0.0\/25 and B .* overlap/)
    expect(why("A 2001:db8::/64")).toMatch(/IPv6 subnet, and the parent is IPv4/)
  })

  it("rejects more hosts than ipv4 has", () => {
    expect(failure("0.0.0.0/0", hosts(2 ** 32)).reason).toMatch(/exceeds the IPv4 address space/)
  })
})
