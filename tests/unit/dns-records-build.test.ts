import { createHash, createPrivateKey, createPublicKey } from "node:crypto"
import { describe, expect, it } from "vitest"
import { buildBimi, readBimiState } from "@/lib/dns-records-build/bimi"
import { buildCaa, CAA_START, caaRowError, readCaaState } from "@/lib/dns-records-build/caa"
import { sameValue } from "@/lib/dns-records-build/current"
import {
  buildDkim,
  createKeyPair,
  DKIM_START,
  readDkimRecord,
  readKeyText,
} from "@/lib/dns-records-build/dkim"
import { buildDmarc, DMARC_START, readDmarcState } from "@/lib/dns-records-build/dmarc"
import {
  buildMtaSts,
  MTA_STS_START,
  policyId,
  readStsLink,
  stsLink,
} from "@/lib/dns-records-build/mta-sts"
import {
  formatRecords,
  isHostName,
  isMailbox,
  readHost,
  shortName,
  splitTxt,
  type BuiltRecord,
  type Draft,
} from "@/lib/dns-records-build/record"
import {
  buildSrv,
  buildSvcb,
  readSrvRows,
  readSvcbState,
  SRV_START,
  SVCB_START,
} from "@/lib/dns-records-build/service"
import { buildSpf, readSpfState, toSpfTerm } from "@/lib/dns-records-build/spf"
import { buildTlsRpt, readTlsRptState } from "@/lib/dns-records-build/tls-rpt"
import {
  buildTlsa,
  pickCertificate,
  readCertificates,
  readTlsaState,
  TLSA_START,
  tlsaData,
} from "@/lib/dns-records-build/tlsa"
import { readPolicy } from "@/lib/email/transport"

const valueOf = (draft: Draft) => draft.records[0]?.value
const errors = (draft: Draft) =>
  draft.problems.filter((problem) => problem.level === "error").map((problem) => problem.text)

describe("output formats", () => {
  const long: BuiltRecord = {
    name: "s._domainkey.example.com",
    type: "TXT",
    value: `v=DKIM1; k=rsa; p=${"A".repeat(400)}`,
  }

  it("splits at 255 bytes, not characters, and loses nothing", () => {
    const chunks = splitTxt(long.value)
    expect(chunks.map((chunk) => chunk.length)).toEqual([255, 163])
    expect(chunks.join("")).toBe(long.value)
    const accents = splitTxt("é".repeat(200))
    expect(accents.every((chunk) => Buffer.byteLength(chunk) <= 255)).toBe(true)
    expect(accents.join("")).toBe("é".repeat(200))
    expect(splitTxt("")).toEqual([""])
  })

  it("writes a zone line and the route 53 console value as quoted strings", () => {
    const [first, second] = splitTxt(long.value)
    expect(formatRecords([long], "zone")).toBe(
      `s._domainkey.example.com. 3600 IN TXT "${first}" "${second}"`
    )
    expect(formatRecords([long], "route53")).toBe(`"${first}" "${second}"`)
    expect(formatRecords([long], "fields")).toBe(long.value)
  })

  it("joins long strings the way the aws provider wants them", () => {
    const text = formatRecords([long], "terraform-aws")
    expect(text).toContain('resource "aws_route53_record" "s_domainkey_example_com_txt"')
    expect(text).toContain('A\\"\\"A')
  })

  it("puts values of one name into one aws resource", () => {
    const { records } = buildCaa(
      { rows: [...CAA_START.rows, { id: "2", critical: false, tag: "issuewild", value: ";" }] },
      "example.com"
    )
    const text = formatRecords(records, "terraform-aws")
    expect(text.match(/resource /g)).toHaveLength(1)
    expect(text).toContain('"0 issue \\"letsencrypt.org\\"",')
    expect(text).toContain('"0 issuewild \\";\\"",')
  })

  it("gives cloudflare the parts of structured records", () => {
    const parse = (record: BuiltRecord) => JSON.parse(formatRecords([record], "cloudflare"))
    expect(parse({ name: "example.com", type: "CAA", value: '0 issue "pki.goog"' }).data).toEqual({
      flags: 0,
      tag: "issue",
      value: "pki.goog",
    })
    expect(parse({ name: "x", type: "SRV", value: "10 5 443 sip.example.com." }).data).toEqual({
      priority: 10,
      weight: 5,
      port: 443,
      target: "sip.example.com",
    })
    expect(parse({ name: "x", type: "TXT", value: "a" }).content).toBe('"a"')
    const terraform = formatRecords(
      [{ name: "x", type: "TXT", value: "v=spf1 exists:%{i}.x" }],
      "terraform-cloudflare"
    )
    expect(terraform).toContain("%%{i}")
  })

  it("shortens names for panels that add the domain", () => {
    expect(shortName("example.com", "example.com")).toBe("@")
    expect(shortName("_dmarc.example.com", "example.com")).toBe("_dmarc")
  })

  it("knows host names and mailboxes", () => {
    expect(["a.example", "_x.a.example", "a.example."].every(isHostName)).toBe(true)
    expect(["localhost", "192.0.2.1", "a..b", "-a.example"].some(isHostName)).toBe(false)
    expect(isMailbox("a.b+c@example.com")).toBe(true)
    expect(["a", "a@b", "a@b@c.example", "a b@c.example"].some(isMailbox)).toBe(false)
  })
})

