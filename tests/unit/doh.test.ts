import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import { decodeMessage, encodeQuery, fromHex, toBase64Url, toHex } from "@/lib/net/dns-wire"
import { RESOLVERS, askResolver, joinTxt, resolveDns, resolveValues } from "@/lib/net/doh"
import { NetError } from "@/lib/net/request"

// answers recorded from the live resolvers
const bytes = (hex: string) => fromHex(hex) as Uint8Array<ArrayBuffer>
const BROKEN = bytes(
  "0000818200010000000000010d646e737365632d6661696c6564036f7267000001000100002904d0000080000039000f003500096e6f20534550206d61746368696e672074686520445320666f756e6420666f7220646e737365632d6661696c65642e6f72672e"
)
const NXDOMAIN = bytes(
  "000081830001000000010001106e6f6e6578697374656e742d3766336106676f6f676c6503636f6d0000010001c01d000600010000003c0026036e7331c01d09646e732d61646d696ec01d3e928d880000038400000384000007080000003c00002904d0000080000000"
)
const HTTPS = bytes(
  "000081a000010002000000010a636c6f7564666c61726503636f6d0000410001c00c004100010000012c003d0001000001000602683302683200040008681084e5681085e500060020260647000000000000000000681084e5260647000000000000000000681085e5c00c002e00010000012c006200410d020000012c6b2ee85a6b2c293a86c90a636c6f7564666c61726503636f6d00114193d0495a9bd24bac9b56b4d4961e9069ca130a37b52b3c6a331e54aaf20e2cf7595169497e6cd546fd079b49a05e54338a4e8731743d8340690d637462cf00002904d0000080000000"
)
const ALIAS = bytes(
  "000081800001000200000001037777770667697468756203636f6d0000010001c00c0005000100000e100002c010c010000100010000003c00048c52700300002904d0000080000000"
)
const SRV = bytes(
  "000081800001000100000001065f696d617073045f74637005676d61696c03636f6d0000210001c00c0021000100014c6e00160005000003e104696d617005676d61696c03636f6d0000002904d0000080000000"
)

const wire = (body: Uint8Array<ArrayBuffer>, status = 200) => new Response(body, { status })
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/dns-json" } })

const mockFetch = (reply: (url: URL, init: RequestInit) => Response | Promise<Response>) =>
  vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url, init) => reply(new URL(String(url)), init ?? {}))

beforeEach(clearCache)
afterEach(() => {
  vi.restoreAllMocks()
})

