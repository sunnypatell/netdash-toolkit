import { describe, expect, it } from "vitest"
import {
  combinedFieldValue,
  describeStatus,
  fieldValues,
  firstFieldValue,
  isValidFieldName,
  looksLikeHeaders,
  metaContent,
  parsePaste,
  parseResponseBlocks,
  urlFromPaste,
} from "@/lib/http-header-parse"

describe("parseResponseBlocks", () => {
  it("parses one block per status line, as curl -L prints a redirect chain", () => {
    const blocks = parseResponseBlocks(
      [
        "HTTP/1.1 301 Moved Permanently",
        "location: https://example.com/",
        "",
        "HTTP/2 200",
        "content-type: text/html; charset=utf-8",
      ].join("\n")
    )
    expect(blocks).toHaveLength(2)
    expect(blocks[0].status).toBe(301)
    expect(blocks[0].statusText).toBe("Moved Permanently")
    expect(blocks[1].httpVersion).toBe("2")
    expect(firstFieldValue(blocks[1], "Content-Type")).toBe("text/html; charset=utf-8")
  })

  it("tolerates a paste of bare field lines with no status line", () => {
    const blocks = parseResponseBlocks("server: nginx\nx-frame-options: DENY")
    expect(blocks).toHaveLength(1)
    expect(blocks[0].status).toBe(0)
    expect(describeStatus(blocks[0])).toBe("no status line")
    expect(blocks[0].fields).toHaveLength(2)
  })

  it("stops at the blank line that ends the header section (rfc 9112 2.1)", () => {
    // curl -i prints the body too, and body text with a colon is not a header
    const blocks = parseResponseBlocks(
      ["HTTP/1.1 200 OK", "content-type: text/html", "", "<p>Warning: not a header</p>"].join("\n")
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0].fields.map((f) => f.name)).toEqual(["content-type"])
  })

  it("replaces an obs-fold continuation with a space rather than dropping it", () => {
    const blocks = parseResponseBlocks(
      ["HTTP/1.1 200 OK", "content-security-policy: default-src 'self';", "  img-src *"].join("\n")
    )
    expect(firstFieldValue(blocks[0], "content-security-policy")).toBe(
      "default-src 'self'; img-src *"
    )
  })

  it("rejects a line whose field name is not a token (rfc 9110 5.1)", () => {
    const blocks = parseResponseBlocks(["HTTP/1.1 200 OK", "not a name: value"].join("\n"))
    expect(blocks[0].fields).toEqual([])
  })

  it("keeps a status line with no reason phrase", () => {
    const blocks = parseResponseBlocks("HTTP/2 204")
    expect(blocks[0].status).toBe(204)
    expect(describeStatus(blocks[0])).toBe("204")
  })

  it("keeps every repeated field line instead of collapsing to the last", () => {
    const blocks = parseResponseBlocks(
      [
        "HTTP/1.1 200 OK",
        "set-cookie: a=1; HttpOnly",
        "set-cookie: b=2; Secure",
        "strict-transport-security: max-age=0",
        "strict-transport-security: max-age=31536000",
      ].join("\n")
    )
    expect(fieldValues(blocks[0], "set-cookie")).toHaveLength(2)
    // rfc 6797 8.1 says process only the first, so the order has to survive
    expect(firstFieldValue(blocks[0], "strict-transport-security")).toBe("max-age=0")
    expect(combinedFieldValue(blocks[0], "strict-transport-security")).toBe(
      "max-age=0, max-age=31536000"
    )
  })

  it("matches field names case-insensitively (rfc 9110 5.1)", () => {
    const blocks = parseResponseBlocks("HTTP/1.1 200 OK\nX-Frame-Options: DENY")
    expect(firstFieldValue(blocks[0], "x-frame-options")).toBe("DENY")
  })
})

it("reads a meta tag in place of a header, quoted, bare or with php's entities", () => {
  expect(metaContent(`<meta content="default-src &#039;self&#039;">`)).toBe("default-src 'self'")
  expect(metaContent("<meta http-equiv=refresh content=0;url=/a?b=1&amp;c=2>")).toBe(
    "0;url=/a?b=1&c=2"
  )
  expect(metaContent("<meta name=x>")).toBeUndefined()
})