describe("the domain field", () => {
  it.each([
    ["https://www.example.com/a?b", "www.example.com"],
    ["someone@example.com", "example.com"],
    ["_dmarc.example.com.", "example.com"],
    ["s1._domainkey.example.com", "example.com"],
    ["_25._tcp.mx.example.com", "mx.example.com"],
    // these two hold records of their own
    ["_spf.example.com", "_spf.example.com"],
    ["_8443._https.example.com", "_8443._https.example.com"],
    ["m\u00fcnchen.example", "xn--mnchen-3ya.example"],
  ])("reads %s as %s", (input, host) => {
    expect(readHost(input)).toBe(host)
  })
})

describe("spf", () => {
  it("merges two published records, so neither one's senders get lost", () => {
    expect(readSpfState(["v=spf1 mx include:a.example -all", "v=spf1 mx a ~all"])).toEqual({
      terms: ["mx", "include:a.example", "a"],
      all: "~",
    })
  })

  it("keeps the first all of a record, the only one a receiver reads", () => {
    // rfc 7208 section 5.1
    expect(readSpfState(["v=spf1 mx -all ~all"])).toEqual({ terms: ["mx"], all: "-" })
    expect(readSpfState(["v=spf1 mx -all include:a.example ~all"])!.all).toBe("-")
    expect(readSpfState(["v=spf1 mx ~all -all"])!.all).toBe("~")
  })

  it("says when a sender it keeps stood where receivers do not look", () => {
    const notes = (text: string) =>
      buildSpf(readSpfState([text])!, "example.com").problems.filter(
        ({ level }) => level === "note"
      )
    expect(notes("v=spf1 mx -all include:a.example exp=b.example")).toHaveLength(1)
    expect(notes("v=spf1 mx -all include:a.example exp=b.example")[0].text).toMatch(
      /has include:a\.example after its all term/
    )
    expect(notes("v=spf1 mx include:a.example -all exp=b.example")).toEqual([])
  })

  it("follows a redirect only without an all term, and says so", () => {
    const terms = ["redirect=_spf.mail.example"]
    const alone = buildSpf({ terms, all: "none" }, "example.com")
    expect(alone).toMatchObject({ lookups: 1, uncounted: ["_spf.mail.example"] })
    expect(alone.summary).toBe(
      "The record of _spf.mail.example decides about all mail as example.com."
    )
    expect(buildSpf({ terms, all: "-" }, "example.com")).toMatchObject({
      lookups: 0,
      uncounted: [],
    })
  })

  it("does not list a refused address as a sender", () => {
    const draft = buildSpf({ terms: ["-ip4:192.0.2.1", "mx"], all: "-" }, "example.com")
    expect(draft.summary).toBe(
      "Mail as example.com may come from the mail servers of this domain. Mail from anywhere else fails."
    )
  })

  it("round-trips a published record", () => {
    const text = "v=spf1 mx ip4:192.0.2.0/24 include:_spf.google.com -all"
    const state = readSpfState(["other", text])
    expect(state).toEqual({
      terms: ["mx", "ip4:192.0.2.0/24", "include:_spf.google.com"],
      all: "-",
    })
    expect(valueOf(buildSpf(state!, "example.com"))).toBe(text)
    expect(readSpfState(["nothing"])).toBeNull()
    // two records pasted as one
    expect(readSpfState(["v=spf1 mx v=spf1 a ~all"])).toEqual({ terms: ["mx", "a"], all: "~" })
  })

  it.each([
    ["192.0.2.10", "ip4:192.0.2.10"],
    ["192.0.2.0/24", "ip4:192.0.2.0/24"],
    ["2001:db8::1", "ip6:2001:db8::1"],
    ["SendGrid", "include:sendgrid.net"],
    ["spf.example.net", "include:spf.example.net"],
    ["a:mail.example.com", "a:mail.example.com"],
    ["[2001:db8::1]", "ip6:2001:db8::1"],
    ["ip6:[2001:db8::]/32", "ip6:2001:db8::/32"],
  ])("turns %s into a term", (input, term) => {
    expect(toSpfTerm(input)).toEqual({ term })
  })

  it.each([
    "nonsense",
    "192.0.2.0/40",
    "include:",
    "a:198.51.100.7",
    "a:mail",
    "a:2001:db8::1",
    "[2001:db8::1]:25",
    // several terms are several entries
    "include:sendgrid.net include:mailgun.org",
  ])("explains why %s is not one", (input) => {
    expect(toSpfTerm(input)).toHaveProperty("error")
  })

  it("budgets lookups, and says which includes are not counted yet", () => {
    const state = { terms: ["mx", "include:a.example", "include:b.example"], all: "~" as const }
    const before = buildSpf(state, "example.com")
    expect(before).toMatchObject({ lookups: 3, uncounted: ["a.example", "b.example"] })
    const after = buildSpf(state, "example.com", { "a.example": 6, "b.example": 2 })
    expect(after).toMatchObject({ lookups: 11, uncounted: [] })
    expect(errors(after).join()).toMatch(/11 DNS lookups.*the servers listed after that fails/)
  })

  it("gives only a minimum of lookups for an include that depends on the sender", () => {
    const draft = buildSpf({ terms: ["include:%{i}.x.example"], all: "~" }, "example.com")
    expect(draft).toMatchObject({ lookups: 1, atLeast: true, uncounted: [] })
    const state = { terms: ["include:a.example"], all: "~" as const }
    const over = buildSpf(state, "example.com", { "a.example": 10 }, ["a.example"])
    expect(over).toMatchObject({ lookups: 11, atLeast: true, uncounted: [] })
    expect(errors(over).join()).toMatch(/needs at least 11 DNS lookups/)
  })

  it("warns about +all, and about a sender that lets everyone in", () => {
    expect(errors(buildSpf({ terms: [], all: "+" }, "example.com")).join()).toMatch(/every server/)
    const terms = ["exists:host.example", "ip4:0.0.0.0/0", "ip4:192.0.2.1"]
    expect(errors(buildSpf({ terms, all: "-" }, "example.com"))).toEqual([
      expect.stringMatching(/^exists:host.example lets every server send as you, as long as/),
      expect.stringMatching(/^ip4:0.0.0.0\/0 lets every server that sends over IPv4 send as you/),
    ])
  })
})

