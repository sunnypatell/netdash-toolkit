import { cite, rfc, toolLink, type ReferenceEntry } from "../entry"
import { IPV4_SPECIAL_RANGES } from "../ipv4-ranges"
import { MULTICAST_GROUPS, SOLICITED_NODE } from "../ipv6-multicast"
import { IETF_PROTOCOL_BLOCK, IPV6_SPECIAL_RANGES } from "../ipv6-ranges"

const count = (value: number) => value.toLocaleString("en-US")

const subnet = (range: string) =>
  toolLink("subnet-calculator", "Open in Subnet Calculator", { q: range })

// what finding one in a log or on an interface usually means
const V4_CHECKS: Readonly<Record<string, string>> = {
  "0.0.0.0/8": "As a listening address, 0.0.0.0 means every interface on the host.",
  "100.64.0.0/10":
    "On your router's WAN side it means carrier NAT, so port forwarding from the internet cannot work. Tailscale uses this block too.",
  "169.254.0.0/16":
    "On a client it means no DHCP answer arrived. 169.254.169.254 is the metadata service in AWS, Azure and Google Cloud.",
  "172.16.0.0/12":
    "Docker takes networks from here by default, which can clash with a VPN or office.",
  "198.18.0.0/15": "In traceroutes some networks and VPN clients use it internally.",
}

const V4_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "10.0.0.0/8": ["private"],
  "100.64.0.0/10": ["cgnat", "cgn", "carrier nat"],
  "127.0.0.0/8": ["localhost"],
  "169.254.0.0/16": ["apipa", "link-local"],
  "172.16.0.0/12": ["private"],
  "192.0.2.0/24": ["documentation"],
  "192.168.0.0/16": ["private"],
  "198.51.100.0/24": ["documentation"],
  "203.0.113.0/24": ["documentation"],
  "224.0.0.0/4": ["class d"],
  "240.0.0.0/4": ["class e"],
  "255.255.255.255/32": ["broadcast"],
}

type Extra = readonly [
  range: string,
  name: string,
  text: string,
  source: number,
  group: "Special ranges" | "Multicast groups",
]

// registered as well, and globally reachable or too narrow for the short list
const V4_MORE: readonly Extra[] = [
  [
    "192.0.0.0/29",
    "DS-Lite and 464XLAT",
    "Used inside IPv4 over IPv6 transition gear.",
    7335,
    "Special ranges",
  ],
  [
    "192.0.0.8/32",
    "IPv4 dummy address",
    "The sender of ICMP errors from transition gear that has no IPv4 address to use.",
    7600,
    "Special ranges",
  ],
  [
    "192.0.0.9/32",
    "PCP anycast",
    "Reaches the nearest Port Control Protocol server.",
    7723,
    "Special ranges",
  ],
  ["192.0.0.10/32", "TURN anycast", "Reaches the nearest TURN relay.", 8155, "Special ranges"],
  [
    "192.0.0.170/32",
    "NAT64 discovery",
    "What ipv4only.arpa resolves to, with 192.0.0.171. A client asks for it to find the NAT64 prefix.",
    7050,
    "Special ranges",
  ],
  [
    "192.0.0.171/32",
    "NAT64 discovery",
    "The other address of ipv4only.arpa, used like 192.0.0.170.",
    7050,
    "Special ranges",
  ],
  [
    "192.31.196.0/24",
    "AS112",
    "Answers reverse lookups for private addresses that leak to the internet.",
    7535,
    "Special ranges",
  ],
  [
    "192.52.193.0/24",
    "AMT",
    "Relays that tunnel multicast to networks without it.",
    7450,
    "Special ranges",
  ],
  [
    "192.88.99.0/24",
    "6to4 relay anycast (deprecated)",
    "Retired in 2015 along with public 6to4 relays.",
    7526,
    "Special ranges",
  ],
  [
    "192.88.99.2/32",
    "6a44 relay anycast",
    "Reaches a relay that gives IPv6 to hosts behind an IPv4 NAT. An experiment.",
    6751,
    "Special ranges",
  ],
  [
    "192.175.48.0/24",
    "AS112 direct delegation",
    "The original AS112 name servers for private reverse zones.",
    7534,
    "Special ranges",
  ],
  ["224.0.0.1/32", "All hosts", "Every multicast host on the link.", 1112, "Multicast groups"],
  [
    "224.0.0.2/32",
    "All routers",
    "Every multicast router on the link. HSRP version 1 also uses it.",
    1112,
    "Multicast groups",
  ],
  ["224.0.0.5/32", "OSPF routers", "OSPF hellos and floods.", 2328, "Multicast groups"],
  [
    "224.0.0.6/32",
    "OSPF designated routers",
    "Updates sent to the DR and BDR.",
    2328,
    "Multicast groups",
  ],
  ["224.0.0.9/32", "RIPv2 routers", "RIP version 2 updates.", 2453, "Multicast groups"],
  ["224.0.0.10/32", "EIGRP routers", "EIGRP hellos and updates.", 7868, "Multicast groups"],
  ["224.0.0.13/32", "PIM routers", "Multicast routing hellos.", 7761, "Multicast groups"],
  ["224.0.0.18/32", "VRRP", "Advertisements from the active gateway.", 9568, "Multicast groups"],
  [
    "224.0.0.22/32",
    "IGMPv3 reports",
    "Hosts report the groups they want. Snooping switches read these.",
    9776,
    "Multicast groups",
  ],
  [
    "224.0.0.251/32",
    "mDNS",
    "Bonjour and Avahi names ending in .local, UDP port 5353.",
    6762,
    "Multicast groups",
  ],
  [
    "224.0.0.252/32",
    "LLMNR",
    "Windows name lookups without DNS, UDP port 5355.",
    4795,
    "Multicast groups",
  ],
  ["224.0.1.1/32", "NTP", "Time servers in multicast mode.", 5905, "Multicast groups"],
  [
    "239.0.0.0/8",
    "Administratively scoped",
    "Private multicast, the counterpart of RFC 1918 space.",
    2365,
    "Multicast groups",
  ],
]

