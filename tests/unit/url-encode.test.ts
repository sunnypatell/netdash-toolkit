import { describe, expect, it } from "vitest"
import {
  addParam,
  carriesSecret,
  encodedTwice,
  decodeLayers,
  decodeUrlText,
  editParam,
  encodeUrlText,
  hiddenLinks,
  joinUrl,
  removeParams,
  searchHoldsSecret,
  takeApart,
  urlFromBuilder,
  URL_ENCODING_REFERENCE,
  URL_MODE_HELP,
  type UrlParts,
} from "@/lib/url-encode"

function apart(text: string): UrlParts {
  const parts = takeApart(text)
  if (!parts) throw new Error(`${text} was not taken apart`)
  return parts
}
const pairs = (parts: UrlParts) => parts.params.map(({ key, value }) => [key, value])

describe("encodeUrlText: the four encodings are not interchangeable", () => {
  const url = "https://ex.com/a b?q=1&r=x/y#f"

  it("encodeURIComponent escapes the reserved delimiters", () => {
    expect(encodeUrlText(url, "component").output).toBe(
      "https%3A%2F%2Fex.com%2Fa%20b%3Fq%3D1%26r%3Dx%2Fy%23f"
    )
  })

  it("encodeURI keeps the URL structure intact", () => {
    expect(encodeUrlText(url, "uri").output).toBe("https://ex.com/a%20b?q=1&r=x/y#f")
  })

  it("form-urlencoded writes a space as + and a real + as %2B", () => {
    expect(encodeUrlText("hello world", "form").output).toBe("hello+world")
    expect(encodeUrlText("a+b", "form").output).toBe("a%2Bb")
    expect(encodeUrlText("hello world", "component").output).toBe("hello%20world")
  })

  it("strict mode adds the five sub-delims encodeURIComponent leaves alone", () => {
    expect(encodeUrlText("!'()*", "component").output).toBe("!'()*")
    expect(encodeUrlText("!'()*", "rfc3986").output).toBe("%21%27%28%29%2A")
    expect(encodeUrlText("a/b?c=d&e", "rfc3986").output).toBe(encodeURIComponent("a/b?c=d&e"))
  })

  it("reports a lone surrogate instead of crashing", () => {
    expect(encodeUrlText("\ud800", "component").error).toMatch(/unpaired surrogate/)
  })
})

describe("the reference table is generated, not typed out", () => {
  it("agrees with the platform for every row", () => {
    for (const row of URL_ENCODING_REFERENCE) {
      expect(row.component).toBe(encodeURIComponent(row.char))
      expect(row.uri).toBe(encodeURI(row.char))
    }
    const find = (char: string) => URL_ENCODING_REFERENCE.find((row) => row.char === char)
    expect(find(" ")).toMatchObject({ component: "%20", uri: "%20", form: "+", rfc3986: "%20" })
    expect(find("!")).toMatchObject({ component: "!", form: "%21", rfc3986: "%21" })
    expect(find("é")?.component).toBe("%C3%A9")
  })
})

describe("the help text agrees with the platform", () => {
  const listed = (text: string, lead: string, stop: string): string[] => {
    const start = text.indexOf(lead)
    expect(start, `"${lead}" is gone from the help text`).toBeGreaterThan(-1)
    const end = text.indexOf(stop, start + lead.length)
    expect(end, `"${stop}" no longer closes the list after "${lead}"`).toBeGreaterThan(-1)
    return text
      .slice(start + lead.length, end)
      .split(/\s+/)
      .filter((token) => token.length === 1)
  }

  it("lists only characters encodeURIComponent escapes, and only ones it leaves", () => {
    const escaped = listed(URL_MODE_HELP.component, "Percent-encodes", " so ")
    expect(escaped.length).toBeGreaterThan(5)
    for (const char of escaped) expect(encodeURIComponent(char), char).not.toBe(char)
    const kept = listed(URL_MODE_HELP.component, "Leaves", " alone")
    expect(kept).toEqual(expect.arrayContaining(["!", "'", "(", ")", "*"]))
    for (const char of kept) expect(encodeURIComponent(char), char).toBe(char)
  })

  it("lists only characters encodeURI keeps, and the brackets it escapes", () => {
    const kept = listed(URL_MODE_HELP.uri, "Leaves the reserved delimiters", " intact")
    expect(kept.length).toBeGreaterThan(5)
    for (const char of kept) expect(encodeURI(char), char).toBe(char)
    expect(listed(URL_MODE_HELP.uri, "escapes", " even")).toEqual(["[", "]"])
    expect(encodeURI("[]")).toBe("%5B%5D")
  })
})

