import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import { describeBulk, describeRegistration } from "@/lib/net/rdap/describe"
import { lookupNetwork, unregisteredReason, type NetworkTarget } from "@/lib/net/rdap/network"
import { parseDomainList, parseWhoisQuery } from "@/lib/net/rdap/query"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import {
  addRegistrarRecord,
  lookupRegistration,
  lookupRegistrations,
  registrationFromWhois,
  type BulkRow,
  type Registration,
} from "@/lib/net/rdap/registration"
import { backendOf, bundledRoutes, rdapRoute } from "@/lib/net/rdap/route"
import { NetError } from "@/lib/net/request"
import {
  abuseEmails,
  distinctContacts,
  explainStatus,
  findHolder,
  flattenEntities,
  normalizeStatus,
  parseJCard,
  redactedFieldNames,
  selfLink,
  withheldFields,
  type ParsedContact,
  type RDAPEntity,
} from "@/lib/rdap"

const NOW = Date.parse("2026-12-24T12:00:00Z")

type Reply = { status?: number; body?: unknown; text?: string } | "blocked"

// answers by url prefix; anything not listed fails the way a missing cors header does
function stubNetwork(replies: Record<string, Reply>) {
  const spy = vi.fn(async (input: string, _init?: RequestInit) => {
    const key = Object.keys(replies).find((prefix) => input.startsWith(prefix))
    const reply = key === undefined ? "blocked" : replies[key]
    if (reply === "blocked") throw new TypeError("Failed to fetch")
    const { status = 200, body, text } = reply
    return new Response(text ?? JSON.stringify(body ?? null), { status })
  })
  vi.stubGlobal("fetch", spy)
  return { urls: () => spy.mock.calls.map(([url]) => url), spy }
}

const CLOUDFLARE = "https://cloudflare-dns.com/dns-query"

const inDns = (name: string) => ({
  body: { Status: 0, Answer: [{ name, type: 2, TTL: 60, data: "ns1.example.net." }] },
})
const notInDns = (zone: string) => ({
  body: { Status: 3, Authority: [{ name: zone, type: 6, TTL: 60, data: "" }] },
})

const RECORD = {
  objectClassName: "domain",
  ldhName: "EXAMPLE.COM",
  status: ["client transfer prohibited"],
  events: [
    { eventAction: "registration", eventDate: "1995-08-14T04:00:00Z" },
    { eventAction: "expiration", eventDate: "2027-08-13T04:00:00Z" },
    { eventAction: "last changed", eventDate: "2026-08-14T07:01:43Z" },
  ],
  nameservers: [{ ldhName: "A.IANA-SERVERS.NET" }, { ldhName: "b.iana-servers.net." }],
  secureDNS: { delegationSigned: true },
  entities: [
    {
      roles: ["registrar"],
      publicIds: [{ type: "IANA Registrar ID", identifier: "376" }],
      vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]],
      entities: [
        {
          roles: ["abuse"],
          vcardArray: ["vcard", [["email", {}, "text", "abuse@registrar.example"]]],
        },
      ],
    },
  ],
  links: [
    { rel: "self", href: "https://rdap.verisign.com/com/v1/domain/EXAMPLE.COM" },
    { rel: "related", href: "https://rdap.registrar.example/domain/EXAMPLE.COM" },
  ],
}

beforeEach(() => clearCache())
afterEach(() => vi.unstubAllGlobals())

describe("parseWhoisQuery", () => {
  it("reads each shape people paste", () => {
    expect(parseWhoisQuery("https://Example.com:8443/path?q=1")).toMatchObject({
      kind: "domain",
      host: "example.com",
    })
    expect(parseWhoisQuery("AS15169")).toEqual({ kind: "asn", asn: 15169 })
    // a bare number has always meant an as number in this tool
    expect(parseWhoisQuery("15169")).toEqual({ kind: "asn", asn: 15169 })
    expect(parseWhoisQuery("192.0.2.1")).toMatchObject({ kind: "ip", version: 4 })
    expect(parseWhoisQuery("8.8.8.8/24")).toMatchObject({ kind: "prefix", prefix: "8.8.8.0/24" })
    expect(parseWhoisQuery("2001:db8::1")).toMatchObject({ kind: "ip", version: 6 })
    expect(parseWhoisQuery("not a domain")).toBeNull()
  })
})

