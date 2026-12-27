import { describe, expect, it } from "vitest"
import {
  RECORD_TYPES,
  aliasProvider,
  caaSentence,
  canonicalValue,
  digLine,
  digText,
  mailProvider,
  mailRoute,
  nsProvider,
  readRecord,
  recordNote,
  tokenize,
  ttlText,
  txtMeaning,
} from "@/lib/net/dns-records"
import { RR_TYPES } from "@/lib/net/doh"

// hand-assembled rdata, handed over in the rfc 3597 form a resolver uses for unknown types
const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]
const ascii = (value: string): number[] => Array.from(value, (c) => c.charCodeAt(0))
const characterString = (value: string): number[] => [value.length, ...ascii(value)]
const wireName = (name: string): number[] => [
  ...name
    .split(".")
    .filter(Boolean)
    .flatMap((label) => characterString(label)),
  0,
]
const generic = (bytes: number[]) =>
  `\\# ${bytes.length} ${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}`

const field = (type: string, data: string, label: string) =>
  readRecord(type, data).fields.find((f) => f.label === label)

// rfc 9460 appendix d.1 and d.2, with the owner names kept under example.com
const ALIAS_HTTPS = [...u16(0), ...wireName("foo.example.com")]
const SERVICE_SELF = [...u16(1), 0]
const SERVICE_PORT = [...u16(16), ...wireName("foo.example.com"), ...u16(3), ...u16(2), ...u16(53)]
const SERVICE_V6 = [
  ...u16(1),
  ...wireName("foo.example.com"),
  ...u16(6),
  ...u16(32),
  ...[0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01],
  ...[0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x53, 0, 0x01],
]
const SERVICE_MANDATORY = [
  ...u16(16),
  ...wireName("foo.example.com"),
  ...[...u16(0), ...u16(4), ...u16(1), ...u16(4)],
  ...[...u16(1), ...u16(9), ...characterString("h2"), ...characterString("h3-19")],
  ...[...u16(4), ...u16(4), 192, 0, 2, 1],
]
// rfc 3403 6.2's sip example
const NAPTR = [
  ...u16(100),
  ...u16(10),
  ...characterString("S"),
  ...characterString("SIP+D2U"),
  ...characterString(""),
  ...wireName("_sip._udp.example.com"),
]
// rfc 4034 5.4: the dnskey whose ds is "60485 5 1 2bb1..."
const RFC4034_DNSKEY =
  "256 3 5 AQOeiiR0GOMYkDshWoSKz9XzfwJr1AYtsmx3TGkJaNXVbfi/2pHm822aJ5iI9BMzNXxeYCmZDRD99WYwYqUSdjMmmAphXdvxegXd/M5+X7OrzKBaMbCVdFLUUh6DhweJBjEVv5f2wwjM9XzcnOf+EPbtG9DMBmADjFDc2w/rljwvFw=="

describe("presentation tokenizer", () => {
  it("groups quoted strings, keeps empty ones and resolves both escape forms", () => {
    expect(tokenize('"a b" c "" "d\\"e" "\\065"').map((t) => t.value)).toEqual([
      "a b",
      "c",
      "",
      'd"e',
      "A",
    ])
  })
})