describe("dmarc", () => {
  it("writes tags in a stable order and only when they differ from the default", () => {
    expect(valueOf(buildDmarc({ ...DMARC_START, rua: "d@example.com" }, "example.com"))).toBe(
      "v=DMARC1; p=none; rua=mailto:d@example.com"
    )
    expect(
      valueOf(
        buildDmarc(
          {
            ...DMARC_START,
            p: "reject",
            np: "reject",
            rua: "a@example.com b@example.com",
            aspf: "s",
            testing: true,
          },
          "example.com"
        )
      )
    ).toBe(
      "v=DMARC1; p=reject; np=reject; rua=mailto:a@example.com,mailto:b@example.com; aspf=s; t=y"
    )
  })

  it("starts from a published record and drops tags dmarc no longer has", () => {
    const state = readDmarcState([
      "v=DMARC1; p=quarantine; pct=50; rua=mailto:d@other.example!10m; fo=1; ruf=mailto:f@example.com",
    ])!
    const draft = buildDmarc(state, "example.com")
    expect(valueOf(draft)).toBe(
      "v=DMARC1; p=quarantine; rua=mailto:d@other.example; ruf=mailto:f@example.com; fo=1"
    )
    const notes = draft.problems.map((problem) => problem.text).join("\n")
    expect(notes).toMatch(/Left out pct/)
    expect(notes).toMatch(/example\.com\._report\._dmarc\.other\.example/)
  })

  it("needs no consent inside one organization", () => {
    const draft = buildDmarc({ ...DMARC_START, rua: "d@reports.example.com" }, "shop.example.com")
    expect(draft.problems.map((problem) => problem.text).join()).not.toMatch(/has to agree/)
  })

  it("names a bad report address", () => {
    expect(errors(buildDmarc({ ...DMARC_START, rua: "nope" }, "example.com")).join()).toMatch(
      /nope/
    )
  })
})