describe("registrableDomain", () => {
  it.each([
    ["www.example.com", "example.com"],
    ["a.b.example.co.uk", "example.co.uk"],
    ["example.com.au", "example.com.au"],
    ["shop.example.de", "example.de"],
    ["foo.github.io", "github.io"],
    ["co.com", "co.com"],
    ["x.or.jp", "x.or.jp"],
    // gov.si and mil.ee are plain names, gc.ca and asso.fr are not
    ["www.gov.si", "gov.si"],
    ["www.mil.ee", "mil.ee"],
    ["www.canada.gc.ca", "canada.gc.ca"],
    ["www.example.asso.fr", "example.asso.fr"],
    ["www.example.k12.ca.us", "example.k12.ca.us"],
    ["www.city.shibuya.tokyo.jp", "city.shibuya.tokyo.jp"],
    // a wildcard rule and its exception
    ["www.school.county.sch.uk", "school.county.sch.uk"],
    ["www.city.kobe.jp", "city.kobe.jp"],
  ])("%s is registered as %s", (host, expected) => {
    expect(registrableDomain(host)).toBe(expected)
  })
})

describe("parseDomainList", () => {
  it("takes any separator, folds hosts of one domain together and names what it left out", () => {
    const list = parseDomainList("example.com, https://www.example.com/x\n8.8.8.8;example.org", 1)
    expect(list).toEqual({ domains: ["example.com"], skipped: ["8.8.8.8"], over: 1 })
  })
})

describe("status codes (rfc 8056)", () => {
  it("does not read 'inactive' as active", () => {
    expect(explainStatus("active").tone).toBe("ok")
    expect(explainStatus("inactive").tone).toBe("problem")
  })

  it("treats holds and deletion as problems", () => {
    for (const code of ["client hold", "server hold", "pending delete", "redemption period"]) {
      expect(explainStatus(code).tone, code).toBe("problem")
    }
  })

  it("calls a transfer lock a lock, and says who set it", () => {
    expect(explainStatus("client transfer prohibited")).toMatchObject({ tone: "lock" })
    expect(explainStatus("client transfer prohibited").meaning).toMatch(/registrar/)
    expect(explainStatus("server delete prohibited").meaning).toMatch(/registry/)
  })

  it("accepts the epp camelCase spelling some servers still send", () => {
    expect(normalizeStatus("clientTransferProhibited")).toBe("client transfer prohibited")
    expect(explainStatus("clientHold").tone).toBe("problem")
  })

  it("leaves an unknown status neutral rather than guessing", () => {
    expect(explainStatus("something new").tone).toBe("neutral")
  })
})