describe("dns messages", () => {
  it("encodes rfc 8484's shape: id 0, recursion, edns, and the flags asked for", () => {
    const plain = toHex(encodeQuery("www.example.com", "A"))
    expect(plain).toBe(
      "00000120000100000000000103777777076578616d706c6503636f6d000001000100002904d0000000000000"
    )
    // cd sits in the header, do in the opt record
    const checked = toHex(encodeQuery("www.example.com", "A", { cd: true, dnssec: true }))
    expect(checked.slice(4, 8)).toBe("0130")
    expect(checked.endsWith("00002904d0000080000000")).toBe(true)
    expect(toBase64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-")
  })

  it("asks the root and refuses a label no resolver would take", () => {
    expect(toHex(encodeQuery(".", "NS")).slice(24, 34)).toBe("0000020001")
    expect(() => encodeQuery(`${"a".repeat(64)}.com`, "A")).toThrow(/too long/)
  })

  it("follows compressed names and keeps the alias apart from the address", () => {
    const { answers, status, authenticated } = decodeMessage(ALIAS)
    expect(status).toBe("NOERROR")
    expect(authenticated).toBe(false)
    expect(answers).toEqual([
      { name: "www.github.com", type: "CNAME", ttl: 3600, data: "github.com." },
      { name: "github.com", type: "A", ttl: 60, data: "140.82.112.3" },
    ])
  })

  it("reads service bindings, signatures and srv targets", () => {
    const [https, signature] = decodeMessage(HTTPS).answers
    expect(https.data).toBe(
      "1 . alpn=h3,h2 ipv4hint=104.16.132.229,104.16.133.229 ipv6hint=2606:4700::6810:84e5,2606:4700::6810:85e5"
    )
    expect(signature.data).toMatch(/^HTTPS 13 2 300 20261225220410 20261223200410 34505 cloudflare/)
    expect(decodeMessage(SRV).answers[0].data).toBe("5 0 993 imap.gmail.com.")
  })

  it("keeps the soa of a negative answer and the resolver's own reason for a failure", () => {
    const negative = decodeMessage(NXDOMAIN)
    expect(negative.status).toBe("NXDOMAIN")
    expect(negative.authority[0]).toMatchObject({ name: "google.com", type: "SOA", ttl: 60 })
    const broken = decodeMessage(BROKEN)
    expect(broken.status).toBe("SERVFAIL")
    expect(broken.errors).toEqual([
      { code: 9, text: "no SEP matching the DS found for dnssec-failed.org." },
    ])
  })

  it("refuses a looping name and a cut message instead of hanging or guessing", () => {
    const loop = Uint8Array.from(ALIAS)
    loop.set([0xc0, 0x0c], 12)
    expect(() => decodeMessage(loop)).toThrow(/never ends/)
    expect(() => decodeMessage(ALIAS.slice(0, 50))).toThrow(/cut short/)
    expect(() => decodeMessage(encodeQuery("example.com", "A"))).toThrow(/not a DNS answer/)
  })
})

describe("asking one named resolver", () => {
  it("sends one simple get with nothing but accept, past the browser's cache", async () => {
    const fetchMock = mockFetch(() => wire(ALIAS))
    const reply = await askResolver("iij", "WWW.github.com.", "a")
    expect(reply.records.map((record) => record.data)).toEqual(["140.82.112.3"])
    expect(reply.chain).toHaveLength(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(String(url)).host).toBe("public.dns.iij.jp")
    expect(init?.headers).toEqual({ Accept: "application/dns-message" })
    expect(init?.cache).toBe("no-store")
    expect(init?.method).toBeUndefined()
  })

  it("lists only resolvers that answer a web page", () => {
    const hosts = RESOLVERS.map((resolver) => new URL(resolver.url).host)
    for (const blocked of ["dns.quad9.net", "doh.opendns.com", "dns.adguard-dns.com"]) {
      expect(hosts).not.toContain(blocked)
    }
  })

  it("reads the real answer dns.sb wraps in an http 503", async () => {
    mockFetch(() => wire(BROKEN, 503))
    expect((await askResolver("dnssb", "dnssec-failed.org", "A")).status).toBe("SERVFAIL")
  })

  it("names an outage and a rate limit instead of reporting no records", async () => {
    mockFetch(() => new Response("upstream error", { status: 502 }))
    await expect(askResolver("google", "a.example", "A")).rejects.toMatchObject({
      kind: "unreachable",
      status: 502,
    })
    mockFetch(() => new Response("slow down", { status: 429 }))
    await expect(askResolver("google", "b.example", "A")).rejects.toMatchObject({
      kind: "rate-limited",
    })
    mockFetch(() => new Response("<html>"))
    await expect(askResolver("google", "c.example", "A")).rejects.toBeInstanceOf(NetError)
  })

  it("shares an answer for a moment, but not when a fresh one is asked for", async () => {
    const fetchMock = mockFetch(() => wire(ALIAS))
    await askResolver("cloudflare", "www.github.com", "A")
    await askResolver("cloudflare", "www.github.com", "A")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await askResolver("cloudflare", "www.github.com", "A", { fresh: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe("the plain lookup other tools use", () => {
  it("falls back to google when cloudflare is out, and passes checking-disabled on", async () => {
    const fetchMock = mockFetch((url) =>
      url.host === "dns.google"
        ? json({
            Status: 0,
            AD: true,
            Answer: [{ name: "example.com.", type: 16, TTL: 60, data: '"v=spf1 " "-all"' }],
          })
        : new Response("", { status: 502 })
    )
    expect(await resolveValues("example.com", "TXT", { cd: true })).toEqual(["v=spf1 -all"])
    const last = new URL(String(fetchMock.mock.calls.at(-1)?.[0]))
    expect(last.searchParams.get("cd")).toBe("1")
  })

  it("carries the resolver's reason from either json dialect", async () => {
    mockFetch((url) =>
      url.host === "dns.google"
        ? json({ Status: 2, extended_dns_errors: [{ info_code: 9, extra_text: "no key" }] })
        : json({ Status: 2, Comment: ["EDE(9): DNSKEY Missing (no SEP)"] })
    )
    const answer = await resolveDns("broken.example", "A")
    expect(answer.ede).toEqual([{ code: 9, text: "no key" }])
  })

  it("asks only the resolver it is told to", async () => {
    const fetchMock = mockFetch(() => wire(BROKEN))
    const answer = await resolveDns("dnssec-failed.org", "A", { resolver: "controld" })
    expect(answer.status).toBe("SERVFAIL")
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual([
      "freedns.controld.com",
    ])
  })

  it("joins split txt strings and decodes escaped bytes as utf-8", () => {
    expect(joinTxt('"a b" "c\\"d"')).toBe('a bc"d')
    expect(joinTxt('"caf\\195\\169"')).toBe("caf\u00e9")
    expect(joinTxt("already plain")).toBe("already plain")
    // google's json sends the value bare, so a quote inside it is not a delimiter
    expect(joinTxt('v=x; note="hello" p=1')).toBe('v=x; note="hello" p=1')
  })
})