describe("decodeUrlText", () => {
  it("restores + to a space only in form data", () => {
    expect(decodeUrlText("a+b", "form").output).toBe("a b")
    expect(decodeUrlText("a%2Bb", "form").output).toBe("a+b")
    expect(decodeUrlText("a+b", "component").output).toBe("a+b")
  })

  it("decodes utf-8, and decodeURI leaves the delimiters encoded", () => {
    expect(decodeUrlText("caf%C3%A9%F0%9F%98%80", "component").output).toBe("café😀")
    expect(decodeUrlText("a%2Fb%20c", "uri").output).toBe("a%2Fb c")
  })

  it("round-trips every mode", () => {
    const text = "a b&c=d/é😀+f%"
    for (const mode of ["component", "form", "rfc3986"] as const) {
      expect(decodeUrlText(encodeUrlText(text, mode).output, mode).output).toBe(text)
    }
  })

  it("tells a loose percent from bytes that are not utf-8", () => {
    expect(decodeUrlText("50% off", "component").error).toMatch(
      /% at character 3 is not followed by two hex digits/
    )
    const latin1 = decodeUrlText("caf%E9", "component").error
    expect(latin1).toMatch(/%E9 at character 4 is not UTF-8.*Latin-1.*"é"/)
    expect(latin1).not.toMatch(/two hex digits/)
  })

  it("peels one layer at a time", () => {
    expect(decodeLayers("a%2520b")).toEqual(["a%20b", "a b"])
    expect(decodeLayers("a%20b")).toEqual(["a b"])
    expect(decodeLayers("100%25")).toEqual(["100%"])
    expect(decodeLayers("plain")).toEqual([])
  })
})

describe("taking a url apart", () => {
  const FULL = "https://user:p%40ss@example.com:8443/a%20b/c?tag=a&tag=b&x=1+2&flag#top"

  it("names every part", () => {
    expect(apart(FULL)).toMatchObject({
      kind: "url",
      scheme: "https",
      username: "user",
      password: "p@ss",
      host: "example.com",
      port: "8443",
      path: "/a b/c",
      fragment: "top",
    })
    expect(pairs(apart(FULL))).toEqual([
      ["tag", "a"],
      ["tag", "b"],
      ["x", "1 2"],
      ["flag", ""],
    ])
  })

  it.each([
    FULL,
    "https://example.com",
    "https://example.com/?",
    "https://example.com/?a&&b=#",
    "https://EXAMPLE.com:443/%7Euser?q=%e9&r=a+b%20c",
    "/path?x=1#y",
  ])("puts %s back byte for byte", (url) => {
    expect(joinUrl(apart(url))).toBe(url)
  })

  it("edits one parameter and touches nothing else", () => {
    const parts = apart(FULL)
    expect(editParam(parts, 1, { value: "c&d" })).toBe(
      "https://user:p%40ss@example.com:8443/a%20b/c?tag=a&tag=c%26d&x=1+2&flag#top"
    )
    expect(editParam(parts, 3, { value: "on" })).toContain("&flag=on#top")
    expect(editParam(parts, 0, { key: "" })).toContain("?=a&tag=b")
  })

  it("writes a space the way the rest of the query does", () => {
    expect(editParam(apart("https://e.com/?a=1+2&b=x"), 1, { value: "y z" })).toContain("b=y+z")
    expect(editParam(apart("https://e.com/?a=1%202&b=x"), 1, { value: "y z" })).toContain("b=y%20z")
    expect(editParam(apart("https://e.com/?a=1+2"), 0, { value: "1+2" })).toContain("a=1%2B2")
  })

  it("adds an empty parameter that stays, and removes one", () => {
    const added = addParam(apart("https://e.com/p#f"))
    expect(added).toBe("https://e.com/p?=#f")
    expect(pairs(apart(added))).toEqual([["", ""]])
    expect(pairs(apart(addParam(apart(added))))).toHaveLength(2)
    expect(removeParams(apart(FULL), (_, i) => i === 0)).toContain("?tag=b&x=1+2&flag#top")
    expect(removeParams(apart("https://e.com/?a=1#f"), () => true)).toBe("https://e.com/#f")
  })

  it("accepts a host without a scheme, a defanged url, a path and a bare query", () => {
    expect(apart("example.com/a?b=1")).toMatchObject({ assumed: true, host: "example.com" })
    expect(apart("hxxps://evil[.]example/x")).toMatchObject({
      host: "evil.example",
      assumed: false,
    })
    expect(apart("/search?q=a")).toMatchObject({ kind: "path", host: null, path: "/search" })
    expect(pairs(apart("grant_type=x&scope=a+b"))).toEqual([
      ["grant_type", "x"],
      ["scope", "a b"],
    ])
  })

  it.each(["hello world", "a%20b", "hello", "1.5", "x=1", "a/b", "key: value", ""])(
    "leaves %j as text",
    (text) => {
      expect(takeApart(text)).toBeNull()
    }
  )

  it("shows what a punycode host reads as", () => {
    expect(apart("https://xn--80ak6aa92e.com/").hostUnicode).toBe("аррӏе.com")
    expect(apart("https://example.com/").hostUnicode).toBeNull()
  })

  it("points at a value that was encoded twice, or that does not decode", () => {
    expect(apart("https://e.com/?q=a%2520b").params[0]).toMatchObject({
      value: "a%20b",
      again: "a b",
    })
    expect(apart("https://e.com/?q=%E9").params[0]).toMatchObject({
      value: "%E9",
      error: expect.stringMatching(/not UTF-8/),
    })
  })
})