describe("dkim", () => {
  it("makes an rsa pair whose halves belong together", async () => {
    const pair = await createKeyPair("rsa")
    const spki = createPublicKey(createPrivateKey(pair.privateKey)).export({
      type: "spki",
      format: "der",
    })
    expect(spki.toString("base64")).toBe(pair.publicKey)
    const draft = buildDkim({ ...DKIM_START, publicKey: pair.publicKey }, "example.com")
    expect(draft.records[0].name).toBe("mail._domainkey.example.com")
    expect(valueOf(draft)).toBe(`v=DKIM1; k=rsa; p=${pair.publicKey}`)
    expect(errors(draft)).toEqual([])
    expect(readKeyText(valueOf(draft))).toEqual({ algorithm: "rsa", publicKey: pair.publicKey })
  })

  it("publishes the bare 32 bytes of an ed25519 key", async () => {
    const pair = await createKeyPair("ed25519")
    expect(Buffer.from(pair.publicKey, "base64")).toHaveLength(32)
    const spki = createPublicKey(createPrivateKey(pair.privateKey)).export({
      type: "spki",
      format: "pem",
    })
    expect(readKeyText(String(spki))).toEqual({ algorithm: "ed25519", publicKey: pair.publicKey })
    expect(
      errors(
        buildDkim({ ...DKIM_START, algorithm: "ed25519", publicKey: pair.publicKey }, "x.example")
      )
    ).toEqual([])
  })

  it("keeps the flags of a record it starts from", () => {
    const key = Buffer.alloc(32, 7).toString("base64")
    const value = `v=DKIM1; k=ed25519; t=y:s; p=${key}`
    const state = { ...DKIM_START, ...readDkimRecord(value) }
    expect(state).toMatchObject({ testing: true, strict: true })
    expect(valueOf(buildDkim(state, "example.com"))).toBe(value)
  })

  it("refuses a private key and never echoes it", async () => {
    const pair = await createKeyPair("ed25519")
    const outcome = readKeyText(pair.privateKey)
    expect(outcome).toHaveProperty("error")
    expect(JSON.stringify(outcome)).not.toContain(pair.privateKey.split("\n")[1])
  })

  it("has no record before there is a key", () => {
    expect(buildDkim(DKIM_START, "example.com").records).toEqual([])
    expect(errors(buildDkim({ ...DKIM_START, selector: "a b" }, "example.com")).join()).toMatch(
      /selector/
    )
  })
})

