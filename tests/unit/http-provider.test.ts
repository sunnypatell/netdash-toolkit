import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import { checkHttpEntry, needsToken, siteTrouble, traceUrl } from "@/lib/net/providers/http"
import { certificateFindings } from "@/lib/redirect-chain"

interface Asked {
  target: string
  method: string
  protocol: string
  path?: string
  query?: string
}

type Reply =
  | { status: number; headers?: string[]; body?: string; tls?: object }
  | { failed: string; internal?: boolean }
  | { refuse: number; type: string; message?: string }

const PROBE = { country: "US", state: "VA", city: "Ashburn", asn: 14618, network: "Amazon" }

let asked: Asked[] = []
let relayed: string[] = []
let answer: (request: Asked) => Reply
let relay: (url: string) => Response

function globalping(request: Asked, id: string): Response {
  const reply = answer(request)
  if ("refuse" in reply) return new Response("{}", { status: 500 })
  const result =
    "failed" in reply
      ? {
          status: "failed",
          failureSource: reply.internal ? "internal" : "target",
          rawOutput: reply.failed,
        }
      : {
          status: "finished",
          rawOutput: `HTTP/${request.protocol === "HTTP2" ? "2.0" : "1.1"} ${reply.status} `,
          resolvedAddress: "93.184.216.34",
          statusCode: reply.status,
          statusCodeName: "",
          headers: {},
          rawHeaders: (reply.headers ?? []).join("\n"),
          rawBody: reply.body ?? null,
          truncated: false,
          timings: { total: 40, dns: 5, tcp: 5, tls: 10, firstByte: 15, download: 5 },
          tls: reply.tls ?? null,
        }
  return Response.json({
    id,
    type: "http",
    status: "finished",
    results: [{ probe: PROBE, result }],
  })
}

beforeEach(() => {
  asked = []
  relayed = []
  relay = () => new Response("error", { status: 200 })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input)
      if (url.host !== "api.globalping.io") {
        relayed.push(url.host)
        return relay(input)
      }
      if (init?.method !== "POST") {
        const index = Number(url.pathname.split("/").pop())
        return globalping(asked[index], String(index))
      }
      const body = JSON.parse(String(init.body))
      const { request, protocol } = body.measurementOptions
      const next: Asked = { target: body.target, protocol, ...request }
      asked.push(next)
      const reply = answer(next)
      if ("refuse" in reply) {
        const error = { type: reply.type, message: reply.message ?? reply.type }
        return Response.json({ error }, { status: reply.refuse })
      }
      return Response.json({ id: String(asked.length - 1), probesCount: 1 }, { status: 202 })
    })
  )
})

