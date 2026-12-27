import { describe, expect, it } from "vitest"
import { parseResponseBlocks } from "@/lib/http-header-parse"
import { groupFields } from "@/lib/http-header-info"
import {
  answerText,
  compressionOf,
  cookieFindings,
  cookiesOf,
  detectServers,
  explainCache,
  parseCookie,
  responseFindings,
  spanWords,
  statusWords,
} from "@/lib/http-response"

const block = (...lines: string[]) => parseResponseBlocks(["HTTP/2 200", ...lines].join("\n"))[0]

describe("detectServers", () => {
  it("names the cdn in front and the software behind it, each with its evidence", () => {
    const found = detectServers(
      block("server: cloudflare", "cf-ray: 8f1-IAD", "x-powered-by: PHP/8.2")
    )
    expect(found.map(({ name, role }) => [name, role])).toEqual([
      ["Cloudflare", "CDN"],
      ["PHP", "App"],
    ])
    expect(found[0]).toMatchObject({ evidence: "cf-ray: 8f1-IAD" })
    expect(found[0].note).toMatch(/IAD/)
  })

  it("repeats a server name it does not know, and guesses nothing without one", () => {
    expect(detectServers(block("server: homegrown"))[0].name).toBe("homegrown")
    expect(detectServers(block("content-type: text/html"))).toEqual([])
  })
})

it("tells github pages from github itself", () => {
  const names = (...lines: string[]) => detectServers(block(...lines)).map(({ name }) => name)
  const id = "x-github-request-id: A:B"
  expect(names("server: GitHub.com", id)).toEqual(["GitHub Pages"])
  expect(names("server: github.com", id)).toEqual(["GitHub"])
})

