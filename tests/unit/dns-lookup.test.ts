import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import { compareResolvers, comparisonSentence } from "@/lib/net/dns-compare"
import {
  ALL,
  aliasChain,
  digOutput,
  dnssecLabel,
  dnssecSentence,
  explainOutcome,
  lookupSentence,
  outcomeOf,
  recordGroups,
  runLookup,
  type LookupType,
} from "@/lib/net/dns-lookup"
import { parseDnsQuery, pickServer, serversFor } from "@/lib/net/dns-query"
import {
  checkDelegation,
  delegationSentence,
  readTrace,
  traceFromDesktop,
  traceSentence,
} from "@/lib/net/dns-trace"
import type { DnsRecord } from "@/lib/net/dns-wire"
import * as doh from "@/lib/net/doh"
import { NetError } from "@/lib/net/request"

// a small dns: "name type" to records, "name" to a status
interface Zone {
  records?: Record<string, string[]>
  alias?: Record<string, string>
  missing?: string[]
  soa: string
  signed?: boolean
  ds?: string[]
  keys?: string[]
  // validation fails, so only cd=1 gets an answer
  bogus?: boolean
  dead?: boolean
}

function serve(zone: Zone) {
  return vi
    .spyOn(doh, "askResolver")
    .mockImplementation(async (id, name, type, options = {}): Promise<doh.ResolverReply> => {
      const base = {
        name,
        type,
        status: "NOERROR",
        authenticated: Boolean(zone.signed) && !options.cd,
        authoritative: false,
        records: [] as DnsRecord[],
        chain: [] as DnsRecord[],
        signatures: [] as DnsRecord[],
        authority: [] as DnsRecord[],
        ede: [] as doh.ExtendedError[],
        resolver: `${id}.example`,
        ms: 12.4,
      }
      const record = (kind: string, data: string, owner = name) => ({
        name: owner,
        type: kind,
        ttl: 300,
        data,
      })
      if (zone.dead || (zone.bogus && !options.cd)) {
        return { ...base, status: "SERVFAIL", ede: zone.bogus ? [{ code: 9, text: "no SEP" }] : [] }
      }
      const soa = record(
        "SOA",
        "ns1.example.net. host.example.net. 7 7200 3600 1209600 900",
        zone.soa
      )
      if (name === zone.soa && type === "SOA") {
        return {
          ...base,
          records: [soa],
          signatures: options.dnssec
            ? [record("RRSIG", "SOA 13 2 300 20270106170000 20261224160000 1 example.com. abc")]
            : [],
        }
      }
      if (type === "DS") return { ...base, records: (zone.ds ?? []).map((d) => record("DS", d)) }
      if (type === "DNSKEY") {
        return { ...base, records: (zone.keys ?? []).map((d) => record("DNSKEY", d)) }
      }
      const target = zone.alias?.[name]
      const owner = target ?? name
      const chain = target ? [record("CNAME", `${target}.`)] : []
      if (type === "CNAME" && target) return { ...base, records: chain }
      const status = zone.missing?.includes(owner) ? "NXDOMAIN" : "NOERROR"
      const found = zone.records?.[`${owner} ${type}`] ?? []
      return {
        ...base,
        status,
        chain,
        records: found.map((data) => record(type, data, owner)),
        authority: found.length === 0 ? [soa] : [],
      }
    })
}

const cloudflare = serversFor(false)[0]
const look = (name: string, type: LookupType = ALL) =>
  runLookup(cloudflare, parseDnsQuery(name)!, type, new AbortController().signal, () => {})

beforeEach(clearCache)
afterEach(() => {
  vi.restoreAllMocks()
})