afterEach(() => {
  clearCache()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const { signal } = new AbortController()
const follow = (url: string) => traceUrl(url, { method: "HEAD", from: "US", signal })
const read = (url: string) => traceUrl(url, { method: "GET", from: "US", signal })

describe("traceUrl", () => {
  it("spends one HEAD per hop and ends on the page", async () => {
    answer = ({ target, protocol }) =>
      protocol === "HTTP"
        ? { status: 301, headers: [`Location: https://${target}/`] }
        : target === "example.com"
          ? { status: 302, headers: ["Location: https://www.example.com/a?b=1#c"] }
          : { status: 200, headers: ["Server: nginx"] }
    const trace = await follow("http://example.com/")
    expect(trace).toMatchObject({ end: "arrived", tests: 3 })
    expect(trace.hops.map(({ url }) => url)).toEqual([
      "http://example.com/",
      "https://example.com/",
      "https://www.example.com/a?b=1",
    ])
    expect(asked.every(({ method }) => method === "HEAD")).toBe(true)
    expect(asked[2]).toMatchObject({ target: "www.example.com", path: "/a", query: "b=1" })
    expect(relayed).toEqual([])
  })

  it("stops at ten, and at an address it has already seen", async () => {
    answer = ({ path = "/" }) => ({
      status: 302,
      headers: [`location: /${Number(path.slice(1) || 0) + 1}`],
    })
    const long = await follow("https://example.com/")
    expect(long).toMatchObject({ end: "limit", next: "https://example.com/10" })
    expect(long.hops).toHaveLength(10)

    clearCache()
    answer = () => ({ status: 302, headers: ["location: /"] })
    expect(await follow("https://example.com/")).toMatchObject({ end: "loop", tests: 1 })
  })

  it("believes a refused HEAD only once GET agrees", async () => {
    answer = ({ method }) =>
      method === "HEAD" ? { status: 405 } : { status: 200, headers: ["server: nginx"] }
    const trace = await follow("https://example.com/")
    expect(trace.hops.at(-1)?.block.status).toBe(200)
    expect(trace.tests).toBe(2)
  })

  it("asks for http/2 first when reading headers, and falls back", async () => {
    answer = ({ protocol }) =>
      protocol === "HTTP2"
        ? { failed: "HTTP/2 is not supported by the server." }
        : { status: 200, headers: ["server: nginx"] }
    const trace = await read("https://example.com/")
    expect(asked.map(({ protocol }) => protocol)).toEqual(["HTTP2", "HTTPS"])
    expect(trace.hops[0].block.httpVersion).toBe("1.1")
  })

  it("never follows a redirect into a private network", async () => {
    answer = () => ({ status: 302, headers: ["location: http://192.168.1.1/admin"] })
    const trace = await follow("https://example.com/")
    expect(trace).toMatchObject({ end: "private", next: "http://192.168.1.1/admin", tests: 1 })
  })

  it("follows a short link that moves on inside its page", async () => {
    answer = ({ target, method }) =>
      target === "t.co"
        ? {
            status: 200,
            headers: ["content-type: text/html"],
            body:
              method === "GET"
                ? '<META http-equiv="refresh" content="0;URL=https://example.com/a">'
                : undefined,
          }
        : { status: 200, headers: ["server: nginx"] }
    const trace = await traceUrl("https://t.co/x", {
      method: "HEAD",
      from: "US",
      signal,
      followPages: true,
    })
    expect(trace.hops.map(({ url }) => url)).toEqual(["https://t.co/x", "https://example.com/a"])
  })

  it("asks again only when told the last answer is not good enough", async () => {
    answer = () => ({ status: 200 })
    expect((await follow("https://example.com/")).tests).toBe(1)
    expect((await follow("https://example.com/")).tests).toBe(0)
    const again = await traceUrl("https://example.com/", {
      method: "HEAD",
      from: "US",
      signal,
      fresh: true,
    })
    expect(again.tests).toBe(1)
  })
})

describe("the certificate state", () => {
  const expired = { authorized: false, error: "CERT_HAS_EXPIRED", protocol: "TLSv1.2" }
  const cases = [
    ["an expired one", expired, ["The certificate has expired"]],
    ["a good one", { authorized: true, protocol: "TLSv1.3" }, []],
    ["none at all", undefined, []],
  ] as const

  it.each(cases)("reads the same from a probe and from this device: %s", async (_, tls, said) => {
    answer = () => ({ status: 200, tls })
    vi.stubGlobal("window", {
      netdash: {
        run: (_op: string, { url }: { url: string }) => {
          const timings = { total: 40 }
          const hop = { url, status: 200, statusText: "OK", httpVersion: "1.1", headers: [], tls }
          const result = { hops: [{ ...hop, timings }] }
          return { done: Promise.resolve({ ok: true, result }), cancel: () => {} }
        },
      },
    })
    for (const from of ["US", "device"]) {
      const { hops } = await traceUrl("https://a.example/", { method: "HEAD", from, signal })
      expect(hops[0].via).toBe(from === "US" ? "probe" : "device")
      expect(certificateFindings(hops).map(({ evidence }) => evidence)).toEqual(said)
    }
  })
})

describe("what happens when a probe cannot help", () => {
  const CHAIN = "HTTP/1.1 301 Moved Permanently\nLocation: /b\n\nHTTP/2 200\nserver: nginx\n"

  it("turns to a relay when the free tests are used up, and says so", async () => {
    answer = () => ({ refuse: 429, type: "rate_limit_exceeded" })
    relay = () => new Response(CHAIN)
    const trace = await follow("https://example.com/a")
    expect(trace.hops.map(({ url, via }) => [url, via])).toEqual([
      ["https://example.com/a", "relay"],
      ["https://example.com/b", "relay"],
    ])
    expect(trace.relayReason).toMatch(/used up/)
    expect(relayed).toEqual(["api.hackertarget.com"])
  })

  it("tries the second relay, then reports the first refusal", async () => {
    answer = () => ({ refuse: 429, type: "rate_limit_exceeded" })
    relay = (url) => new Response(url.includes("da.gd") ? CHAIN : "API count exceeded")
    expect((await follow("https://example.com/a")).hops[0].relay).toBe("da.gd")

    clearCache()
    relay = () => new Response("API count exceeded")
    await expect(follow("https://example.com/a")).rejects.toMatchObject({
      kind: "rate-limited",
      host: "api.globalping.io",
    })
  })

  it("keeps a malware listing as a result, not an error", async () => {
    answer = () => ({
      refuse: 400,
      type: "validation_error",
      message: `"target" is blacklisted`,
    })
    relay = () => new Response("HTTP/1.1 200 OK\nserver: nginx\n")
    const trace = await follow("https://evil.example/")
    expect(trace.listed).toEqual(["evil.example"])
    expect(trace.hops).toHaveLength(1)
  })

  it("does not ask a relay about a site that is down", async () => {
    answer = () => ({ failed: "queryA ENOTFOUND nope.example" })
    await expect(follow("https://nope.example/")).rejects.toThrow(
      "nope.example: the name does not resolve"
    )
    expect(relayed).toEqual([])
  })

  it("keeps the hops it has when a later one fails", async () => {
    answer = ({ target }) =>
      target === "a.example"
        ? { status: 301, headers: ["location: https://b.example/"] }
        : { failed: "connect ECONNREFUSED 93.184.216.34:443" }
    const trace = await follow("https://a.example/")
    expect(trace).toMatchObject({ end: "failed", next: "https://b.example/" })
    expect(trace.error).toMatch(/port 443 is closed/)
    expect(trace.hops).toHaveLength(1)
  })

  it("retries once when the probe itself gave up", async () => {
    let tries = 0
    answer = () => {
      // asked once on create and once on read
      tries++
      return tries <= 2 ? { failed: "The measurement timed out.", internal: true } : { status: 200 }
    }
    expect((await follow("https://example.com/")).tests).toBe(2)
  })

  it("uses a relay for deeper paths once those need a token", async () => {
    const after = Date.UTC(2027, 1, 22)
    expect(needsToken("https://example.com/a", after - 1)).toBe(false)
    expect(needsToken("https://example.com/a", after)).toBe(true)
    expect(needsToken("https://example.com/?a=1", after)).toBe(true)
    expect(needsToken("https://example.com/", after)).toBe(false)
    expect(needsToken("https://example.com/robots.txt", after)).toBe(false)

    vi.useFakeTimers({ now: after, toFake: ["Date"] })
    relay = () => new Response(CHAIN)
    const trace = await follow("https://example.com/a")
    expect(asked).toEqual([])
    expect(trace.relayReason).toMatch(/needs a token/)
  })
})

describe("checkHttpEntry", () => {
  const entry = (reply: Reply) => {
    clearCache()
    answer = () => reply
    return checkHttpEntry("example.com", { from: "US", signal })
  }

  it("tells the five cases apart, and admits when it cannot tell", async () => {
    const to = (location: string): Reply => ({ status: 301, headers: [`location: ${location}`] })
    expect(await entry(to("https://example.com/"))).toBe("upgrades")
    expect(await entry(to("https://www.example.com/"))).toBe("leaves")
    expect(await entry(to("http://www.example.com/"))).toBe("stays-http")
    expect(await entry({ status: 200 })).toBe("no-redirect")
    expect(await entry({ failed: "connect ECONNREFUSED 1.2.3.4:80" })).toBe("closed")
    expect(await entry({ status: 403 })).toBeNull()
    expect(await entry({ refuse: 429, type: "rate_limit_exceeded" })).toBeNull()
  })
})

it("puts probe failures into words", () => {
  expect(siteTrouble("queryA ENODATA x.example", "443")[1]).toBe("the name does not resolve")
  expect(siteTrouble("Request timed out while establishing the TCP connection.", "81")).toEqual([
    "silent",
    "nothing answered on port 81 in time",
  ])
  expect(
    siteTrouble(
      "00FA:error:0A000410:SSL routines:ssl3_read_bytes:ssl/tls alert handshake",
      "443"
    )[0]
  ).toBe("tls")
  expect(siteTrouble("Response does not match the HTTP/1.1 protocol", "22")[1]).toBe(
    "port 22 answers, but not with http"
  )
})
