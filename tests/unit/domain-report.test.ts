import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import {
  describeDmarc,
  describeSpf,
  findAddresses,
  findMail,
  findNameservers,
  firstCapture,
  popularity,
  reportVerdict,
  verifiedServices,
} from "@/lib/net/domain-report"
import type { Registration } from "@/lib/net/rdap/registration"

const signal = new AbortController().signal

type Answer = {
  Status?: number
  AD?: boolean
  records?: [type: number, data: string][]
  ede?: { info_code: number }[]
}

// keyed "name TYPE"; a name that is not listed exists with no such record
function stubDns(zone: Record<string, Answer>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const query = new URL(url).searchParams
      const name = query.get("name")
      const key = `${name} ${query.get("type")}${query.get("cd") ? " cd" : ""}`
      const { Status = 0, AD, records = [], ede } = zone[key] ?? {}
      return new Response(
        JSON.stringify({
          Status,
          AD,
          Answer: records.map(([type, data]) => ({ name, type, TTL: 60, data })),
          extended_dns_errors: ede,
        })
      )
    })
  )
}

beforeEach(() => clearCache())
afterEach(() => vi.unstubAllGlobals())

describe("naming the operator", () => {
  it("lists services from verification records only", () => {
    expect(
      verifiedServices(["google-site-verification=abc", "MS=ms123456", "v=spf1 -all", "hello"])
    ).toEqual(["Google", "Microsoft 365"])
  })
})

describe("mail policy in words", () => {
  it("reads the spf ending, not the mechanisms", () => {
    expect(describeSpf(["v=spf1 include:_spf.google.com ~all"])).toMatch(/suspect/)
    expect(describeSpf(["v=spf1 mx -all"])).toBe("SPF rejects other senders (-all)")
    // nobody is let in, so there are no "others"
    expect(describeSpf(["v=spf1 -all"])).toBe("SPF rejects every sender (-all)")
    expect(describeSpf(["v=spf1 +all"])).toMatch(/anyone/)
    expect(describeSpf(["v=spf1 redirect=_spf.example.com"])).toMatch(/redirect/)
    expect(describeSpf(["v=spf1 -all", "v=spf1 ~all"])).toMatch(/invalid/)
    expect(describeSpf([])).toBe("No SPF record")
  })

  it("applies sp to a host below the domain that set the policy", async () => {
    stubDns({
      "mail.example.com MX": { records: [[15, "10 mx1.example.com."]] },
      "_dmarc.example.com TXT": { records: [[16, '"v=DMARC1; p=reject; sp=none"']] },
    })
    const mail = await findMail("mail.example.com", "example.com", signal)
    expect(mail.dmarc).toMatchObject({ policy: "none", inherited: true })
    expect(describeDmarc(mail)).toMatch(/only watches.*inherited/)
  })

  it("does not describe a tested policy as applied (rfc 9989 4.7)", async () => {
    stubDns({
      "_dmarc.a.example TXT": {
        records: [[16, '"v=DMARC1; p=quarantine; sp=none; t=y; pct=100"']],
      },
      "_dmarc.b.example TXT": { records: [[16, '"v=DMARC1; p=reject; t=y"']] },
      "_dmarc.c.example TXT": { records: [[16, '"v=DMARC1; p=reject; t=n"']] },
    })
    const says = async (domain: string) => describeDmarc(await findMail(domain, domain, signal))
    expect(await says("a.example")).toMatch(/^DMARC only watches while its policy is tested/)
    expect(await says("b.example")).toMatch(/^DMARC sends forged mail to spam while/)
    expect(await says("c.example")).toBe("DMARC rejects forged mail (p=reject)")
  })

  it("names who gets the mail, not who stands in for them", async () => {
    stubDns({
      "fedex.example MX": {
        records: [
          [15, "200 mxa-0002ee02.gslb.pphosted.com."],
          [15, "100 mapper.gslb.fedex.example."],
        ],
      },
    })
    const mail = await findMail("fedex.example", "fedex.example", signal)
    expect(mail).toMatchObject({ providers: [], receivers: "mapper.gslb.fedex.example" })
    expect(mail.exchanges).toHaveLength(2)
    expect(reportVerdict({ host: "fedex.example", domain: "fedex.example", mail })).toBe(
      "takes mail at mapper.gslb.fedex.example."
    )
  })

  it("does not call two clashing dmarc records none", async () => {
    stubDns({
      "_dmarc.example.com TXT": {
        records: [
          [16, '"v=DMARC1; p=none"'],
          [16, '"v=DMARC1; p=reject"'],
        ],
      },
    })
    const mail = await findMail("example.com", "example.com", signal)
    expect(mail.dmarc).toBeNull()
    expect(describeDmarc(mail)).toMatch(/more than one/i)
  })

  it("describes the domain when the host itself takes no mail", async () => {
    stubDns({
      "example.com MX": {
        records: [
          [15, "20 alt.google.com."],
          [15, "5 aspmx.l.google.com."],
        ],
      },
      "example.com TXT": { records: [[16, '"v=spf1 " "-all"']] },
    })
    expect(await findMail("www.example.com", "example.com", signal)).toMatchObject({
      domain: "example.com",
      exchanges: ["aspmx.l.google.com", "alt.google.com"],
      providers: ["Google Workspace"],
      spf: ["v=spf1 -all"],
      dmarc: null,
    })
  })

  it("knows a null mx from no mx", async () => {
    stubDns({ "example.com MX": { records: [[15, "0 ."]] } })
    expect((await findMail("example.com", "example.com", signal)).refusesMail).toBe(true)
  })

  it("fails instead of reporting no records when dns breaks", async () => {
    stubDns({ "example.com MX": { Status: 2 } })
    await expect(findMail("example.com", "example.com", signal)).rejects.toThrow(/SERVFAIL/)
  })
})

