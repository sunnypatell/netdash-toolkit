import { describe, expect, it } from "vitest"
import { parseCidrList } from "@/lib/cidr-list"
import { formatBlock, rangeToBlocks } from "@/lib/net/cidr"

const read = (text: string) =>
  parseCidrList(text).entries.map((entry) => rangeToBlocks(entry.range).map(formatBlock).join("+"))

describe("one address, however it is written", () => {
  it.each([
    ["10.0.0.0/8", "10.0.0.0/8"],
    ["  10.0.0.5  ", "10.0.0.5/32"],
    ["10.0.0.0/255.255.0.0", "10.0.0.0/16"],
    ["10.0.0.0/0.0.0.255", "10.0.0.0/24"],
    ["10.0.0.0 255.255.255.0", "10.0.0.0/24"],
    ["10.0.0.0 0.0.0.255", "10.0.0.0/24"],
    ["10.0.0.5 0.0.0.0", "10.0.0.5/32"],
    ["0.0.0.0 0.0.0.0", "0.0.0.0/0"],
    ["0.0.0.0 255.255.255.255", "0.0.0.0/0"],
    ["0.0.0.0/0", "0.0.0.0/0"],
    ["10.0/16", "10.0.0.0/16"],
    ["10/8", "10.0.0.0/8"],
    ["10.1.*.*", "10.1.0.0/16"],
    ["10.0.0.0,24", "10.0.0.0/24"],
    ["10.0.0.0\t24\tSales", "10.0.0.0/24"],
    ["198.51.100[.]7", "198.51.100.7/32"],
    ["198.51.100.7:443", "198.51.100.7/32"],
    ["https://198.51.100.7/admin", "198.51.100.7/32"],
    ["2001:DB8::/32", "2001:db8::/32"],
    ["[2001:db8::1]:443", "2001:db8::1/128"],
    ["fe80::1%eth0", "fe80::1/128"],
    ["10.0.0.7-web", "10.0.0.7/32"],
  ])("%j", (text, expected) => {
    expect(read(text)).toEqual([expected])
    expect(parseCidrList(text).problems).toEqual([])
  })

  it.each([
    "10.0.0.0-10.0.0.3",
    "10.0.0.0 - 10.0.0.3",
    "10.0.0.0 -10.0.0.3",
    "10.0.0.0\u201310.0.0.3",
    "10.0.0.0 to 10.0.0.3",
    "10.0.0.0-3",
    "range 10.0.0.0 10.0.0.3",
    "NetRange: 10.0.0.0 - 10.0.0.3",
  ])("reads %j as a range", (text) => {
    expect(read(text)).toEqual(["10.0.0.0/30"])
  })

  it.each([
    ["10.0.0.0 / 24", "10.0.0.0/24"],
    ["\u200b10.0.0.0/24", "10.0.0.0/24"],
    ["10.0.0.0..10.0.0.255", "10.0.0.0/24"],
  ])("reads %j", (text, cidr) => {
    expect(read(text)).toEqual([cidr])
  })

  it("reads an ipv6 range", () => {
    expect(read("2001:db8:: - 2001:db8::ff")).toEqual(["2001:db8::/120"])
  })
})