describe("explainCache (rfc 9111)", () => {
  it("reads where the copy came from", () => {
    expect(explainCache(block("cf-cache-status: HIT")).hit).toBe("hit")
    expect(explainCache(block("cf-cache-status: DYNAMIC")).hit).toBe("bypass")
    expect(explainCache(block("x-cache: MISS, HIT")).hit).toBe("hit")
    expect(explainCache(block("age: 30")).hit).toBe("hit")
    expect(explainCache(block("server: nginx")).hit).toBe("unknown")
  })

  it("reads one word the way the server that sent it means it", () => {
    expect(explainCache(block("x-vercel-cache: REVALIDATED")).hit).toBe("miss")
    expect(explainCache(block("x-nextjs-cache: REVALIDATED")).hit).toBe("miss")
    expect(explainCache(block("x-proxy-cache: REVALIDATED")).hit).toBe("hit")
    expect(explainCache(block("x-cache-status: UPDATING")).hit).toBe("hit")
  })

  it("believes a hit further back when the front cache only passed it on", () => {
    expect(explainCache(block("cf-cache-status: DYNAMIC", "x-cache: HIT")).hit).toBe("hit")
    expect(explainCache(block("x-cache: RefreshHit from cloudfront")).hit).toBe("hit")
    expect(explainCache(block("x-cache: CONFIG_NOCACHE")).hit).toBe("bypass")
  })

  it("reads expires: 0 as expired, and a real date without a date header (5.3)", () => {
    const { browser, rows } = explainCache(
      block("expires: 0", "date: Thu, 01 Jan 2026 00:00:00 GMT")
    )
    expect(browser).toMatch(/ask the server before each use/)
    expect(rows[0].meaning).toMatch(/not a date/)
    expect(explainCache(block("expires: Thu, 01 Jan 2099 00:00:00 GMT")).browser).toMatch(
      /reuse it for/
    )
  })

  it("subtracts age from the lifetime (4.2)", () => {
    const { browser } = explainCache(block("cache-control: max-age=3600", "age: 600"))
    expect(browser).toMatch(/for 50 minutes/)
  })

  it("lets max-age win over expires (5.3)", () => {
    const { browser } = explainCache(
      block(
        "cache-control: max-age=60",
        "date: Thu, 01 Jan 2026 00:00:00 GMT",
        "expires: Thu, 01 Jan 2026 10:00:00 GMT"
      )
    )
    expect(browser).toMatch(/1 minute/)
  })

  // chromium, firefox and webkit all asked again, whatever lifetime stood beside it
  it("lets pragma: no-cache overrule a lifetime in browsers, and not in cdns", () => {
    const { browser, shared, rows } = explainCache(
      block("cache-control: public, max-age=600", "pragma: no-cache")
    )
    expect(browser).toMatch(/ask the server before each use.*because of pragma/)
    expect(shared).toBe("CDNs may reuse it for 10 minutes.")
    expect(rows.find(({ header }) => header === "pragma")?.meaning).toMatch(/still makes browsers/)
    const stale = "cache-control: max-age=0, stale-while-revalidate=600"
    expect(explainCache(block(stale, "pragma: no-cache")).browser).toMatch(/before each use/)
    expect(explainCache(block("cache-control: max-age=600", "pragma: public")).browser).toMatch(
      /reuse it for 10 minutes/
    )
  })

  // each status loaded twice in chromium, firefox and webkit, with a profile on disk
  it("knows which answers browsers do not keep by themselves (4.2.2)", () => {
    const story = (status: number, ...lines: string[]) =>
      explainCache(parseResponseBlocks([`HTTP/2 ${status}`, ...lines].join("\n"))[0]).browser
    const old = [
      "date: Thu, 01 Jan 2026 00:00:00 GMT",
      "last-modified: Tue, 01 Jul 2025 00:00:00 GMT",
    ]
    expect(story(200, ...old)).toMatch(/often about 18.4 days\. Firefox stops at 7 days/)
    expect(story(200, ...old, "age: 2592000")).toMatch(/already older than that/)
    expect(story(200, ...old, "cache-control: must-revalidate")).toMatch(/Chrome does not guess/)
    for (const status of [302, 307, 403, 404]) {
      expect(story(status, ...old), String(status)).toMatch(
        /do not guess.*ask the server each time/
      )
    }
    expect(story(301)).toMatch(/some browsers keep a 301 answer/)
    expect(story(200)).toMatch(/nothing to guess from, so browsers ask the server each time/)
    expect(story(404, "cache-control: max-age=600")).toMatch(/for 10 minutes.*Firefox asks again/)
    expect(story(302, "cache-control: max-age=600")).not.toMatch(/Firefox/)
    expect(story(200, ...old, "cache-control: max-age=-1")).toMatch(/browsers do not agree/)
  })

  it("does not promise that immutable stops a reload of the page itself", () => {
    const story = (type: string, ...lines: string[]) =>
      explainCache(
        block("cache-control: max-age=600, immutable", `content-type: ${type}`, ...lines)
      ).browser
    expect(story("text/javascript")).toMatch(/marked immutable/)
    expect(story("text/html; charset=utf-8")).not.toMatch(/immutable/)
    expect(story("text/javascript", "age: 700")).not.toMatch(/immutable/)
  })

  it("does not confuse no-cache with no-store", () => {
    expect(explainCache(block("cache-control: no-store")).browser).toMatch(/must not keep a copy/)
    expect(explainCache(block("cache-control: no-cache", 'etag: "a"')).browser).toMatch(
      /ask the server before each use/
    )
  })

  it("lets vary: * send every cache back to the site (4.1)", () => {
    const story = (...lines: string[]) =>
      explainCache(block("cache-control: public, max-age=3600", "vary: Accept, *", ...lines))
    for (const lines of [[], ["cdn-cache-control: max-age=60"]]) {
      expect(story(...lines).browser).toMatch(/ask the server every time/)
      expect(story(...lines).shared).toMatch(/have to ask the site each time/)
    }
    expect(story("cdn-cache-control: no-store").shared).toMatch(/must not keep a copy/)
    expect(story().rows.find(({ header }) => header === "vary")?.meaning).toMatch(/ever matches/)
  })

  it("limits no-cache and private to the headers they name (5.2.2.4, 5.2.2.7)", () => {
    const part = explainCache(block('cache-control: max-age=3600, no-cache="set-cookie"'))
    expect(part.browser).toMatch(/^Browsers reuse it for 1 hour.*Some check every time/)
    expect(part.shared).toMatch(/^CDNs may reuse it for 1 hour\. Many read no-cache="set-cookie"/)
    expect(part.rows[0].meaning).toMatch(/not its set-cookie without checking/)
    const own = explainCache(block('cache-control: max-age=3600, private="x-user"'))
    expect(own.shared).toMatch(/^CDNs may reuse it for 1 hour.*keep no copy\.$/)
  })

  it("keeps private answers out of shared caches", () => {
    expect(explainCache(block("cache-control: private, max-age=60")).shared).toMatch(/must not/)
  })

  it.each([
    ["no-store, max-age=600", /must not keep a copy/],
    ["private, no-cache", /must not keep a copy/],
    ["max-age=0", /have to check with the site/],
    ["s-maxage=60, max-age=10", /for 1 minute \(cdn-cache-control\)/],
    ["public", /no lifetime/],
    ["", /for 1 hour\.$/],
  ])("lets cdn-cache-control: %s replace cache-control for cdns (rfc 9213 2.2)", (value, says) => {
    const lines = ["cache-control: public, max-age=3600", `cdn-cache-control: ${value}`]
    expect(explainCache(block(...lines)).shared).toMatch(says)
    expect(explainCache(block(...lines)).browser).toMatch(/for 1 hour/)
  })

  it("does not take a forwarded request for a hit (rfc 9211 2.2)", () => {
    expect(explainCache(block("cache-status: A; fwd=stale; stored")).hit).toBe("miss")
    expect(explainCache(block("cache-status: A; hit, B; fwd=miss")).hit).toBe("hit")
    expect(explainCache(block("cache-status: HIT")).hit).toBe("hit")
  })

  it("says browsers guess when no lifetime is given (4.2.2)", () => {
    const { browser } = explainCache(
      block("date: Sun, 11 Jan 2026 00:00:00 GMT", "last-modified: Thu, 01 Jan 2026 00:00:00 GMT")
    )
    expect(browser).toMatch(/guess from Last-Modified: often about 1 day/)
  })

  // chromium and firefox showed the old copy, webkit asked first
  it("knows an expired copy may still be shown while a new one loads (rfc 5861)", () => {
    const story = (cache: string, ...lines: string[]) =>
      explainCache(block(`cache-control: ${cache}`, ...lines))
    const stale = "stale-while-revalidate=600"
    expect(story(`max-age=60, ${stale}`, "age: 100").browser).toMatch(/Some browsers still show it/)
    expect(story(`max-age=0, ${stale}`).browser).toMatch(/^For 10 minutes, some browsers show/)
    expect(story(`max-age=0, ${stale}`).shared).toMatch(/for 10 minutes they may hand out the old/)
    for (const rule of ["must-revalidate", "no-cache"]) {
      const strict = story(`max-age=0, ${stale}, ${rule}`)
      expect(strict.browser, rule).toMatch(/before each use/)
      expect(strict.shared, rule).toMatch(/have to check/)
    }
    // rfc 9111 5.2.2.10: s-maxage keeps shared caches from it, and says nothing to browsers
    expect(story(`max-age=0, s-maxage=0, ${stale}`).shared).toMatch(/have to check/)
  })
})