describe("svcb and https", () => {
  it("decodes the rfc 9460 test vectors from wire rdata", () => {
    expect(readRecord("HTTPS", generic(ALIAS_HTTPS)).text).toBe("0 foo.example.com")
    expect(readRecord("SVCB", generic(SERVICE_SELF)).text).toBe("1 .")
    expect(readRecord("SVCB", generic(SERVICE_PORT)).text).toBe("16 foo.example.com port=53")
    expect(readRecord("SVCB", generic(SERVICE_V6)).text).toBe(
      "1 foo.example.com ipv6hint=2001:db8::1,2001:db8::53:1"
    )
    expect(readRecord("SVCB", generic(SERVICE_MANDATORY)).text).toBe(
      "16 foo.example.com mandatory=alpn,ipv4hint alpn=h2,h3-19 ipv4hint=192.0.2.1"
    )
  })

  it("labels the mode, the target and every parameter", () => {
    expect(field("HTTPS", generic(ALIAS_HTTPS), "Priority")?.note).toMatch(/AliasMode/)
    expect(field("SVCB", generic(SERVICE_SELF), "Target")?.note).toBe("this same name")
    const json = "1 . alpn=h3,h2 ipv4hint=192.0.2.1,192.0.2.2 ipv6hint=2001:db8::1"
    expect(field("HTTPS", json, "ALPN protocols")?.value).toBe("h3,h2")
    expect(field("HTTPS", json, "IPv4 hints")?.value).toBe("192.0.2.1,192.0.2.2")
    expect(field("HTTPS", json, "IPv6 hints")?.value).toBe("2001:db8::1")
  })

  it("leaves a generic blob it cannot decode as it was", () => {
    const record = readRecord("SVCB", "\\# 3 000100ff")
    expect(record.text).toBe("\\# 3 000100ff")
    expect(record.fields).toEqual([])
  })
})

describe("other record types", () => {
  it("tlsa: splits the four parts", () => {
    const record = readRecord("TLSA", generic([3, 1, 1, 0xab, 0xcd]))
    expect(record.text).toBe("3 1 1 abcd")
    expect(record.fields.map((f) => [f.label, f.value])).toEqual([
      ["Usage", "3"],
      ["Selector", "1"],
      ["Matching type", "1"],
      ["Association data", "abcd"],
    ])
    expect(record.fields[0].note).toMatch(/DANE-EE/)
  })

  it("naptr: decodes rfc 3403's sip example from wire hex", () => {
    const record = readRecord("NAPTR", generic(NAPTR))
    expect(record.text).toBe('100 10 "S" "SIP+D2U" "" _sip._udp.example.com')
    expect(field("NAPTR", generic(NAPTR), "Services")?.value).toBe("SIP+D2U")
    expect(field("NAPTR", generic(NAPTR), "Regexp")?.value).toBe("(none)")
    expect(record.dig).toBe('100 10 "S" "SIP+D2U" "" _sip._udp.example.com.')
  })

  it("sshfp: names the key algorithm and hash", () => {
    const fp = "ab".repeat(32)
    expect(field("SSHFP", `4 2 ${fp}`, "Key algorithm")?.note).toBe("Ed25519")
    expect(field("SSHFP", `4 2 ${fp}`, "Fingerprint type")?.note).toBe("SHA-256")
    expect(field("SSHFP", `4 2 ${fp.toUpperCase()}`, "Fingerprint")?.value).toBe(fp)
  })

  it("caa: explains the tag and flags the critical bit", () => {
    expect(field("CAA", '0 issue "ca.example.com"', "Value")?.value).toBe("ca.example.com")
    expect(field("CAA", '0 issue "ca.example.com"', "Tag")?.note).toMatch(/issue certificates/)
    expect(field("CAA", '128 iodef "mailto:security@example.com"', "Flags")?.note).toMatch(
      /critical/
    )
    const bytes = [0, 5, ...ascii("issue"), ...ascii("ca.example.com")]
    expect(readRecord("CAA", generic(bytes)).text).toBe('0 issue "ca.example.com"')
  })

  it("ds and dnskey: the key tag computed here matches the ds that names it (rfc 4034 5.4)", () => {
    const ds = "60485 5 1 2BB183AF5F22588179A53B0A98631FAD1A292118"
    expect(field("DS", ds, "Algorithm")?.note).toBe("RSA/SHA-1")
    expect(field("DS", ds, "Digest type")?.note).toBe("SHA-1")
    expect(field("DS", ds, "Digest")?.value).toBe("2bb183af5f22588179a53b0a98631fad1a292118")
    expect(field("DNSKEY", RFC4034_DNSKEY, "Key tag")?.value).toBe("60485")
    expect(field("DNSKEY", RFC4034_DNSKEY, "Flags")?.note).toMatch(/ZSK/)
  })

  it("soa: names every timer and turns rname into a mailbox", () => {
    const soa = "ns1.example.com. hostmaster.example.com. 2026010101 7200 3600 1209600 300"
    expect(field("SOA", soa, "Responsible mailbox")?.note).toBe("hostmaster@example.com")
    expect(field("SOA", soa, "Refresh")?.note).toBe("2 h")
    expect(field("SOA", soa, "Expire")?.note).toBe("14 days")
    expect(readRecord("SOA", soa).text).toBe(
      "ns1.example.com hostmaster.example.com 2026010101 7200 3600 1209600 300"
    )
  })
})

