import { describe, expect, it } from "vitest"
import {
  validateDnsName,
  validateDnsServer,
  validateHost,
  validatePorts,
  validateUrl,
  validateWhois,
} from "@/electron/network/validation"

// inputs that must never reach a command line, asserted as strings; nothing is resolved or probed

const accepted = (value: string) => ({ valid: true, sanitized: value })

describe("validateHost", () => {
  it.each(["example.com", "my-host.example.com", "a", "a.b.c.d.e", "xn--80ak6aa92e", "host."])(
    "accepts the name %s",
    (host) => expect(validateHost(host)).toEqual(accepted(host))
  )

  it("lowercases names and turns international ones into ascii", () => {
    expect(validateHost("  Example.COM  ")).toEqual(accepted("example.com"))
    expect(validateHost("bücher.example")).toEqual(accepted("xn--bcher-kva.example"))
  })

  it("accepts whole ipv4 addresses and refuses the shapes two parsers read differently", () => {
    expect(validateHost("192.0.2.1")).toEqual(accepted("192.0.2.1"))
    for (const host of ["010.0.0.1", "256.0.0.1", "1.2.3", "2130706433"]) {
      expect(validateHost(host).valid, host).toBe(false)
    }
  })

  it.each([
    "::",
    "::1",
    "2001:db8::1",
    "2001:0db8:0000:0000:0000:0000:0000:0001",
    "::ffff:192.0.2.1",
    "1:2:3:4:5:6:192.0.2.1",
  ])("accepts the ipv6 address %s", (host) => expect(validateHost(host).valid).toBe(true))

  it.each(["1::2::3", "gggg::1", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7", "192.0.2.1::1", ":1:2"])(
    "refuses the malformed address %s",
    (host) => expect(validateHost(host).valid).toBe(false)
  )

  it("takes an interface only behind a link-local address", () => {
    expect(validateHost("fe80::1%en0")).toEqual(accepted("fe80::1%en0"))
    expect(validateHost("fe80::1%12")).toEqual(accepted("fe80::1%12"))
    for (const host of ["2001:db8::1%en0", "fe80::1%", "fe80::1%en0;id", "example.com%en0"]) {
      expect(validateHost(host).valid, host).toBe(false)
    }
  })

  it.each([
    "-c",
    "--help",
    "example.com;id",
    "example.com id",
    "example.com|id",
    "example.com&&id",
    "$(id).example.com",
    "example.com\nid",
    // the international conversion would drop the break and join the halves
    "exämple.com\r\nid",
    "example.com\u0000",
    "http://example.com",
    "example.com/../etc",
    "*",
    "a".repeat(254),
    "",
  ])("refuses %j", (host) => expect(validateHost(host).valid).toBe(false))

  it("refuses anything that is not a string", () => {
    for (const host of [undefined, null, 42, ["example.com"], { toString: () => "example.com" }]) {
      expect(validateHost(host).valid).toBe(false)
    }
  })
})

describe("validateDnsName", () => {
  it.each([
    ["_dmarc.Example.com.", "_dmarc.example.com"],
    ["*.example.com", "*.example.com"],
    // rfc 2317 classless reverse zones
    ["0/25.2.0.192.in-addr.arpa", "0/25.2.0.192.in-addr.arpa"],
    ["_sip._tcp.bücher.example", "_sip._tcp.xn--bcher-kva.example"],
    [".", "."],
  ])("reads %s as %s", (name, wanted) => expect(validateDnsName(name)).toEqual(accepted(wanted)))

  it.each(["", "a..b", "a b.example", "a\r\nb.example", `${"a".repeat(64)}.example`, 7])(
    "refuses %j",
    (name) => expect(validateDnsName(name).valid).toBe(false)
  )
})

describe("validateDnsServer", () => {
  it("means the system's own servers when nothing was named", () => {
    for (const server of [undefined, null, ""]) {
      expect(validateDnsServer(server)).toEqual({ valid: true, sanitized: null })
    }
  })

  it.each([
    ["192.0.2.53", "192.0.2.53", 53],
    ["192.0.2.53:5353", "192.0.2.53", 5353],
    ["2001:db8::53", "2001:db8::53", 53],
    ["[2001:db8::53]", "2001:db8::53", 53],
    ["[2001:db8::53]:5353", "2001:db8::53", 5353],
    ["ns1.example.com:54", "ns1.example.com", 54],
  ])("reads %s", (server, host, port) => {
    expect(validateDnsServer(server)).toEqual({ valid: true, sanitized: { host, port } })
  })

  it.each(["192.0.2.53;id", "192.0.2.53:0", "192.0.2.53:70000", "-x", "a b", 53])(
    "refuses %j",
    (server) => expect(validateDnsServer(server).valid).toBe(false)
  )
})

describe("validatePorts", () => {
  it("drops repeats, so one port cannot be sent thousands of connections", () => {
    expect(validatePorts([80, 443, 80, 80])).toEqual({ valid: true, sanitized: [80, 443] })
  })

  it("drops values that are not whole ports", () => {
    expect(validatePorts([80, 0, 65536, -1, 1.5, "443", null, 22])).toEqual({
      valid: true,
      sanitized: [80, 22],
    })
  })

  it("bounds the list and refuses one with nothing usable in it", () => {
    expect(validatePorts(Array.from({ length: 4097 }, (_, i) => i + 1)).valid).toBe(false)
    for (const ports of [[], [0], "80,443", undefined]) {
      expect(validatePorts(ports).valid).toBe(false)
    }
  })
})

describe("validateUrl", () => {
  it("accepts web addresses only", () => {
    expect(validateUrl("https://example.com/a?b=c").valid).toBe(true)
    expect(validateUrl("http://[2001:db8::1]:8080/").valid).toBe(true)
    for (const url of [
      "file:///etc/hosts",
      "ftp://example.com",
      "javascript:0",
      "example.com",
      1,
    ]) {
      expect(validateUrl(url).valid, String(url)).toBe(false)
    }
  })
})

describe("validateWhois", () => {
  it.each([
    ["Example.com.", "domain", "example.com"],
    ["as15169", "asn", "AS15169"],
    ["192.0.2.1", "ip", "192.0.2.1"],
    ["192.0.2.0/24", "ip", "192.0.2.0/24"],
    ["2001:DB8::/32", "ip", "2001:db8::/32"],
  ])("reads %s", (query, kind, text) => {
    expect(validateWhois(query)).toEqual({ valid: true, sanitized: { kind, text } })
  })

  it.each(["example.com\r\nother", "192.0.2.0/33", "192.0.2.0/24/8", "-T dn example.de", "", 5])(
    "refuses %j",
    (query) => expect(validateWhois(query).valid).toBe(false)
  )
})