describe("parseJCard (rfc 7095)", () => {
  const entity: RDAPEntity = {
    handle: "REG-1",
    roles: ["registrar"],
    vcardArray: [
      "vcard",
      [
        ["version", {}, "text", "4.0"],
        ["fn", {}, "text", "Example Registrar"],
        ["org", {}, "text", "Example Inc"],
        ["email", {}, "text", "abuse@example.com"],
        ["email", {}, "text", "support@example.com"],
        ["tel", { type: "voice" }, "uri", "tel:+1.5551234"],
        ["tel", { type: "fax" }, "uri", "tel:+1.5555678"],
        ["adr", {}, "text", ["", "", ["1 Example St", "Suite 2"], "Springfield", "IL", "", "US"]],
      ],
    ],
  }

  it("keeps every email and phone instead of letting the last one win", () => {
    const contact = parseJCard(entity)
    expect(contact.emails).toEqual(["abuse@example.com", "support@example.com"])
    expect(contact.phones).toEqual(["+1.5551234", "+1.5555678"])
  })

  it("joins the adr components in order, street lines included (rfc 6350 6.3.1)", () => {
    expect(parseJCard(entity).address).toBe("1 Example St, Suite 2, Springfield, IL, US")
  })

  it("reads the address from the label when arin leaves the components empty", () => {
    const contact = parseJCard({
      vcardArray: [
        "vcard",
        [["adr", { label: "1 Example St\nReston\nUS" }, "text", ["", "", "", "", "", "", ""]]],
      ],
    })
    expect(contact.address).toBe("1 Example St, Reston, US")
  })

  it("does not pass a redaction placeholder off as a name", () => {
    const contact = parseJCard({
      roles: ["registrant"],
      vcardArray: [
        "vcard",
        [
          ["fn", {}, "text", "REDACTED REGISTRANT"],
          ["org", {}, "text", "DATA REDACTED"],
          ["adr", {}, "text", ["", "", "DATA REDACTED", "", "CA", "", "US"]],
        ],
      ],
    })
    expect(contact).toMatchObject({ withheld: true, address: "CA, US" })
    expect(contact.name).toBeUndefined()
    expect(contact.organization).toBeUndefined()
    expect(withheldFields({}, [contact])).toEqual(["Registrant contact details"])
  })

  it("survives an entity with no vcard at all", () => {
    expect(parseJCard({ handle: "X" })).toMatchObject({
      handle: "X",
      emails: [],
      phones: [],
      roles: [],
    })
  })
})

describe("flattenEntities (rfc 9083 5.1)", () => {
  it("finds an abuse contact nested inside the registrar", () => {
    const contacts = flattenEntities(RECORD.entities as RDAPEntity[])
    expect(contacts.map((contact) => contact.depth)).toEqual([0, 1])
    expect(abuseEmails(contacts)).toEqual(["abuse@registrar.example"])
  })

  it("stops recursing on a self-referential response instead of hanging", () => {
    const loop: RDAPEntity = { handle: "A" }
    loop.entities = [loop]
    expect(flattenEntities([loop]).length).toBeLessThanOrEqual(6)
  })

  it("prefers an organisation over ripe's maintainer object as the holder", () => {
    const contacts = flattenEntities([
      {
        roles: ["registrant"],
        vcardArray: ["vcard", [["fn", {}, "text", "EXAMPLE-MNT"]]],
      },
      {
        roles: ["registrant"],
        vcardArray: [
          "vcard",
          [
            ["fn", {}, "text", "Example BV"],
            ["kind", {}, "text", "org"],
          ],
        ],
      },
    ])
    expect(findHolder(contacts)?.name).toBe("Example BV")
  })
})

describe("distinctContacts", () => {
  const contact = (over: Partial<ParsedContact>): ParsedContact => ({
    emails: [],
    phones: [],
    roles: [],
    withheld: false,
    depth: 0,
    ...over,
  })

  it("joins what the registry and the registrar each know about one party", () => {
    expect(
      distinctContacts([
        contact({ roles: ["abuse"], emails: ["abuse@example.com"], phones: ["+1.555"], depth: 1 }),
        contact({ roles: ["abuse"], name: "Example Registrar", phones: ["+1.555"], depth: 1 }),
      ])
    ).toMatchObject([{ name: "Example Registrar", emails: ["abuse@example.com"] }])
  })

  it("keeps two parties apart that only share a switchboard", () => {
    const shared = { phones: ["+1.555"] }
    expect(
      distinctContacts([
        contact({ ...shared, roles: ["abuse"], emails: ["abuse@example.com"] }),
        contact({ ...shared, roles: ["technical"], emails: ["noc@example.com"] }),
      ])
    ).toHaveLength(2)
  })

  it("leaves out people it gives no way to reach, but never the holder", () => {
    expect(
      distinctContacts([
        contact({ roles: ["technical"], name: "Someone", kind: "individual", depth: 1 }),
        contact({ roles: ["registrant"], name: "Example BV", kind: "org" }),
      ]).map((party) => party.name)
    ).toEqual(["Example BV"])
  })
})