describe("lines out of real configs", () => {
  it.each([
    [
      "access-list 101 permit tcp 10.0.0.0 0.0.0.255 host 192.0.2.7 eq 443",
      ["10.0.0.0/24", "192.0.2.7/32"],
    ],
    [" permit 172.16.0.0 0.15.255.255", ["172.16.0.0/12"]],
    ["ip prefix-list LAN seq 5 permit 10.0.0.0/8 le 24", ["10.0.0.0/8"]],
    ["network 10.1.0.0 mask 255.255.0.0", ["10.1.0.0/16"]],
    ["subnet 10.5.0.0 netmask 255.255.0.0 {", ["10.5.0.0/16"]],
    ["inet 10.0.0.5 netmask 0xffffff00", ["10.0.0.0/24"]],
    ["v=spf1 ip4:192.0.2.0/24 ip6:2001:db8::/32 -all", ["192.0.2.0/24", "2001:db8::/32"]],
    ["pass proto tcp from 10.0.0.1 to 10.0.0.9", ["10.0.0.1/32", "10.0.0.9/32"]],
    ["ip nat pool P 192.0.2.4 192.0.2.7 netmask 255.255.255.0", ["192.0.2.4/30"]],
    ["dhcp-range=192.0.2.4,192.0.2.7,255.255.255.0,12h", ["192.0.2.4/30"]],
    ["-A INPUT -s 203.0.113.0/24 -j DROP", ["203.0.113.0/24"]],
    ["allow 10.0.0.0/8; # office", ["10.0.0.0/8"]],
    ['cidr_blocks = ["10.0.0.0/16", "2001:db8::/48"]', ["10.0.0.0/16", "2001:db8::/48"]],
    ["12:30:45 aa:bb:cc:dd:ee:ff 10.0.0.9 seen", ["10.0.0.9/32"]],
    ["10.0.0.1 10.0.0.2", ["10.0.0.1/32", "10.0.0.2/32"]],
  ])("%s", (line, expected) => {
    expect(read(line)).toEqual(expected)
    expect(parseCidrList(line).problems).toEqual([])
  })

  it.each([
    ["ip route 10.9.0.0 255.255.0.0 192.0.2.1", "10.9.0.0/16", 1],
    ["route add 10.9.0.0 mask 255.255.0.0 192.0.2.1", "10.9.0.0/16", 1],
    ["O 10.9.0.0/16 [110/2] via 192.0.2.1, 00:01:00, Gi0/1", "10.9.0.0/16", 1],
    ["10.9.0.0/16 via 192.0.2.1 dev eth0 proto static src 10.9.0.4", "10.9.0.0/16", 2],
    ["ipv6 route 2001:db8::/32 2001:db8:1::1", "2001:db8::/32", 1],
    ["inet 10.9.0.4/16 brd 10.9.255.255 scope global eth0", "10.9.0.0/16", 1],
    ["network 10.9.0.0 0.0.255.255 area 0.0.0.0", "10.9.0.0/16", 1],
  ])("counts what belongs to the entry instead of listing it: %s", (line, entry, asides) => {
    expect(read(line)).toEqual([entry])
    expect(parseCidrList(line).asides).toBe(asides)
  })

  it("keeps a gateway that is all a line has, but not a default route", () => {
    expect(read("gateway 10.0.0.1")).toEqual(["10.0.0.1/32"])
    expect(parseCidrList("default via 10.0.0.1 dev eth0")).toMatchObject({
      entries: [],
      problems: [{ reason: expect.stringMatching(/every address/) }],
    })
  })

  it("skips blank lines and comments, keeping the line numbers right", () => {
    const list = parseCidrList(
      "# old site 10.9.9.0/24\r\n\r\n! cisco\n// c\n; ini\nremark was 10.8.0.0/16\n10.0.0.0/24 ! core\n"
    )
    expect(list.entries.map((entry) => [entry.line, entry.text])).toEqual([[7, "10.0.0.0/24"]])
    expect(list.problems).toEqual([])
  })

  it("leaves any out, and says so", () => {
    const list = parseCidrList("permit ip 10.0.0.0 0.0.0.255 any\npermit ip any any")
    expect(list.entries).toHaveLength(1)
    expect(list.anyLines).toBe(1)
    expect(list.problems).toMatchObject([
      { line: 2, reason: expect.stringMatching(/every address/) },
    ])
  })

  it("counts entries written with a host address", () => {
    expect(parseCidrList("10.0.0.5/24\n10.0.0.0/24").hostBits).toBe(1)
  })
})

describe("nothing is dropped in silence", () => {
  it.each([
    ["10.0.0.300/24", /300 is above 255/],
    ["10.0.0.0/33", /runs from \/0 to \/32/],
    ["2001:db8::/129", /runs from \/0 to \/128/],
    ["2001:db8:::1/64", /not a valid IPv6 address/],
    ["10.0.0.010", /leading zero/],
    ["1.2.3.4.5", /four numbers/],
    ["10.0.0.9 - 10.0.0.1", /backwards/],
    ["10.0.0.1 - 2001:db8::1", /one address family/],
    ["10.0.0.0/24-10.0.1.0/24", /plain address on each side/],
    ["10.0.0.0 0.0.254.255", /gaps/],
    ["10.0.0.0/255.0.255.0", /gaps/],
    ["10.*.0.0", /last octets/],
    ["10.0.0.0/8/9", /more than one slash/],
    ["core switch", /No address/],
    ["2001:db8::1-ff", /both ends of an IPv6 range/],
  ])("%j", (text, reason) => {
    const list = parseCidrList(`10.1.0.0/16\n${text}`)
    expect(list.entries).toHaveLength(1)
    expect(list.problems).toHaveLength(1)
    expect(list.problems[0]).toMatchObject({ line: 2, reason: expect.stringMatching(reason) })
  })

  it("keeps the good half of a line and reports the bad half", () => {
    const list = parseCidrList("10.0.0.0/24, 10.0.0.999")
    expect(list.entries).toHaveLength(1)
    expect(list.problems).toHaveLength(1)
  })

  it("reads 100,000 lines in good time", () => {
    const text = Array.from(
      { length: 100_000 },
      (_, i) => `permit ${i % 200}.${(i >> 8) & 255}.${i & 255}.0 0.0.0.255`
    ).join("\n")
    const started = performance.now()
    expect(parseCidrList(text).entries).toHaveLength(100_000)
    expect(performance.now() - started).toBeLessThan(10_000)
  }, 20_000)
})