describe("findAddresses", () => {
  it("names an address nobody can reach instead of asking who routes it", async () => {
    stubDns({ "intranet.example.com A": { records: [[1, "10.0.0.5"]] } })
    const found = await findAddresses("intranet.example.com", signal)
    expect(found.addresses).toEqual([{ ip: "10.0.0.5", special: "private" }])
    expect(reportVerdict({ host: "example.com", domain: "example.com", addresses: found })).toBe(
      "points at a private address, which the internet cannot reach."
    )
  })

  it("does not call a name missing because the target of its alias is", async () => {
    const gone = { Status: 3, records: [[5, "gone.example.net."]] as [number, string][] }
    stubDns({ "old.example.com A": gone, "old.example.com AAAA": gone })
    const found = await findAddresses("old.example.com", signal)
    expect(found).toEqual({ exists: true, cname: "gone.example.net", addresses: [] })
    expect(
      reportVerdict({ host: "old.example.com", domain: "example.com", addresses: found })
    ).toBe("is an alias for gone.example.net, which has no address.")
  })
})

describe("findNameservers", () => {
  const ns: [number, string][] = [[2, "ns1.example.net."]]
  const ds: [number, string][] = [[43, "2371 13 2 ABCD"]]

  it("separates signed, unsigned and broken", async () => {
    stubDns({
      "good.example NS": { AD: true, records: ns },
      "good.example DS": { records: ds },
      "plain.example NS": { records: ns },
      "bad.example NS": { Status: 2 },
      "bad.example NS cd": { records: ns },
      "bad.example DS": { records: ds },
    })
    expect((await findNameservers("good.example", signal)).dnssec).toBe("signed")
    expect((await findNameservers("plain.example", signal)).dnssec).toBe("unsigned")
    expect(await findNameservers("bad.example", signal)).toMatchObject({
      dnssec: "broken",
      nameservers: ["ns1.example.net"],
    })
  })

  it("does not blame the signatures for servers that do not answer", async () => {
    stubDns({
      "dead.example NS": { Status: 2, ede: [{ info_code: 22 }] },
      "dead.example NS cd": { Status: 2 },
      "dead.example DS": { records: ds },
      "slow.example NS": { Status: 2, ede: [{ info_code: 23 }] },
      "slow.example NS cd": { records: ns },
      "slow.example DS": { records: ds },
    })
    await expect(findNameservers("dead.example", signal)).rejects.toThrow("SERVFAIL")
    expect((await findNameservers("slow.example", signal)).dnssec).toBe("unvalidated")
  })
})

describe("archive and rank", () => {
  const reply = (body: unknown) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body)))
    )

  it("reads the first capture and an empty answer", async () => {
    reply({
      archived_snapshots: {
        closest: { timestamp: "20150618154603", url: "http://web.archive.org/web/2015/x" },
      },
    })
    expect(await firstCapture("badssl.com")).toEqual({
      at: "2015-06-18",
      url: "https://web.archive.org/web/2015/x",
    })
    reply({ archived_snapshots: {} })
    expect(await firstCapture("nothing.example")).toBeNull()
  })

  it("takes the newest rank whatever the order", async () => {
    reply({
      ranks: [
        { date: "2026-12-22", rank: 31 },
        { date: "2026-12-23", rank: 30 },
      ],
    })
    expect(await popularity("github.com")).toEqual({ date: "2026-12-23", rank: 30 })
    reply({ ranks: [] })
    expect(await popularity("nothing.example")).toBeNull()
  })
})

describe("reportVerdict", () => {
  const registration: Registration = {
    domain: "example.com",
    state: "registered",
    via: "registry",
    registrar: { name: "Example Registrar" },
    expires: "2027-08-13T04:00:00Z",
    contacts: [],
    abuse: [],
    status: [],
    nameservers: [],
    signed: null,
    withheld: [],
    attempts: [],
    raw: [],
  }

  const at = { host: "example.com", domain: "example.com" }
  const below = { host: "www.example.com", domain: "example.com" }

  it("joins what is known into one sentence", () => {
    expect(
      reportVerdict({
        ...at,
        registration,
        addresses: {
          exists: true,
          addresses: [
            { ip: "192.0.2.1", asn: 13335, holder: "CLOUDFLARENET - Cloudflare, Inc." },
            { ip: "192.0.2.2", asn: 13335, holder: "CLOUDFLARENET - Cloudflare, Inc." },
          ],
        },
      })
    ).toBe(
      "is registered through Example Registrar until 13 August 2027 and is served from Cloudflare, Inc."
    )
  })

  it("does not claim registration from dns alone", () => {
    expect(
      reportVerdict({
        ...at,
        registration: { ...registration, state: "delegated", via: "dns", expires: undefined },
        addresses: { exists: true, addresses: [] },
      })
    ).toBe("is delegated in DNS and has no address of its own.")
  })

  it("does not call a host registered when its domain is", () => {
    const addresses = { exists: true, addresses: [{ ip: "192.0.2.1", asn: 64500, holder: "EX" }] }
    expect(reportVerdict({ ...below, registration, addresses })).toBe(
      "is served from EX. example.com is registered through Example Registrar until 13 August 2027."
    )
    expect(reportVerdict({ ...below, registration })).toBe(
      "is a name under example.com. example.com is registered through Example Registrar until 13 August 2027."
    )
    expect(
      reportVerdict({ ...below, registration: { ...registration, state: "not-registered" } })
    ).toBe("does not exist. example.com is not registered.")
  })

  it("says nothing it has no source for", () => {
    expect(reportVerdict(at)).toBe("")
    expect(reportVerdict(below)).toBe("")
  })
})
