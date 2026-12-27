import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { COMMON_PREFIXES, lookupLocal, macFlags } from "@/lib/oui-vendors"
import { describe as read } from "@/lib/oui/describe"
import {
  blockName,
  blockRange,
  countryName,
  lookupPrefixes,
  searchOwners,
  searchVendors,
  type Registration,
} from "@/lib/oui/lookup"
import { readPrefix, readQuery } from "@/lib/oui/query"
import { REGISTRY } from "@/lib/oui/registry"
import { knownUse, searchUses } from "@/lib/oui/special"

// the real files, served from disk
const serve = async (path: RequestInfo | URL) =>
  new Response(await readFile(join(process.cwd(), "public", String(path)), "utf8"))

let fetched: ReturnType<typeof vi.fn<typeof serve>>
beforeEach(() => {
  fetched = vi.fn(serve)
  vi.stubGlobal("fetch", fetched)
})
afterEach(() => vi.unstubAllGlobals())

async function lookup(hex: string): Promise<Registration | undefined> {
  return (await lookupPrefixes([hex])).found.get(hex)
}

describe("registry lookup", () => {
  it.each([
    ["001B21000001", "Intel Corporate", "001B21", 24],
    ["B827EB112233", "Raspberry Pi Foundation", "B827EB", 24],
    ["F01898112233", "Apple, Inc.", "F01898", 24],
    // the old bundled list called this one apple
    ["B42E99000000", "GIGA-BYTE TECHNOLOGY CO.,LTD.", "B42E99", 24],
  ])("%s belongs to %s", async (hex, name, prefix, bits) => {
    expect(await lookup(hex)).toMatchObject({ status: "assigned", name, prefix, bits })
  })

  it("prefers the longest block, and only then the one around it", async () => {
    const small = await lookup("8C1F64AFA123")
    expect(small).toMatchObject({ status: "assigned", prefix: "8C1F64AFA", bits: 36 })
    const medium = await lookup("C85CE2712345")
    expect(medium).toMatchObject({ status: "assigned", prefix: "C85CE27", bits: 28 })
  })

  it("does not name the ieee as a vendor", async () => {
    expect(await lookup("8C1F64FFFFFF")).toEqual({ status: "unassigned", prefix: "8C1F64" })
    expect(await lookup("8C1F64")).toEqual({ status: "split", prefix: "8C1F64" })
  })

  it("tells a private owner from no owner", async () => {
    expect(await lookup("ACDE48001122")).toMatchObject({ status: "private" })
    expect(await lookup("525400123456")).toEqual({ status: "none" })
  })

  it("finds the owner of a group address by its device form", async () => {
    expect(await lookup("01000CCCCCCC")).toMatchObject({ name: "Cisco Systems, Inc" })
  })

  it("names every holder of a block that was handed out twice", async () => {
    const twice = await lookup("0001C8000000")
    expect(twice?.status === "assigned" && twice.name).toMatch(/ or /)
  })

  it("asks for a file named after two digits, never for the address", async () => {
    await lookup("3CD92B112233")
    expect(fetched.mock.calls).toEqual([[`/data/oui/${REGISTRY.date}/d9.txt`]])
  })

  it("reports a file that did not arrive as not checked, and tries again", async () => {
    fetched.mockResolvedValueOnce(new Response("", { status: 503 }))
    const failed = await lookupPrefixes(["00EEAB000000"])
    expect(failed.found.has("00EEAB000000")).toBe(false)
    expect(failed.error).toBeTruthy()
    const again = await lookupPrefixes(["00EEAB000000"])
    expect(again.error).toBeNull()
    expect(again.found.get("00EEAB000000")).toMatchObject({ status: "assigned" })
  })

  it("loads one file instead of hundreds for a long list, with the same answers", async () => {
    const many = Array.from({ length: 256 }, (_, n) =>
      `00${n.toString(16).padStart(2, "0")}21000001`.toUpperCase()
    )
    const bulk = await lookupPrefixes(many)
    expect(fetched.mock.calls.map(([path]) => String(path))).toEqual([
      `/data/oui/${REGISTRY.date}/all.txt`,
    ])
    for (const hex of many.slice(0, 20)) {
      expect(bulk.found.get(hex), hex).toEqual(await lookup(hex))
    }
  })
})