describe("compressionOf", () => {
  it("only calls text uncompressed", () => {
    expect(compressionOf(block("content-encoding: br"))).toEqual({ state: "on", name: "Brotli" })
    expect(compressionOf(block("content-type: text/html")).state).toBe("off")
    expect(compressionOf(block("content-type: image/png")).state).toBe("pointless")
    expect(compressionOf(block("content-type: text/html", "content-length: 300")).state).toBe(
      "pointless"
    )
  })
})

describe("cookies (rfc 6265bis)", () => {
  it("lets max-age win over expires, and reads the older date form", () => {
    const now = Date.UTC(2026, 0, 1)
    expect(
      parseCookie("a=1; Max-Age=60; Expires=Fri, 02 Jan 2026 00:00:00 GMT", now)?.lifetime
    ).toBe(60)
    expect(parseCookie("a=1; expires=Fri, 02-Jan-2026 00:00:00 GMT", now)?.lifetime).toBe(86400)
    expect(parseCookie("a=1", now)?.lifetime).toBeNull()
  })

  it("reads a date the way browsers do, and ignores one without a time (rfc 6265 5.1.1)", () => {
    const lifetime = (date: string) =>
      parseCookie(`a=1; Expires=${date}`, Date.UTC(2026, 0, 1))?.lifetime
    expect(lifetime("Fri Jan  2 00:00:00 2026")).toBe(86400)
    expect(lifetime("Thu, 01-Jan-70 00:00:00 GMT")).toBeLessThan(0)
    for (const date of ["0", "-1", "2026-01-02"]) expect(lifetime(date), date).toBeNull()
  })

  it("judges a date by the day the answer was sent, not the day it was pasted", () => {
    const cookie = "set-cookie: sid=1; Expires=Mon, 19 Jan 2026 12:00:00 GMT"
    const sent = block("date: Mon, 19 Jan 2026 10:00:00 GMT", cookie)
    expect(cookiesOf(sent)[0].lifetime).toBe(7200)
    const words = groupFields(sent).flatMap(({ fields }) => fields.map(({ meaning }) => meaning))
    expect(words).toContain("Stores a cookie")
    // without a usable date there is only today to go by
    expect(cookiesOf(block(cookie))[0].lifetime).toBeLessThan(0)
    expect(cookiesOf(block("date: 0", cookie))[0].lifetime).toBeLessThan(0)
  })

  it("has nothing against a cookie that is only being deleted", () => {
    expect(cookieFindings([parseCookie("session=; Max-Age=0")!])).toEqual([])
  })

  it("finds cookies browsers throw away", () => {
    const cookies = ["a=1; SameSite=None", "__Host-b=1; Secure; Path=/; Domain=example.com"].map(
      (line) => parseCookie(line)!
    )
    const broken = cookieFindings(cookies).filter(({ severity }) => severity === "broken")
    expect(broken.map(({ evidence }) => evidence)).toEqual(["a", "__Host-b"])
  })

  it("does not say a cookie is sent when browsers threw it away", () => {
    expect(cookieFindings([parseCookie("__secure-session=1")!]).map(({ id }) => id)).toEqual([
      "cookie-prefix",
    ])
  })

  // rfc 6265 5.3, steps 5 and 6: chromium, firefox and webkit dropped other.example and com
  it.each([
    ["other.example", "shop.example", true],
    ["www.shop.example", "shop.example", true],
    ["hop.example", "shop.example", true],
    ["co.uk", "shop.co.uk", true],
    [".Shop.example", "shop.example", false],
    ["shop.example", "a.b.shop.example", false],
    ["other.example", undefined, false],
  ])("judges a cookie for %s by the host that sent it, %s", (domain, host, dropped) => {
    const line = `session=1; Domain=${domain}`
    const ids = cookieFindings([parseCookie(line)!], undefined, host).map(({ id }) => id)
    expect(ids.includes("cookie-domain")).toBe(dropped)
    expect(ids.includes("cookie-session-script")).toBe(!dropped)
    const [line1] = groupFields(block(`set-cookie: ${line}`), { host }).flatMap((g) => g.fields)
    expect(line1.meaning).toBe(dropped ? "Browsers refuse this cookie" : "Stores a cookie")
  })
})

