import { describe, expect, it } from "vitest"
import { isShortener, stripTracking, unwrapLink } from "@/lib/url-links"

describe("unwrapLink", () => {
  it("reads the address inside mail and chat wrappers without a request", () => {
    expect(
      unwrapLink(
        "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&data=05%7C01"
      )
    ).toEqual({ by: ["Microsoft Safe Links"], url: "https://example.com/a?b=1" })
    expect(unwrapLink("https://www.google.com/url?q=https://example.com/x&sa=D")?.url).toBe(
      "https://example.com/x"
    )
    expect(
      unwrapLink("https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2F&h=AT0")?.url
    ).toBe("https://example.com/")
  })

  it("opens the wrappers of other mail gateways", () => {
    const inner = "https%3A%2F%2Fexample.com%2Fa"
    for (const link of [
      `https://linkprotect.cudasvc.com/url?a=${inner}&c=E,1,x&typo=1`,
      `https://secure-web.cisco.com/1AbC/${inner}`,
      `https://imsva91-ctp.trendmicro.com/wis/clicktime/v1/query?url=${inner}&umid=1`,
      `https://statics.teams.cdn.office.net/evergreen-assets/safelinks/1/atp-safelinks.html?url=${inner}`,
    ]) {
      expect(unwrapLink(link)?.url, link).toBe("https://example.com/a")
    }
  })

  it("decodes proofpoint v2 and v3", () => {
    expect(
      unwrapLink(
        "https://urldefense.proofpoint.com/v2/url?u=https-3A__example.com_path&d=DwMFaQ&c=x"
      )?.url
    ).toBe("https://example.com/path")
    expect(unwrapLink("https://urldefense.com/v3/__https://example.com/a*b__;Iw!!ABC$")?.url).toBe(
      "https://example.com/a#b"
    )
    // the newer host serves the older format too, and a copied link can lose its tail
    expect(unwrapLink("https://urldefense.com/v2/url?u=https-3A__example.com_path&d=x")?.url).toBe(
      "https://example.com/path"
    )
    expect(unwrapLink("https://urldefense.com/v3/__https://example.com/a*b__;Iw")?.url).toBe(
      "https://example.com/a#b"
    )
  })

  it("opens a wrapped link that was encoded once more on the way", () => {
    const twice = encodeURIComponent(encodeURIComponent("https://example.com/a?b=c%20d"))
    expect(unwrapLink(`https://nam02.safelinks.protection.outlook.com/?url=${twice}`)?.url).toBe(
      "https://example.com/a?b=c%20d"
    )
  })

  it("opens a wrapper inside a wrapper, and leaves plain links alone", () => {
    const inner = "https://www.google.com/url?q=https%3A%2F%2Fexample.com%2F"
    expect(
      unwrapLink(
        `https://nam02.safelinks.protection.outlook.com/?url=${encodeURIComponent(inner)}&data=1`
      )
    ).toEqual({ by: ["Microsoft Safe Links", "Google"], url: "https://example.com/" })
    expect(unwrapLink("https://example.com/?url=https://other.example")).toBeNull()
    expect(unwrapLink("https://www.google.com/url?q=javascript:alert(1)")).toBeNull()
  })
})

describe("stripTracking", () => {
  it("removes tracking and leaves the rest byte for byte", () => {
    expect(
      stripTracking("https://example.com/p?id=a%20b+c&utm_source=x&fbclid=1&ref=y#part")
    ).toEqual({
      url: "https://example.com/p?id=a%20b+c&ref=y#part",
      removed: ["utm_source", "fbclid"],
    })
  })

  it("does not touch an address without any", () => {
    expect(stripTracking("https://example.com/?q=100%")).toEqual({
      url: "https://example.com/?q=100%",
      removed: [],
    })
  })
})

it("knows the common shorteners", () => {
  expect(isShortener("bit.ly")).toBe(true)
  expect(isShortener("www.tinyurl.com")).toBe(true)
  expect(isShortener("example.com")).toBe(false)
})