describe("dig-style copy", () => {
  it("writes name TTL class type data with absolute names, one line per record", () => {
    const text = digText([
      { name: "example.com", type: "MX", ttl: 300, data: "10 mail.example.com." },
      { name: "www.example.com", type: "CNAME", ttl: 60, data: "example.com" },
      { name: "example.com", type: "TXT", ttl: 300, data: "v=spf1 -all" },
      { name: "example.com", type: "A", ttl: 300, data: "192.0.2.1" },
    ])
    expect(text.split("\n")).toEqual([
      "example.com.\t300\tIN\tMX\t10 mail.example.com.",
      "www.example.com.\t60\tIN\tCNAME\texample.com.",
      'example.com.\t300\tIN\tTXT\t"v=spf1 -all"',
      "example.com.\t300\tIN\tA\t192.0.2.1",
    ])
  })

  it("keeps the root target as a single dot", () => {
    expect(digLine({ name: "example.com", type: "HTTPS", ttl: 300, data: "1 . alpn=h2" })).toBe(
      "example.com.\t300\tIN\tHTTPS\t1 . alpn=h2"
    )
  })

  it("escapes what a zone file cannot hold as it is", () => {
    const line = (type: string, data: string) =>
      digLine({ name: "example.com", type, ttl: 60, data }).split("\t")[4]
    expect(line("TXT", 'caf\u00e9 "x"\n')).toBe('"caf\\195\\169 \\"x\\"\\010"')
    // an escaped dot belongs to the label, so dropping it would name another mailbox
    const soa = "ns1.example.com. john\\.doe.example.com. 1 7200 3600 1209600 300"
    expect(line("SOA", soa)).toBe(soa)
    expect(field("SOA", soa, "Responsible mailbox")?.note).toBe("john.doe@example.com")
  })

  it("splits a txt value over 255 bytes into the strings a zone file needs", () => {
    const line = digLine({ name: "example.com", type: "TXT", ttl: 60, data: "a".repeat(300) })
    expect(line.split("\t")[4]).toBe(`"${"a".repeat(255)}" "${"a".repeat(45)}"`)
  })
})

