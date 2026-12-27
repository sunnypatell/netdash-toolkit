import { describe, expect, it } from "vitest"
import { parseResponseBlocks } from "@/lib/http-header-parse"
import {
  certificateFindings,
  chainFindings,
  finalUrl,
  hopMark,
  nextStep,
  pageStep,
  pastWarning,
  siteOf,
  traceFromPaste,
  type HttpExchange,
} from "@/lib/redirect-chain"

const trace = (raw: string[], start: string | null) =>
  traceFromPaste(parseResponseBlocks(raw.join("\n")), start)
const ids = (raw: string[], start: string | null) =>
  chainFindings(trace(raw, start)).map(({ id }) => id)

describe("traceFromPaste", () => {
  it("resolves every form of Location against the current hop (rfc 9110 10.2.2)", () => {
    const result = trace(
      [
        "HTTP/1.1 301 Moved Permanently",
        "location: https://example.com/a",
        "",
        "HTTP/1.1 302 Found",
        "location: /b",
        "",
        "HTTP/1.1 307 Temporary Redirect",
        "location: //other.example/c",
        "",
        "HTTP/2 200",
      ],
      "http://example.com/"
    )
    expect(result.hops.map((hop) => hop.url)).toEqual([
      "http://example.com/",
      "https://example.com/a",
      "https://example.com/b",
      "https://other.example/c",
    ])
    expect(finalUrl(result)).toBe("https://other.example/c")
    expect(result.end).toBe("arrived")
  })

  it("does not follow a 304, which is a cache validator and not a redirect", () => {
    const paste = ["HTTP/1.1 304 Not Modified", "location: https://example.com/elsewhere"]
    const result = trace(paste, "https://example.com/")
    expect(result.end).toBe("arrived")
    expect(finalUrl(result)).toBe("https://example.com/")
    expect(ids(paste, "https://example.com/")).toContain("not-modified")
  })

  // chromium, firefox and webkit all show the page of a 300, and curl -L goes on
  it("stays on a 300, unless the paste shows that curl went on", () => {
    const paste = ["HTTP/1.1 300 Multiple Choices", "location: /en"]
    expect(trace(paste, "https://example.com/").end).toBe("arrived")
    expect(finalUrl(trace([...paste, "", "HTTP/1.1 200 OK"], "https://example.com/"))).toBe(
      "https://example.com/en"
    )
  })

  it("puts a raw utf-8 address back together when its bytes came one by one", () => {
    const next = (location: string) =>
      trace(["HTTP/1.1 302 Found", `location: ${location}`], "https://example.com/").next
    expect(next("/caf\u00c3\u00a9")).toBe("https://example.com/caf%C3%A9")
    expect(next("/caf\u00e9")).toBe("https://example.com/caf%C3%A9")
    expect(next("/\u65e5")).toBe("https://example.com/%E6%97%A5")
  })

  it("reports a loop once and stops walking it", () => {
    const paste = [
      "HTTP/1.1 301 Moved Permanently",
      "location: https://example.com/b",
      "",
      "HTTP/1.1 301 Moved Permanently",
      "location: https://example.com/a",
      "",
      "HTTP/1.1 301 Moved Permanently",
      "location: https://example.com/b",
    ]
    const result = trace(paste, "https://example.com/a")
    expect(result.end).toBe("loop")
    expect(result.hops).toHaveLength(2)
    expect(ids(paste, "https://example.com/a").filter((id) => id === "loop")).toHaveLength(1)
  })

  it("does not call a loop broken when a cookie could end it", () => {
    const [loop] = chainFindings(
      trace(["HTTP/1.1 302 Found", "set-cookie: seen=1", "location: /"], "https://example.com/")
    )
    expect(loop).toMatchObject({ id: "loop", severity: "unknown" })
  })

  it("does not call it a loop when a later answer shows the page opened", () => {
    const result = trace(
      ["HTTP/1.1 302 Found", "set-cookie: seen=1", "location: /", "", "HTTP/1.1 200 OK"],
      "https://example.com/"
    )
    expect(result.end).toBe("arrived")
    expect(result.hops).toHaveLength(2)
  })

  it("names the cause when http and https send visitors to each other", () => {
    const [loop] = chainFindings(
      trace(
        [
          "HTTP/1.1 301 Moved Permanently",
          "location: https://example.com/",
          "",
          "HTTP/1.1 301 Moved Permanently",
          "location: http://example.com/",
        ],
        "http://example.com/"
      )
    )
    expect(loop).toMatchObject({ id: "loop", severity: "broken" })
    expect(loop.why).toMatch(/Flexible/)
  })

  it("does not claim a destination when the last answer still redirects", () => {
    const result = trace(
      ["HTTP/1.1 301 Moved Permanently", "location: https://example.com/next"],
      "https://example.com/"
    )
    expect(result.end).toBe("unfinished")
    expect(result.next).toBe("https://example.com/next")
  })

  it("reports an unparsable Location instead of ending quietly", () => {
    const paste = ["HTTP/1.1 301 Moved Permanently", "location: http://[not a url"]
    expect(trace(paste, "https://example.com/").end).toBe("unreadable")
    expect(ids(paste, "https://example.com/")).toContain("location")
  })

  it("keeps the addresses unknown when a relative Location has no base", () => {
    const result = trace(["HTTP/1.1 302 Found", "location: /b", "", "HTTP/2 200"], null)
    expect(result.hops.map((hop) => hop.url)).toEqual([null, null])
  })

  it("treats a 3xx with no Location as the end of the chain", () => {
    const result = trace(["HTTP/1.1 300 Multiple Choices"], "https://example.com/")
    expect(result.hops).toHaveLength(1)
    expect(result.end).toBe("arrived")
  })

  it("stops at an address that opens an app", () => {
    const step = nextStep(
      parseResponseBlocks("HTTP/1.1 302 Found\nlocation: itms-apps://apps.apple.com/x")[0],
      "https://example.com/"
    )
    expect(step).toEqual({ kind: "app", url: "itms-apps://apps.apple.com/x" })
  })
})

