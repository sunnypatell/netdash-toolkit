import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import type { TlsInfo } from "@/lib/net/globalping/types"
import {
  caaPolicy,
  checkTls,
  failureClause,
  parseTargetList,
  parseTlsTarget,
  placeFindings,
  servedFromProbe,
  type TlsCheck,
} from "@/lib/net/providers/tls"
import { NetError } from "@/lib/net/request"
import { expiryCalendar, renewDay } from "@/lib/x509/calendar"
import { dateState, validityText } from "@/lib/x509/dates"
import {
  allowedIssuers,
  caaFindings,
  caaText,
  findServed,
  hstsText,
  issuedFindings,
  parseCaa,
  servedFindings,
  tlsVerdict,
  type IssuedCertificate,
  type TlsObservation,
} from "@/lib/x509/live"

const NOW = Date.UTC(2026, 11, 24, 21)
const DAY = 86_400_000
const ids = (findings: { id: string }[]) => findings.map(({ id }) => id)

// the tls object globalping returned for *.badssl.com on 2026-12-24
const BADSSL: TlsInfo = {
  authorized: false,
  error: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  protocol: "TLSv1.2",
  cipherName: "ECDHE-RSA-AES128-GCM-SHA256",
  createdAt: "2026-12-01T20:02:53.000Z",
  expiresAt: "2027-03-01T20:02:52.000Z",
  issuer: { C: "US", O: "Let's Encrypt", CN: "YR2" },
  subject: { CN: "*.badssl.com", alt: "DNS:*.badssl.com, DNS:badssl.com" },
  keyType: "RSA",
  keyBits: 2048,
  serialNumber: "05:EB:5F:27:7C:58:B6:09:54:38:9C:08:1E:5E:57:AA:34:FA",
  fingerprint256:
    "8D:EA:B5:2F:11:B0:C1:4F:BB:23:E1:69:1A:DB:30:D6:ED:63:C0:FE:C5:07:1C:90:3B:92:C9:9F:E4:AD:71:38",
  publicKey: null,
}

function seen(host: string, tls: Partial<TlsInfo> = {}, extra: Partial<TlsObservation> = {}) {
  const info = { ...BADSSL, ...tls }
  return {
    host,
    port: 443,
    certificate: servedFromProbe(info),
    trust: info.authorized ? "trusted" : "untrusted",
    error: info.error,
    protocol: info.protocol,
    cipher: info.cipherName,
    ...extra,
  } as TlsObservation
}
const good = { authorized: true, error: undefined }