describe("reading what was pasted", () => {
  it.each([
    ["example.com", { name: "example.com" }],
    ["https://www.example.com:8443/path?q=1", { name: "www.example.com" }],
    ["evil[.]example[.]com", { name: "evil.example.com" }],
    ["someone@example.com", { name: "example.com" }],
    ["_dmarc.example.com.", { name: "_dmarc.example.com" }],
    ["com", { name: "com" }],
    ["*.example.com", { name: "*.example.com" }],
    ["8.8.8.8", { name: "8.8.8.8.in-addr.arpa", address: "8.8.8.8", type: "PTR" }],
    ["4.4.8.8.in-addr.arpa", { name: "4.4.8.8.in-addr.arpa", address: "8.8.4.4", type: "PTR" }],
    ["example.com MX", { name: "example.com", type: "MX" }],
    ["MX example.com", { name: "example.com", type: "MX" }],
    [
      "dig @1.1.1.1 example.com TXT +short",
      { name: "example.com", type: "TXT", server: "1.1.1.1" },
    ],
    ["$ dig +trace example.com", { name: "example.com" }],
    ["dig -x 1.1.1.1", { name: "1.1.1.1.in-addr.arpa", address: "1.1.1.1", type: "PTR" }],
    ["dig -t caa example.com", { name: "example.com", type: "CAA" }],
    [
      "nslookup -type=mx example.com 8.8.8.8",
      { name: "example.com", type: "MX", server: "8.8.8.8" },
    ],
    ["Resolve-DnsName -Name example.com -Type NS", { name: "example.com", type: "NS" }],
    ["dig -t MX -q example.com", { name: "example.com", type: "MX" }],
    ["dig example.com TYPE65", { name: "example.com", type: "HTTPS" }],
    ["dig -b 192.0.2.1 -p 53 example.com A", { name: "example.com", type: "A" }],
    ["mail.example.com. 1h30m IN A 192.0.2.1", { name: "mail.example.com", type: "A" }],
    ["example.com. 300 IN MX 10 mail.example.com.", { name: "example.com", type: "MX" }],
  ])("%s", (input, expected) => {
    expect(parseDnsQuery(input)).toMatchObject(expected)
  })

  it("keeps an ipv6 address in one piece", () => {
    const query = parseDnsQuery("2606:4700:4700::1111")
    expect(query?.address).toBe("2606:4700:4700::1111")
    expect(parseDnsQuery(query!.name)?.address).toBe("2606:4700:4700::1111")
  })

  it.each([
    "",
    "192.0.2.0/24",
    "hello there world",
    "not a domain",
    "example.com is a site",
    "exa mple",
    "-bad-.com",
    "300",
    "AS13335",
  ])("refuses %j", (input) => {
    expect(parseDnsQuery(input)).toBeNull()
  })

  it("does not take a type it cannot show for a server or a name", () => {
    for (const line of ["dig example.com ANY", "dig any example.com", "dig example.com DNAME"]) {
      expect(parseDnsQuery(line), line).toEqual({ name: "example.com", type: undefined })
    }
  })

  it("knows a public resolver by its host name and its other addresses", () => {
    for (const server of ["@dns.google", "@2001:4860:4860::8888", "@8.8.4.4"]) {
      expect(pickServer(server, false), server).toMatchObject({
        server: { id: "google" },
        notice: null,
      })
    }
  })

  it("maps old provider links and pasted servers to one that can answer", () => {
    expect(pickServer("google", false).server.label).toBe("Google")
    expect(pickServer("quad9", false)).toMatchObject({
      server: { id: "cloudflare" },
      notice: "Quad9 does not answer web pages, so Cloudflare is asked instead.",
    })
    expect(pickServer("quad9", true)).toMatchObject({ server: { direct: true }, notice: null })
    expect(pickServer("native", true).server.id).toBe("system")
    expect(pickServer("@10.0.0.53", true).server).toMatchObject({
      address: "10.0.0.53",
      direct: true,
    })
    expect(pickServer("@10.0.0.53", false).notice).toMatch(/^10\.0\.0\.53 does not answer/)
  })
})