describe("vendor search", () => {
  it("lists every prefix of a company", async () => {
    const matches = await searchVendors("raspberry pi")
    const prefixes = matches.flatMap((match) => match.prefixes)
    expect(prefixes).toEqual(expect.arrayContaining(["B827EB", "DCA632", "E45F01"]))
  })

  const record = (name: string, prefixes = 1) => ({
    searchable: name,
    prefixes: Array.from({ length: prefixes }, () => "000000"),
  })
  it("keeps two letters to whole words", () => {
    const records = [record("hp inc."), record("shpere systems")]
    expect(searchOwners(records, "HP").map((r) => r.searchable)).toEqual(["hp inc."])
  })
  it("ignores hyphens and puts the larger owner first", () => {
    const records = [record("tp-link systems", 2), record("tp-link corporation", 9)]
    expect(searchOwners(records, "tp link").map((r) => r.searchable)).toEqual([
      "tp-link corporation",
      "tp-link systems",
    ])
  })
  it("finds prefixes that are conventions rather than registrations", () => {
    expect(searchUses("docker").map((use) => use.prefix)).toEqual(["0242"])
    expect(searchUses("hsrp").length).toBeGreaterThan(1)
  })
})

describe("addresses with a known use", () => {
  it.each([
    ["00005E00010A", "a VRRP virtual router, ID 10"],
    ["00000C07AC0A", "an HSRP virtual router, group 10"],
    ["00000C9FF12C", "an HSRP version 2 virtual router, group 300"],
    ["0007B4000A02", "a GLBP virtual router, group 10, forwarder 2"],
    ["525400123456", "a QEMU or KVM virtual machine"],
    ["01005E0000FB", "IPv4 multicast for 224.0.0.251 (mDNS)"],
    ["333300000001", "IPv6 multicast for ff02::1 (all nodes)"],
    ["3333FF3C4D5E", "IPv6 neighbour discovery for ff02::1:ff3c:4d5e"],
    ["0180C2000000", "spanning tree"],
    ["02BF0A000001", "a Windows load-balancing cluster for 10.0.0.1"],
    ["FFFFFFFFFFFF", "the broadcast address"],
  ])("%s is %s", (hex, what) => {
    expect(knownUse(hex)?.what).toBe(what)
  })

  it("reads the ipv4 address docker hides in a container's mac", () => {
    expect(knownUse("0242AC110002")?.detail).toContain("172.17.0.2")
  })

  it("leaves an ordinary address alone", () => {
    expect(knownUse("F01898112233")).toBeNull()
  })
})

describe("what an address means", () => {
  const none: Registration = { status: "none" }
  it("does not call a software address unregistered", () => {
    expect(read("DA1122334455", none)).toMatchObject({ named: false, tags: ["Local"] })
    expect(read("DA1122334455", none).verdict).toContain("set by software")
    expect(read("AC1122334455", none).verdict).toContain("no registered block")
  })
  it("does not blame xerox for an empty address", () => {
    const xerox: Registration = {
      status: "assigned",
      name: "XEROX CORPORATION",
      country: "US",
      prefix: "000000",
      bits: 24,
    }
    expect(read("000000000000", xerox)).toMatchObject({ named: false })
    expect(read("000000AABBCC", xerox)).toMatchObject({ named: true, vendor: "XEROX CORPORATION" })
  })
})

describe("a company ID", () => {
  it("is not said of digital's old blocks, which are ordinary ones with the local bit set", () => {
    const owner = (prefix: string): Registration => ({
      status: "assigned",
      name: "Somebody",
      country: "US",
      prefix,
      bits: 24,
    })
    expect(read("AA0004001234", owner("AA0004")).detail).not.toMatch(/company ID/)
    expect(read("0A8027001234", owner("0A8027")).detail).toMatch(/company ID/)
  })
})