describe("words for people", () => {
  it("humanises a ttl to two units", () => {
    expect([0, 45, 300, 3600, 5400, 86400, 172800, 90061].map(ttlText)).toEqual([
      "0 s",
      "45 s",
      "5 min",
      "1 h",
      "1 h 30 min",
      "1 day",
      "2 days",
      "1 day 1 h",
    ])
  })

  it("names who runs mail, dns and an alias", () => {
    expect(mailProvider("aspmx.l.google.com.")).toBe("Google Workspace")
    expect(mailProvider("github-com.mail.protection.outlook.com")).toBe("Microsoft 365")
    expect(mailProvider("mail.example.com")).toBeNull()
    expect(nsProvider("ns-421.awsdns-52.com.")).toBe("Amazon Route 53")
    expect(nsProvider("dns1.p08.nsone.net")).toBe("NS1")
    expect(nsProvider("notcloudflare.com")).toBeNull()
    expect(nsProvider("ns1-04.azure-dns.com")).toBe("Azure DNS")
    expect(nsProvider("pdns196.ultradns.biz.")).toBe("UltraDNS")
    expect(aliasProvider("d111111abcdef8.cloudfront.net.")).toBe("Amazon CloudFront")
  })

  it("sends mail to the lowest preference, whatever the order of the answer (rfc 5321 5.1)", () => {
    const verisign = [
      "50 citadel.verisign.net.",
      "15 Pigeon.verisign.com.",
      "100 modor.verisign.net.",
      "15 eagle.verisign.com.",
    ]
    expect(mailRoute(verisign).who).toBe("pigeon.verisign.com and eagle.verisign.com")
    expect(mailRoute(verisign).hosts).toHaveLength(4)
    expect(mailRoute(["20 aspmx.l.google.com.", "9 mx1.paypal.example."])).toMatchObject({
      providers: [],
      who: "mx1.paypal.example",
    })
    // equal rank, and only one of them recognised
    expect(mailRoute(["5 mx1.feishu.cn.", "5 aspmx.l.google.com."]).who).toBe(
      "mx1.feishu.cn and Google Workspace"
    )
    expect(mailRoute(["1 a.x.", "1 b.x.", "1 c.x.", "1 d.x."]).who).toBe("a.x and 3 more servers")
    expect(mailRoute(["0 ."])).toEqual({ hosts: [], providers: [], who: "" })
  })

  it("says who an spf record lets in, whichever way it names them (rfc 7208)", () => {
    const note = (value: string) => txtMeaning("example.com", value)?.note
    expect(
      note("v=spf1 ip4:192.0.2.0/24 include:_spf.google.com include:mail.zendesk.com -all")
    ).toBe(
      "Lets Google Workspace, Zendesk, and the servers it lists itself send mail for the domain. Mail from anywhere else is rejected."
    )
    expect(note("v=spf1 +mx ip6:2001:db8::/32 ~all")).toBe(
      "Lets the servers it lists send mail for the domain. Mail from anywhere else is marked as suspect."
    )
    // "?" lets nobody in, and nothing after all counts
    expect(
      note("v=spf1 a:mx.example.com ?include:sent-via.netsuite.com -all include:x.example")
    ).toBe(
      "Lets the servers it lists send mail for the domain. Takes no position on mail from sent-via.netsuite.com. Mail from anywhere else is rejected."
    )
    expect(note("v=spf1 ~all")).toBe(
      "Names no servers that may send mail. Mail from anywhere is marked as suspect."
    )
    expect(note("v=spf1 include:_spf.google.com redirect=_spf.example.net")).toBe(
      "Lets Google Workspace send mail for the domain. For mail from anywhere else, the rules come from _spf.example.net."
    )
  })

  it("does not describe a tested dmarc policy as applied (rfc 9989 4.7)", () => {
    const note = (value: string) => txtMeaning("_dmarc.example.com", value)?.note
    expect(note("v=DMARC1; p=quarantine; sp=none; t=y; rua=mailto:a@example.com")).toMatch(
      /being tested \(t=y\).*delivered as usual/
    )
    expect(note("v=DMARC1; p=reject; t=y")).toMatch(/being tested.*to spam for now/)
    expect(note("v=DMARC1; p=reject; t=n")).toBe("Mail that fails the checks is refused.")
  })

  it("labels txt records by what they are for", () => {
    const label = (value: string, owner = "example.com") => txtMeaning(owner, value)?.label
    expect(label("v=spf1 include:_spf.google.com -all")).toBe("SPF")
    expect(txtMeaning("example.com", "v=spf1 include:_spf.google.com ~all")?.note).toBe(
      "Lets Google Workspace send mail for the domain. Mail from anywhere else is marked as suspect."
    )
    expect(txtMeaning("example.com", "v=spf1 -all")?.note).toMatch(/sends no mail/)
    expect(txtMeaning("example.com", "v=spf1 mx -all")?.note).toMatch(/anywhere else/)
    expect(txtMeaning("_dmarc.example.com", "v=DMARC1; p=reject")?.note).toMatch(/refused/)
    // sp must not be read as the policy
    expect(txtMeaning("_dmarc.example.com", "v=DMARC1; sp=reject; p=none")?.note).toMatch(
      /only reported/
    )
    expect(txtMeaning("example.com", "v=spf1 redirect=_spf.example.net")?.note).toBe(
      "The rules come from _spf.example.net."
    )
    expect(txtMeaning("example.com", "v=spf1 ip4:192.0.2.1")?.note).toMatch(/no all term/)
    expect(txtMeaning("a._domainkey.example.com", "v=DKIM1; p=")?.note).toMatch(/^Withdrawn/)
    // quotes published by mistake make mail servers skip the record
    const quoted = '"v=spf1 -all"'
    expect(readRecord("TXT", quoted).text).toBe(quoted)
    expect(label(quoted)).toBe("Not valid SPF")
    expect(label("MS=ms71454350")).toBe("Ownership proof for Microsoft 365")
    expect(label("atlassian-domain-verification=abc")).toBe("Ownership proof for Atlassian")
    expect(label("hello world")).toBeUndefined()
    expect(label("v=spf10 is not spf")).toBeUndefined()
  })

  it("turns a caa set into one sentence", () => {
    const caa = (...data: string[]) => caaSentence(data.map((entry) => ({ data: entry })))
    expect(
      caa('0 issue "letsencrypt.org"', '0 issue "digicert.com; cansignhttpexchanges=yes"')
    ).toBe("Only Let's Encrypt and DigiCert may issue certificates for this name.")
    expect(caa('0 issue ";"')).toBe("No authority may issue certificates for this name.")
    expect(caa('0 issue "letsencrypt.org"', '0 issuewild ";"')).toMatch(/issue wildcard/)
    expect(caa('0 issuewild ";"')).toBe("No authority may issue wildcard certificates.")
    expect(caa('0 iodef "mailto:a@example.com"')).toBeNull()
  })

  it("says what a null mx, a private address and an https record mean", () => {
    const note = (type: string, data: string) =>
      recordNote({ name: "example.com", type, ttl: 60, data })
    expect(note("MX", "0 .")).toMatch(/accepts no mail/)
    expect(note("A", "192.168.1.1")).toMatch(/^A private address/)
    expect(note("A", "0.0.0.0")).toMatch(/^Leads nowhere/)
    expect(note("A", "127.0.0.1")).toMatch(/their own device/)
    expect(note("A", "8.8.8.8")).toBeNull()
    expect(note("HTTPS", "1 . alpn=h3,h2 ech=AEX+DQ==")).toMatch(/HTTP\/3 and HTTP\/2.*Encrypted/)
  })
})

describe("comparing two resolvers", () => {
  it("gives one spelling to the same value", () => {
    expect(canonicalValue("MX", "10 Mail.Example.com.")).toBe("10 mail.example.com")
    expect(canonicalValue("HTTPS", '1 . alpn="h3,h2" ipv4hint=192.0.2.1')).toBe(
      canonicalValue("HTTPS", "1 . alpn=h3,h2 ipv4hint=192.0.2.1")
    )
    expect(canonicalValue("DS", "2371 13 2 3299 6839A6")).toBe("2371 13 2 32996839a6")
    // base64 and txt keep their case
    expect(canonicalValue("DNSKEY", "257 3 13 AbC dEf")).toBe("257 3 13 AbCdEf")
    expect(canonicalValue("TXT", "Token=AbC")).toBe("Token=AbC")
  })

  it("offers no type the wire format cannot ask for", () => {
    for (const type of RECORD_TYPES) expect(RR_TYPES[type], type).toBeGreaterThan(0)
  })
})