describe("links that are not plain web addresses", () => {
  it("takes a development server apart as http", () => {
    expect(apart("localhost:3000/a?b=1")).toMatchObject({
      assumed: true,
      scheme: "http",
      host: "localhost",
      port: "3000",
    })
    expect(takeApart("localhost")).toBeNull()
  })

  it("takes a mail link apart, where a plus is a plus", () => {
    const mail = apart("mailto:a@example.com?cc=b+c@example.com&subject=Hi%20there")
    expect(mail).toMatchObject({ scheme: "mailto", host: null, path: "a@example.com" })
    expect(pairs(mail)).toEqual([
      ["cc", "b+c@example.com"],
      ["subject", "Hi there"],
    ])
    expect(editParam(apart("mailto:a@example.com?cc=b+c"), 0, { value: "d e" })).toBe(
      "mailto:a@example.com?cc=d%20e"
    )
  })
})

it("does not call a link with codes of its own encoded twice", () => {
  // tom%26jerry is one value of the inner link; decoding it again would cut it in two
  const [param] = apart("https://e.com/?u=https%3A%2F%2Fb.example%2F%3Fq%3Dtom%2526jerry").params
  expect(param).toMatchObject({ value: "https://b.example/?q=tom%26jerry", again: null })
  expect(encodedTwice("a%20b")).toBe("a b")
})

describe("tracking parameters", () => {
  it("finds the common ones and removes only those", () => {
    const parts = apart("https://shop.example/p?id=7&utm_source=mail&fbclid=abc&color=red&gclid=x")
    expect(parts.params.filter((p) => p.tracker).map((p) => p.key)).toEqual([
      "utm_source",
      "fbclid",
      "gclid",
    ])
    expect(removeParams(parts, (param) => param.tracker !== null)).toBe(
      "https://shop.example/p?id=7&color=red"
    )
  })

  it("only treats an ordinary name as tracking on the site that uses it so", () => {
    expect(apart("https://youtu.be/x?si=abc&t=10").params.map((p) => p.tracker)).toEqual([
      "YouTube",
      null,
    ])
    expect(apart("https://example.com/?si=abc&ref=1").params.every((p) => !p.tracker)).toBe(true)
  })
})