describe("the verdict", () => {
  it("says trusted, covered and how long in one sentence", () => {
    expect(tlsVerdict(seen("www.badssl.com", good), NOW)).toEqual({
      tone: "ok",
      sentence: "Valid for 66 more days, trusted, covers www.badssl.com.",
    })
  })

  it("warns once automatic renewal should already have happened", () => {
    const { tone, sentence } = tlsVerdict(seen("badssl.com", good), Date.UTC(2027, 1, 20))
    expect(tone).toBe("warning")
    expect(sentence).toMatch(/^Valid for 9 more days, trusted, covers badssl.com. Renew it now.$/)
  })

  it.each([
    [
      "expired.badssl.com",
      {
        error: "CERT_HAS_EXPIRED",
        createdAt: "2015-04-09T00:00:00Z",
        expiresAt: "2015-04-12T23:59:59Z",
      },
      "Expired 4,273 days ago, on 12 Apr 2015.",
    ],
    [
      "wrong.host.badssl.com",
      { error: "ERR_TLS_CERT_ALTNAME_INVALID" },
      "The certificate is for *.badssl.com and badssl.com, not wrong.host.badssl.com. Valid for 66 more days.",
    ],
    [
      "self-signed.badssl.com",
      { error: "DEPTH_ZERO_SELF_SIGNED_CERT" },
      "It is self-signed, so browsers refuse it. Valid for 66 more days.",
    ],
    [
      "untrusted-root.badssl.com",
      { error: "SELF_SIGNED_CERT_IN_CHAIN" },
      "Its chain ends in a root that browsers do not know. Valid for 66 more days.",
    ],
    [
      "private-ca.badssl.com",
      { error: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" },
      "Its chain does not lead to a root that browsers know. Valid for 66 more days.",
    ],
    [
      "incomplete-chain.badssl.com",
      {},
      "The server does not send the intermediate certificate, so many clients refuse it. Valid for 66 more days.",
    ],
  ])("%s", (host, tls, sentence) => {
    expect(tlsVerdict(seen(host, tls), NOW)).toEqual({ tone: "bad", sentence })
  })

  it("finds a name mismatch and expiry that openssl hid behind its first error", () => {
    const both = seen("other.org", { expiresAt: "2026-12-10T00:00:00Z" })
    expect(tlsVerdict(both, NOW).sentence).toMatch(
      /^Expired 14 days ago.*not other.org.*intermediate/
    )
    expect(ids(servedFindings(both, NOW)).slice(0, 3)).toEqual(["dates", "host", "chain"])
  })

  it("never says trusted when the fault is further up the chain", () => {
    const above = seen("badssl.com", { error: "CERT_HAS_EXPIRED" })
    expect(tlsVerdict(above, NOW)).toEqual({
      tone: "bad",
      sentence:
        "A CA certificate in its chain has expired, so clients refuse it. Valid for 66 more days.",
    })
    expect(servedFindings(above, NOW)[0]).toMatchObject({ id: "chain", severity: "broken" })
    for (const error of ["CERT_NOT_YET_VALID", "ERR_TLS_CERT_ALTNAME_INVALID", undefined]) {
      expect(tlsVerdict(seen("badssl.com", { error }), NOW).tone, error).toBe("bad")
    }
  })

  it("lets a revocation overrule everything else", () => {
    expect(tlsVerdict(seen("badssl.com", good), NOW, true)).toEqual({
      tone: "bad",
      sentence: "Its CA has revoked it. Valid for 66 more days.",
    })
  })

  it("never calls an unchecked certificate trusted", () => {
    const { tone, sentence } = tlsVerdict(
      seen("badssl.com", { error: undefined }, { trust: "unchecked" }),
      NOW
    )
    expect(tone).toBe("unknown")
    expect(sentence).toContain("was not checked")
  })

  it("asks for a renewal even where trust was not checked", () => {
    const unchecked = seen("badssl.com", { error: undefined }, { trust: "unchecked" })
    expect(tlsVerdict(unchecked, Date.UTC(2027, 1, 20))).toEqual({
      tone: "warning",
      sentence:
        "Valid for 9 more days and covers badssl.com. Renew it now. Whether browsers trust its issuer was not checked.",
    })
  })

  it("does not read a common name as coverage", () => {
    const bare = seen("legacy.example.com", { ...good, subject: { CN: "legacy.example.com" } })
    expect(tlsVerdict(bare, NOW).tone).toBe("bad")
  })
})

describe("what to fix", () => {
  it("is quiet when the setup is right", () => {
    const hsts = "max-age=31536000; includeSubDomains; preload"
    expect(servedFindings(seen("badssl.com", good, { hsts }), NOW)).toEqual([])
    expect(hstsText(hsts)).toBe("365 days, subdomains, preload")
    // chromium keeps no rule for longer
    expect(hstsText("max-age=63072000; preload")).toBe("730 days (365 in Chrome), preload")
  })

  it("explains why a wildcard misses a deeper name", () => {
    const [finding] = servedFindings(seen("a.b.badssl.com", good), NOW)
    expect(finding.why).toContain("*.b.badssl.com")
    const wildcard = { ...good, subject: { CN: "x", alt: "DNS:*.badssl.com" } }
    const [bare] = servedFindings(seen("badssl.com", wildcard), NOW)
    expect(bare.why).toMatch(/not badssl.com itself/)
  })

  it("counts only the names a host can match", () => {
    const alt = "DNS:a.com, IP Address:2606:4700:0:0:0:0:0:1, URI:https://b.com/id, email:x@c.com"
    expect(servedFromProbe({ ...BADSSL, subject: { CN: "a.com", alt } }).names).toEqual([
      "a.com",
      "2606:4700::1",
    ])
  })

  it("reads hsts the way browsers do and never rounds it down to nothing", () => {
    const title = (hsts: string) =>
      servedFindings(seen("badssl.com", good, { hsts }), NOW)[0]?.title
    expect(title("includeSubDomains; max-age=31536000")).toBeUndefined()
    // rfc 6797 6.1: directives are parted by semicolons, so browsers ignore these
    for (const line of [
      "max-age=31536000,includeSubDomains",
      "max-age=31536000; includeSubDomains, max-age=31536000; includeSubDomains",
    ]) {
      expect(hstsText(line)).toMatch(/^Set, but not valid/)
      expect(title(line)).toBe("HSTS is not on")
    }
    expect(title("max-age=300")).toBe("HSTS lasts only 300 seconds")
    expect(title("max-age=7200")).toBe("HSTS lasts only 2 hours")
  })

  it("flags old protocols, weak ciphers and missing hsts, and leaves hsts alone when unseen", () => {
    const old = { ...good, protocol: "TLSv1", cipherName: "AES128-SHA" }
    expect(ids(servedFindings(seen("badssl.com", old, { hsts: null }), NOW))).toEqual([
      "cipher",
      "protocol",
      "hsts",
    ])
    expect(ids(servedFindings(seen("badssl.com", good), NOW))).toEqual([])
    const list = [
      { name: "TLSv1.1", supported: true },
      { name: "TLSv1.2", supported: true },
      { name: "TLSv1.3", supported: true },
    ]
    const [finding] = servedFindings(seen("badssl.com", good, { protocols: list }), NOW)
    expect(finding.title).toBe("The server still accepts TLSv1.1")
  })
})

describe("the public logs", () => {
  const issued = (extra: Partial<IssuedCertificate>): IssuedCertificate => ({
    id: "1",
    sha256: null,
    names: ["*.badssl.com"],
    issuer: "Let's Encrypt",
    caaDomains: ["letsencrypt.org"],
    validFrom: Date.parse(BADSSL.createdAt),
    validTo: Date.parse(BADSSL.expiresAt),
    revoked: false,
    ...extra,
  })
  const live = issued({ sha256: BADSSL.fingerprint256.replaceAll(":", "").toLowerCase() })
  const served = servedFromProbe(BADSSL)
  const check = (certificates: IssuedCertificate[], now = NOW) =>
    issuedFindings({ certificates, complete: true }, served, "www.badssl.com", now)

  it("notices a renewal that never reached the server", () => {
    const renewed = issued({
      id: "2",
      validFrom: Date.UTC(2027, 0, 30),
      validTo: Date.UTC(2027, 3, 30),
    })
    expect(ids(check([live, renewed], Date.UTC(2027, 1, 20)))).toEqual(["not-deployed"])
    // an overlap this early is only a renewal waiting its turn
    expect(check([live, renewed], NOW)).toEqual([])
  })

  it("knows the served one when the log only has its precertificate", () => {
    const logged = issued({ sha256: "ab".repeat(32), names: ["badssl.com", "*.badssl.com"] })
    expect(findServed({ certificates: [logged], complete: true }, served)).toBe(logged)
    const twins = [logged, issued({ ...logged, id: "2" })]
    expect(findServed({ certificates: twins, complete: true }, served)).toBeUndefined()
    expect(findServed({ certificates: [issued({})], complete: true }, served)).toBeUndefined()
  })

  it("points at another issuer and at a revocation", () => {
    const other = issued({ id: "3", issuer: "Google Trust Services" })
    expect(check([live, other])[0].title).toBe(
      "Google Trust Services has also issued 1 current certificate for this name"
    )
    expect(ids(check([{ ...live, revoked: true }]))).toEqual(["revoked"])
    expect(
      check([live, issued({ id: "4", issuer: "Other CA", names: ["mail.badssl.com"] })])
    ).toEqual([])
  })

  it("reads caa in both spellings and judges the issuer by it", () => {
    expect(parseCaa('0 issue "letsencrypt.org; validationmethods=dns-01"')).toEqual({
      flags: 0,
      tag: "issue",
      value: "letsencrypt.org; validationmethods=dns-01",
    })
    expect(parseCaa("\\# 15 00 05 69 73 73 75 65 70 6b 69 2e 67 6f 6f 67")).toEqual({
      flags: 0,
      tag: "issue",
      value: "pki.goog",
    })
    const policy = (...values: [string, string][]) => ({
      domain: "badssl.com",
      records: values.map(([tag, value]) => ({ flags: 0, tag, value })),
    })
    expect(allowedIssuers(policy(["issue", ";"]))).toEqual([])
    expect(allowedIssuers(policy(["iodef", "mailto:x@y.z"]))).toBeNull()
    expect(allowedIssuers(policy(["issue", "a.org"], ["issuewild", "b.org"]), true)).toEqual([
      "b.org",
    ])

    expect(caaFindings(policy(["issue", "letsencrypt.org"]), live, "x.badssl.com")).toEqual([])
    const [refused] = caaFindings(policy(["issue", "pki.goog"]), live, "x.badssl.com")
    expect(refused).toMatchObject({ severity: "risk", evidence: "badssl.com: pki.goog" })
    const [open] = caaFindings({ domain: null, records: [] }, live, "x.badssl.com")
    expect(open.fix).toBe('x.badssl.com. IN CAA 0 issue "letsencrypt.org"')
    const [unknown] = caaFindings({ domain: null, records: [] }, undefined, "x.badssl.com")
    expect(unknown.fix).toBeUndefined()
  })

  it("judges plain names and wildcards by their own caa rule (rfc 8659 4.3)", () => {
    const policy = (issue: string[], issuewild: string[]) => ({
      domain: "badssl.com",
      records: [
        ...issue.map((value) => ({ flags: 0, tag: "issue", value })),
        ...issuewild.map((value) => ({ flags: 0, tag: "issuewild", value })),
      ],
    })
    const OURS = "letsencrypt.org"
    const fixes = (issue: string[], issuewild: string[], names = ["badssl.com", "*.badssl.com"]) =>
      caaFindings(policy(issue, issuewild), { ...live, names }, "badssl.com").map(({ fix }) => fix)
    expect(fixes([OURS], ["pki.goog"])).toEqual([`badssl.com. IN CAA 0 issuewild "${OURS}"`])
    expect(fixes([OURS], [";"])).toEqual([`badssl.com. IN CAA 0 issuewild "${OURS}"`])
    expect(fixes(["pki.goog"], [OURS])).toEqual([`badssl.com. IN CAA 0 issue "${OURS}"`])
    expect(fixes(["pki.goog"], [OURS], ["*.badssl.com"])).toEqual([])
    expect(fixes(["pki.goog"], [])).toHaveLength(1)
    expect(fixes(["pki.goog"], ["pki.goog"])).toHaveLength(2)

    expect(caaText(policy([OURS], []))).toBe(`Only ${OURS}`)
    expect(caaText(policy([OURS], [";"]))).toBe(`Only ${OURS}. Wildcards: no CA may issue`)
    expect(caaText(policy([], ["pki.goog"]))).toBe(
      "No limit: any CA may issue. Wildcards: only pki.goog"
    )
  })
})

describe("dates", () => {
  const life = (days: number, left: number) => ({
    validFrom: NOW - (days - left) * DAY,
    validTo: NOW + left * DAY,
  })
  it("scales soon to the lifetime", () => {
    expect(dateState(life(90, 25), NOW)).toBe("current")
    expect(dateState(life(90, 20), NOW)).toBe("soon")
    expect(dateState(life(6, 3), NOW)).toBe("current")
    expect(dateState(life(6, 1), NOW)).toBe("soon")
    expect(dateState(life(398, 30), NOW)).toBe("current")
  })
  it("counts the last hours and the first ones after", () => {
    expect(validityText({ validFrom: 0, validTo: NOW + 3 * 3_600_000 + 1 }, NOW)).toBe(
      "Valid for 3 more hours"
    )
    expect(validityText({ validFrom: 0, validTo: NOW - 3_600_000 }, NOW)).toMatch(/^Expired within/)
  })
})

describe("what can be checked", () => {
  it("takes a url, a port, a defanged name and an address", () => {
    expect(parseTlsTarget("https://Example.com/path?q=1")).toEqual({
      host: "example.com",
      port: 443,
    })
    expect(parseTlsTarget("imap.gmail.com:993")).toEqual({ host: "imap.gmail.com", port: 993 })
    expect(parseTlsTarget("hxxps://evil[.]com:8443")).toEqual({ host: "evil.com", port: 8443 })
    expect(parseTlsTarget("1.1.1.1")).toEqual({ host: "1.1.1.1", port: 443 })
  })

  it("explains what cannot work before spending a test", () => {
    const error = (input: string, desktop = false) => {
      const parsed = parseTlsTarget(input, desktop)
      return "error" in parsed ? parsed.error : null
    }
    expect(error("smtp.example.com:587")).toMatch(
      /:465.*-starttls smtp -connect smtp.example.com:587/
    )
    expect(error("example.com:80")).toMatch(/plain HTTP/)
    expect(error("192.168.1.1")).toMatch(/not a public address \(private\).*Certificate Decoder/)
    expect(error("192.168.1.1", true)).toBeNull()
    expect(error("not a host")).toMatch(/Enter a host name/)
    // probe results are public, so a name from inside a network must not reach them
    expect(error("vpn.corp.internal")).toMatch(/only your network knows/)
    expect(error("vpn.corp.internal", true)).toBeNull()
    expect(error("smtp.example.com:587", true)).toBeNull()
    expect(error("db.example.com:3306", true)).toMatch(/-starttls mysql/)
  })

  it("splits a pasted list, drops repeats and keeps what it refused", () => {
    const { targets, rejected } = parseTargetList(
      "example.com, https://example.com/x\nmail.example.com:993; 10.0.0.1"
    )
    expect(targets).toEqual([
      { host: "example.com", port: 443 },
      { host: "mail.example.com", port: 993 },
    ])
    expect(rejected.map(({ input }) => input)).toEqual(["10.0.0.1"])
  })

  it.each([
    ["queryA ENOTFOUND nope.example.com", "the name does not resolve"],
    ["queryA ECONNREFUSED slow.example.com", "the DNS lookup failed (ECONNREFUSED)"],
    ["The measurement timed out during DNS resolution.", "the DNS lookup got no answer in time"],
    ["Request timed out while establishing the TCP connection.", "nothing answers on port 8443"],
    [
      "SSL routines:ssl3_read_bytes:ssl/tls alert handshake failure",
      "the server refused the handshake. Either it has no certificate for this name, or no TLS version or cipher that current clients accept",
    ],
    [
      "SSL routines:ssl_choose_client_version:unsupported protocol",
      "it offers no TLS version or cipher that current clients accept",
    ],
    ["tlsv1 unrecognized name:SSL alert number 112", "the server does not know this name"],
    [
      "Request timed out during the TLS handshake.",
      "port 8443 accepts connections but does not finish the TLS handshake",
    ],
    [
      "error:0A00010B:SSL routines:ssl3_get_record:wrong version number",
      "port 8443 answers, but not with TLS",
    ],
  ])("%s", (rawOutput, clause) => {
    expect(failureClause({ status: "failed", rawOutput }, 8443)).toBe(clause)
  })
})

describe("asking the services", () => {
  const PEM = readFileSync(join(process.cwd(), "tests/fixtures/x509/github.pem"), "utf8")
  const probe = {
    continent: "NA",
    region: "Northern America",
    country: "US",
    state: "NY",
    city: "Buffalo",
    asn: 36352,
    network: "HostPapa",
    latitude: 42.89,
    longitude: -78.88,
    tags: [],
    resolvers: [],
  }
  const reply = (body: unknown, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers })
  const measured = (...results: object[]) => ({
    id: "m1",
    type: "http",
    status: "finished",
    results: results.map((result) => ({ probe, result })),
  })
  const finished = {
    status: "finished",
    rawOutput: "HTTP/1.1 200",
    resolvedAddress: "104.154.89.105",
    statusCode: 200,
    headers: { "strict-transport-security": "max-age=0" },
    tls: BADSSL,
  }
  const failed = (rawOutput: string, failureSource = "target") => ({
    status: "failed",
    failureSource,
    rawOutput,
    tls: null,
  })

  let calls: string[] = []
  const serve = (handler: (url: URL, method: string) => Response) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const method = init?.method ?? "GET"
        calls.push(`${method} ${input}`)
        return handler(new URL(input), method)
      })
    )
  const { signal } = new AbortController()
  const target = { host: "incomplete-chain.badssl.com", port: 443 }

  beforeEach(() => {
    calls = []
    clearCache()
  })
  afterEach(() => vi.unstubAllGlobals())

  it("spends one probe and keeps hsts from the same answer", async () => {
    serve((_, method) =>
      method === "POST" ? reply({ id: "m1", probesCount: 1 }, 202) : reply(measured(finished))
    )
    const check = await checkTls(target, "one", signal)
    expect(check).toMatchObject({ source: "globalping", measurementId: "m1" })
    expect(check.seen).toMatchObject({
      trust: "untrusted",
      hsts: "max-age=0",
      ip: "104.154.89.105",
    })
    expect(calls).toHaveLength(2)
  })

  it("takes the first of two hsts lines, which globalping sends as a list", async () => {
    const headers = { "strict-transport-security": ["max-age=31536000", "max-age=0"] }
    serve((_, method) =>
      method === "POST"
        ? reply({ id: "m1", probesCount: 1 }, 202)
        : reply(measured({ ...finished, headers }))
    )
    const { seen: answer } = await checkTls(target, "one", signal)
    expect(answer.hsts).toBe("max-age=31536000")
    // rfc 6797 8.1: a certificate error keeps browsers from noting the rule
    expect(hstsText(answer.hsts, answer.trust)).toMatch(/^Sent, but browsers ignore it/)
    expect(hstsText(answer.hsts, "trusted")).toBe("365 days")
  })

  it("retries once when the probe network failed, not when the host did", async () => {
    let posts = 0
    serve((_, method) => {
      if (method === "POST") return reply({ id: `m${++posts}`, probesCount: 1 }, 202)
      return reply(
        measured(posts === 1 ? failed("The measurement timed out.", "internal") : finished)
      )
    })
    expect((await checkTls(target, "one", signal)).seen.certificate).not.toBeNull()
    expect(posts).toBe(2)

    clearCache()
    serve((_, method) => {
      if (method === "POST") return reply({ id: `m${++posts}`, probesCount: 1 }, 202)
      return reply(measured(failed("queryA ENOTFOUND x")))
    })
    const gone = await checkTls(target, "one", signal)
    expect(tlsVerdict(gone.seen, NOW).sentence).toBe(
      "No certificate from incomplete-chain.badssl.com: the name does not resolve."
    )
    expect(posts).toBe(3)
  })

  it("lets the worst place decide", async () => {
    serve((_, method) =>
      method === "POST"
        ? reply({ id: "m1", probesCount: 3 }, 202)
        : reply(
            measured(
              { ...finished, tls: { ...BADSSL, ...good, fingerprint256: "AA:BB" } },
              finished,
              failed("Request timed out while establishing the TCP connection.")
            )
          )
    )
    const check: TlsCheck = await checkTls(target, "three", signal)
    expect(check.seen.trust).toBe("untrusted")
    expect(ids(placeFindings(check))).toEqual(["places-differ", "places-silent"])
  })

  it("believes the places that reached the server over one that found no address", async () => {
    serve((_, method) =>
      method === "POST"
        ? reply({ id: "m1", probesCount: 3 }, 202)
        : reply(
            measured(
              failed("connect ECONNREFUSED 104.154.89.105:443"),
              failed("The measurement timed out.", "internal"),
              failed("queryA ENODATA incomplete-chain.badssl.com")
            )
          )
    )
    const { seen, places } = await checkTls(target, "three", signal)
    expect(seen.failure).toBe("port 443 is closed")
    expect(places[2].seen.failure).toBe("the name does not resolve")
    // a refusal proves there is an ipv4 address, so nothing is asked again over ipv6
    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1)
  })

  it("asks over ipv6 when no place got past dns", async () => {
    let posts = 0
    serve((_, method) => {
      if (method === "POST") return reply({ id: `m${++posts}`, probesCount: 3 }, 202)
      const lost = failed("queryA ESERVFAIL v6.example", "resolver")
      const none = failed("queryA ENODATA v6.example")
      return reply(posts === 1 ? measured(none, lost, none) : measured(finished))
    })
    const { seen } = await checkTls({ host: "v6.example", port: 443 }, "three", signal)
    expect(seen.certificate).not.toBeNull()
    expect(posts).toBe(2)
  })

  it("shows the certificate that ends first when every place trusts its own", async () => {
    const place = (expiresAt: string) => ({ ...finished, tls: { ...BADSSL, ...good, expiresAt } })
    const late = place("2027-03-01T00:00:00Z")
    serve((_, method) =>
      method === "POST"
        ? reply({ id: "m1", probesCount: 3 }, 202)
        : reply(measured(late, place("2026-12-28T00:00:00Z"), late))
    )
    const { seen } = await checkTls(target, "three", signal)
    expect(seen.certificate?.validTo).toBe(Date.UTC(2026, 11, 28))
  })

  it("judges dates by the service's clock, not the visitor's", async () => {
    serve((_, method) =>
      method === "POST"
        ? reply({ id: "m1", probesCount: 1 }, 202)
        : reply({ ...measured(finished), updatedAt: "2026-12-24T21:00:00.000Z" })
    )
    expect((await checkTls(target, "one", signal)).at).toBe(NOW)
  })

  it("asks networkcalc when only the page behind the certificate failed", async () => {
    serve((url, method) =>
      url.host === "networkcalc.com"
        ? reply({ status: "OK", certificate: { raw: PEM } })
        : method === "POST"
          ? reply({ id: "m1", probesCount: 1 }, 202)
          : reply(measured(failed("tlsv13 alert certificate required")))
    )
    const check = await checkTls(target, "one", signal)
    expect(check.fallback).toMatch(/client certificate/)
    expect(check.seen.certificate).not.toBeNull()
  })

  it("keeps private names and starttls ports on the desktop's own socket", async () => {
    const run = vi.fn((_op: string, _args: object) => ({
      cancel: () => {},
      done: Promise.resolve({
        ok: false,
        error: { code: "refused", message: "The server does not offer STARTTLS." },
      }),
    }))
    vi.stubGlobal("window", { netdash: { run } })
    serve(() => reply({ error: { type: "rate_limit_exceeded", message: "no" } }, 429))
    const mail = await checkTls({ host: "mail.example.com", port: 25 }, "here", signal)
    expect(mail.seen.failure).toBe("the server does not offer STARTTLS")
    const inside = await checkTls({ host: "nas.lan", port: 443 }, "here", signal)
    expect(inside.source).toBe("desktop")
    expect(calls).toEqual([])
    // the plain http request for hsts would only confuse a mail server
    expect(run.mock.calls.filter(([op]) => op === "http")).toHaveLength(1)

    await expect(checkTls(target, "here", signal)).rejects.toBeInstanceOf(NetError)
    expect(calls[0]).toBe("POST https://api.globalping.io/v1/measurements")
  })

  it("falls back to networkcalc on a rate limit and says trust was not tested", async () => {
    serve((url) =>
      url.host === "networkcalc.com"
        ? reply({ status: "OK", certificate: { raw: PEM } })
        : reply({ error: { type: "rate_limit_exceeded", message: "no" } }, 429, {
            "x-ratelimit-reset": "600",
          })
    )
    const check = await checkTls({ host: "github.com", port: 443 }, "one", signal)
    expect(check.source).toBe("networkcalc")
    expect(check.fallback).toBeTruthy()
    expect(check.seen.certificate?.names).toEqual(["github.com", "www.github.com"])
    expect(tlsVerdict(check.seen, NOW).tone).toBe("unknown")
  })

  it("reports the first failure when both services fail", async () => {
    serve((url) =>
      url.host === "networkcalc.com"
        ? reply({}, 500)
        : reply({ error: { type: "rate_limit_exceeded", message: "no" } }, 429)
    )
    await expect(checkTls(target, "one", signal)).rejects.toMatchObject({
      kind: "rate-limited",
      host: "api.globalping.io",
    })
  })

  it("asks about a mail port without spending a probe", async () => {
    serve(() => reply({ status: "OK", certificate: { raw: PEM } }))
    await checkTls({ host: "imap.example.com", port: 993 }, "one", signal)
    expect(calls).toEqual([
      "GET https://networkcalc.com/api/security/certificate/imap.example.com?port=993",
    ])
  })

  it("climbs to the closest caa record and refuses to guess past a failure", async () => {
    const answer = (name: string, status = 0) => ({
      Status: status,
      Answer:
        name === "example.com" ? [{ name, type: 257, TTL: 60, data: '0 issue "pki.goog"' }] : [],
    })
    serve((url) => reply(answer(url.searchParams.get("name")!)))
    expect(await caaPolicy("a.b.example.com", signal)).toEqual({
      domain: "example.com",
      records: [{ flags: 0, tag: "issue", value: "pki.goog" }],
    })
    clearCache()
    serve((url) => {
      const name = url.searchParams.get("name")!
      return reply(answer(name, name === "b.example.com" ? 2 : 0))
    })
    await expect(caaPolicy("a.b.example.com", signal)).rejects.toBeInstanceOf(NetError)
  })
})