describe("responseFindings", () => {
  it("does not blame a server for no compression when none was asked for", () => {
    const text = block("content-type: text/html")
    const ids = (askedCompressed: boolean) =>
      responseFindings(text, { askedCompressed }).map(({ id }) => id)
    expect(ids(true)).toContain("uncompressed")
    expect(ids(false)).not.toContain("uncompressed")
  })

  it("warns when a shared cache may store a cookie", () => {
    const ids = (cache: string) =>
      responseFindings(block(`cache-control: ${cache}`, "set-cookie: a=1"), {
        askedCompressed: false,
      }).map(({ id }) => id)
    expect(ids("public, max-age=60")).toContain("cached-cookie")
    expect(ids("private, max-age=60")).not.toContain("cached-cookie")
    expect(ids('max-age=60, no-cache="Set-Cookie"')).not.toContain("cached-cookie")
    expect(ids('max-age=60, private="x-user"')).toContain("cached-cookie")
  })

  // fetch, cors check: chromium, firefox and webkit refused every one of the bad ones
  it("finds an allowed origin that lets nobody in", () => {
    const ORIGIN = "access-control-allow-origin"
    const fault = (...values: string[]) =>
      responseFindings(block(...values.map((value) => `${ORIGIN}: ${value}`)), {
        askedCompressed: false,
      }).some(({ id }) => id === "cors-origin")
    for (const good of ["*", "null", "https://a.example", "http://[::1]:3000", "capacitor://x"]) {
      expect(fault(good), good).toBe(false)
    }
    for (const bad of [
      "https://a.example/",
      "https://a.example, https://b.example",
      "https://*.a.example",
      "https://A.example",
      "https://a.example:443",
      "a.example",
    ]) {
      expect(fault(bad), bad).toBe(true)
    }
    expect(fault("*", "*")).toBe(true)
  })
})