describe("response provenance", () => {
  it("surfaces the server that actually answered", () => {
    expect(selfLink(RECORD.links)).toBe("https://rdap.verisign.com/com/v1/domain/EXAMPLE.COM")
    expect(selfLink(undefined)).toBeUndefined()
  })

  it("lists the fields a registry says it withheld (rfc 9537)", () => {
    expect(
      redactedFieldNames({
        redacted: [{ name: { description: "Registrant Name" } }, { name: { type: "tech email" } }],
      })
    ).toEqual(["Registrant Name", "tech email"])
  })
})

describe("the bundled registry map", () => {
  it("covers the tlds people look up, over https, and says how old it is", async () => {
    const { published, table } = await bundledRoutes()
    expect(published).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(table.size).toBeGreaterThan(1100)
    for (const base of table.values()) expect(base).toMatch(/^https:\/\/\S+\/$/)
    expect(table.get("com")).toBe("https://rdap.verisign.com/com/v1/")
    expect(table.get("uk")).toBe("https://rdap.nominet.uk/uk/")
    expect(table.get("gd")).toBe("https://rdap.centralnic.com/gd/")
  })

  it("adds the registries iana does not list, and has none for .de", async () => {
    expect(await rdapRoute("io")).toMatchObject({
      base: "https://rdap.identitydigital.services/rdap/",
      listed: false,
    })
    expect(await rdapRoute("ch")).toMatchObject({ base: "https://rdap.nic.ch/" })
    expect(await rdapRoute("de")).toBeNull()
  })

  it("puts every rdap.nic name in one queue, since one operator runs most of them", () => {
    const route = (base: string) => ({ base, listed: true })
    expect(backendOf(route("https://rdap.nic.us/"))).toBe(backendOf(route("https://rdap.nic.tv/")))
    expect(backendOf(null)).toBe("relay")
  })
})