describe("isValidFieldName", () => {
  it("accepts tchar names and rejects everything else", () => {
    expect(isValidFieldName("x-custom_header.1")).toBe(true)
    expect(isValidFieldName("x custom")).toBe(false)
    expect(isValidFieldName("x:custom")).toBe(false)
    expect(isValidFieldName("")).toBe(false)
  })
})

describe("parsePaste", () => {
  const names = (text: string) => parsePaste(text).map((block) => block.fields.map((f) => f.name))

  it("reads curl -v, which marks the answer with < and mixes in the request", () => {
    const text = [
      "* Connected to example.com (93.184.216.34) port 443",
      "* SSL connection using TLSv1.3",
      "> GET /page HTTP/2",
      "> Host: example.com",
      "> user-agent: curl/8.7.1",
      ">",
      "< HTTP/2 200",
      "< content-type: text/html",
      "< server: nginx",
      "<",
      "<!doctype html>",
    ].join("\n")
    expect(names(text)).toEqual([["content-type", "server"]])
    expect(urlFromPaste(text)).toBe("https://example.com/page")
  })

  it("reads what browser tools copy, with values on their own lines", () => {
    const text = "cache-control\nmax-age=60\ncontent-type\ntext/html\nserver\nnginx"
    expect(names(text)).toEqual([["cache-control", "content-type", "server"]])
    expect(looksLikeHeaders(text)).toBe(true)
  })

  it("drops interim answers and a proxy's own tunnel reply", () => {
    const text = [
      "HTTP/1.1 200 Connection established",
      "",
      "HTTP/2 103",
      "link: </a.css>",
      "",
      "HTTP/2 200",
      "server: nginx",
    ].join("\n")
    expect(parsePaste(text).map(({ status }) => status)).toEqual([200])
    expect(names(text)).toEqual([["server"]])
  })

  it("reads wget -S, which indents the headers and adds notes of its own", () => {
    const text = [
      "--2026-10-10 10:00:00--  http://example.com/",
      "Resolving example.com... 93.184.216.34",
      "HTTP request sent, awaiting response... ",
      "  HTTP/1.1 301 Moved Permanently",
      "  Location: https://example.com/",
      "Location: https://example.com/ [following]",
      "--2026-10-10 10:00:01--  https://example.com/",
      "  HTTP/1.1 200 OK",
      "  Server: nginx",
      "Length: unspecified [text/html]",
    ].join("\n")
    expect(names(text)).toEqual([["Location"], ["Server"]])
    expect(urlFromPaste(text)).toBe("http://example.com/")
  })

  it("loses no header to an indent, a quote mark or doubled line breaks", () => {
    const lines = ["HTTP/2 200", "server: nginx", "x-frame-options: DENY"]
    for (const text of [
      lines.map((line) => `    ${line}`).join("\n"),
      lines.map((line) => `> ${line}`).join("\n"),
      lines.join("\n\n"),
      lines.slice(1).join("\r\n\r\n"),
    ]) {
      expect(looksLikeHeaders(text), text).toBe(true)
      expect(names(text), text).toEqual([["server", "x-frame-options"]])
    }
  })

  it("stops where devtools goes on to list the request", () => {
    const text = [
      "Request URL: https://example.com/a",
      "Status Code: 404 Not Found",
      "server: nginx",
      ":authority: example.com",
      ":method: GET",
      "cookie: session=1",
    ].join("\n")
    expect(parsePaste(text)).toMatchObject([
      { status: 404, statusText: "Not Found", fields: [{ name: "server", value: "nginx" }] },
    ])
    expect(urlFromPaste(text)).toBe("https://example.com/a")
  })

  it("normalises the version some services write as 2.0", () => {
    expect(parsePaste("HTTP/2.0 301\nlocation: /")[0].httpVersion).toBe("2")
  })

  it("does not mistake an address or a command for headers", () => {
    for (const text of [
      "https://example.com/a?b=c",
      "example.com:8443",
      "localhost:3000/x",
      "Link: see https://example.com/a",
      `curl -H 'Accept: text/html' https://example.com`,
    ]) {
      expect(looksLikeHeaders(text), text).toBe(false)
    }
  })
})