describe("the calendar file", () => {
  const entry = {
    host: "example.com",
    issuer: "Let's Encrypt, (R12); a name long enough to need folding across two lines",
    validTo: Date.UTC(2027, 2, 1, 20),
    id: "AA:BB:CC",
  }
  it("writes a reminder and the day itself, folded and escaped", () => {
    const text = expiryCalendar([entry], NOW)
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(text).toContain("DTSTART;VALUE=DATE:20270215\r\n")
    expect(renewDay(entry.validTo, NOW)).toBe(Date.UTC(2027, 1, 15, 20))
    expect(text).toContain("DTSTART;VALUE=DATE:20270301\r\n")
    expect(text).toContain("UID:aabbcc-example.com-renew@netdash")
    expect(text.replaceAll("\r\n ", "")).toContain("Let's Encrypt\\, (R12)\\; a name")
    for (const line of text.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75)
  })
  it("skips what already ended and a warning that would be in the past", () => {
    expect(expiryCalendar([{ ...entry, validTo: NOW - DAY }], NOW)).not.toContain("VEVENT")
    // the date that stands for never
    const never = Date.UTC(9999, 11, 31, 23, 59, 59)
    expect(expiryCalendar([{ ...entry, validTo: never }], NOW)).not.toContain("VEVENT")
    const soon = expiryCalendar([{ ...entry, validTo: NOW + 5 * DAY }], NOW)
    expect(soon.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(soon.match(/TRIGGER:.*/g)).toEqual(["TRIGGER:-PT15H", "TRIGGER:PT9H"])
    expect(renewDay(NOW + 5 * DAY, NOW)).toBeNull()
  })
})
