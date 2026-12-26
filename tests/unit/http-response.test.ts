import { describe, expect, it } from "vitest"
import { parseResponseBlocks } from "@/lib/http-header-parse"
import { groupFields } from "@/lib/http-header-info"
import {
  answerText,
  compressionOf,
  cookieFindings,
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

  it("does not confuse no-cache with no-store", () => {
    expect(explainCache(block("cache-control: no-store")).browser).toMatch(/must not keep a copy/)
    expect(explainCache(block("cache-control: no-cache", 'etag: "a"')).browser).toMatch(
      /ask the server before each use/
    )
  })

  it("keeps private answers out of shared caches", () => {
    expect(explainCache(block("cache-control: private, max-age=60")).shared).toMatch(/must not/)
  })

  it("says browsers guess when no lifetime is given (4.2.2)", () => {
    const { browser } = explainCache(
      block("date: Sun, 11 Jan 2026 00:00:00 GMT", "last-modified: Thu, 01 Jan 2026 00:00:00 GMT")
    )
    expect(browser).toMatch(/guess from Last-Modified: often about 1 day/)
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
})