describe("lookupRegistration", () => {
  it("asks the registry itself, for the registered name, with nothing but an accept header", async () => {
    const { urls, spy } = stubNetwork({ "https://rdap.verisign.com/": { body: RECORD } })
    const record = await lookupRegistration("www.example.com")
    expect(urls()).toEqual(["https://rdap.verisign.com/com/v1/domain/example.com"])
    expect(spy.mock.calls[0][1]?.headers).toEqual({ Accept: "application/rdap+json" })
    expect(record).toMatchObject({
      state: "registered",
      via: "registry",
      registrar: { name: "Example Registrar", ianaId: "376" },
      abuse: ["abuse@registrar.example"],
      nameservers: ["a.iana-servers.net", "b.iana-servers.net"],
      signed: true,
      expires: "2027-08-13T04:00:00Z",
    })
  })

  it("takes a 404 from the registry as not registered once dns agrees", async () => {
    stubNetwork({
      "https://rdap.verisign.com/": { status: 404, body: { errorCode: 404 } },
      [CLOUDFLARE]: notInDns("com."),
    })
    const record = await lookupRegistration("nope-example.com")
    expect(record).toMatchObject({ state: "not-registered", via: "registry" })
    expect(describeRegistration(record, NOW).text).toMatch(/^is not registered/)
  })

  it("never says registered or free when a name is only known from dns", async () => {
    stubNetwork({
      "https://rdap.verisign.com/": { status: 404, body: null },
      [CLOUDFLARE]: inDns("odd-example.com."),
    })
    const record = await lookupRegistration("odd-example.com")
    expect(record).toMatchObject({ state: "delegated", nameservers: ["ns1.example.net"] })
    const { text } = describeRegistration(record, NOW)
    expect(text).toMatch(/delegated/)
    expect(text).not.toMatch(/is registered|is not registered/)
  })

  it("falls through who-dat and raw whois to dns, naming each source that failed", async () => {
    const { urls } = stubNetwork({ [CLOUDFLARE]: inDns("example.de.") })
    const record = await lookupRegistration("example.de")
    expect(urls().filter((url) => !url.startsWith("https://cloudflare"))).toEqual([
      "https://who-dat.as93.net/example.de",
      "https://da.gd/w/example.de",
    ])
    expect(record.state).toBe("delegated")
    expect(record.attempts.map((attempt) => attempt.host)).toEqual(["who-dat.as93.net", "da.gd"])
  })

  it("asks again after a run nobody answered, instead of remembering the failure", async () => {
    stubNetwork({})
    expect((await lookupRegistration("example.de")).state).toBe("unknown")
    stubNetwork({ [CLOUDFLARE]: inDns("example.de.") })
    expect((await lookupRegistration("example.de")).state).toBe("delegated")
  })

  it("does not say a name is missing from dns when dns never answered", async () => {
    stubNetwork({ "https://rdap.verisign.com/": { status: 404, body: null } })
    const { text } = describeRegistration(await lookupRegistration("nope-example.com"), NOW)
    expect(text).toMatch(/^is not registered.*DNS could not be asked/)
    stubNetwork({
      "https://rdap.verisign.com/": { status: 404, body: null },
      [CLOUDFLARE]: notInDns("com."),
    })
    const again = await lookupRegistration("nope-example.com")
    expect(describeRegistration(again, NOW).text).toMatch(/not in DNS either/)
  })

  it("drops a relay's date that is not one, instead of failing on it", async () => {
    stubNetwork({
      "https://who-dat.as93.net/": {
        body: {
          isRegistered: true,
          registrar: { name: "Example" },
          status: [],
          nameservers: [],
          dnssec: { signed: null },
          dates: { created: "before Aug-1996", updated: null, expires: "2027-05-31T00:00:00Z" },
        },
      },
    })
    const record = await lookupRegistration("example.de")
    expect(record).toMatchObject({ state: "registered", expires: "2027-05-31T00:00:00Z" })
    expect(record.created).toBeUndefined()
  })

  it("answers for special-use names without asking anyone", async () => {
    const { urls } = stubNetwork({})
    expect((await lookupRegistration("printer.local")).state).toBe("reserved")
    expect(urls()).toEqual([])
  })

  it("spots a top-level domain that does not exist", async () => {
    stubNetwork({
      "https://data.iana.org/": { body: { services: [] } },
      [CLOUDFLARE]: notInDns("."),
    })
    const record = await lookupRegistration("example.nosuchtld")
    expect(describeRegistration(record, NOW).text).toContain("no .nosuchtld top-level domain")
  })

  it("adds the holder and withheld fields the registrar publishes", async () => {
    stubNetwork({
      "https://rdap.verisign.com/": { body: RECORD },
      "https://rdap.registrar.example/": {
        body: {
          entities: [
            {
              roles: ["registrant"],
              vcardArray: ["vcard", [["org", {}, "text", "Example Holdings"]]],
            },
          ],
          redacted: [{ name: { type: "Registrant Email" } }],
        },
      },
    })
    const record = await addRegistrarRecord(await lookupRegistration("example.com"))
    expect(record.holder?.organization).toBe("Example Holdings")
    expect(record.withheld).toEqual(["Registrant Email"])
    expect(record.raw).toHaveLength(2)
  })

  it("keeps the registry's answer when the registrar cannot be read", async () => {
    stubNetwork({ "https://rdap.verisign.com/": { body: RECORD } })
    const record = await addRegistrarRecord(await lookupRegistration("example.com"))
    expect(record.state).toBe("registered")
    expect(record.attempts).toEqual([
      { host: "rdap.registrar.example", reason: expect.stringMatching(/did not answer/) },
    ])
  })
})