describe("links inside links", () => {
  it("unwraps safe links and redirects", () => {
    const safe =
      "https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&data=05%7C01&reserved=0"
    expect(hiddenLinks(apart(safe))).toEqual([
      { url: "https://example.com/a?b=1", from: "Microsoft Safe Links" },
    ])
    expect(
      hiddenLinks(apart("https://e.com/r?next=https%253A%252F%252Fevil.example%252F"))
    ).toEqual([{ url: "https://evil.example/", from: "next" }])
    expect(
      hiddenLinks(apart("https://e.com/r?u=https%3A%2F%2Fb.example%2F%3Fq%3Dtom%2526jerry"))[0].url
    ).toBe("https://b.example/?q=tom%26jerry")
    const packed = Buffer.from("https://example.org/a?b=1").toString("base64url")
    expect(hiddenLinks(apart(`https://www.bing.com/ck/a?u=a1${packed}&ntb=1`))).toEqual([
      { url: "https://example.org/a?b=1", from: "u" },
    ])
    expect(hiddenLinks(apart("https://e.com/?q=hello"))).toEqual([])
  })

  it("names every service that wraps links, and keeps the other links beside the target", () => {
    const inner = "https%3A%2F%2Fexample.com%2Fa"
    expect(hiddenLinks(apart(`https://secure-web.cisco.com/1AbC/${inner}`))).toEqual([
      { url: "https://example.com/a", from: "Cisco Secure Email" },
    ])
    expect(
      hiddenLinks(
        apart(`https://www.google.com/url?q=${inner}&url=${inner}&next=https://b.example/`)
      )
    ).toEqual([
      { url: "https://example.com/a", from: "Google" },
      { url: "https://b.example/", from: "next" },
    ])
  })

  it("unwraps proofpoint v2 and v3", () => {
    const v2 =
      "https://urldefense.proofpoint.com/v2/url?u=http-3A__www.example.org_url&d=BwdBAg&c=TIwfCwdwdnGFry&e="
    expect(hiddenLinks(apart(v2))[0].url).toBe("http://www.example.org/url")
    // from the decoder proofpoint publishes
    const v3 =
      "https://urldefense.com/v3/__https://google.com:443/search?q=a*test&gs=ps__;Kw!-612Flbf0JvQ3kNJkRi5Jg!Ue6tQudNKaShHg93trcdjqDP8se2ySE65jyCIe2K1D_uNjZ1Lnf6YLQERujngZv9UWf66ujQIQ$"
    expect(hiddenLinks(apart(v3))[0].url).toBe("https://google.com:443/search?q=a+test&gs=ps")
    // a link inside the wrapped link is not a second target
    expect(
      hiddenLinks(
        apart("https://urldefense.com/v3/__https://e.com/r?next=https://b.example/__;!!A$")
      )
    ).toEqual([{ url: "https://e.com/r?next=https://b.example/", from: "Proofpoint URL Defense" }])
  })
})

describe("what may be kept in the page address", () => {
  it.each([
    "https://user:pw@example.com/",
    "https://example.com/reset?token=abc",
    "https://example.com/cb?access_token=abc",
    "https://example.com/cb#id_token=abc&state=1",
    "https://bucket.example/x?X-Amz-Signature=abc",
    "https://example.com/?x=eyJhbGciOiJIUzI1NiJ9.e30.abc",
    "https://example.com/?accessToken=abc",
    "https://example.com/login?next=https%3A%2F%2Fb.example%2F%3Ftoken%3Dabc",
    "https://example.com/reset/0123456789abcdef0123",
    "https://hooks.slack.com/services/T000/B000/abc",
  ])("keeps %s out", (url) => {
    expect(carriesSecret(apart(url))).toBe(true)
  })

  it("lets an ordinary link through", () => {
    expect(carriesSecret(apart("https://example.com/search?q=token&page=2#top"))).toBe(false)
    expect(carriesSecret(apart("https://example.com/?country_code=CA&sort_key=name"))).toBe(false)
  })
})

describe("what the page address of a tool may hold", () => {
  const search = (value: string) => `?${new URLSearchParams({ tab: "x", q: value })}`

  it.each([
    "https://example.com/reset?token=abc",
    "https://a.example/\nhttps://user:pw@b.example/",
    "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc' https://example.com",
    "Gi0/1 area 0 md5 1 k3y",
  ])("finds the secret in %j", (value) => {
    expect(searchHoldsSecret(search(value))).toBe(true)
  })

  it("does not take the names of our own parameters for one", () => {
    expect(searchHoldsSecret("")).toBe(false)
    expect(searchHoldsSecret("?code=43&key=10.0.0.0/8&q=https://example.com/?page=2")).toBe(false)
  })
})

describe("links saved by the old builder", () => {
  it("joins the two halves", () => {
    expect(urlFromBuilder("https://ex.com/p", "q=a+b")).toBe("https://ex.com/p?q=a+b")
    expect(urlFromBuilder("https://ex.com/p", "q=a b")).toBe("https://ex.com/p?q=a+b")
    expect(urlFromBuilder("https://ex.com/p?x=1", "q=a")).toBe("https://ex.com/p?x=1&q=a")
    expect(urlFromBuilder("https://ex.com/p", "")).toBe("https://ex.com/p")
  })
})
