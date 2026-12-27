import { describe, expect, it } from "vitest"
import { quickAnswer, unfinished, whyNot, type QuickAnswer } from "@/lib/quick-answer"
import { parseTimestampInput } from "@/lib/timestamp"
import { getToolBySlug } from "@/lib/tool-registry"

const ask = (q: string): QuickAnswer => {
  const answer = quickAnswer(q)
  expect(answer, `no answer for ${q.slice(0, 60)}`).not.toBeNull()
  return answer!
}

const fact = (q: string, label: string) => ask(q).facts.find((f) => f.label === label)?.value

const opens = (q: string) => {
  const action = ask(q).actions[0]
  const url = new URL(action.href, "https://example.com")
  return { slug: action.slug, params: Object.fromEntries(url.searchParams), paste: action.paste }
}

const PEM = `-----BEGIN CERTIFICATE-----
MIIBszCCAVmgAwIBAgIUQ2xhc3NpYyB0ZXN0IG9ubHkwCgYIKoZIzj0EAwIwEjEQ
-----END CERTIFICATE-----`

// {"alg":"HS256"}.{"iss":"https://login.example","exp":1700000000}
const JWT =
  "eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJodHRwczovL2xvZ2luLmV4YW1wbGUiLCJleHAiOjE3MDAwMDAwMDB9.c2ln"

const MAIL = `Received: from mail.example.org (mail.example.org [203.0.113.7])
\tby mx.example.com with ESMTPS; Mon, 1 Jun 2026 10:00:00 +0000
From: Billing <billing@example.org>
Subject: Your invoice
Message-ID: <1@example.org>`

const ARP = `Internet  10.0.0.1   5   001a.2b3c.4d5e  ARPA  Vlan10
Internet  10.0.0.2   7   001a.2b3c.4d5f  ARPA  Vlan10`

const TCPDUMP = `0x0000:  4500 0054 1c46 4000 4006 b1e6 ac10 0a63
0x0010:  ac10 0a0c 0800 0c3f 0001 0001 0000 0000`