describe("lookupRegistrations", () => {
  it("never has two questions open at one registry", async () => {
    let open = 0
    let most = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        most = Math.max(most, ++open)
        await new Promise((resolve) => setTimeout(resolve, 2))
        open--
        return new Response(JSON.stringify(RECORD))
      })
    )
    const rows: string[] = []
    await lookupRegistrations(["a.com", "b.com", "c.com"], new AbortController().signal, (row) =>
      rows.push(row.domain)
    )
    expect(rows).toEqual(["a.com", "b.com", "c.com"])
    expect(most).toBe(1)
  })
})

describe("registrationFromWhois", () => {
  it("reads denic, nic.it and eurid layouts", () => {
    expect(
      registrationFromWhois(
        "google.de",
        "% notice\nDomain: google.de\nNserver: ns1.google.com\nNserver: ns2.google.com\nStatus: connect\nChanged: 2018-03-12T21:44:25+01:00"
      )
    ).toMatchObject({
      state: "registered",
      nameservers: ["ns1.google.com", "ns2.google.com"],
      updated: "2018-03-12T20:44:25.000Z",
    })
    expect(
      registrationFromWhois(
        "google.it",
        "Domain:             google.it\nStatus:             ok\nCreated:            1999-12-10 00:00:00\nExpire Date:        2027-04-21\n\nRegistrar\n  Organization:     MarkMonitor International Limited\n\nNameservers\n  ns1.google.com\n  ns2.google.com\n"
      )
    ).toMatchObject({
      registrar: { name: "MarkMonitor International Limited" },
      created: "1999-12-10T00:00:00.000Z",
      expires: "2027-04-21T00:00:00.000Z",
      nameservers: ["ns1.google.com", "ns2.google.com"],
    })
    expect(
      registrationFromWhois(
        "google.eu",
        "Domain: google.eu\n\nRegistrar:\n        Name: Markmonitor Inc.\n        Website: https://www.markmonitor.com/\n\nName servers:\n        ns3.google.com\n        ns4.google.com\n"
      )
    ).toMatchObject({
      registrar: { name: "Markmonitor Inc." },
      nameservers: ["ns3.google.com", "ns4.google.com"],
    })
  })

  it("reads compact, worded and japanese dates in utc, and repairs da.gd's latin-1", () => {
    expect(
      registrationFromWhois(
        "google.at",
        "registrar:         MarkMonitor Inc. ( https://nic.at/registrar/434 )\nregistered:        20001204 00:00:00"
      )
    ).toMatchObject({
      registrar: { name: "MarkMonitor Inc." },
      created: "2000-12-04T00:00:00.000Z",
    })
    expect(registrationFromWhois("example.be", "Registered:\tTue Dec 12 2000\n")?.created).toBe(
      "2000-12-12T00:00:00.000Z"
    )
    const jprs =
      "[Name Server]                   ns1.google.com\n[有効期限]                      2027/05/31\n"
    const latin1 = String.fromCharCode(...new TextEncoder().encode(jprs))
    expect(registrationFromWhois("google.jp", latin1)).toMatchObject({
      nameservers: ["ns1.google.com"],
      expires: "2027-05-31T00:00:00.000Z",
    })
  })

  it("takes no answer from ripe, which da.gd asks about endings it does not know", () => {
    expect(
      registrationFromWhois(
        "google.gr",
        "% This is the RIPE Database query service.\n%ERROR:101: no entries found\n% No entries found in source RIPE."
      )
    ).toBeNull()
  })

  it.each([
    'domain "example.se" not found.',
    "example.cl: no entries found.",
    "The domain has not been registered.",
    "Status: AVAILABLE",
  ])("reads %s as free", (text) => {
    expect(registrationFromWhois("example.se", text)?.state).toBe("not-registered")
  })

  it("does not read a legal notice as free", () => {
    const notice = "% It allows persons to check whether a domain is not registered or not"
    expect(registrationFromWhois("example.be", notice)).toBeNull()
    expect(registrationFromWhois("example.be", "Status:\tNOT AVAILABLE")).toBeNull()
  })

  it("tells a free name from an answer it cannot read", () => {
    expect(registrationFromWhois("x.de", "Domain: x.de\nStatus: free")).toMatchObject({
      state: "not-registered",
    })
    expect(registrationFromWhois("google.se", "The query is not valid.")).toBeNull()
  })
})