describe("blocks", () => {
  it("covers 16 million, 1 million and 4096 addresses", () => {
    expect(blockRange("B827EB")).toEqual({
      first: "B827EB000000",
      last: "B827EBFFFFFF",
      size: 16_777_216,
    })
    expect(blockRange("C85CE27").size).toBe(1_048_576)
    expect(blockRange("8C1F64AFA").size).toBe(4096)
  })
  it("names the block the way the ieee sells it", () => {
    expect(blockName("8C1F64AFA")).toMatch(/^MA-S/)
    expect(blockName("0050C2F58")).toMatch(/^IAB/)
    expect(blockName("AA0004")).toMatch(/^MA-L/)
  })
  it("spells countries out", () => {
    expect(countryName("DE")).toBe("Germany")
    expect(countryName("")).toBe("")
  })
})

describe("reading the field", () => {
  const hexes = (text: string) => {
    const query = readQuery(text)
    return query.kind === "addresses" ? query.entries.map(({ hex }) => hex) : query.kind
  }
  it.each([
    ["00:50:56", "005056"],
    ["0:50:56", "005056"],
    ["005056", "005056"],
    ["8C-1F-64-AF-A", "8C1F64AFA"],
    ["8c1f64afa", "8C1F64AFA"],
    ["0050.56", "005056"],
  ])("reads %s as a prefix", (text, hex) => {
    expect(readPrefix(text)).toBe(hex)
    expect(hexes(text)).toEqual([hex])
  })

  it("reads a list of addresses in any mix of formats", () => {
    expect(hexes("00:1a:2b:3c:4d:5e\n001a.2b3c.4d5f, 001A2B-3C4D60\n\n8:0:27:1a:2b:3c")).toEqual([
      "001A2B3C4D5E",
      "001A2B3C4D5F",
      "001A2B3C4D60",
      "0800271A2B3C",
    ])
  })
  it("counts the lines it did not use", () => {
    expect(readQuery("Name  MAC\nswitch 00:1a:2b:3c:4d:5e")).toMatchObject({ other: 1 })
  })
  it("reads the mac inside an ipv6 address", () => {
    expect(hexes("fe80::21a:2bff:fe3c:4d5e")).toEqual(["001A2B3C4D5E"])
  })
  it("waits while an address is being typed, and searches for words", () => {
    expect(readQuery("00:1a")).toEqual({ kind: "partial", digits: 4 })
    expect(readQuery("TP-Link")).toEqual({ kind: "vendor", name: "TP-Link" })
    expect(readQuery("3Com")).toEqual({ kind: "vendor", name: "3Com" })
    expect(readQuery("  ")).toEqual({ kind: "empty" })
    expect(readQuery("no address\nin here")).toEqual({ kind: "nothing" })
  })
})

describe("the short list that needs no download", () => {
  // names people use instead of the registered one, or a prefix nobody registered
  const NICKNAMES = new Set(["080027", "525400"])

  it("agrees with the registry on every prefix", async () => {
    const prefixes = [...COMMON_PREFIXES.keys()].filter((prefix) => !NICKNAMES.has(prefix))
    const { found } = await lookupPrefixes(prefixes)
    for (const prefix of prefixes) {
      const owner = found.get(prefix)
      const word = COMMON_PREFIXES.get(prefix)!.split(" ")[0].toLowerCase()
      expect(owner?.status === "assigned" && owner.name.toLowerCase(), prefix).toContain(word)
    }
  })
  it("ignores case, and reads the two flag bits", () => {
    expect(lookupLocal("b827eb")).toBe(lookupLocal("B827EB"))
    expect(lookupLocal("FFFFFF")).toBeNull()
    expect(macFlags("021122")).toEqual({ locallyAdministered: true, multicast: false })
    expect(macFlags("011122")).toEqual({ locallyAdministered: false, multicast: true })
  })
})