describe("chainFindings", () => {
  it("flags an https to http downgrade", () => {
    expect(
      ids(
        ["HTTP/1.1 302 Found", "location: http://example.com/", "", "HTTP/1.1 200 OK"],
        "https://example.com/"
      )
    ).toContain("downgrade")
  })

  // each run in chromium against a port that takes both http and https
  it("knows that a browser with the site's https rule skips the plain http step (rfc 6797 8.3)", () => {
    const step = (hsts: string, to: string, from = "https://shop.example/a") => {
      const lines = ["HTTP/2 301", `location: ${to}`, hsts, "", "HTTP/2 200"]
      return chainFindings(trace(lines, from)).find(({ id }) => id === "downgrade")?.severity
    }
    const [own, all] = ["max-age=600", "max-age=600; includeSubDomains"].map(
      (value) => `strict-transport-security: ${value}`
    )
    expect(step(own, "http://shop.example/a/")).toBe("improve")
    expect(step(all, "http://www.shop.example/")).toBe("improve")
    expect(step(own, "http://www.shop.example/")).toBe("risk")
    expect(step(all, "http://other.example/")).toBe("risk")
    expect(step("strict-transport-security: max-age=0", "http://shop.example/a/")).toBe("risk")
    expect(step(all, "http://203.0.113.9/b", "https://203.0.113.9/")).toBe("risk")
    // back to the very address that sent it
    expect(step(own, "http://shop.example/a")).toBe("broken")

    const refused = trace(["HTTP/2 301", "location: http://a.example/b", own], "https://a.example/")
    refused.hops[0].tls = { trusted: false, protocol: "TLSv1.3" }
    expect(chainFindings(refused).find(({ id }) => id === "downgrade")?.severity).toBe("risk")
  })

  it("flags a chain that ends on an error status", () => {
    const [error] = chainFindings(
      trace(
        ["HTTP/1.1 301 Moved Permanently", "location: /gone", "", "HTTP/1.1 410 Gone"],
        "https://example.com/"
      )
    )
    expect(error.title).toBe("The link ends on an error: 410 Gone")
  })

  it("flags a temporary move to https, and not a permanent one", () => {
    const upgrade = (status: string) =>
      ids(
        [`HTTP/1.1 ${status}`, "location: https://example.com/", "", "HTTP/2 200"],
        "http://example.com/"
      )
    expect(upgrade("302 Found")).toContain("soft-upgrade")
    expect(upgrade("308 Permanent Redirect")).toEqual([])
    // chrome made this one itself, from an https rule it already knew
    expect(upgrade("307 Internal Redirect\nnon-authoritative-reason: HSTS")).toEqual([])
  })

  it("does not say that browsers go back to http when the site's https rule keeps them away", () => {
    const why = (hsts: string) =>
      chainFindings(
        trace(
          ["HTTP/1.1 302 Found", "location: https://example.com/", "", "HTTP/2 200", hsts],
          "http://example.com/"
        )
      ).find(({ id }) => id === "soft-upgrade")?.why
    expect(why("x-a: 1")).toMatch(/^Browsers and search engines/)
    expect(why("strict-transport-security: max-age=600")).toMatch(/have not been here yet/)
  })

  it("spots a name in front of an @ that is not the host", () => {
    const found = chainFindings(
      trace(
        ["HTTP/1.1 302 Found", "location: https://bank.com@evil.example/"],
        "https://a.example/"
      )
    ).find(({ id }) => id === "userinfo")
    expect(found?.title).toBe("An address starts with bank.com but really leads to evil.example")
  })

  it("points out bare addresses and imitating letters at the end", () => {
    const end = (location: string) =>
      ids(["HTTP/1.1 302 Found", `location: ${location}`, "", "HTTP/2 200"], "https://a.example/")
    expect(end("https://93.184.216.34/login")).toContain("bare-address")
    expect(end("https://xn--pple-43d.com/")).toContain("punycode")
  })
})

