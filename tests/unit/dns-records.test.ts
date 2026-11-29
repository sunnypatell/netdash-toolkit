import { afterEach, describe, expect, it, vi } from "vitest"
import { dnsCache, queryDNSOverHTTPS } from "@/lib/network-testing"
import {
  digLine,
  digText,
  formatSeconds,
  NATIVE_RECORD_TYPES,
  readRecord,
  RECORD_TYPES,
  tokenize,
  unsupportedReason,
} from "@/components/tools/dns-tools/records"

// hand-assembled wire bytes, the same way tests/unit/network-testing.test.ts builds them
const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff]
const u32 = (n: number): number[] => [
  (n >>> 24) & 0xff,
  (n >>> 16) & 0xff,
  (n >>> 8) & 0xff,
  n & 0xff,
]
const ascii = (value: string): number[] => Array.from(value, (c) => c.charCodeAt(0))
const characterString = (value: string): number[] => [value.length, ...ascii(value)]
const wireName = (name: string): number[] => [
  ...name
    .split(".")
    .filter(Boolean)
    .flatMap((label) => characterString(label)),
  0,
]
const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, "0")).join("")

function buildDnsResponse(type: number, rdata: number[]): Uint8Array {
  return new Uint8Array([
    ...u16(0x1234),
    ...u16(0x8180),
    ...u16(1),
    ...u16(1),
    ...u16(0),
    ...u16(0),
    ...wireName("example.com"),
    ...u16(type),
    ...u16(1),
    ...wireName("example.com"),
    ...u16(type),
    ...u16(1),
    ...u32(300),
    ...u16(rdata.length),
    ...rdata,
  ])
}

const jsonDnsResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/dns-json" },
  })

const wireDnsResponse = (bytes: Uint8Array): Response =>
  new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: { "Content-Type": "application/dns-message" },
  })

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
    expect(readRecord("HTTPS", hex(ALIAS_HTTPS)).text).toBe("0 foo.example.com")
    expect(readRecord("SVCB", hex(SERVICE_SELF)).text).toBe("1 .")
    expect(readRecord("SVCB", hex(SERVICE_PORT)).text).toBe("16 foo.example.com port=53")
    expect(readRecord("SVCB", hex(SERVICE_V6)).text).toBe(
      "1 foo.example.com ipv6hint=2001:db8::1,2001:db8::53:1"
    )
    expect(readRecord("SVCB", hex(SERVICE_MANDATORY)).text).toBe(
      "16 foo.example.com mandatory=alpn,ipv4hint alpn=h2,h3-19 ipv4hint=192.0.2.1"
    )
  })

  it("labels the mode, the target and every parameter", () => {
    expect(field("HTTPS", hex(ALIAS_HTTPS), "Priority")?.note).toMatch(/AliasMode/)
    expect(field("SVCB", hex(SERVICE_SELF), "Target")?.note).toBe("this same name")
    const json = "1 . alpn=h3,h2 ipv4hint=192.0.2.1,192.0.2.2 ipv6hint=2001:db8::1"
    expect(field("HTTPS", json, "ALPN protocols")?.value).toBe("h3,h2")
    expect(field("HTTPS", json, "IPv4 hints")?.value).toBe("192.0.2.1,192.0.2.2")
    expect(field("HTTPS", json, "IPv6 hints")?.value).toBe("2001:db8::1")
  })

  it("reads the rfc 3597 generic form some json resolvers fall back to", () => {
    const generic = `\\# ${SERVICE_PORT.length} ${hex(SERVICE_PORT)}`
    expect(readRecord("SVCB", generic).text).toBe("16 foo.example.com port=53")
  })

  it("leaves a generic blob it cannot decode as it was", () => {
    const record = readRecord("SVCB", "\\# 3 000100ff")
    expect(record.text).toBe("\\# 3 000100ff")
    expect(record.fields).toEqual([])
  })
})

describe("other record types", () => {
  it("tlsa: splits the wire hex the resolver path hands over", () => {
    const record = readRecord("TLSA", "030101abcd")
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
    const record = readRecord("NAPTR", hex(NAPTR))
    expect(record.text).toBe('100 10 "S" "SIP+D2U" "" _sip._udp.example.com')
    expect(field("NAPTR", hex(NAPTR), "Services")?.value).toBe("SIP+D2U")
    expect(field("NAPTR", hex(NAPTR), "Regexp")?.value).toBe("(none)")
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
    expect(readRecord("CAA", `\\# ${bytes.length} ${hex(bytes)}`).text).toBe(
      '0 issue "ca.example.com"'
    )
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
    expect(field("SOA", soa, "Refresh")?.note).toBe("2h")
    expect(field("SOA", soa, "Expire")?.note).toBe("14d")
    expect(readRecord("SOA", soa).text).toBe(
      "ns1.example.com hostmaster.example.com 2026010101 7200 3600 1209600 300"
    )
  })

  it("flags the rdata the wire path stringified as an object instead of showing it", () => {
    const record = readRecord("RRSIG", "[object Object]")
    expect(record.undecodable).toBe(true)
    expect(record.text).not.toContain("object")
  })
})

