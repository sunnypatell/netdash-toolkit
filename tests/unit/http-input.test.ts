import { describe, expect, it } from "vitest"
import { curlCommand, readHttpInput, readUrl } from "@/lib/http-input"

const urlOf = (text: string, scheme: "http" | "https" = "https") => {
  const input = readUrl(text, scheme)
  return input.kind === "url" ? input.url : input.kind
}

describe("readUrl", () => {
  it("accepts the ways people write an address", () => {
    expect(urlOf("example.com")).toBe("https://example.com/")
    expect(urlOf("example.com", "http")).toBe("http://example.com/")
    expect(urlOf("example.com:8443/a")).toBe("https://example.com:8443/a")
    expect(urlOf("example.com:443", "http")).toBe("https://example.com/")
    expect(urlOf("hxxps://evil[.]example/x")).toBe("https://evil.example/x")
    expect(urlOf("<https://example.com/a>")).toBe("https://example.com/a")
    expect(urlOf(`curl -sI "https://example.com/a?b=1"`)).toBe("https://example.com/a?b=1")
    expect(urlOf("look at https://example.com/a, please")).toBe("https://example.com/a")
    expect(urlOf("bücher.example")).toBe("https://xn--bcher-kva.example/")
  })

  it("finds the address in a command or a message, not the one beside it", () => {
    expect(urlOf("curl -x http://proxy.example:3128 https://example.com/a")).toBe(
      "https://example.com/a"
    )
    expect(urlOf(`curl -H "Referer: https://a.example/" -XPOST https://example.com/b`)).toBe(
      "https://example.com/b"
    )
    expect(urlOf("curl -o page.html example.com/c")).toBe("https://example.com/c")
    expect(urlOf("example.com/d is this safe?")).toBe("https://example.com/d")
    expect(urlOf("Link: hxxps://example[.]com/e")).toBe("https://example.com/e")
  })

  it("mends small slips and accepts a bare ipv6 address", () => {
    expect(urlOf("http//example.com")).toBe("http://example.com/")
    expect(urlOf("example.com,")).toBe("https://example.com/")
    expect(urlOf("2606:4700:4700::1111")).toBe("https://[2606:4700:4700::1111]/")
    expect(urlOf("example..com")).toBe("error")
  })

  it("never keeps a password or a fragment, and names what stood before the @", () => {
    expect(urlOf("https://user:secret@example.com/#top")).toBe("https://example.com/")
    expect(readUrl("https://bank.example@evil.example/", "https")).toMatchObject({
      url: "https://evil.example/",
      user: "bank.example",
    })
  })

  it("refuses other schemes and nonsense with a reason", () => {
    expect(readUrl("ftp://example.com", "https")).toEqual({
      kind: "error",
      message: "Only http and https addresses work here, not ftp:.",
    })
    expect(readUrl("not an address", "https").kind).toBe("error")
    expect(readUrl("  ", "https").kind).toBe("empty")
  })

  it("says why an address cannot be reached from outside", () => {
    const hidden = (text: string) => {
      const input = readUrl(text, "https")
      return input.kind === "url" ? input.hidden : input.kind
    }
    expect(hidden("192.168.1.1")).toBe("192.168.1.1 is not a public address (private)")
    expect(hidden("http://[::1]:3000")).toBe("::1 is not a public address (loopback)")
    expect(hidden("localhost:3000")).toMatch(/only your network knows/)
    expect(hidden("nas.local")).toMatch(/only your network knows/)
    expect(hidden("nas.localdomain")).toMatch(/only your network knows/)
    expect(hidden("nas.home.arpa")).toMatch(/only your network knows/)
    expect(hidden("myhome.arpa")).toBeNull()
    expect(hidden("example.com")).toBeNull()
  })
})

describe("readHttpInput", () => {
  it("takes headers where an address goes, and keeps the address they answer for", () => {
    const paste = "HTTP/2 200\nserver: nginx"
    expect(readHttpInput(paste, "https", "example.com")).toMatchObject({
      kind: "headers",
      url: "https://example.com/",
    })
    expect(
      readHttpInput(`$ curl -sI https://a.example/b\n${paste}`, "https", "example.com")
    ).toMatchObject({ kind: "headers", url: "https://a.example/b" })
    expect(readHttpInput(paste, "https")).toMatchObject({ kind: "headers", url: null })
  })

  it("does not read a request as an answer", () => {
    for (const text of ["GET / HTTP/1.1\nHost: example.com", "Host: example.com\nAccept: */*"]) {
      expect(readHttpInput(text, "https"), text).toMatchObject({ kind: "error" })
    }
  })
})

describe("curlCommand", () => {
  it("leaves nothing for a shell to run", () => {
    const command = curlCommand("https://example.com/$(id)`id`'!", false)
    expect(command).not.toMatch(/[$`'!]/)
    expect(command).toContain('"https://example.com/%24(id)%60id%60%27%21"')
  })

  it("throws the body away on either system", () => {
    expect(curlCommand("https://example.com/", false)).toContain("-o /dev/null")
    expect(curlCommand("https://example.com/", true)).toMatch(/^curl\.exe .*-o NUL/)
  })
})