describe("a certificate browsers refuse", () => {
  const [block] = parseResponseBlocks("HTTP/2 200")
  const hop = (url: string, tls?: Partial<HttpExchange["tls"]> | null): HttpExchange => ({
    url,
    method: "HEAD",
    via: "probe",
    block,
    raw: "",
    tls: tls as HttpExchange["tls"],
  })
  const expired = { trusted: false, protocol: "TLSv1.3", error: "CERT_HAS_EXPIRED" }

  it("is named once for each site, at any step", () => {
    const hops = [
      hop("https://a.example/", expired),
      hop("https://a.example/next", expired),
      hop("https://b.example/", { trusted: false, error: "DEPTH_ZERO_SELF_SIGNED_CERT" }),
      hop("https://c.example/", { trusted: true }),
    ]
    expect(certificateFindings(hops)).toMatchObject([
      {
        severity: "broken",
        title: "Browsers show a warning instead of a.example",
        evidence: "The certificate has expired",
      },
      { title: "Browsers show a warning instead of b.example" },
    ])
    const found = chainFindings({ start: null, hops, end: "arrived", tests: 0, listed: [] })
    expect(found.map(({ id }) => id)).toContain("certificate-a.example")
    expect(pastWarning(hops, "This link ends at c.example.")).toBe(
      "Browsers stop at a.example with a certificate warning: the certificate has expired. Past that, this link ends at c.example."
    )
  })

  it("does not say who gets through when the issuer may be missing or private", () => {
    const hops = [
      hop("https://a.example/", { trusted: false, error: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }),
    ]
    expect(certificateFindings(hops)[0].title).toBe(
      "Browsers can show a warning instead of a.example"
    )
  })

  it("is never read out of a missing state", () => {
    const hops = [undefined, null, {}, { protocol: "TLSv1.3" }].map((tls) =>
      hop("https://a.example/", tls)
    )
    expect(certificateFindings(hops)).toEqual([])
    expect(pastWarning(hops, "This link ends here.")).toBe("This link ends here.")
  })
})

describe("hops", () => {
  it("compares sites by the domain people register", () => {
    expect(siteOf("https://a.b.example.co.uk/x")).toBe("example.co.uk")
    expect(siteOf("https://1.1.1.1/")).toBe("1.1.1.1")
    expect(hopMark("http://example.com/", "https://www.example.com/")).toBe("upgrade")
    expect(hopMark("https://example.com/", "https://example.org/")).toBe("other-site")
    expect(hopMark("https://example.com/", "http://example.org/")).toBe("downgrade")
  })

  it("follows a page that moves on at once, and not one that reloads later", () => {
    const [block] = parseResponseBlocks("HTTP/2 200\ncontent-type: text/html")
    const page = (content: string) => `<head><meta http-equiv="refresh" content="${content}">`
    expect(
      pageStep(block, page("0;URL=https://example.com/a?b=1&amp;c=2"), "https://t.co/x")
    ).toEqual({ kind: "go", url: "https://example.com/a?b=1&c=2", by: "page" })
    expect(pageStep(block, page("300;url=/news"), "https://t.co/x")).toEqual({ kind: "stay" })
    expect(pageStep(block, page("0;url=/x"), "https://t.co/x")).toEqual({ kind: "stay" })
  })

  // each form run in chromium, firefox and webkit, as a tag and as a header
  it.each([
    ["0; /land", "/land"],
    ["0, /land", "/land"],
    ["0 /land", "/land"],
    ["0.1;url=/land", "/land"],
    [".5;url=/land", "/land"],
    ["0; URL = '/land' x", "/land"],
    ["0;url=/land?it's", "/land?it%27s"],
    ["0;url", "/url"],
    ["0", null],
    ["0;", null],
    ["0 ;", null],
    ["0;url=", null],
    ["+0;url=/land", null],
    ["0x;url=/land", null],
    ["0;url=javascript:alert(1)", null],
    ["0;url=data:text/html,hello", null],
  ])("reads a refresh of %j the way browsers do", (value, path) => {
    const at = "https://example.com/x"
    const step = path
      ? { kind: "go", url: `https://example.com${path}`, by: "page" }
      : { kind: "stay" }
    const [plain] = parseResponseBlocks("HTTP/2 200\ncontent-type: text/html")
    const [sent] = parseResponseBlocks(`HTTP/2 200\nrefresh: ${value}`)
    expect(pageStep(plain, `<meta http-equiv="refresh" content="${value}">`, at)).toEqual(step)
    expect(pageStep(sent, null, at)).toEqual(step)
  })

  it("reads noscript on short links only, and never a comment", () => {
    const [block] = parseResponseBlocks("HTTP/2 200\ncontent-type: text/html")
    const tag = `<meta http-equiv="refresh" content="0;url=https://example.com/a">`
    const kind = (html: string, url: string) => pageStep(block, html, url).kind
    expect(kind(`<noscript>${tag}</noscript>`, "https://t.co/x")).toBe("go")
    expect(kind(`<noscript>${tag}</noscript>`, "https://www.example.org/")).toBe("stay")
    expect(kind(`<!-- ${tag} -->`, "https://t.co/x")).toBe("stay")
  })
})