describe("caa", () => {
  it("round-trips records, also from a zone file line", () => {
    const state = readCaaState([
      '0 issue "letsencrypt.org; validationmethods=dns-01"',
      "example.com. 300 IN CAA 128 issuewild ;",
    ])!
    const draft = buildCaa(state, "example.com")
    expect(draft.records.map((record) => record.value)).toEqual([
      '0 issue "letsencrypt.org; validationmethods=dns-01"',
      '128 issuewild ";"',
    ])
    expect(draft.summary).toBe(
      "Only Let's Encrypt may issue certificates for example.com. Wildcard certificates are not allowed."
    )
  })

  it("adds mailto to a report mailbox and refuses a url as an authority", () => {
    const row = { critical: false, tag: "iodef", value: "sec@example.com" }
    expect(caaRowError(row)).toBeNull()
    expect(valueOf(buildCaa({ rows: [{ ...row, id: "1" }] }, "example.com"))).toBe(
      '0 iodef "mailto:sec@example.com"'
    )
    expect(
      caaRowError({ critical: false, tag: "issue", value: "https://letsencrypt.org" })
    ).toMatch(/authority's domain/)
  })
})

const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBtjCCAVugAwIBAgITBmyf1XSXNmY/Owua2eiedgPySjAKBggqhkjOPQQDAjA5
MQswCQYDVQQGEwJVUzEPMA0GA1UEChMGQW1hem9uMRkwFwYDVQQDExBBbWF6b24g
Um9vdCBDQSAzMB4XDTE1MDUyNjAwMDAwMFoXDTQwMDUyNjAwMDAwMFowOTELMAkG
A1UEBhMCVVMxDzANBgNVBAoTBkFtYXpvbjEZMBcGA1UEAxMQQW1hem9uIFJvb3Qg
Q0EgMzBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABCmXp8ZBf8ANm+gBG1bG8lKl
ui2yEujSLtf6ycXYqm0fc4E7O5hrOXwzpcVOho6AF2hiRVd9RFgdszflZwjrZt6j
QjBAMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgGGMB0GA1UdDgQWBBSr
ttvXBp43rDCGB5Fwx5zEGbF4wDAKBggqhkjOPQQDAgNJADBGAiEA4IWSoxe3jfkr
BqWTrBqYaGFy+uGh0PsceGCmQ5nFuMQCIQCcAu/xlJyzlvnrxir4tiz+OpAUFteM
YyRIHN8wfdVoOw==
-----END CERTIFICATE-----`

describe("tlsa", () => {
  it("hashes the key or the whole certificate, as openssl does", async () => {
    const read = readCertificates(CERTIFICATE)
    if (!("chain" in read)) throw new Error(read.error)
    const spki = createPublicKey(CERTIFICATE).export({ type: "spki", format: "der" })
    const der = Buffer.from(CERTIFICATE.replace(/-----[^-]+-----|\s/g, ""), "base64")
    const sha = (algorithm: string, data: Buffer) =>
      createHash(algorithm).update(data).digest("hex")
    expect(await tlsaData(read.chain, TLSA_START)).toBe(sha("sha256", spki))
    expect(await tlsaData(read.chain, { usage: 3, selector: 0, matching: 2 })).toBe(
      sha("sha512", der)
    )
    expect(await tlsaData(read.chain, { usage: 3, selector: 0, matching: 0 })).toBe(
      der.toString("hex")
    )
    expect(readCertificates("nonsense")).toHaveProperty("error")
  })

  it("does not pass off a server certificate as the authority", () => {
    const bytes = new Uint8Array()
    const server = { certificate: bytes, publicKey: bytes, authority: false }
    const issuer = { ...server, authority: true }
    expect(pickCertificate([server], 2)).toBeNull()
    expect(pickCertificate([server, issuer], 2)).toBe(issuer)
    expect(pickCertificate([issuer, server], 3)).toBe(server)
  })

  it("names the port, reads both resolver spellings and checks the hash length", () => {
    const hash = "ab".repeat(32)
    const state = readTlsaState([`3 1 1 ( ${hash.toUpperCase()} )`], "443")!
    const draft = buildTlsa(state, "example.com")
    expect(draft.records[0]).toEqual({
      name: "_443._tcp.example.com",
      type: "TLSA",
      value: `3 1 1 ${hash}`,
    })
    expect(errors(buildTlsa({ ...state, data: "abcd" }, "example.com")).join()).toMatch(/64 hex/)
    const pkix = buildTlsa({ ...state, usage: 1, port: "25" }, "mx.example.com")
    expect(pkix.problems.map((problem) => problem.text).join()).toMatch(/usage 2 and 3/)
  })
})

describe("mta-sts, tls reports and bimi", () => {
  it("writes a file the checker accepts, and a new id only when the file changes", () => {
    const state = { ...MTA_STS_START, mx: "mx: MX1.example.com.\n*.mail.example.com" }
    const draft = buildMtaSts(state, "example.com")
    expect(readPolicy(draft.file)).toEqual({
      mode: "testing",
      mx: ["mx1.example.com", "*.mail.example.com"],
      maxAge: 604800,
      problems: [],
    })
    expect(draft.file.split("\r\n")).toHaveLength(6)
    expect(valueOf(draft)).toMatch(/^v=STSv1; id=[a-z0-9]{16}$/)
    expect(valueOf(buildMtaSts(state, "example.com"))).toBe(valueOf(draft))
    expect(valueOf(buildMtaSts({ ...state, mode: "enforce" }, "example.com"))).not.toBe(
      valueOf(draft)
    )
    expect(policyId("a")).not.toBe(policyId("b"))
    expect(buildMtaSts(readStsLink(stsLink(state))!, "example.com").file).toBe(draft.file)
    expect(readStsLink("nonsense")).toBeNull()
    const live = { text: draft.file.replaceAll("\r\n", "\n"), id: "20240101" }
    expect(valueOf(buildMtaSts(state, "example.com", live))).toBe("v=STSv1; id=20240101")
    const changed = buildMtaSts({ ...state, mode: "enforce" }, "example.com", live)
    expect(valueOf(changed)).not.toContain("20240101")
  })

  it("round-trips tls reports and bimi", () => {
    const state = readTlsRptState(["v=TLSRPTv1; rua=mailto:t@example.com,https://r.example/x"])!
    expect(valueOf(buildTlsRpt(state, "example.com"))).toBe(
      "v=TLSRPTv1; rua=mailto:t@example.com,https://r.example/x"
    )
    const bimi = readBimiState(["v=BIMI1; l=https://x.example/l.svg; a=https://x.example/c.pem;"])!
    expect(valueOf(buildBimi(bimi, "example.com"))).toBe(
      "v=BIMI1; l=https://x.example/l.svg; a=https://x.example/c.pem;"
    )
    expect(
      errors(buildBimi({ logo: "http://x.example/l.png", certificate: "" }, "example.com"))
    ).toHaveLength(2)
  })
})

describe("srv and https", () => {
  it("round-trips srv rows", () => {
    const rows = readSrvRows(["100 1 5061 sipfed.online.lync.com.", "0 0 0 ."])!
    const { records } = buildSrv({ service: "_sip._tcp", rows }, "example.com")
    expect(records.map((record) => record.value)).toEqual([
      "100 1 5061 sipfed.online.lync.com.",
      "0 0 0 .",
    ])
    expect(records[0].name).toBe("_sip._tcp.example.com")
  })

  it("refuses an address as an srv target", () => {
    const [row] = SRV_START.rows
    const draft = buildSrv({ ...SRV_START, rows: [{ ...row, target: "192.0.2.1" }] }, "example.com")
    expect(draft.records).toEqual([])
    expect(errors(draft).join()).toMatch(/has to be a host name/)
  })

  it("names every server that shares the lowest srv priority", () => {
    const summary = (...values: string[]) =>
      buildSrv({ service: "_xmpp-client._tcp", rows: readSrvRows(values)! }, "example.com").summary
    const both = summary("10 10 5222 a.example.com.", "10 90 5222 b.example.com.")
    expect(both).toMatch(
      /a\.example\.com on port 5222 or b\.example\.com on port 5222, and the weights/
    )
    expect(both).not.toMatch(/first/)
    expect(summary("20 0 5222 b.example.com.", "10 0 5222 a.example.com.")).toMatch(
      /connect to a\.example\.com on port 5222 first\.$/
    )
  })

  it("does not promise a browser anything about a plain svcb record", () => {
    const state = { ...SVCB_START, type: "SVCB" as const, target: "dns.example.com", alpn: "dot" }
    const draft = buildSvcb(state, "_dns.example.com")
    expect(draft.summary).toBe(
      "Clients of this service reach _dns.example.com at dns.example.com with DNS over TLS."
    )
    expect(JSON.stringify(draft)).not.toMatch(/browser|HTTPS/i)
    expect(buildSvcb(SVCB_START, "example.com").summary).toMatch(/^Browsers.*straight to HTTPS\.$/)
  })

  it("round-trips an https record and keeps parameters it has no field for", () => {
    const state = readSvcbState([
      "1 . alpn=h3,h2 ipv4hint=104.16.132.229,104.16.133.229 ipv6hint=2606:4700::6810:84e5 ech=AEX+DQ==",
    ])!
    expect(state.other).toBe("ech=AEX+DQ==")
    expect(valueOf(buildSvcb(state, "example.com"))).toBe(
      '1 . alpn="h3,h2" ipv4hint=104.16.132.229,104.16.133.229 ipv6hint=2606:4700::6810:84e5 ech=AEX+DQ=='
    )
  })

  it("keeps parameters out of an alias and demands a target", () => {
    const alias = { ...SVCB_START, priority: "0", target: "cdn.example.net" }
    expect(valueOf(buildSvcb(alias, "example.com"))).toBe("0 cdn.example.net.")
    expect(errors(buildSvcb({ ...alias, target: "." }, "example.com")).join()).toMatch(/target/)
    const bracketed = { ...SVCB_START, ipv6: "[2001:db8::1]" }
    expect(errors(buildSvcb(bracketed, "example.com")).join()).toMatch(/not an IPv6 address/)
  })
})

describe("comparing with what is published", () => {
  it("ignores spacing, case, quotes and trailing dots, but not a different value", () => {
    expect(sameValue('0 issue "pki.goog"', "0  issue pki.goog")).toBe(true)
    expect(sameValue("10 5 443 a.example.", "10 5 443 a.example")).toBe(true)
    expect(sameValue("v=DMARC1; p=none;", "v=DMARC1;p=none")).toBe(true)
    expect(sameValue("v=spf1 ~all", "v=spf1 -all")).toBe(false)
  })
})
