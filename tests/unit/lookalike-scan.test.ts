import { beforeEach, describe, expect, it, vi } from "vitest"
import { csvRows } from "@/components/tools/lookalike-domains"
import {
  delegation,
  readMail,
  scanLookalikes,
  type ScanReport,
} from "@/components/tools/lookalike-domains/scan"
import { readDomain } from "@/lib/lookalike"
import type { DnsAnswerSet, DnsRecord } from "@/lib/net/doh"

const zone = vi.hoisted(() => ({ records: {} as Record<string, string[] | "SERVFAIL" | "DOWN"> }))

vi.mock("@/lib/net/doh", () => ({
  resolveDns: async (name: string, type: string): Promise<DnsAnswerSet> => {
    const entry = zone.records[`${type} ${name}`] ?? zone.records["*"] ?? []
    if (entry === "DOWN") throw new Error("down")
    const failed = entry === "SERVFAIL"
    const records: DnsRecord[] = failed ? [] : entry.map((data) => ({ name, type, ttl: 60, data }))
    return {
      name,
      type,
      status: failed ? "SERVFAIL" : records.length > 0 ? "NOERROR" : "NXDOMAIN",
      authenticated: false,
      records,
      chain: [],
      authority: [],
      resolver: "test",
    }
  },
}))

async function scan(host: string) {
  const reading = readDomain(host)
  if (!reading.ok) throw new Error(reading.error)
  const seen: ScanReport[] = []
  const report = await scanLookalikes(
    { signal: new AbortController().signal, update: (partial) => seen.push(partial) },
    reading.parts
  )
  return { report, seen }
}

beforeEach(() => {
  zone.records = {
    "NS example.com": ["ns1.example.com."],
    "A example.com": ["192.0.2.1"],
    "MX example.com": ["10 mx.example.com."],
  }
})

describe("scanLookalikes", () => {
  it("sorts names into registered, absent, unused and unclear", async () => {
    Object.assign(zone.records, {
      "NS examp1e.com": ["ns1.sedoparking.com."],
      "A examp1e.com": ["198.51.100.7"],
      "MX examp1e.com": ["0 ."],
      "NS example.net": ["ns1.example.com."],
      "MX example.net": ["10 mx.other.net."],
      "NS exmple.com": "SERVFAIL",
      "NS ample.com": ["ns1.other.net."],
      "NS mple.com": ["ns1.other.net."],
      "A exa.mple.com": ["198.51.100.8"],
    })
    const { report } = await scan("example.com")
    expect(report.known).toBe("yes")
    expect(report.checked).toBe(report.total)
    expect(report.registered.map((item) => item.domain)).toEqual([
      "examp1e.com",
      "exa.mple.com",
      "example.net",
    ])
    expect(report.registered[0]).toMatchObject({
      parked: "Sedo",
      mail: [],
      refusesMail: true,
      relation: null,
      addresses: ["198.51.100.7"],
    })
    expect(report.registered[2].relation?.sameOwner).toBe(true)
    expect(report.unclear.map((item) => item.domain)).toEqual(["exmple.com"])
    expect(report.unused.map((item) => item.domain)).toEqual(["ex.ample.com"])
    const { absent, registered, unused, unclear } = report
    expect(absent.length + registered.length + unused.length + unclear.length).toBe(report.total)
    expect(csvRows(report)).toHaveLength(report.total)
    expect(csvRows(report)[0].slice(0, 3)).toEqual(["examp1e.com", "examp1e.com", "examp1e[.]com"])
  })

  it("does not compare owners when the real domain is not in dns", async () => {
    zone.records = { "NS example.net": ["ns1.example.com."] }
    const { report } = await scan("example.com")
    expect(report.known).toBe("no")
    expect(report.registered[0].relation).toBeNull()
  })

  it.each(["NS", "MX"])("compares no owners when the real %s records fail", async (type) => {
    Object.assign(zone.records, {
      [`${type} example.com`]: "SERVFAIL",
      "NS example.net": ["ns1.example.com."],
    })
    const { report } = await scan("example.com")
    expect(report.known).toBe("unclear")
    expect(report.registered.map(({ domain, relation }) => [domain, relation])).toEqual([
      ["example.net", null],
    ])
  })

  it("fails instead of reporting every name as free when dns is unreachable", async () => {
    zone.records = { "*": "DOWN", "NS example.com": ["ns1.example.com."] }
    await expect(scan("example.com")).rejects.toThrow("down")
  })
})

it("stops asking when lookups fail part way, and keeps what it has", async () => {
  Object.assign(zone.records, { "*": "DOWN", "NS examp1e.com": ["ns1.other.net."] })
  const { report } = await scan("example.com")
  expect(report.registered.map((item) => item.domain)).toEqual(["examp1e.com"])
  expect(report.registered[0].partial).toBe(true)
  expect(report.unclear).toHaveLength(report.total - 1)
  expect(report.trouble?.detail).toBe("down")
  const row = csvRows(report).find(([domain]) => domain === "examp1e.com")
  expect(row?.filter((cell) => cell === "could not check")).toHaveLength(2)
})

describe("delegation", () => {
  const answer = (status: string, extra: Partial<DnsAnswerSet> = {}): DnsAnswerSet => ({
    name: "examp1e.com.au",
    type: "NS",
    status,
    authenticated: false,
    records: [],
    chain: [],
    authority: [],
    resolver: "test",
    ...extra,
  })
  const soa = (name: string) => [{ name, type: "SOA", ttl: 60, data: "" }]
  const of = (reply: DnsAnswerSet) => delegation("examp1e.com.au", reply)

  it("calls a name free only when the ending says so", () => {
    expect(of(answer("NXDOMAIN"))).toBe("no")
    expect(of(answer("NOERROR", { authority: soa("com.au") }))).toBe("no")
    // what google answers for a registered name whose servers are broken
    expect(of(answer("NOERROR"))).toBe("unclear")
    expect(of(answer("SERVFAIL"))).toBe("unclear")
  })

  it("takes a broken delegation as proof that there is one", () => {
    const ede = (text: string) => of(answer("SERVFAIL", { ede: [{ code: 22, text }] }))
    expect(ede("No Reachable Authority at delegation examp1e.com.au.")).toBe("yes")
    expect(ede("No DNSKEY matches DS RRs of examp1e.com.au")).toBe("yes")
    expect(ede("At delegation com.au for examp1e.com.au/ns")).toBe("unclear")
    expect(of(answer("NOERROR", { authority: soa("examp1e.com.au") }))).toBe("yes")
  })
})

it("does not take a mail record that leads nowhere for a mail server", () => {
  const mx = (...data: string[]) =>
    readMail({
      records: data.map((text) => ({ name: "x", type: "MX", ttl: 60, data: text })),
    } as unknown as DnsAnswerSet)
  expect(mx("0 .")).toEqual({ mail: [], refusesMail: true })
  expect(mx("0 localhost.")).toEqual({ mail: [], refusesMail: true })
  expect(mx("300 ~.")).toEqual({ mail: [], refusesMail: false })
  expect(mx("10 MX.example.com.", "20 mx.example.com.")).toEqual({
    mail: ["mx.example.com"],
    refusesMail: false,
  })
})