describe("words", () => {
  it("writes spans the way people say them", () => {
    expect(spanWords(31536000)).toBe("1 year")
    expect(spanWords(63072000)).toBe("2 years")
    expect(spanWords(7776000)).toBe("90 days")
    expect(spanWords(5400)).toBe("1.5 hours")
    expect(spanWords(1)).toBe("1 second")
  })

  it("explains a status it does not know by its class (rfc 9110 15)", () => {
    expect(statusWords(599).meaning).toBe("an error on the server")
    expect(statusWords(799).meaning).toBe("not a standard code")
  })

  it("answers in one line", () => {
    expect(answerText("example.com", block("server: nginx", "age: 5"))).toBe(
      "example.com answered 200 OK over HTTP/2: the request worked. It came through nginx, from a cache."
    )
  })

  it("groups every header and drops none", () => {
    const sent = block("server: nginx", "x-made-up: 1", "etag: a", "etag: b")
    const grouped = groupFields(sent).flatMap(({ fields }) => fields)
    expect(grouped).toHaveLength(4)
    expect(grouped.find(({ name }) => name === "x-made-up")?.meaning).toBeNull()
  })

  it("says when browsers ignore a line", () => {
    const says = (lines: string[], connection = {}) =>
      groupFields(block(...lines), connection).flatMap(({ fields }) => fields)[0].meaning
    const HSTS = "strict-transport-security"
    expect(says([`${HSTS}: includeSubDomains`])).toBe("Not valid, so browsers ignore it")
    expect(says([`${HSTS}: max-age=0`])).toBe("Turns the https rule off")
    expect(says([`${HSTS}: max-age = 600`])).toMatch(/must use https for 10 minutes/)
    expect(says([`${HSTS}: max-age=600`], { https: false })).toMatch(/plain http/)
    expect(says([`${HSTS}: max-age=600`], { certificateOk: false })).toMatch(/certificate/)
    expect(
      says(["x-frame-options: DENY", "content-security-policy: frame-ancestors 'self'"])
    ).toMatch(/^Ignored/)
    expect(says(["x-frame-options: DENY", "x-frame-options: SAMEORIGIN"])).toMatch(
      /refuse every frame/
    )
    expect(says([`${HSTS}: max-age=600`], { host: "203.0.113.9" })).toMatch(/names only/)
    expect(says(["x-content-type-options: sniff"])).toMatch(/ignore it/)
    expect(says(["access-control-allow-origin: https://a.example/"])).toMatch(/no other site/)
    expect(says(["cross-origin-opener-policy: unsafe-none"])).toMatch(/changes nothing/)
    expect(says(["cross-origin-embedder-policy: require-corp"])).toMatch(/^Only loads files/)
    expect(says(["cross-origin-embedder-policy: require-corp"], { https: false })).toMatch(/ignore/)
    expect(says(["set-cookie: a=; Max-Age=0"])).toBe("Deletes a cookie")
    expect(says(["location: /new"])).toMatch(/do not follow it/)
  })
})