describe("one lookup, read out", () => {
  it("sums up addresses, mail and dns, and finds service records and dmarc", async () => {
    serve({
      soa: "example.com",
      records: {
        "example.com A": ["192.0.2.1"],
        "example.com AAAA": ["2001:db8::1"],
        "example.com MX": ["1 aspmx.l.google.com."],
        "example.com NS": ["amy.ns.cloudflare.com."],
        "_dmarc.example.com TXT": ["v=DMARC1; p=reject"],
        "_imaps._tcp.example.com SRV": ["0 1 993 imap.example.com."],
      },
    })
    const result = await look("example.com")
    expect(lookupSentence(result)).toBe(
      "points to 192.0.2.1 and 2001:db8::1. Mail goes to Google Workspace. DNS runs on Cloudflare."
    )
    expect(result.results.map((entry) => entry.name)).toContain("_dmarc.example.com")
    expect(result.results.at(-1)?.type).toBe("SRV")
    expect(result.dnssec?.state).toBe("unsigned")
    expect(digOutput(result)).toContain("example.com.\t300\tIN\tA\t192.0.2.1")
    expect(digOutput(result)).toContain(";; SERVER: cloudflare.example, 12 msec")
  })

  it("follows an alias and finds the zone of the name, not of its target", async () => {
    serve({
      soa: "example.com",
      alias: { "www.example.com": "site.cdn.example" },
      records: { "site.cdn.example A": ["192.0.2.9"] },
    })
    const result = await look("www.example.com")
    expect(lookupSentence(result)).toBe("is an alias for site.cdn.example, at 192.0.2.9.")
    expect(aliasChain(result)).toHaveLength(1)
    expect(result.zone).toBe("example.com")
  })

  it("warns about an alias whose target is gone", async () => {
    serve({
      soa: "example.com",
      alias: { "old.example.com": "gone.azurewebsites.net" },
      missing: ["gone.azurewebsites.net"],
    })
    const result = await look("old.example.com")
    expect(outcomeOf(result)).toBe("dangling")
    expect(lookupSentence(result)).toBe(
      "is an alias for gone.azurewebsites.net, which does not exist."
    )
    expect(explainOutcome(result)).toMatch(/taken over/)
  })

  it("tells an unregistered domain from a name missing inside a live zone", async () => {
    serve({ soa: "com", missing: ["nobody-has-this.com"] })
    const free = await look("nobody-has-this.com")
    expect(lookupSentence(free)).toBe("does not exist.")
    expect(explainOutcome(free)).toMatch(
      /\.com registry has no entry for nobody-has-this\.com.*for 5 min/
    )

    clearCache()
    serve({ soa: "example.com", missing: ["typo.example.com"] })
    expect(explainOutcome(await look("typo.example.com"))).toMatch(
      /^The zone example\.com answers, but holds nothing by this name/
    )
  })

  it.each([
    ["nas.intranet", /\.intranet belong to one private network/],
    ["site.test", /^\.test is set aside for testing/],
    ["site.onion", /^\.onion is used by Tor onion services/],
    ["site.nosuchtld", /no top-level domain called nosuchtld/],
  ])("says why nothing answers for %s", async (name, message) => {
    serve({ soa: ".", missing: [name] })
    expect(explainOutcome(await look(name))).toMatch(message)
  })

  it("names the domain someone can register, not the suffix it sits under", async () => {
    serve({ soa: "jp", missing: ["www.example-shop.co.jp"] })
    expect(explainOutcome(await look("www.example-shop.co.jp"))).toMatch(
      /^The \.jp registry has no entry for example-shop\.co\.jp/
    )
  })

  it("says a name exists when only the record type is missing", async () => {
    serve({ soa: "example.com", records: { "example.com A": ["192.0.2.1"] } })
    const result = await look("example.com", "MX")
    expect(outcomeOf(result)).toBe("empty")
    expect(lookupSentence(result)).toBe("exists, but has no MX record.")
  })

  it("calls dead name servers a failure, never a missing record", async () => {
    serve({ soa: "example.com", dead: true })
    const result = await look("example.com", "A")
    expect(outcomeOf(result)).toBe("failed")
    expect(lookupSentence(result)).toBe("could not be resolved.")
    expect(explainOutcome(result)).toMatch(/may well exist/)
    expect(result.dnssec).toBeNull()
  })

  it("does not vouch for the parent zone when the domain's own servers are dead", async () => {
    const live = serve({ soa: "com", signed: true, ds: ["1 13 2 ab"] })
    const parent = live.getMockImplementation()!
    live.mockImplementation(async (id, name, type, options) => {
      const reply = await parent(id, name, type, options)
      return name === "dead.com"
        ? {
            ...reply,
            status: "SERVFAIL",
            records: [],
            authority: [],
            ede: [{ code: 22, text: "" }],
          }
        : reply
    })
    const result = await look("dead.com", "A")
    expect(outcomeOf(result)).toBe("failed")
    expect(result.zone).toBeNull()
    expect(result.dnssec).toBeNull()
    expect(explainOutcome(result)).toMatch(/none of the domain's name servers responded/)
  })

  it("does not call an address missing when the question about it failed", async () => {
    const zone = serve({ soa: "example.com", records: { "example.com NS": ["ns1.example.net."] } })
    const answer = zone.getMockImplementation()!
    zone.mockImplementation(async (id, name, type, options) => {
      if (type === "A" || type === "MX") throw new NetError("timeout", "x", "x is slow")
      return answer(id, name, type, options)
    })
    const text = lookupSentence(await look("example.com"))
    expect(text).toBe("exists, but its addresses could not be checked.")
  })

  it("keeps a resolver's block apart from a name that does not exist", async () => {
    const zone = serve({ soa: "example.com", missing: ["ads.example.com"] })
    const answer = zone.getMockImplementation()!
    zone.mockImplementation(async (id, name, type, options) => ({
      ...(await answer(id, name, type, options)),
      ede: name === "ads.example.com" ? [{ code: 17, text: "" }] : [],
    }))
    const result = await look("ads.example.com", "A")
    expect(lookupSentence(result)).toBe("is blocked by Cloudflare.")
    expect(explainOutcome(result)).toMatch(/ask another resolver/)
  })

  it("throws when nobody could be reached, so the page can say so", async () => {
    vi.spyOn(doh, "askResolver").mockRejectedValue(new NetError("timeout", "x", "x is slow"))
    await expect(look("example.com")).rejects.toMatchObject({ kind: "timeout" })
  })

  it("checks a reverse name both ways", async () => {
    serve({
      soa: "8.8.8.in-addr.arpa",
      records: { "8.8.8.8.in-addr.arpa PTR": ["dns.google."], "dns.google A": ["8.8.8.8"] },
    })
    expect(lookupSentence(await look("8.8.8.8", "PTR"))).toBe(
      "is dns.google, and that name points back to it."
    )
    clearCache()
    serve({
      soa: "8.8.8.in-addr.arpa",
      records: { "8.8.8.8.in-addr.arpa PTR": ["bank.example."] },
    })
    expect(lookupSentence(await look("8.8.8.8", "PTR"))).toMatch(/does not point back/)
    clearCache()
    const zone = serve({
      soa: "8.8.8.in-addr.arpa",
      records: { "8.8.8.8.in-addr.arpa PTR": ["dns.google."] },
    })
    const answer = zone.getMockImplementation()!
    zone.mockImplementation(async (id, name, type, options) => {
      if (name === "dns.google") throw new NetError("timeout", "x", "x is slow")
      return answer(id, name, type, options)
    })
    expect(lookupSentence(await look("8.8.8.8", "PTR"))).toBe(
      "is dns.google, but that name could not be checked."
    )
  })

  it("speaks only of the reverse names it checked", async () => {
    const names = [1, 2, 3, 4, 5, 6, 7].map((n) => `h${n}.example.`)
    serve({ soa: "8.8.8.in-addr.arpa", records: { "8.8.8.8.in-addr.arpa PTR": names } })
    expect(lookupSentence(await look("8.8.8.8", "PTR"))).toBe(
      "is h1.example and 6 more names, but none of the first 5 points back to it."
    )
  })
})

describe("grouped records", () => {
  it("puts mail policy before unknown text and ownership proofs last", async () => {
    const spf = "v=spf1 -all"
    serve({
      soa: "example.com",
      records: { "example.com TXT": ["MS=ms71454350", "hello", spf] },
    })
    const groups = recordGroups(await look("example.com", "TXT"))
    expect(groups[0].records.map((record) => record.data)).toEqual([spf, "hello", "MS=ms71454350"])
  })
})

describe("dnssec states", () => {
  const DS = ["2371 13 2 32996839a6d808afe3eb4a795a0e6a7a39a76fc52ff228b22b76f6d63826f2b9"]
  const KEYS = ["257 3 13 AQID"]
  const records = { "example.com A": ["192.0.2.1"] }

  it("validated, with the date the signatures end", async () => {
    serve({ soa: "example.com", records, signed: true, ds: DS, keys: KEYS })
    const result = await look("example.com", "A")
    expect(result.dnssec?.state).toBe("validated")
    expect(dnssecSentence(result.dnssec!, result)).toMatch(/not altered.*until 6 Jan 2027/)
  })

  it("broken: the answer only comes with checking off, and the resolver's reason is kept", async () => {
    serve({ soa: "example.com", records, signed: true, ds: DS, keys: KEYS, bogus: true })
    const result = await look("example.com", "A")
    expect(result.dnssec?.state).toBe("broken")
    expect(lookupSentence(result)).toMatch(/^fails its DNSSEC check.* It points to 192\.0\.2\.1\.$/)
    expect(dnssecSentence(result.dnssec!, result)).toMatch(
      /no key in the zone matches the parent's DS record \(no SEP\)/
    )
  })

  it("an unreachable server for a moment is not a broken signature", async () => {
    const zone = serve({ soa: "example.com", records, signed: true, ds: DS, keys: KEYS })
    const answer = zone.getMockImplementation()!
    zone.mockImplementation(async (id, name, type, options = {}) => {
      const reply = await answer(id, name, type, options)
      return type === "A" && !options.cd
        ? { ...reply, status: "SERVFAIL", records: [], ede: [{ code: 23, text: "" }] }
        : reply
    })
    const result = await look("example.com", "A")
    expect(result.dnssec?.state).toBe("validated")
    expect(lookupSentence(result)).toBe("points to 192.0.2.1.")
    // the answer itself came with checking off, so nothing vouches for it
    expect(dnssecSentence(result.dnssec!, result)).toMatch(/did not vouch for every answer/)
  })

  it("speaks only for the answers it covers", async () => {
    const dns = serve({ soa: "example.com", records, signed: true, ds: DS, keys: KEYS })
    const answer = dns.getMockImplementation()!
    dns.mockImplementation(async (id, name, type, options = {}) => {
      const reply = await answer(id, name, type, options)
      if (type === "HTTPS") return { ...reply, status: "SERVFAIL", authenticated: false }
      // the dmarc record is an alias to a mail service that is not signed
      return name === "_dmarc.example.com"
        ? { ...reply, authenticated: false, records: [{ name, type, ttl: 60, data: "v=DMARC1" }] }
        : reply
    })
    const silent = await look("example.com", "HTTPS")
    expect(lookupSentence(silent)).toBe("could not be checked for HTTPS records.")
    expect(dnssecSentence(silent.dnssec!, silent)).toMatch(
      /^Cloudflare .* down to example\.com\. The/
    )
    const all = await look("example.com")
    expect(dnssecSentence(all.dnssec!, all)).toMatch(/Not covered: TXT of _dmarc\.example\.com\./)
  })

  it("does not say where on an alias's way the signatures stop", async () => {
    const alias = { "www.example.com": "site.cdn.example" }
    const dns = serve({ soa: "example.com", signed: true, ds: DS, keys: KEYS, alias })
    const answer = dns.getMockImplementation()!
    const unsigned = (status: string) =>
      dns.mockImplementation(async (id, name, type, options = {}) => {
        const reply = await answer(id, name, type, options)
        const followed = type === "A" && reply.chain.length > 0
        return followed ? { ...reply, status, authenticated: false } : reply
      })
    unsigned("NOERROR")
    const result = await look("www.example.com", "A")
    expect(dnssecSentence(result.dnssec!, result)).toMatch(
      /leads to site\.cdn\.example, and not every zone on the way there is signed/
    )
    clearCache()
    unsigned("SERVFAIL")
    expect((await look("www.example.com", "A")).dnssec?.leaves).toBeNull()
  })

  it("an alias into a zone whose check fails is that zone's fault, not this one's", async () => {
    const own = serve({
      soa: "example.com",
      signed: true,
      ds: DS,
      keys: KEYS,
      alias: { "www.example.com": "site.cdn.example" },
      records: { "site.cdn.example A": ["192.0.2.9"] },
    })
    const answer = own.getMockImplementation()!
    own.mockImplementation(async (id, name, type, options = {}) => {
      const reply = await answer(id, name, type, options)
      const elsewhere = name.endsWith("cdn.example") || (name === "www.example.com" && type === "A")
      if (elsewhere && !options.cd) {
        return {
          ...reply,
          status: "SERVFAIL",
          records: [],
          chain: [],
          ede: [{ code: 9, text: "" }],
        }
      }
      return name.endsWith("cdn.example") && reply.records.length === 0
        ? { ...reply, authority: reply.authority.map((soa) => ({ ...soa, name: "cdn.example" })) }
        : reply
    })
    const result = await look("www.example.com", "A")
    expect(result.dnssec).toMatchObject({
      zone: "example.com",
      state: "validated",
      behindAlias: { target: "site.cdn.example" },
    })
    expect(dnssecLabel(result.dnssec!)).toBe("Broken behind the alias")
    expect(lookupSentence(result)).toMatch(/^leads to site\.cdn\.example, which fails its DNSSEC/)
    const text = dnssecSentence(result.dnssec!, result)
    expect(text).toMatch(/Only the owner of that zone can fix it, not the owner of example\.com/)
    // a zone below example.com gets its ds record from example.com
    const behindAlias = { target: "site.sub.example.com", reasons: [] }
    const near = dnssecSentence({ ...result.dnssec!, behindAlias }, result)
    expect(near).toMatch(/or in the DS record for it in the zone above/)
    expect(near).not.toMatch(/owner/)
  })

  it("keys without a ds at the parent are signed but not linked", async () => {
    serve({ soa: "example.com", records, keys: KEYS })
    expect((await look("example.com", "A")).dnssec?.state).toBe("unlinked")
  })

  it("a ds without the resolver's word is not called valid", async () => {
    serve({ soa: "example.com", records, ds: DS, keys: KEYS })
    expect((await look("example.com", "A")).dnssec?.state).toBe("unconfirmed")
  })
})

describe("comparing resolvers", () => {
  it("groups equal answers and keeps failures out of the count", async () => {
    vi.spyOn(doh, "askResolver").mockImplementation(async (id, name, type) => {
      if (id === "iij") throw new NetError("unreachable", "public.dns.iij.jp", "down")
      const data = id === "google" ? "192.0.2.2" : "192.0.2.1"
      return {
        name,
        type,
        status: "NOERROR",
        authenticated: false,
        authoritative: false,
        records: [{ name, type, ttl: 60, data }],
        chain: [],
        authority: [],
        signatures: [],
        ede: [],
        resolver: id,
        ms: 1,
      }
    })
    const rows = await compareResolvers("example.com", ["A"], new AbortController().signal)
    expect(rows[0].groups.map((group) => group.from.length)).toEqual([4, 1])
    expect(rows[0].failed.map((entry) => entry.label)).toEqual(["IIJ Japan"])
    const verdict = comparisonSentence(rows)
    expect(verdict.text).toBe("Resolvers disagree on A.")
    expect(verdict.note).toMatch(/no fault.*IIJ Japan gave no answer for A/)
    // a type nobody answered for is not something they agree on
    const silent = { type: "MX", groups: [], failed: [{ label: "Google", reason: "down" }] }
    const agreed = { ...rows[0], groups: rows[0].groups.slice(0, 1), failed: [] }
    expect(comparisonSentence([agreed, silent])).toEqual({
      text: "All 4 resolvers that answered agree on A.",
      note: "Google gave no answer for MX.",
    })
  })
})

it("does not put a missing record down to a large site's many addresses", () => {
  const group = (values: string[], ...from: string[]) => ({ values, from })
  const row = {
    type: "A",
    groups: [group(["192.0.2.1"], "Cloudflare", "Google"), group([], "Quad9")],
    failed: [],
  } as unknown as Parameters<typeof comparisonSentence>[0][number]
  const { note } = comparisonSentence([row])
  expect(note).toMatch(/^Some have no record at all/)
  expect(note).not.toMatch(/no fault/)
})

describe("the walk from the root", () => {
  const ns = (owner: string, ...servers: string[]): DnsRecord[] =>
    servers.map((data) => ({ name: owner, type: "NS", ttl: 172800, data }))
  const hop = (server: string, records: DnsRecord[], status = "NOERROR") => ({
    server,
    status,
    ms: 5,
    records,
  })
  const ROOT = hop("127.0.0.53", ns(".", "a.root-servers.net."))
  const TLD = hop("a.root-servers.net", [
    ...ns("com", "a.gtld-servers.net."),
    { name: "com", type: "DS", ttl: 1, data: "1 13 2 ab" },
  ])
  const PARENT = hop(
    "a.gtld-servers.net",
    ns("example.com", "ns2.example.net.", "ns1.example.net.")
  )
  const LAST = hop("ns1.example.net", [
    { name: "example.com", type: "A", ttl: 60, data: "192.0.2.1" },
    ...ns("example.com", "ns1.example.net."),
  ])

  it("reads each referral and the answer, without the local resolver's hint", () => {
    const steps = readTrace([ROOT, TLD, PARENT, LAST], "example.com", "A")
    expect(steps.map((step) => [step.zone, step.kind])).toEqual([
      [".", "referral"],
      ["com", "referral"],
      ["example.com", "answer"],
    ])
    expect(steps[0].signed).toBe(true)
    const trace = { name: "example.com", type: "A", steps, from: "x", raw: "" }
    expect(traceSentence(trace)).toBe(
      "The delegation works: the root leads to com, then example.com."
    )
  })

  it("says where a dead delegation stops", () => {
    const steps = readTrace([ROOT, TLD, PARENT], "example.com", "A")
    expect(traceSentence({ name: "example.com", type: "A", steps, from: "x", raw: "" })).toMatch(
      /stops after com: it names 2 servers for example\.com/
    )
  })

  it.each([
    ["REFUSED", /does not hold example\.com, or only that it will not answer this record type/],
    ["SERVFAIL", /may answer for other record types/],
    ["NOTIMP", /may answer for other record types/],
  ])("does not read %s as an answer about the name or the zone", (status, meaning) => {
    const steps = readTrace(
      [ROOT, TLD, PARENT, hop("ns1.example.net", [], status)],
      "example.com",
      "A"
    )
    const text = traceSentence({ name: "example.com", type: "A", steps, from: "x", raw: "" })
    expect(text).toContain(`ns1.example.net answers ${status}, so nothing is known`)
    expect(text).toMatch(meaning)
    expect(text).not.toMatch(/has no A record|delegation works|does not answer for/)
  })

  it("does not follow a server that points back up the tree", () => {
    const up = hop("ns1.example.net", ns(".", "a.root-servers.net.", "b.root-servers.net."))
    const steps = readTrace([ROOT, TLD, PARENT, up], "example.com", "A")
    expect(steps.at(-1)).toMatchObject({ zone: "example.com", kind: "lame" })
    expect(traceSentence({ name: "example.com", type: "A", steps, from: "x", raw: "" })).toMatch(
      /^The walk stops at example\.com: ns1\.example\.net only points back .* does not answer for it\.$/
    )
  })

  it("keeps the desktop walk up to a server that never answers", async () => {
    const step = (server: string, zone: string, to: string) => ({
      server,
      status: "NOERROR",
      ms: 5,
      authoritative: false,
      answers: [],
      authority: ns(zone, to),
    })
    vi.stubGlobal("window", {
      netdash: {
        run: (_op: string, _args: unknown, onEvent: (event: unknown) => void) => {
          onEvent(step("a.root-servers.net", "com", "a.gtld-servers.net."))
          onEvent(step("a.gtld-servers.net", "example.com", "ns1.example.net."))
          const error = { code: "timeout", message: "192.0.2.53 did not answer." }
          return { cancel: () => {}, done: Promise.resolve({ ok: false, error }) }
        },
      },
    })
    const trace = await traceFromDesktop({ name: "example.com" }, "A", new AbortController().signal)
    vi.unstubAllGlobals()
    expect(traceSentence(trace)).toBe(
      "The walk stops after com: it names ns1.example.net for example.com, which gave no answer."
    )
  })

  it("does not read the parent's referral as the zone's answer to an ns question", () => {
    const walk = (steps: ReturnType<typeof readTrace>) =>
      traceSentence({ name: "example.com", type: "NS", steps, from: "x", raw: "" })
    expect(walk(readTrace([ROOT, TLD, PARENT], "example.com", "NS"))).toMatch(/stops after com/)
    // one server can hold both zones and then answers for the child at once
    const both = { ...PARENT, authoritative: true }
    expect(walk(readTrace([ROOT, TLD, both], "example.com", "NS"))).toMatch(/delegation works/)
  })

  it("spots name servers the parent and the zone do not both list", () => {
    const steps = readTrace([ROOT, TLD, PARENT, LAST], "example.com", "A")
    const check = checkDelegation(steps, {
      zone: "example.com",
      servers: ["ns1.example.net", "ns3.example.net"],
    })!
    expect(check).toMatchObject({ onlyParent: ["ns2.example.net"], onlyZone: ["ns3.example.net"] })
    expect(delegationSentence(check)).toMatch(/registrar/)
  })
})