describe("dig-style copy", () => {
  it("writes name TTL class type data with absolute names, one line per record", () => {
    const text = digText([
      { name: "example.com", type: "MX", ttl: 300, data: "10 mail.example.com." },
      { name: "www.example.com", type: "CNAME", ttl: 60, data: "example.com" },
      { name: "example.com", type: "TXT", ttl: 300, data: '"v=spf1 -all"' },
      { name: "example.com", type: "A", ttl: 300, data: "192.0.2.1" },
    ])
    expect(text.split("\n")).toEqual([
      "example.com.\t300\tIN\tMX\t10 mail.example.com.",
      "www.example.com.\t60\tIN\tCNAME\texample.com.",
      'example.com.\t300\tIN\tTXT\t"v=spf1 -all"',
      "example.com.\t300\tIN\tA\t192.0.2.1",
    ])
  })

  it("keeps the root target as a single dot and comments out undecodable rdata", () => {
    expect(digLine({ name: "example.com", type: "HTTPS", ttl: 300, data: "1 . alpn=h2" })).toBe(
      "example.com.\t300\tIN\tHTTPS\t1 . alpn=h2"
    )
    expect(
      digLine({ name: "example.com", type: "RRSIG", ttl: 300, data: "[object Object]" })
    ).toMatch(/^; example\.com\.\t300\tIN\tRRSIG\t/)
  })

  it("formats ttls compactly", () => {
    expect(formatSeconds(300)).toBe("5m")
    expect(formatSeconds(90061)).toBe("1d 1h 1m 1s")
  })
})

describe("which provider can answer which type", () => {
  it("offers every type the dns-packet path and the json path were checked for", () => {
    expect(RECORD_TYPES).toEqual(
      expect.arrayContaining(["CAA", "DS", "DNSKEY", "HTTPS", "SVCB", "TLSA", "NAPTR", "SSHFP"])
    )
  })

  it("keeps the system resolver to the types its handler accepts", () => {
    expect(NATIVE_RECORD_TYPES).toEqual([
      "A",
      "AAAA",
      "CNAME",
      "MX",
      "NS",
      "TXT",
      "SOA",
      "PTR",
      "SRV",
    ])
    expect(unsupportedReason("A", "native", "Native")).toBeNull()
    expect(unsupportedReason("CAA", "native", "Native")).toMatch(/Pick a DoH provider/)
  })

  it("steers sshfp away from the wire-format providers only", () => {
    expect(unsupportedReason("SSHFP", "quad9", "Quad9")).toMatch(/wire format/)
    expect(unsupportedReason("SSHFP", "opendns", "OpenDNS")).toMatch(/wire format/)
    expect(unsupportedReason("SSHFP", "cloudflare", "Cloudflare")).toBeNull()
    expect(unsupportedReason("TLSA", "quad9", "Quad9")).toBeNull()
  })
})

describe("the real resolver path, through mocked fetch", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    dnsCache.clear()
  })

  const wireCases: Array<[string, number, number[], string]> = [
    ["HTTPS", 65, SERVICE_MANDATORY, "16 foo.example.com mandatory=alpn,ipv4hint"],
    ["SVCB", 64, SERVICE_PORT, "16 foo.example.com port=53"],
    ["TLSA", 52, [3, 1, 1, 0xab, 0xcd], "3 1 1 abcd"],
    ["NAPTR", 35, NAPTR, '100 10 "S" "SIP+D2U"'],
    ["CAA", 257, [0, 5, ...ascii("issue"), ...ascii("ca.example.com")], '0 issue "ca.example.com"'],
    ["DS", 43, [...u16(60485), 5, 1, 0x2b, 0xb1], "60485 5 1 2bb1"],
    ["DNSKEY", 48, [...u16(257), 3, 13, 1, 2, 3], "257 3 13 AQID"],
  ]

  it.each(wireCases)(
    "%s over quad9's wire format reads as fields",
    async (type, code, rdata, starts) => {
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => wireDnsResponse(buildDnsResponse(code, rdata)))
      const result = await queryDNSOverHTTPS("example.com", type, "quad9", { skipCache: true })
      expect(result.success).toBe(true)
      expect(new URL(String(fetchMock.mock.calls[0][0])).host).toBe("dns.quad9.net")
      const record = readRecord(result.records[0].type, result.records[0].data)
      expect(record.text.startsWith(starts), record.text).toBe(true)
      expect(record.fields.length).toBeGreaterThan(0)
    }
  )

  it("sshfp over the wire format is the one combination the lib cannot render", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      wireDnsResponse(buildDnsResponse(44, [4, 2, ...new Array(32).fill(0xab)]))
    )
    const result = await queryDNSOverHTTPS("example.com", "SSHFP", "quad9", { skipCache: true })
    // when lib/network-testing learns to format sshfp this flips, and the gate can go
    expect(result.records[0].data).toBe("[object Object]")
  })

  it.each([
    ["HTTPS", 65, "1 . alpn=h3,h2 ipv4hint=192.0.2.1"],
    ["TLSA", 52, "3 1 1 ABCD"],
    ["SSHFP", 44, `4 2 ${"AB".repeat(32)}`],
    ["NAPTR", 35, '100 10 "S" "SIP+D2U" "" _sip._udp.example.com.'],
    ["CAA", 257, '0 issue "ca.example.com"'],
  ])("%s over cloudflare's json reads as fields", async (type, code, data) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonDnsResponse({
        Status: 0,
        Answer: [{ name: "example.com.", type: code, TTL: 300, data }],
      })
    )
    const result = await queryDNSOverHTTPS("example.com", type, "cloudflare", { skipCache: true })
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.host).toBe("cloudflare-dns.com")
    expect(url.searchParams.get("type")).toBe(type)
    expect(result.records[0].type).toBe(type)
    expect(readRecord(type, result.records[0].data).fields.length).toBeGreaterThan(0)
  })
})