describe("what each kind of input is taken for", () => {
  it.each([
    ["10.0.0.0/22", "ipv4-network"],
    ["10.0.0.0 / 22", "ipv4-network"],
    ["192.0.2.77 255.255.255.0", "ipv4-network"],
    ["192.0.2.0 0.0.0.255", "ipv4-network"],
    ["203.0.113.9", "ipv4-address"],
    ["10.0.0.5/32", "ipv4-address"],
    ["8.8.8[.]8", "ipv4-address"],
    ["3232235777", "ipv4-address"],
    ["0xC0A80101", "ipv4-address"],
    ["2001:db8::1/48", "ipv6"],
    ["fe80::1%eth0", "ipv6"],
    ["[2001:db8::1]", "ipv6"],
    ["/24", "mask"],
    ["255.255.252.0", "mask"],
    ["0.0.0.255", "mask"],
    ["10.0.0.1-10.0.0.50", "range"],
    ["10.0.0.1 to 10.0.0.50", "range"],
    ["AS15169", "asn"],
    ["as 15169", "asn"],
    ["asn13335", "asn"],
    ["02:00:5e:00:53:01", "mac"],
    ["0200.5e00.5301", "mac"],
    ["02-00-5E-00-53-01", "mac"],
    ["b8:27:eb", "oui"],
    ["443", "port"],
    ["port 443", "port"],
    ["tcp/443", "port"],
    ["3389/tcp", "port"],
    [":8080", "port"],
    ["404", "http-status"],
    ["http 502", "http-status"],
    ["502 Bad Gateway", "http-status"],
    ["10,20,30-40", "numbers"],
    ["vlan 100-110", "numbers"],
    ["22,80,443", "numbers"],
    ["1764300000", "timestamp"],
    ["1764300000123", "timestamp"],
    ["2026-01-01T00:00:00Z", "timestamp"],
    ["*/5 * * * *", "cron"],
    ["0 9 * * 1-5", "cron"],
    ["@daily", "cron"],
    ["example.com", "domain"],
    ["EXAMPLE.com.", "domain"],
    ["m\u00fcnchen.de", "domain"],
    ["nas.local", "domain"],
    ["example.com:3389", "endpoint"],
    ["8.8.8.8:53", "endpoint"],
    ["[2001:4860:4860::8888]:443", "endpoint"],
    ["https://github.com/foo?x=1", "url"],
    ["www.github.com/", "domain"],
    ["example.com/login", "url"],
    ["hxxps://evil[.]example/login", "url"],
    ["user@example.com", "email"],
    ["mailto:user@example.com", "email"],
    ["CVE-2021-44228", "cve"],
    ["cve 2021 44228", "cve"],
    ["d41d8cd98f00b204e9800998ecf8427e", "hash"],
    ["da39a3ee5e6b4b0d3255bfef95601890afd80709", "hash"],
    ["e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  file.iso", "hash"],
    [JWT, "jwt"],
    [`Authorization: Bearer ${JWT}`, "jwt"],
    ["aGVsbG8gd29ybGQ=", "base64"],
    ["#3b82f6", "color"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36", "user-agent"],
    ["v=spf1 include:_spf.google.com -all", "dns-record"],
    ["v=spf1 ip4:203.0.113.0/24 -all", "dns-record"],
    ["v=DMARC1; p=reject; rua=mailto:d@example.com", "dns-record"],
    ["v=DMARC1;p=reject;rua=mailto:d@example.com", "dns-record"],
    ["v=TLSRPTv1; rua=mailto:x@example.com", "dns-record"],
    ["curl 7.68.0", "software"],
    ["curl 7.68.0-1ubuntu2.22", "software"],
    ["curl version 7.68.0", "software"],
    ["curl 7.68.0 cve", "software"],
    ["curl 7.68.0 released 2020-01-08", "software"],
    // short for 127.0.0.1 and 1.0.0.1
    ["curl 127.1", "http-headers"],
    ["curl 1.1", "http-headers"],
    ["curl 8.8 -I", "http-headers"],
    ["libxml2 2.9.10+dfsg-5ubuntu0.20.04.6", "software"],
    ["curl 8.5.0 (x86_64-pc-linux-gnu) libcurl/8.5.0 OpenSSL/3.0.13", "software"],
    ["OpenSSL 3.0.13 30 Jan 2024", "software"],
    ['{"a":1,"b":[2]}', "json"],
    [PEM, "pem"],
    [MAIL, "mail-headers"],
    [ARP, "mac-table"],
    [TCPDUMP, "packet"],
    ["HTTP/1.1 301 Moved Permanently\r\nLocation: https://example.com/", "http-headers"],
    ["curl -H 'Accept: text/html' https://example.com/", "http-headers"],
    ["10.0.0.0 10.0.0.255", "range"],
    ["10.0.0.0,10.0.0.255", "range"],
    ["192.168.1.10 to 20", "range"],
    ["192.168.1.10 thru 20", "range"],
    ["192.168.1.100 ~ 192.168.1.199", "range"],
    ["192.168.1.100 \u2212 192.168.1.199", "range"],
    ["192.168.1.100 -- 192.168.1.199", "range"],
    ["10.0.0.0,255.255.255.0", "ipv4-network"],
    ["10.10.10.0 192.168.1.255", "address-list"],
    ["10.0.0.0/24\n10.0.1.0/24", "address-list"],
    ["8.8.8.8, 1.1.1.1", "address-list"],
    ["10.0.0.0/8,172.16.0.0/12,192.168.0.0/16", "address-list"],
    ["10.0.0.0-10.0.0.255, 10.0.1.5", "address-list"],
    // one network would hide what the "!" leaves out
    ["10.0.0.0/8, !10.1.0.0/16", "text"],
    ["10.0.0.1 00:1a:2b:3c:4d:5e 10.0.0.2 3c:d9:2b:11:22:33", "mac-table"],
    ["203.0.113.5, 198.51.100.0/24", "address-list"],
    ["198.51.100.0/24,203.0.113.5", "address-list"],
    ["203.0.113.5 198.51.100.0/24", "address-list"],
    ["203.0.113.5 and 198.51.100.0/24", "address-list"],
    ["203.0.113.5, 198.51.100.1-198.51.100.9", "address-list"],
    ["2001:db8::1, 2001:db8:1::/48", "address-list"],
    ["8.8.8.8, 8.8.8.8", "ipv4-address"],
    ["10.0.0.5 255.255.255.0 10.0.0.1", "ipv4-network"],
    ["*> 172.16.0.0       192.0.2.1       0      0 65001 ?", "ipv4-network"],
    ["example.com\nexample.org", "address-list"],
    ["Failed password for root from 45.33.32.156 port 22 ssh2", "text"],
  ])("takes %j for %s", (q, kind) => {
    expect(ask(q).kind).toBe(kind)
  })

  it.each([
    "",
    "   ",
    "subnet calculator",
    "dns lookup",
    "10.0.0.0/33",
    "999.1.1.1",
    "a b c d e",
    "0",
    "007",
    "70000",
    "password",
    "Password123",
    "auth.log",
    "node.js",
    "what is my ip",
    "constructor",
    "2021-44228",
    "deadbeef",
  ])("stays quiet on %j", (q) => {
    expect(quickAnswer(q)).toBeNull()
  })
})

describe("the instant fact", () => {
  it("answers a network with the numbers an engineer needs", () => {
    expect(fact("10.0.0.0/22", "Network")).toBe("10.0.0.0/22")
    expect(fact("10.0.0.0/22", "Broadcast")).toBe("10.0.3.255")
    expect(fact("10.0.0.0/22", "Usable hosts")).toBe("1,022")
    expect(fact("192.0.2.77 255.255.255.0", "Network")).toBe("192.0.2.0/24")
    expect(fact("192.0.2.77 0.0.0.255", "Network")).toBe("192.0.2.0/24")
    expect(fact("inet 192.0.2.77 netmask ffffff00 broadcast 192.0.2.255", "Network")).toBe(
      "192.0.2.0/24"
    )
  })

  it("only gives a scope when the whole block shares one", () => {
    expect(fact("10.0.0.0/22", "Scope")).toBe("Private (RFC 1918)")
    expect(fact("8.8.8.0/24", "Scope")).toBe("Public")
    expect(fact("10.0.0.0/7", "Scope")).toBeUndefined()
    // both ends are public, and 10.0.0.0/8 is in the middle
    expect(fact("8.0.0.0/6", "Scope")).toBeUndefined()
  })

  it("names the block of an ipv6 network only when it holds the whole network", () => {
    expect(fact("2001::/16", "Type")).toBe("Global unicast")
    expect(fact("2001:db8::/48", "Type")).toBe("Documentation")
    expect(fact("::1/64", "Type")).toBe("Loopback")
  })

  it("turns a range into the prefixes that cover it", () => {
    expect(fact("10.0.0.0-10.0.0.255", "As CIDR")).toBe("10.0.0.0/24")
    expect(fact("10.0.0.1-10.0.0.50", "Addresses")).toBe("50")
  })

  it("answers a list on one line as it does on two, and leaves nothing out", () => {
    const list = ["203.0.113.5", "198.51.100.0/24"]
    expect(fact(list.join(", "), "Addresses")).toBe("257")
    expect(fact(list.join(", "), "Merged")).toBe("198.51.100.0/24, 203.0.113.5/32")
    expect(ask(list.join(", ")).facts).toEqual(ask(list.join("\n")).facts)
    expect(fact("10.0.0.5 255.255.255.0 10.0.0.1", "Also on the line")).toBe("10.0.0.1")
    expect(fact("block 203.0.113.5, 198.51.100.0/24", "Also on the line")).toBe("203.0.113.5")
    expect(ask("block 203.0.113.5, 198.51.100.1-198.51.100.9").kind).toBe("text")
  })

  it("reads both forms of a mask", () => {
    expect(fact("/22", "Mask")).toBe("255.255.252.0")
    expect(fact("255.255.252.0", "Wildcard")).toBe("0.0.3.255")
    expect(fact("0.0.3.255", "Mask")).toBe("255.255.252.0")
  })

  it("reads the local bit of a mac", () => {
    expect(fact("02:00:5e:00:53:01", "Kind")).toMatch(/locally administered/)
    expect(fact("00:1b:63:84:45:e6", "Kind")).toMatch(/vendor assigned/)
  })

  it("gives a link-local address to a card, and never to a group", () => {
    // rfc 2464 section 4 with a unicast address
    expect(fact("34:56:78:9a:bc:de", "Link-local IPv6")).toBe("fe80::3656:78ff:fe9a:bcde")
    for (const group of ["ff:ff:ff:ff:ff:ff", "01:00:5e:00:00:fb", "33:33:00:00:00:01"]) {
      expect(fact(group, "Link-local IPv6"), group).toBeUndefined()
    }
    expect(fact("ff:ff:ff:ff:ff:ff", "Kind")).toMatch(/^Broadcast/)
  })

  it("counts the lookups of an spf record, and says when there can be more", () => {
    expect(fact("v=spf1 mx a ip4:203.0.113.0/24 -all", "DNS lookups")).toBe("2 of 10 allowed")
    expect(fact("v=spf1 include:a.example -all", "DNS lookups")).toBe("At least 1, of 10 allowed")
    // rfc 7208 section 6.1: a redirect beside an "all" is ignored
    expect(fact("v=spf1 mx redirect=a.example -all", "DNS lookups")).toBe("1 of 10 allowed")
    // section 5.1: a mechanism after "all" is never tested
    const late = "v=spf1 mx -all include:a.example exp=b.example"
    expect(fact(late, "DNS lookups")).toBe("1 of 10 allowed")
    expect(fact(late, "Never read")).toBe("include:a.example, after the all term")
    expect(fact("v=spf1 mx -all", "Never read")).toBeUndefined()
  })

  it("says when a cron schedule has no date left to run on", () => {
    expect(fact("0 0 31 2 *", "Runs")).toMatch(/^Never/)
    expect(fact("0 0 29 2 *", "Runs")).toMatch(/only in February/)
    expect(fact("0 0 31 2 1", "Runs")).toMatch(/on Monday/)
    expect(fact("0 0 L-29 2 *", "Runs")).toMatch(/^Never/)
    expect(fact("@reboot", "Runs")).toBe("Once at startup")
  })

  it("knows which as numbers are nobody's", () => {
    expect(fact("AS64512", "Scope")).toMatch(/^Private/)
    expect(fact("AS4200000001", "Scope")).toMatch(/^Private/)
    expect(fact("AS65540", "Scope")).toMatch(/documentation/)
    expect(fact("AS15169", "Scope")).toBe("Public")
  })

  it("says why a name has no place in public dns, and asks nobody about it", () => {
    expect(fact("printer.lan", "Scope")).toMatch(/only works inside a network/)
    expect(fact("nas.home.arpa", "Scope")).toMatch(/only works inside a network/)
    expect(fact("shop.example", "Scope")).toBe("Set aside for documentation")
    expect(ask("nas.home.arpa").actions.map(({ slug }) => slug)).toEqual(["dns-tools"])
  })

  it("dates a unix time and does not mistake an address for one", () => {
    expect(fact("1764300000", "UTC")).toBe("2025-11-28T03:20:00Z")
    expect(fact("1764300000123456", "UTC")).toBe("2025-11-28T03:20:00.123Z")
    expect(ask("3232235777").title).toBe("IPv4 address 192.168.1.1")
  })

  it("says how far off a time is without naming a day it is not", () => {
    const inHours = (hours: number) =>
      fact(String(Math.floor(Date.now() / 1000) + hours * 3600 + 30), "Relative")
    expect(inHours(35)).toBe("in about 1 day")
    expect(inHours(24 * 45)).toMatch(/^in about \d months?$/)
  })

  it("claims nothing about an id or a mailbox that only its maker or its server knows", () => {
    // rfc 9562 appendix b.1: a version 8 with a time in it
    expect(fact("2489E9AD-2EE2-8E00-8EC9-32D5F69181C0", "Holds")).toMatch(/program that made it/)
    expect(fact("5df41881-3aed-3515-88a7-2f4a814cf09e", "Holds")).toBe("No time")
    expect(fact("bob+news@example.com", "Tag")).toMatch(/many mail services/)
    // reserved in 2013
    expect(ask("CVE-2014-0160").facts).toEqual([])
  })

  it("says who the token is from and that it has expired", () => {
    expect(fact(JWT, "Issuer")).toBe("https://login.example")
    expect(fact(JWT, "Expired")).toBe("2023-11-14T22:13:20Z")
  })

  it("opens a wrapped link without following it", () => {
    const safe =
      "https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa%3Futm_source%3Dx&data=1"
    expect(fact(safe, "Real address")).toBe("https://example.com/a?utm_source=x")
    expect(fact(safe, "Without tracking")).toBe("https://example.com/a")
    expect(opens(safe).slug).toBe("redirect-checker")
  })

  it("shows both readings of a number that has two", () => {
    expect(fact("502", "As HTTP status")).toMatch(/Bad Gateway/)
    expect(ask("404").actions.map((a) => a.slug)).toContain("port-reference")
    expect(fact("22,80,443", "As ports")).toBe("SSH, HTTP, HTTPS")
    expect(ask("10,20,30-40").actions[0].slug).toBe("vlan-manager")
    expect(ask("22,80,443").actions[0].slug).toBe("port-reference")
  })

  it("counts what a long paste holds", () => {
    expect(fact(MAIL, "Servers passed")).toBe("1")
    expect(fact(ARP, "MAC addresses")).toBe("2")
    expect(fact("10.0.0.0/24\n10.0.1.0/24", "Merged")).toBe("10.0.0.0/23")
  })

  it("says what a pasted packet is", () => {
    expect(fact(TCPDUMP, "Packet")).toMatch(/from 172\.16\.10\.99.* to 172\.16\.10\.12/)
    expect(ask(`${TCPDUMP}\n\n${TCPDUMP}`).title).toBe("Hex dump of 2 packets")
  })
})

describe("the tool it opens", () => {
  it.each([
    ["10.0.0.0/22", "subnet-calculator", { q: "10.0.0.0/22" }],
    ["8.8.8.8", "lookup", { q: "8.8.8.8" }],
    ["192.168.1.1", "subnet-calculator", { q: "192.168.1.1" }],
    ["example.com", "lookup", { q: "example.com" }],
    ["AS13335", "lookup", { q: "AS13335" }],
    ["example.com:443", "ssl-checker", { host: "example.com" }],
    ["example.com:3389", "port-scanner", { host: "example.com", ports: "3389" }],
    ["user@example.com", "email-diagnostics", { q: "example.com" }],
    ["https://bit.ly/x", "redirect-checker", { url: "https://bit.ly/x" }],
    ["*/5 * * * *", "cron-parser", { cron: "*/5 * * * *" }],
    ["CVE-2021-44228", "cve-lookup", { q: "CVE-2021-44228" }],
    ["fe80::1", "ipv6-tools", { q: "fe80::1" }],
    ["2001:db8::/32", "ipv6-tools", { q: "2001:db8::/32" }],
    ["::/0", "ipv6-tools", { q: "::/0" }],
    ["8.8.8.0 255.255.255.0, 1.1.1.1", "lookup", { q: "8.8.8.0/24 1.1.1.1" }],
    ["3232235777", "ip-converter", { q: "3232235777" }],
    ["vlan 10,20,30-40", "vlan-manager", { vlans: "vlan 10,20,30-40" }],
    ["10.0.0.1-10.0.0.50", "cidr-workbench", { a: "10.0.0.1-10.0.0.50", op: "merge" }],
    ["8.8.8.8, 1.1.1.1", "lookup", { q: "8.8.8.8 1.1.1.1" }],
    ["v=spf1 mx -all", "dns-record-builder", { type: "spf", value: "v=spf1 mx -all" }],
    ["v=STSv1; id=20260101", "dns-record-builder", { type: "mta-sts" }],
  ])("%j goes to %s with the input filled in", (q, slug, params) => {
    expect(opens(q)).toEqual({ slug, params, paste: undefined })
  })

  it.each([
    [PEM, "certificate-decoder"],
    [JWT, "jwt-decoder"],
    [MAIL, "email-header-analyzer"],
    [TCPDUMP, "packet-decoder"],
    ["10.0.0.0/24\n10.0.1.0/24", "cidr-workbench"],
  ])("hands a paste over whole and keeps it out of the address", (q, slug) => {
    const action = opens(q)
    expect(action.slug).toBe(slug)
    expect(action.paste).toBe(q)
    expect(JSON.stringify(action.params)).not.toContain(q.slice(5, 25))
  })

  it("never cuts a long paste", () => {
    const log = Array.from({ length: 5000 }, (_, i) => `line ${i} from 45.33.32.156`).join("\n")
    const extract = ask(log).actions.find((action) => action.slug === "ioc-extractor")
    expect(extract?.paste).toHaveLength(log.length)
  })

  it.each([
    ["ping 1.1.1.1", "ping-traceroute", { host: "1.1.1.1" }],
    ["traceroute example.com", "ping-traceroute", { host: "example.com" }],
    ["dig example.com mx", "dns-tools", { name: "example.com", type: "MX" }],
    ["dig @1.1.1.1 example.com +short", "dns-tools", { name: "example.com" }],
    ["example.com txt", "dns-tools", { name: "example.com", type: "TXT" }],
    ["whois example.com", "whois-lookup", { q: "example.com" }],
    ["who owns 8.8.8.8", "whois-lookup", { q: "8.8.8.8" }],
    ["is example.com down?", "network-tester", { site: "example.com" }],
    ["example.com ssl", "ssl-checker", { host: "example.com" }],
    ["telnet example.com 25", "port-scanner", { host: "example.com", ports: "25" }],
    ["spf example.com", "email-diagnostics", { q: "example.com" }],
    ["subdomains of example.com", "subdomain-finder", { domain: "example.com" }],
    ["where is 8.8.8.8", "lookup", { q: "8.8.8.8" }],
    ["curl -I https://example.com/A", "http-headers", { url: "https://example.com/A" }],
  ])("does what %j asks", (q, slug, params) => {
    expect(opens(q)).toEqual({ slug, params, paste: undefined })
  })

  it("offers one to three tools first, each of them real and never twice", () => {
    const inputs = [
      "10.0.0.0/22",
      "8.8.8.8",
      "2606:4700::1111",
      "2001:db8::/48",
      "02:00:5e:00:53:01",
      "443",
      "404",
      "22,80",
      "1764300000",
      "@daily",
      "example.com",
      "https://example.com/a",
      "example.com:443",
      "user@example.com",
      "dig example.com mx",
      "AS13335",
      ARP,
      MAIL,
      PEM,
      TCPDUMP,
    ]
    for (const q of inputs) {
      const answer = ask(q)
      expect(answer.actions.length, q).toBeGreaterThan(0)
      expect(answer.actions.length, q).toBeLessThanOrEqual(3)
      const all = [...answer.actions, ...(answer.more ?? [])]
      expect(new Set(all.map((a) => a.slug)).size, q).toBe(all.length)
      for (const action of all) {
        expect(getToolBySlug(action.slug), action.slug).toBeDefined()
        expect(action.href).toMatch(new RegExp(`^/tools/${action.slug}/`))
        expect(action.href).not.toContain("undefined")
      }
    }
  })

  it("does not send a private address to a public lookup first", () => {
    for (const q of ["192.168.1.1", "10.0.0.0/8", "fe80::1", "10.0.0.1 10.0.0.2"])
      expect(ask(q).actions[0].slug, q).not.toBe("lookup")
  })
})

describe("words around the thing", () => {
  it.each([
    ["ping 1.1.1.1", "ping-traceroute", "host", "1.1.1.1"],
    ["dig example.com mx", "dns-tools", "type", "MX"],
    ["nslookup -type=mx example.com 8.8.8.8", "dns-tools", "type", "MX"],
    ["is example.com down?", "network-tester", "site", "example.com"],
    ["who owns example.com", "whois-lookup", "q", "example.com"],
    ["example.com 443", "port-scanner", "ports", "443"],
    ["nmap -p 22,80 example.com", "port-scanner", "ports", "22,80"],
    ["scan example.com ports 22 and 443", "port-scanner", "ports", "22,443"],
    ["is ssh open on example.com", "port-scanner", "ports", "22"],
    ["how many hosts in a /26", "subnet-mask-converter", "mask", "/26"],
    ["ip address 10.1.2.3 255.255.255.0", "subnet-calculator", "q", "10.1.2.3/24"],
    ["ip route 10.0.0.0 255.0.0.0 192.0.2.1", "subnet-calculator", "q", "10.0.0.0/8"],
  ])("reads %j", (query, slug, param, value) => {
    const first = opens(query)
    expect(first.slug).toBe(slug)
    expect(first.params[param]).toBe(value)
  })

  // both words are also names in the port list
  it.each(["router 192.168.1.1", "printer 192.168.1.1"])("takes %j as the address", (query) => {
    expect(opens(query)).toMatchObject({ slug: "subnet-calculator", params: { q: "192.168.1.1" } })
  })

  it("does not answer a sentence or a log line as if it were a command", () => {
    expect(quickAnswer("the quick brown fox jumped over example.com last night")).toBeNull()
  })
})

describe("what must not leave the box", () => {
  it.each([
    "https://admin:hunter2@example.com/login?a=1",
    "postgres://app:hunter2@db.example.com:5432/shop",
    "ping admin:hunter2@example.com",
    "https://admin:hunter2@example.com/?utm_source=x",
  ])("keeps the password in %j out of links and facts", (query) => {
    const answer = ask(query)
    expect(JSON.stringify([answer.title, answer.facts, answer.more])).not.toContain("hunter2")
    for (const action of [...answer.actions, ...(answer.more ?? [])])
      expect(action.href).not.toContain("hunter2")
  })
})

describe("readings checked against the tool they open", () => {
  it.each(["2024-01-01", "2024-01-01 10:30", "1700000000", "2024-01-01T10:30:00Z"])(
    "gives %j the instant the converter gives it",
    (query) => {
      const read = parseTimestampInput(query, {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
      if (!read.ok) throw new Error(read.error)
      expect(fact(query, "UTC")).toBe(
        new Date(Number(read.ns / 1_000_000n)).toISOString().replace(".000Z", "Z")
      )
    }
  )

  it("reads short prefixes, wildcards and BSD checksums", () => {
    expect(opens("172.16/12").params.q).toBe("172.16.0.0/12")
    expect(ask("192.168.1.*").title).toBe(ask("192.168.1.0/24").title)
    const hash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    expect(ask(`SHA256 (a file.iso) = ${hash}`).kind).toBe("hash")
  })

  it("sends several CVEs, or a product and its version, to the CVE search", () => {
    expect(opens("CVE-2021-44228, CVE-2014-0160").slug).toBe("cve-lookup")
    expect(opens("Apache/2.4.49 (Unix)").slug).toBe("cve-lookup")
  })

  it("does not let an empty From swallow the header after it", () => {
    const mail = "From:\nTo: b@example.com\nSubject: =?utf-8?B?SGVsbG8=?=\nReceived: from a by b; x"
    expect(fact(mail, "Subject")).toBe("Hello")
    expect(fact(mail, "From")).toBeUndefined()
  })

  it("treats a range wider than any trunk as ports", () => {
    expect(opens("1-65535").slug).toBe("port-reference")
    expect(ask("1-65535").title).toBe("List of ports")
    expect(opens("10,20,30-40").slug).toBe("vlan-manager")
  })
})

describe("why not", () => {
  it.each([
    ["999.1.1.1", /999 is over 255/],
    ["10.0.0.0/33", /\/0 to \/32/],
    ["1.2.3.4.5", /has 5 numbers/],
    ["as4294967296", /4294967295/],
    ["vlan 5000", /1 to 4094/],
    ["example.com:70000", /1 to 65535/],
    ["http://router", /no dot/],
  ])("says why %j cannot exist", (query, reason) => {
    expect(quickAnswer(query)).toBeNull()
    expect(whyNot(query)).toMatch(reason)
  })

  it.each([
    ["10.0.0.", /10\.0\.0 is not a whole IPv4 address yet/],
    ["2001:db8:1", /eight groups/],
    ["me@exam", /email address/],
    ["example", /example\.com/],
  ])("only says what is missing from %j when asked", (query, hint) => {
    expect(quickAnswer(query)).toBeNull()
    expect(whyNot(query)).toBeNull()
    expect(unfinished(query)).toMatch(hint)
  })

  it("offers the mask tools for a mask, also when the question says subnet", () => {
    for (const text of ["subnet mask 255.255.255.0", "netmask 255.255.255.0", "255.255.255.0"]) {
      expect(quickAnswer(text)?.actions[0].slug, text).toBe("subnet-mask-converter")
    }
  })
})
