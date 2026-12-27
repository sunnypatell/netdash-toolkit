import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import {
  describeAge,
  describeBulk,
  describeRegistration,
  missingHolder,
} from "@/lib/net/rdap/describe"
import {
  isPool,
  lookupNetwork,
  unregisteredReason,
  type NetworkTarget,
} from "@/lib/net/rdap/network"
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
import {
  abuseEmails,
  distinctContacts,
  explainStatus,
  findHolder,
  flattenEntities,
  normalizeStatus,
  parseJCard,
  redactedFieldNames,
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

  it("takes only an address for an email", () => {
    const read = (text: string) =>
      parseJCard({ vcardArray: ["vcard", [["email", {}, "text", text]]] })
    expect(read("******")).toMatchObject({ emails: [], withheld: true })
    expect(read("abuse@example.com ")).toMatchObject({ emails: ["abuse@example.com"] })
  })

  it("reads a contact address given as a link, a mail address or a sentence (rfc 8605)", () => {
    const read = (text: string) =>
      parseJCard({ vcardArray: ["vcard", [["contact-uri", {}, "uri", text]]] })
    expect(read("https://registrar.example/contact?d=1")).toMatchObject({
      url: "https://registrar.example/contact?d=1",
      emails: [],
    })
    expect(read("mailto:owner@example.com?subject=hi")).toMatchObject({
      emails: ["owner@example.com"],
    })
    expect(read("mailto:owner@example.com").url).toBeUndefined()
    expect(read("owner@example.com")).toMatchObject({ emails: ["owner@example.com"] })
    const twice = parseJCard({
      vcardArray: [
        "vcard",
        [
          ["email", {}, "text", "owner@example.com"],
          ["contact-uri", {}, "uri", "mailto:owner@example.com"],
        ],
      ],
    })
    expect(twice.emails).toEqual(["owner@example.com"])
    expect(read("Visit https://registrar.example/form")).toMatchObject({
      url: "https://registrar.example/form",
    })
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

  it("keeps contacts apart by their own form only when they have no mailbox in common", () => {
    const party = (role: string, emails: string[]) =>
      contact({
        roles: [role],
        organization: "Example BV",
        emails,
        url: `https://registrar.example/contact/${role}`,
      })
    const roles = (emails: string[]) =>
      distinctContacts([party("registrant", emails), party("technical", emails)]).map(
        (entry) => entry.roles
      )
    expect(roles([])).toEqual([["registrant"], ["technical"]])
    expect(roles(["owner@example.com"])).toEqual([["registrant", "technical"]])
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

  it("does not take what a relay left out for something the registry holds back", async () => {
    const nobody = { name: null, organization: null, email: null, phone: null, redacted: true }
    const relayed = async (source: string) => {
      clearCache()
      stubNetwork({
        "https://who-dat.as93.net/": {
          body: {
            isRegistered: true,
            registrar: { name: "Fondation Restena" },
            status: ["ok"],
            nameservers: [{ name: "ns1.restena.lu" }, { name: "2001:a18:1::23]" }],
            dnssec: { signed: false },
            dates: { created: null, updated: null, expires: null },
            contacts: { registrant: nobody, admin: nobody, tech: nobody, billing: nobody },
            meta: { source },
          },
        },
      })
      return lookupRegistration("example.lu")
    }
    const read = await relayed("whois")
    expect(read).toMatchObject({
      withheld: [],
      signed: null,
      partial: true,
      nameservers: ["ns1.restena.lu"],
    })
    expect(missingHolder(read)).toBe("Not passed on")
    expect((await relayed("rdap")).signed).toBe(false)
  })

  it("links the contact forms nic.la writes in place of email addresses", async () => {
    const form = (role: string) => `https://whois.nic.la/contact/example.la/${role}`
    const contact = (role: string) => ({
      name: null,
      organization: null,
      email: form(role),
      phone: null,
    })
    stubNetwork({
      "https://who-dat.as93.net/": {
        body: {
          isRegistered: true,
          registrar: { name: "Example", abuseEmail: form("abuse") },
          status: [],
          nameservers: [],
          dnssec: { signed: false },
          dates: { created: null, updated: null, expires: null },
          contacts: { registrant: contact("registrant"), admin: contact("admin") },
        },
      },
    })
    const { contacts, abuse } = await lookupRegistration("example.la")
    expect(abuse).toEqual([])
    // each form reaches somebody else, so they stay apart
    expect(distinctContacts(contacts)).toMatchObject([
      { roles: ["registrant"], emails: [], url: form("registrant") },
      { roles: ["administrative"], emails: [], url: form("admin") },
    ])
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

describe("lookupRegistration in the desktop app", () => {
  it("takes the holder from the registrar's server when the registry leaves it out", async () => {
    const answers = [
      {
        server: "whois.registry.example",
        text: "Domain Name: example.de\nRegistrar: Example Registrar\nRegistry Expiry Date: 2027-01-01T00:00:00Z",
      },
      {
        server: "whois.registrar.example",
        text: "Domain Name: example.de\nRegistrar: Example\nRegistrant Organization: Example Holdings",
      },
    ]
    const done = Promise.resolve({ ok: true, result: { answers } })
    vi.stubGlobal("window", { netdash: { run: () => ({ done, cancel: () => {} }) } })
    const record = await lookupRegistration("example.de")
    expect(record).toMatchObject({
      registrar: { name: "Example Registrar" },
      holder: { organization: "Example Holdings" },
      expires: "2027-01-01T00:00:00.000Z",
      source: { host: "whois.registry.example" },
    })
    expect(record.raw).toHaveLength(2)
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

  it.each([
    ["16-11-2035", "2035-11-16"],
    ["05-12-2018", "2018-12-05"],
    ["05-12-2018 11:02:02 GMT+1", "2018-12-05"],
    ["05.12.2018", "2018-12-05"],
    ["05/12/2018", "2018-12-05"],
    ["05-Dec-2026", "2026-12-05"],
    ["2027-01-05", "2027-01-05"],
    ["2026-12-05 00:30", "2026-12-05"],
    ["Sun Mar 28 23:59:00 2027", "2027-03-28"],
  ])("reads %s as the same day in every time zone", (written, expected) => {
    for (const zone of ["UTC", "Asia/Tokyo", "America/Los_Angeles"]) {
      vi.stubEnv("TZ", zone)
      const record = registrationFromWhois("example.tn", `Registrar: X\nExpiry Date: ${written}`)
      expect(record?.expires?.slice(0, 10), zone).toBe(expected)
      vi.unstubAllEnvs()
    }
  })

  // trimmed from what each registry sends over port 43
  const answers = {
    "google.hk": `Domain Name:  GOOGLE.HK 
Contract Version:   Refer to registrar   
Domain Name Commencement Date: 06-04-2004
Expiry Date: 31-03-2027 
Domain Status: Active

DNSSEC:
  unsigned  

Registrar Name: MARKMONITOR INC.

Registrant Contact Information:

Company English Name (It should be the same as the registered/corporation name on your Business Register Certificate or relevant documents): GOOGLE LLC
Company Chinese name: 
Country: United States (US)
Email:  dns-admin@google.com 

Name Servers Information:

NS1.GOOGLE.COM
NS2.GOOGLE.COM


Status Information:

Domain Prohibit Status: `,
    "google.tn": `Domain name.........: google.tn
Details:
Creation date.......: 05-12-2018 11:02:02 GMT+1
Domain status.......: Active
Registrar...........: ELB

Owner Contact
Name................: Google LLC
First name..........: 
Email...............: dns-admin@google.com

Technical contact
Name................: MarkMonitor Inc.
Email...............: ccops@markmonitor.com
dnssec..............: unsigned

DNS servers
Name................: ns4.google.com.
Name................: ns1.google.com.`,
    "google.lv": `[Domain]
Domain: google.lv
Status: active

[Holder]
Type: Legal person
Country: US
Name: Google LLC
Address: 1600 Amphitheatre Parkway, Mountain View, CA, 94043, USA
RegNr: None

[Tech]
Type: Natural person
Visit: https://www.nic.lv/whois/contact/google.lv to contact.

[Registrar]
Type: Legal person
Name: MarkMonitor Inc.

[Nservers]
Nserver: ns1.google.com
Nserver: ns2.google.com`,
    "google.im": `Domain Name:\tgoogle.im
Domain Owners / Registrant
Name: Redacted
Address
Redacted
Technical Contact
Name: Redacted
Address
Redacted
Domain Details
Expiry Date: 16/08/2027 23:59:39
Name Server:ns1.google.com.
Name Server:ns2.google.com.`,
    "google.kg": `Domain GOOGLE.KG (ACTIVE)

Administrative Contact:
   PID: AI-44973-KG
   Name: Google LLC
   Email: dns-admin@google.com


Record created: Tue Feb 10 09:42:42 2004
Record last updated on:  Tue Mar  3 02:52:39 2026
Record expires on: Sun Mar 28 23:59:00 2027

Name servers in the listed order:

NS1.GOOGLE.COM
NS2.GOOGLE.COM`,
    "google.jp": `[ JPRS database provides information on network administration. Its use is    ]
Domain Information:
[Domain Name]                   GOOGLE.JP

[Registrant]                    Google LLC

[Name Server]                   ns1.google.com
[Signing Key]                   

[Expires on]                    2027/05/31
[Lock Status]                   AgentChangeLocked

Contact Information:
[Name]                          Google LLC
[Email]                         dns-admin@google.com
[Postal Address]                Mountain View
                                CA`,
    "google.co.jp": `Domain Information:
a. [Domain Name]                GOOGLE.CO.JP
g. [Organization]               Google Japan G.K.
m. [Administrative Contact]     YN00000JP
p. [Name Server]                ns1.google.com
p. [Name Server]                ns2.google.com
s. [Signing Key]                
[State]                         Connected (2027/03/31)
[Registered Date]               2001/03/22`,
    "google.it": `Domain:             google.it
Status:             ok
Signed:             no
Created:            1999-12-10 00:00:00

Registrant
  Organization:     Google Ireland Holdings Unlimited Company
  Address:          70 Sir John Rogerson's Quay
                    Dublin
  Created:          2018-03-02 19:04:02

Registrar
  Organization:     MarkMonitor International Limited
  Name:             MARKMONITOR-REG
  DNSSEC:           yes`,
    "google.cn": `Domain Name: google.cn
Domain Status: clientDeleteProhibited
Registrant: 北京谷翔信息技术有限公司
Registrant Contact Email: dns-admin@google.com
Sponsoring Registrar: 厦门易名科技股份有限公司
Name Server: ns2.google.com
DNSSEC: unsigned`,
    "google.com.tr": `** Domain Name: google.com.tr
Domain Status: Active

** Registrant:
Google LLC
Hidden upon user request

** Registrar:
NIC Handle\t\t: ogv40
Organization Name\t: Example A.Ş.

** Domain Servers:
ns4.google.com
ns1.google.com

** Additional Info:
Created on..............: 2001-Aug-23.
Expires on..............: 2027-Aug-22.`,
    "google.co.kr": `Domain Name                 : google.co.kr
Registrant                  : Google Korea, LLC
Registered Date             : 1999. 07. 28.
Authorized Agency           : Whois Corp.(http://whois.co.kr)
DNSSEC                      : unsigned

Primary Name Server
   Host Name                : ns1.google.com

Secondary Name Server
   Host Name                : ns2.google.com`,
    "google.fi": `domain.............: google.fi
status.............: Registered
expires............: 4.7.2027 10:15:55

Nameservers

nserver............: ns3.google.com [OK]

DNSSEC

dnssec.............: no

Holder

name...............: Google LLC
country............: United States of America

Registrar

registrar..........: MarkMonitor Inc.`,
    "google.cz": `domain:       google.cz
registrant:   MM1171195
registrar:    REG-MARKMONITOR
registered:   21.07.2000 15:21:00

contact:      MM1171195
org:          Google LLC
name:         Domain Administrator
created:      02.03.2018 18:52:05

nsset:        MM1543911
nserver:      ns2.google.com`,
    "google.pl": `DOMAIN NAME:                    google.pl
registrant type:                organization
nameservers:                    ns1.google.com. 
                                ns2.google.com. 
renewal date:                   2027.09.18 14:00:00

option expiration date:         2028.04.16 20:05:10

dnssec:                         Unsigned

REGISTRAR:
Markmonitor, Inc.
Tel: +1.2083895740`,
  }

  it.each([
    [
      "google.hk",
      {
        holder: { organization: "GOOGLE LLC", emails: ["dns-admin@google.com"] },
        registrar: { name: "MARKMONITOR INC." },
        nameservers: ["ns1.google.com", "ns2.google.com"],
        created: "2004-04-06T00:00:00.000Z",
        expires: "2027-03-31T00:00:00.000Z",
        signed: false,
      },
    ],
    [
      "google.tn",
      {
        holder: { name: "Google LLC" },
        registrar: { name: "ELB" },
        nameservers: ["ns4.google.com", "ns1.google.com"],
        created: expect.stringMatching(/^2018-12-05/),
        signed: false,
      },
    ],
    [
      "google.lv",
      {
        holder: { name: "Google LLC" },
        registrar: { name: "MarkMonitor Inc." },
        nameservers: ["ns1.google.com", "ns2.google.com"],
      },
    ],
    [
      "google.im",
      {
        nameservers: ["ns1.google.com", "ns2.google.com"],
        expires: "2027-08-16T23:59:39.000Z",
      },
    ],
    [
      "google.kg",
      {
        nameservers: ["ns1.google.com", "ns2.google.com"],
        created: "2004-02-10T09:42:42.000Z",
        updated: "2026-03-03T02:52:39.000Z",
        expires: "2027-03-28T23:59:00.000Z",
      },
    ],
    [
      "google.jp",
      {
        holder: { organization: undefined, name: "Google LLC" },
        nameservers: ["ns1.google.com"],
        expires: "2027-05-31T00:00:00.000Z",
        status: ["agent change locked"],
        signed: false,
        contacts: [
          { roles: ["registrant"] },
          { roles: ["contact"], emails: ["dns-admin@google.com"], address: "Mountain View, CA" },
        ],
      },
    ],
    [
      "google.co.jp",
      {
        holder: { organization: "Google Japan G.K." },
        nameservers: ["ns1.google.com", "ns2.google.com"],
        created: "2001-03-22T00:00:00.000Z",
        expires: "2027-03-31T00:00:00.000Z",
        status: ["connected"],
        signed: false,
      },
    ],
    [
      "google.it",
      {
        holder: {
          organization: "Google Ireland Holdings Unlimited Company",
          address: "70 Sir John Rogerson's Quay, Dublin",
        },
        registrar: { name: "MarkMonitor International Limited" },
        created: "1999-12-10T00:00:00.000Z",
        status: ["ok"],
        signed: false,
      },
    ],
    [
      "google.cn",
      {
        holder: { name: "北京谷翔信息技术有限公司", emails: ["dns-admin@google.com"] },
        registrar: { name: "厦门易名科技股份有限公司" },
        status: ["client delete prohibited"],
        signed: false,
      },
    ],
    [
      "google.com.tr",
      {
        holder: { name: "Google LLC", address: undefined },
        withheld: ["Registrant contact details"],
        registrar: { name: "Example A.Ş." },
        nameservers: ["ns4.google.com", "ns1.google.com"],
        created: "2001-08-23T00:00:00.000Z",
        expires: "2027-08-22T00:00:00.000Z",
      },
    ],
    [
      "google.co.kr",
      {
        holder: { name: "Google Korea, LLC" },
        registrar: { name: "Whois Corp." },
        nameservers: ["ns1.google.com", "ns2.google.com"],
        created: "1999-07-28T00:00:00.000Z",
      },
    ],
    [
      "google.fi",
      {
        holder: { name: "Google LLC", address: "United States of America" },
        registrar: { name: "MarkMonitor Inc." },
        nameservers: ["ns3.google.com"],
        expires: "2027-07-04T10:15:55.000Z",
        signed: false,
      },
    ],
    [
      "google.cz",
      {
        holder: { organization: "Google LLC", name: "Domain Administrator" },
        nameservers: ["ns2.google.com"],
        created: "2000-07-21T15:21:00.000Z",
      },
    ],
    [
      "google.pl",
      {
        holder: undefined,
        registrar: { name: "Markmonitor, Inc." },
        nameservers: ["ns1.google.com", "ns2.google.com"],
        expires: "2027-09-18T14:00:00.000Z",
        signed: false,
      },
    ],
  ] as const)("reads what %s states, and leaves nothing unread", (domain, expected) => {
    const record = registrationFromWhois(domain, answers[domain], "whois.example")
    expect(record).toMatchObject({ state: "registered", unread: [], ...expected })
  })

  it("reads a placeholder as held back, not as a name", () => {
    const holders = [
      "Registrant:\n        NOT DISCLOSED!\n        Visit www.eurid.eu for the web-based WHOIS.",
      "Registrant:\n\tNot shown, please visit www.dnsbelgium.be for webbased whois.",
      "Registrant Name: REDACTED FOR PRIVACY\nRegistrant Email: Please query the RDDS service",
      "person: Private Person",
    ]
    for (const holder of holders) {
      const text = `Domain: example.eu\nRegistrar: Example\n${holder}`
      const record = registrationFromWhois("example.eu", text)
      expect(record?.holder).toBeUndefined()
      expect(record).toMatchObject({ withheld: ["Registrant contact details"], unread: [] })
      expect(distinctContacts(record?.contacts ?? [])).toEqual([])
    }
  })

  it("says which fields are stated in a form it cannot read", () => {
    const unread = (text: string) => registrationFromWhois("example.se", text)?.unread
    expect(
      unread(
        "domain: example.se\nholder: abc0001-000001\nregistrar: Example\ndnssec: signed delegation"
      )
    ).toEqual(["holder", "contacts"])
    expect(
      unread(
        "Registrar Handle...........: REG0-NORID\nName Server Handle.........: NS1H-NORID\nCreated: 2001-02-26"
      )
    ).toEqual(["registrar", "nameservers"])
    expect(
      unread("Registrar: Example\nTitular: Ejemplo SA\nExpires: 03/31/2027\nDNSSEC: partly")
    ).toEqual(["holder", "expires", "signed", "contacts"])
    // the kind of holder, or where it lives, is not its name
    expect(
      unread("Registrar: Example\nregistrant type: organization\nRegistrant Country: SE")
    ).toEqual([])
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

  it("does not call a name lost while its last owner can still get it back (rfc 3915)", () => {
    const label = (...status: string[]) => describeRegistration(record({ status }), NOW)
    expect(label("pending delete").flag?.label).toBe("Being deleted")
    expect(label("pending delete", "redemption period")).toMatchObject({
      flag: { label: "Deleted" },
      text: expect.stringContaining("only the last owner can still get it back"),
    })
    expect(label("pending delete", "pending restore").flag?.label).toBe("Being restored")
  })
})

describe("describeAge", () => {
  it("counts by the calendar, so an anniversary completes the year", () => {
    const from = Date.parse("2024-12-24T00:00:00Z")
    expect(describeAge("2016-12-24T00:00:00Z", NOW)).toBe("10 years old")
    expect(describeAge("2016-12-25T00:00:00Z", NOW)).toBe("9 years old")
    expect(describeAge("1996-12-24T00:00:00Z", NOW)).toBe("30 years old")
    expect(describeAge("2024-10-24T00:00:00Z", from)).toBe("2 months old")
    expect(describeAge("2024-12-23T00:00:00Z", from)).toBe("1 day old")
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

  it("goes through ripe when arin is down", async () => {
    const { urls } = stubNetwork({ "https://rdap.db.ripe.net/": { body: NETWORK } })
    await lookupNetwork({ kind: "ip", ip: "8.8.8.8", version: 4 })
    expect(urls()).toHaveLength(2)
  })

  it("says nobody has a record only when arin and ripe both say so", async () => {
    const ask = async (arin: Reply, ripe: Reply) => {
      clearCache()
      stubNetwork({ "https://rdap.arin.net/": arin, "https://rdap.db.ripe.net/": ripe })
      return lookupNetwork({ kind: "asn", asn: 329870 }).catch((caught) => caught)
    }
    const none = { status: 404, body: {} }
    expect(await ask(none, none)).toMatchObject({
      kind: "not-found",
      message: "No regional registry has a record of AS329870.",
    })
    // ripe has no way to pass on a new afrinic number, and answers 404 for it
    expect(await ask("blocked", none)).toMatchObject({ kind: "unreachable", host: "rdap.arin.net" })
    expect(await ask({ status: 429 }, none)).toMatchObject({ kind: "rate-limited" })
    expect(await ask(none, "blocked")).toMatchObject({ kind: "unreachable" })
  })

  it("asks ripe about a number arin has not heard of yet", async () => {
    const fresh = {
      startAutnum: 218071,
      endAutnum: 218071,
      name: "NEW-NET",
      port43: "whois.ripe.net",
    }
    const { urls } = stubNetwork({
      "https://rdap.arin.net/": { status: 404, body: {} },
      "https://rdap.db.ripe.net/": { body: fresh },
    })
    const record = await lookupNetwork({ kind: "asn", asn: 218071 })
    expect(record).toMatchObject({ registry: "RIPE NCC", name: "NEW-NET" })
    expect(isPool(record)).toBe(false)
    expect(urls()).toHaveLength(2)
  })

  it("does not take a registry's own free space for a holder", async () => {
    const free = { startAutnum: 275900, endAutnum: 275900, port43: "whois.lacnic.net" }
    stubNetwork({ "https://rdap.arin.net/": { body: { ...free, type: "UNALLOCATED" } } })
    await expect(lookupNetwork({ kind: "asn", asn: 275900 })).rejects.toMatchObject({
      kind: "not-found",
      message: "LACNIC lists AS275900 as unallocated, so nobody holds it.",
    })
    // apnic has nothing on the one number, so it describes the whole block
    const pool = { startAutnum: 151553, endAutnum: 155648, port43: "whois.apnic.net" }
    stubNetwork({ "https://rdap.arin.net/": { body: pool } })
    expect(isPool(await lookupNetwork({ kind: "asn", asn: 155000 }))).toBe(true)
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