describe("describeRegistration", () => {
  const record = (over: Partial<Registration>): Registration => ({
    domain: "example.com",
    state: "registered",
    via: "registry",
    registrar: { name: "Example Registrar" },
    contacts: [],
    abuse: [],
    status: [],
    nameservers: [],
    signed: null,
    withheld: [],
    attempts: [],
    raw: [],
    ...over,
  })

  it("says who, until when, and how long that is", () => {
    const verdict = describeRegistration(record({ expires: "2027-08-13T04:00:00Z" }), NOW)
    expect(verdict.text).toBe(
      "is registered through Example Registrar. It expires on 13 August 2027, in 232 days."
    )
    expect(verdict.flag).toBeUndefined()
  })

  it("warns inside 30 days and once expired", () => {
    expect(describeRegistration(record({ expires: "2027-01-10T00:00:00Z" }), NOW).flag).toEqual({
      tone: "watch",
      label: "Expires soon",
    })
    expect(describeRegistration(record({ expires: "2026-12-01T00:00:00Z" }), NOW).flag?.label).toBe(
      "Expired"
    )
  })

  it("counts calendar days, so the count matches the date beside it", () => {
    const late = Date.parse("2026-12-24T23:00:00Z")
    const text = (expires: string) => describeRegistration(record({ expires }), late).text
    expect(text("2026-12-25T01:00:00Z")).toContain("expires on 25 December 2026, in 1 day.")
    expect(text("2026-12-24T01:00:00Z")).toContain("expired on 24 December 2026, today.")
  })

  it("says when the date is only there because the registry renewed it", () => {
    const renewed = record({ status: ["auto renew period"], expires: "2027-12-20T00:00:00Z" })
    expect(describeRegistration(renewed, NOW)).toMatchObject({
      text: expect.stringContaining("can still undo"),
      flag: { tone: "watch" },
    })
  })

  it("does not call a privacy service the owner", () => {
    const holder = { emails: [], phones: [], roles: ["registrant"], withheld: false, depth: 0 }
    const proxied = record({ holder: { ...holder, organization: "Domains By Proxy, LLC" } })
    expect(describeRegistration(proxied, NOW).text).not.toContain("Domains By Proxy")
    const named = record({ holder: { ...holder, organization: "Example Holdings" } })
    expect(describeRegistration(named, NOW).text).toMatch(/^is registered to Example Holdings/)
    const indian = record({ holder: { ...holder, organization: "Example Private Limited" } })
    expect(describeRegistration(indian, NOW).text).toMatch(/^is registered to Example Private/)
  })

  it("puts a hold ahead of the expiry date", () => {
    const held = record({ status: ["client hold"], expires: "2028-01-01T00:00:00Z" })
    expect(describeRegistration(held, NOW).flag?.label).toBe("On hold")
  })
})

describe("describeBulk", () => {
  const row = (domain: string, over: Partial<Registration>): BulkRow => ({
    domain,
    record: {
      domain,
      state: "registered",
      via: "registry",
      contacts: [],
      abuse: [],
      status: [],
      nameservers: [],
      signed: null,
      withheld: [],
      attempts: [],
      raw: [],
      ...over,
    },
  })
  const fine = row("fine.com", { expires: "2027-08-13T04:00:00Z" })

  it("only says nothing expires when every name has a date", () => {
    expect(describeBulk([fine], 1, NOW)).toMatch(/^Nothing expires within 30 days/)
    const failed = { domain: "down.com", error: new Error("no") }
    const text = describeBulk([fine, failed], 2, NOW)
    expect(text).not.toMatch(/Nothing expires/)
    expect(text).toContain("1 could not be read from a registry.")
  })

  it("puts a name on its way out ahead of its far-off date", () => {
    const leaving = row("late.com", {
      status: ["pending delete"],
      expires: "2027-11-01T00:00:00Z",
    })
    expect(describeBulk([leaving, fine], 2, NOW)).toBe(
      "Look at late.com (being deleted) first. Nothing else expires within 30 days. The first is fine.com, on 13 August 2027."
    )
    expect(describeBulk([leaving], 1, NOW)).toBe("Look at late.com (being deleted) first.")
  })

  it("says how far a stopped run got", () => {
    expect(describeBulk([fine], 20, NOW)).toMatch(/^Stopped after 1 of 20\./)
  })
})

