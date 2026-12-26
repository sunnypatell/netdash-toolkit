import { describe, expect, it } from "vitest"
import { CIDR_TABLE, searchCidrs } from "@/lib/cidr-reference"
import { ipv4ToInt, netmaskToPrefix } from "@/lib/network-utils"

// every column has to agree with every other, so check all 33 rows, not the memorable three

describe("cidr reference table", () => {
  it("covers /0 through /32 exactly once", () => {
    expect(CIDR_TABLE.map((entry) => entry.prefix)).toEqual(
      Array.from({ length: 33 }, (_, index) => index)
    )
  })

  it.each(CIDR_TABLE.map((entry) => [entry.prefix, entry] as const))(
    "/%i is self-consistent",
    (prefix, entry) => {
      // the printed mask must round-trip back to the prefix it claims
      expect(netmaskToPrefix(entry.mask)).toBe(prefix)
      // mask and wildcard are exact complements
      expect(ipv4ToInt(entry.mask) + ipv4ToInt(entry.wildcard)).toBe(0xffffffff)
      expect(entry.totalAddresses).toBe(2 ** (32 - prefix))
      expect(entry.usableHosts).toBeLessThanOrEqual(entry.totalAddresses)
      for (const usable of Object.values(entry.cloud)) {
        if (usable !== null) expect(usable).toBeLessThan(entry.usableHosts)
      }
    }
  )

  it("counts what each cloud leaves, only for sizes it accepts", () => {
    const cloud = (prefix: number) => CIDR_TABLE[prefix].cloud
    expect(cloud(24)).toEqual({ aws: 251, azure: 251, gcp: 252 })
    expect(cloud(28)).toEqual({ aws: 11, azure: 11, gcp: 12 })
    expect(cloud(29)).toEqual({ aws: null, azure: 3, gcp: 4 })
    expect(cloud(30)).toEqual({ aws: null, azure: null, gcp: null })
    expect(cloud(16).aws).toBe(65531)
    expect(cloud(15).aws).toBeNull()
  })
})

describe("search", () => {
  const found = (query: string) => searchCidrs(query).entries.map((entry) => entry.prefix)

  it.each([
    ["/26", [26]],
    ["2", [2, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]],
    ["255.255.255.192", [26]],
    ["0.0.0.63", [26]],
    ["0xffffffc0", [26]],
    ["500 hosts", [23]],
    ["10.0.0.0/22", [22]],
    ["point-to-point", []],
    ["wan links", [30]],
    ["nonsense", []],
  ])("%j", (query, prefixes) => {
    expect(found(query)).toEqual(prefixes)
  })

  it("matches part of a mask while it is being typed", () => {
    expect(found("255.255.255.2")).toEqual([0, 27, 28, 29, 30, 31, 32])
    expect(found("")).toHaveLength(33)
  })

  it("remembers that the search was a host count", () => {
    expect(searchCidrs("500").hosts).toBe(500)
    expect(searchCidrs("/24").hosts).toBeUndefined()
  })
})
