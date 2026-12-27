import { describe, expect, it } from "vitest"
import { parseCidrList } from "@/lib/cidr-list"
import { bigIntToAddress, blockAt, formatBlock, rangeToBlocks } from "@/lib/net/cidr"
import { ANNOUNCE, announceConfig } from "@/lib/routing/summary"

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
    ["The server is 10.0.0.5.", "10.0.0.5/32"],
    ["10.0.0.0 mask /24", "10.0.0.0/24"],
    ["10.0.0.0 netmask ffffff80", "10.0.0.0/25"],
    ["2001:db8:: prefixlen 64", "2001:db8::/64"],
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
    "10.0.0.0 ~ 10.0.0.3",
    "10.0.0.0~3",
    "10.0.0.0\uff5e10.0.0.3",
    "10.0.0.0 \u2212 10.0.0.3",
    "10.0.0.0 -- 10.0.0.3",
    "10.0.0.0--10.0.0.3",
    "10.0.0.0-3",
    "range 10.0.0.0 10.0.0.3",
    "NetRange: 10.0.0.0 - 10.0.0.3",
    "ip dhcp excluded-address 10.0.0.0 10.0.0.3",
    "ip dhcp excluded-address vrf BLUE 10.0.0.0 10.0.0.3",
    "range dynamic-bootp 10.0.0.0 10.0.0.3;",
    "dhcp-range=set:lan,10.0.0.0,10.0.0.3,255.255.255.0,12h",
    "dhcp server forbidden-ip 10.0.0.0 10.0.0.3",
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

  it.each([
    ["192.168.1.10 to 20", "192.168.1.20"],
    ["192.168.1.10 through 20", "192.168.1.20"],
    ["127.0.0.0 127.255.255.255", "127.255.255.255"],
    ["3.0.0.0,3.255.255.255", "3.255.255.255"],
    ["10.0.0.0 10.0.0.255", "10.0.0.255"],
    ["64.0.0.0 127.255.255.255", "127.255.255.255"],
    ["28.0.0.0,30.255.255.255,US", "30.255.255.255"],
    ["224.0.0.0,255.255.255.255,ZZ", "255.255.255.255"],
    [
      "2001:200::,2001:200:5ff:ffff:ffff:ffff:ffff:ffff,JP",
      "2001:200:5ff:ffff:ffff:ffff:ffff:ffff",
    ],
  ])("ends %j at %s", (text, last) => {
    const { entries, problems } = parseCidrList(text)
    expect(problems).toEqual([])
    expect(entries.map(({ range }) => bigIntToAddress(range.end, range.version))).toEqual([last])
    const { start, version } = entries[0].range
    expect(text.startsWith(bigIntToAddress(start, version))).toBe(true)
  })

  it.each([
    ["10.0.0.0, 172.16.0.0, 192.168.0.255", 3],
    ["10.10.10.0 192.168.1.255", 2],
    ["1.32.200.0,1.32.202.128", 2],
    ["2001:db8:: 2001:db8::ff", 2],
  ])("takes no range from the addresses in %j", (text, count) => {
    const { entries } = parseCidrList(text)
    expect(entries).toHaveLength(count)
    expect(entries.every(({ range }) => range.start === range.end)).toBe(true)
  })

  it("reads every row of a table of first and last addresses the same way", () => {
    const table = "1.0.0.0,1.0.0.255,AU\n1.32.200.0,1.32.202.128,SG\n55.0.0.0,56.0.255.255,US"
    expect(parseCidrList(table).entries.map(({ span }) => span)).toEqual([true, true, true])
    // a row that runs backwards says these are not ranges
    expect(parseCidrList(`${table}\n10.0.0.9,10.0.0.5,ZZ`).entries).toHaveLength(7)
  })

  it.each([
    ["Name,Start IP,End IP\noffice,10.0.0.10,10.0.0.50\nbranch,10.0.1.0,10.0.1.255", 2],
    ["First address;Last address\n10.0.0.10;10.0.0.50", 1],
    ["set start-ip 10.0.0.10\nset end-ip 10.0.0.50", 1],
  ])("reads the first and last addresses in %j as ranges", (text, count) => {
    const { entries } = parseCidrList(text)
    expect(entries).toHaveLength(count)
    expect(entries[0]).toMatchObject({ range: { start: 0x0a00000an, end: 0x0a000032n } })
  })

  it("takes the ends and the mask of a row for what they are, not for more addresses", () => {
    const heading = "Prefix,First address,Last address,Addresses,Netmask"
    expect(
      read(
        `${heading}\n10.0.0.5/32,10.0.0.5,10.0.0.5,1,255.255.255.255\n8.0.0.0/6,8.0.0.0,11.255.255.255,67108864,252.0.0.0`
      )
    ).toEqual(["10.0.0.5/32", "8.0.0.0/6"])
    expect(read("Network,Mask,Gateway,DNS\n10.0.0.0,255.255.255.0,10.0.0.1,10.0.0.53")).toEqual([
      "10.0.0.0/24",
      "10.0.0.53/32",
    ])
  })

  it("takes the number after a word for the end of a range only where nothing else follows", () => {
    expect(read("permit tcp any host 192.168.1.10 to 22")).toEqual(["192.168.1.10/32"])
    expect(parseCidrList("moved 192.168.1.10 to 20 new hosts").problems).toMatchObject([
      { reason: expect.stringContaining("192.168.1.20") },
    ])
    // half of ipv4 as a wildcard, not a range
    expect(read("0.0.0.0 127.255.255.255")).toEqual(["0.0.0.0/1"])
  })

  it("reads an ipv6 range", () => {
    expect(read("2001:db8:: - 2001:db8::ff")).toEqual(["2001:db8::/120"])
    expect(read("range6 2001:db8:: 2001:db8::ff;")).toEqual(["2001:db8::/120"])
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
    ["10 permit 10.0.0.0, wildcard bits 0.0.0.255 (5 matches)", ["10.0.0.0/24"]],
    ["10.0.0.0 subnet mask 255.255.255.0", ["10.0.0.0/24"]],
    ["inet addr:10.0.0.5  Bcast:10.0.0.255  Mask:255.255.255.0", ["10.0.0.0/24"]],
    // suricata and netflow print a source, an arrow and a destination
    ["{TCP} 192.0.2.7:80 -> 10.0.0.5:41618", ["192.0.2.7/32", "10.0.0.5/32"]],
    ["10.0.0.5 <-> 192.0.2.7", ["10.0.0.5/32", "192.0.2.7/32"]],
    ["10.0.0.5-->192.0.2.7", ["10.0.0.5/32", "192.0.2.7/32"]],
    ["10.0.0.5\u2192192.0.2.7", ["10.0.0.5/32", "192.0.2.7/32"]],
    // US, UA and U12 are also flags of a routing table, and [tcp/22] looks like a junos route
    ["HQ 10.0.0.0/24 US Virginia", ["10.0.0.0/24"]],
    ["10.0.0.0/24 10.0.1.0/24 US", ["10.0.0.0/24", "10.0.1.0/24"]],
    ["10.0.0.5 10.0.0.6 UA", ["10.0.0.5/32", "10.0.0.6/32"]],
    ["HQ 10.0.0.0 255.255.255.0 US", ["10.0.0.0/24"]],
    ["Rack 10.0.0.5/32 U12 server", ["10.0.0.5/32"]],
    ["Allow 10.1.0.0/16 USB printers", ["10.1.0.0/16"]],
    ["10.0.0.5 192.0.2.7 [tcp/22]", ["10.0.0.5/32", "192.0.2.7/32"]],
    ["203.0.113.5\t198.51.100.7\tUS\tweb01", ["203.0.113.5/32", "198.51.100.7/32"]],
    // the second number is a mask after "range" too
    [" area 1 range 10.1.0.0 255.255.0.0", ["10.1.0.0/16"]],
    ["IP Range\t10.0.0.0\t255.255.255.0", ["10.0.0.0/24"]],
    ["ntp pool 192.0.2.1 192.0.2.5 192.0.2.9", ["192.0.2.1/32", "192.0.2.5/32", "192.0.2.9/32"]],
    ["set interface eth0 ipv4-address 192.0.2.1 mask-length 24", ["192.0.2.0/24"]],
    ["ip address 10.1.1.1 24", ["10.1.1.0/24"]],
    ["access-list 1 permit 10.0.0.0 3.255.255.255", ["8.0.0.0/6"]],
    ["access-list 1 permit 10.0.0.0 63.255.255.255", ["0.0.0.0/2"]],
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
    ["ip route-static 10.9.0.0 255.255.0.0 192.0.2.1", "10.9.0.0/16", 1],
    ["ip route-static 10.9.0.0 16 192.0.2.1", "10.9.0.0/16", 1],
    ["ipv6 route-static 2001:db8:: 32 2001:db8:1::1", "2001:db8::/32", 1],
    ["area 0.0.0.1 range 10.9.0.0 255.255.0.0", "10.9.0.0/16", 1],
    ["inet 10.9.0.4/16 brd 10.9.255.255 scope global eth0", "10.9.0.0/16", 1],
    ["network 10.9.0.0 0.0.255.255 area 0.0.0.0", "10.9.0.0/16", 1],
    ["10.9.0.0     192.0.2.1    255.255.0.0   UG    0 0 0 eth0", "10.9.0.0/16", 1],
    ["10.9          192.0.2.1          UGSc        en0", "10.9.0.0/16", 1],
    ["10.9.0.0  255.255.0.0  192.0.2.1  192.0.2.9  25", "10.9.0.0/16", 2],
    ["*>i10.9.0.0/16     192.0.2.1       0    100      0 i", "10.9.0.0/16", 1],
    // show ip bgp leaves out the length when it is the one of the class
    ["*> 172.16.0.0       192.0.2.1       0      0 65001 ?", "172.16.0.0/16", 1],
  ])("counts what belongs to the entry instead of listing it: %s", (line, entry, asides) => {
    expect(read(line)).toEqual([entry])
    expect(parseCidrList(line).asides).toBe(asides)
  })

  it("takes no route from the headings and next hops of show ip route", () => {
    const list = parseCidrList(
      [
        "Gateway of last resort is 192.0.2.1 to network 0.0.0.0",
        "      10.0.0.0/8 is variably subnetted, 2 subnets, 2 masks",
        "C        10.1.1.0/24 is directly connected, Vlan10",
        "O        10.1.2.0/23 [110/20] via 10.1.1.2, 00:12:01, Vlan10",
        "                     [110/20] via 10.1.1.3, 00:12:01, Vlan10",
        "      172.16.0.0/24 is subnetted, 1 subnets",
        "S        172.16.5.0 [1/0] via 10.1.1.4",
      ].join("\n")
    )
    expect(list.entries.map(({ range }) => rangeToBlocks(range).map(formatBlock).join())).toEqual([
      "10.1.1.0/24",
      "10.1.2.0/23",
      "172.16.5.0/24",
    ])
    expect(list.asides).toBe(3)
    expect(list.problems.map(({ line }) => line)).toEqual([1, 2, 6])
    expect(list.problems[0].reason).toMatch(/not a route/)
  })

  it("reads every row of a sheet with a country column", () => {
    const sheet =
      "Site\tPrefix\tCountry\tCity\nHQ\t10.0.0.0/24\tUS\tVirginia\nKyiv\t10.0.1.0/24\tUA\tKyiv\nBerlin\t10.0.2.0/24\tDE\tBerlin"
    expect(read(sheet)).toEqual(["10.0.0.0/24", "10.0.1.0/24", "10.0.2.0/24"])
  })

  it("takes a title for a title, not for the heading of a routing table", () => {
    const list = parseCidrList("Network gateway IPs\n10.0.0.1 10.0.0.2\n10.0.0.3")
    expect(list.entries).toHaveLength(3)
    expect(list.asides).toBe(0)
  })

  it.each([
    ["Destination,Gateway\n10.9.0.0/16,192.0.2.1", ["10.9.0.0/16"]],
    ["Next hop,Network\n192.0.2.1,10.9.0.0/16", ["10.9.0.0/16"]],
    ["Source,Destination,Next hop\n10.0.0.5,10.0.1.5,192.0.2.1", ["10.0.0.5/32", "10.0.1.5/32"]],
  ])("leaves out the next hop column of %j, and only that one", (text, expected) => {
    expect(read(text)).toEqual(expected)
    expect(parseCidrList(text).asides).toBe(1)
  })

  it("keeps the destination of a row that starts with a name and two numbers", () => {
    const list = parseCidrList(
      "App\tPort\tCount\tDestination\tNext hop\tNote\nssh\t22\t10\t10.0.0.5\t192.0.2.1\tx\nweb\t443\t20\t10.0.0.6\t192.0.2.1\t\ndns\t53\t30\t10.0.0.7\t\t"
    )
    expect(list.entries.map(({ text }) => text)).toEqual(["10.0.0.5", "10.0.0.6", "10.0.0.7"])
    // vrp leaves the network out of a second path
    const paths = parseCidrList(
      "Destination/Mask    Proto   Pre  Cost      Flags NextHop         Interface\n10.1.0.0/16  OSPF    10   2           D   192.0.2.5       GE0/0/1\n             OSPF    10   2           D   192.0.2.9       GE0/0/2"
    )
    expect(paths.entries.map(({ text }) => text)).toEqual(["10.1.0.0/16"])
  })

  it.each(ANNOUNCE)("reads back the %s config that routing tools writes", (kind) => {
    for (let prefix = 0; prefix <= 32; prefix++) {
      const block = blockAt(0xaca80c5dn, prefix, 4)
      expect(read(announceConfig([block], kind)), `/${prefix}`).toEqual([formatBlock(block)])
    }
  })

  it("still reads every pair and range on a line with several masks", () => {
    expect(read("10.0.0.0 255.255.255.0 10.9.0.0 10.8.0.0-10.8.0.3 10.1.0.0 0.0.0.255")).toEqual([
      "10.0.0.0/24",
      "10.9.0.0/32",
      "10.8.0.0/30",
      "10.1.0.0/24",
    ])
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
    ["Subnet Mask . . . . . : 255.255.255.0", /mask with no address/],
    ["2001:db8::1-ff", /both ends of an IPv6 range/],
  ])("%j", (text, reason) => {
    const list = parseCidrList(`10.1.0.0/16\n${text}`)
    expect(list.entries).toHaveLength(1)
    expect(list.problems).toHaveLength(1)
    expect(list.problems[0]).toMatchObject({ line: 2, reason: expect.stringMatching(reason) })
  })

  // bind, suricata and iptables leave out what follows a "!"
  it.each([
    ["acl a { 10.0.0.0/8; !10.1.0.0/16; 192.168.0.0/16; };", 2, ["!10.1.0.0/16"]],
    ['HOME_NET: "[192.168.0.0/16, !192.168.1.1, 10.0.0.0/8]"', 2, ["!192.168.1.1"]],
    ["10.0.0.0/8 !10.1.0.0/16", 1, ["!10.1.0.0/16"]],
    ["10.0.0.0/8, ![10.1.0.0/16, 10.2.0.0/16]", 1, ["!10.1.0.0/16", "!10.2.0.0/16"]],
  ])("says that %j leaves something out", (text, count, left) => {
    const { entries, problems } = parseCidrList(text)
    expect(entries).toHaveLength(count)
    expect(problems.map((problem) => problem.text)).toEqual(left)
    expect(problems[0].reason).toMatch(/not applied/)
  })

  it("still takes a cisco comment for one", () => {
    const list = parseCidrList("! 10.9.0.0/16 is gone\n10.0.0.0/24 ! office, was 10.8.0.0/16")
    expect(list.entries.map(({ text }) => text)).toEqual(["10.0.0.0/24"])
    expect(list.problems).toEqual([])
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