describe("lookupNetwork", () => {
  const NETWORK = {
    startAddress: "8.8.8.0",
    endAddress: "8.8.8.255",
    name: "GOGL",
    port43: "whois.arin.net",
    cidr0_cidrs: [{ v4prefix: "8.8.8.0", length: 24 }],
    entities: [
      {
        roles: ["registrant"],
        vcardArray: [
          "vcard",
          [
            ["fn", {}, "text", "Google LLC"],
            ["kind", {}, "text", "org"],
          ],
        ],
      },
    ],
  }

  it("asks arin, which redirects to whoever holds the block", async () => {
    const { urls } = stubNetwork({ "https://rdap.arin.net/": { body: NETWORK } })
    const record = await lookupNetwork({ kind: "ip", ip: "8.8.8.8", version: 4 })
    expect(urls()).toEqual(["https://rdap.arin.net/registry/ip/8.8.8.8"])
    expect(record).toMatchObject({ registry: "ARIN", prefixes: ["8.8.8.0/24"] })
    expect(record.holder?.name).toBe("Google LLC")
  })

  it("uses the autnum path for as numbers and the slash form for prefixes (rfc 9082)", async () => {
    const { urls } = stubNetwork({ "https://rdap.arin.net/": { body: NETWORK } })
    await lookupNetwork({ kind: "asn", asn: 15169 })
    await lookupNetwork({ kind: "prefix", prefix: "8.8.8.0/24", version: 4, length: 24 })
    expect(urls()).toEqual([
      "https://rdap.arin.net/registry/autnum/15169",
      "https://rdap.arin.net/registry/ip/8.8.8.0/24",
    ])
  })

  it("goes through ripe when arin is down, and reports a 404 as no record", async () => {
    const { urls } = stubNetwork({ "https://rdap.db.ripe.net/": { status: 404, body: {} } })
    const error = await lookupNetwork({ kind: "asn", asn: 3333 }).catch((caught) => caught)
    expect(error).toBeInstanceOf(NetError)
    expect(error).toMatchObject({ kind: "not-found" })
    expect(urls()).toHaveLength(2)
  })

  it("explains private space instead of looking it up", () => {
    expect(unregisteredReason({ kind: "ip", ip: "10.0.0.1", version: 4 })).toMatch(/private/)
    expect(unregisteredReason({ kind: "asn", asn: 64512 })).toMatch(/private/)
    expect(unregisteredReason({ kind: "asn", asn: 65552 })).toMatch(/reserved by IANA/)
    expect(unregisteredReason({ kind: "asn", asn: 64500 })).toMatch(/documentation/)
    expect(unregisteredReason({ kind: "asn", asn: 13335 })).toBeNull()
  })

  it("judges a prefix by both of its ends", () => {
    const reasonFor = (text: string) => unregisteredReason(parseWhoisQuery(text) as NetworkTarget)
    expect(reasonFor("10.0.0.0/8")).toMatch(/private/)
    expect(reasonFor("2001:db8::/32")).toMatch(/documentation/)
    expect(reasonFor("192.0.0.0/8")).toBeNull()
    expect(reasonFor("10.0.0.0/7")).toBeNull()
  })
})