const defaultRoute = (table: "ipv4" | "ipv6", key: string, source: number): ReferenceEntry => ({
  table,
  key,
  name: "Default route",
  text: `Every ${table === "ipv4" ? "IPv4" : "IPv6"} address. A router sends a packet this way when no narrower route fits.`,
  source: rfc(source),
  group: table === "ipv4" ? "Special ranges" : "Special prefixes",
})

export const ipv4Entries: readonly ReferenceEntry[] = [
  defaultRoute("ipv4", "0.0.0.0/0", 4632),
  ...IPV4_SPECIAL_RANGES.map((row): ReferenceEntry => ({
    table: "ipv4",
    key: row.range,
    name: row.type,
    note: `${count(row.addresses)} ${row.addresses === 1 ? "address" : "addresses"}`,
    text: `${row.description}.`,
    ...(V4_CHECKS[row.range] && { check: V4_CHECKS[row.range] }),
    source: cite(row.rfc),
    aliases: V4_ALIASES[row.range],
    group: "Special ranges",
    tool: subnet(row.range),
  })),
  ...V4_MORE.map(([range, name, text, source, group]): ReferenceEntry => ({
    table: "ipv4",
    key: range.replace(/\/32$/, ""),
    name,
    text,
    source: rfc(source),
    group,
    tool: subnet(range),
  })),
  {
    table: "ipv4",
    key: "239.255.255.250",
    name: "SSDP",
    text: "UPnP discovery: televisions, printers and media servers, UDP port 1900.",
    source: {
      label: "IANA IPv4 multicast registry",
      href: "https://www.iana.org/assignments/multicast-addresses",
    },
    group: "Multicast groups",
    tool: subnet("239.255.255.250/32"),
  },
]

const V6_CHECKS: Readonly<Record<string, string>> = {
  "fe80::/10":
    "If this is a host's only IPv6 address, no router advertisement reached it. Add %eth0 or similar when you connect to one.",
  "fd00::/8": "Docker, VPNs and home routers hand these out. They never reach the internet.",
  "2002::/16": "If you still see it, a host is trying 6to4 on its own. Turn it off.",
}

const V6_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "::1/128": ["localhost"],
  "2000::/3": ["gua", "public"],
  "fc00::/7": ["ula", "private"],
  "fd00::/8": ["ula", "private"],
  "fe80::/10": ["link local", "link-local"],
}

export const ipv6Entries: readonly ReferenceEntry[] = [
  defaultRoute("ipv6", "::/0", 4191),
  ...[...IPV6_SPECIAL_RANGES, IETF_PROTOCOL_BLOCK].map((row): ReferenceEntry => ({
    table: "ipv6",
    key: row.range,
    name: row.name,
    ...(row.routable !== "Varies" && {
      note: row.routable === "Yes" ? "Reaches the internet" : "Not on the internet",
    }),
    text: `${row.description}.`,
    ...(V6_CHECKS[row.range] && { check: V6_CHECKS[row.range] }),
    source: cite(row.rfc),
    aliases: V6_ALIASES[row.range],
    group: "Special prefixes",
    tool: subnet(row.range),
  })),
  ...[...MULTICAST_GROUPS, SOLICITED_NODE].map((row): ReferenceEntry => ({
    table: "ipv6",
    key: row.address,
    name: row.name,
    text: `${row.use}.`,
    source: cite(row.source) ?? {
      label: "IANA IPv6 multicast registry",
      href: "https://www.iana.org/assignments/ipv6-multicast-addresses",
    },
    // ff0x::fb is written with the scope left open, and seen as ff02::fb
    ...(row.address.includes("0x") && { aliases: [row.address.replace("0x", "02")] }),
    group: "Multicast groups",
  })),
]
