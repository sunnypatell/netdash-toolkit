export interface LengthRow {
  length: string
  use: string
  // how many /64 networks fit
  holds: string
  source: string
}

export const PREFIX_LENGTHS: readonly LengthRow[] = [
  {
    length: "/32",
    use: "The usual first block for a provider",
    holds: "4,294,967,296",
    source: "RIR policy",
  },
  { length: "/40", use: "A large organisation", holds: "16,777,216", source: "RIR policy" },
  {
    length: "/48",
    use: "One site, and the longest prefix most networks accept in BGP",
    holds: "65,536",
    source: "RFC 6177, common filters",
  },
  {
    length: "/56",
    use: "A home or small office, common from providers",
    holds: "256",
    source: "RFC 6177",
  },
  { length: "/60", use: "A small home allocation", holds: "16", source: "Provider practice" },
  {
    length: "/64",
    use: "One subnet. SLAAC needs exactly this length",
    holds: "1",
    source: "RFC 4291, RFC 4862",
  },
  { length: "/127", use: "A link between two routers", holds: "Part of one", source: "RFC 6164" },
  {
    length: "/128",
    use: "One address: a loopback or a host route",
    holds: "Part of one",
    source: "RFC 4291",
  },
]

export interface CounterpartRow {
  ipv4: string
  ipv6: string
  note: string
}

export const COUNTERPARTS: readonly CounterpartRow[] = [
  { ipv4: "127.0.0.1", ipv6: "::1", note: "Loopback. IPv6 has one address, not a whole block" },
  { ipv4: "0.0.0.0", ipv6: "::", note: "Listen on every address, or no address yet" },
  { ipv4: "0.0.0.0/0", ipv6: "::/0", note: "Default route" },
  {
    ipv4: "10/8, 172.16/12, 192.168/16",
    ipv6: "fc00::/7",
    note: "Private space. Use fd and 40 random bits",
  },
  {
    ipv4: "169.254.0.0/16",
    ipv6: "fe80::/10",
    note: "Link-local. Always present in IPv6, not only when DHCP fails",
  },
  {
    ipv4: "255.255.255.255",
    ipv6: "ff02::1",
    note: "All nodes on the link. IPv6 has no broadcast",
  },
  { ipv4: "224.0.0.0/4", ipv6: "ff00::/8", note: "Multicast" },
  { ipv4: "192.0.2.0/24", ipv6: "2001:db8::/32", note: "Documentation" },
  {
    ipv4: "ARP",
    ipv6: "Neighbour discovery",
    note: "ICMPv6 types 135 and 136, so ICMPv6 cannot be blocked outright",
  },
  {
    ipv4: "DHCP",
    ipv6: "SLAAC or DHCPv6",
    note: "The router advertisement says which, and it alone gives the default gateway",
  },
  { ipv4: "A record", ipv6: "AAAA record", note: "Forward DNS" },
  { ipv4: "in-addr.arpa", ipv6: "ip6.arpa", note: "Reverse DNS, one label per hex digit" },
  {
    ipv4: "576 bytes",
    ipv6: "1280 bytes",
    note: "Packet size that needs no testing: every IPv4 host accepts it (RFC 791), every IPv6 link carries it (RFC 8200)",
  },
  {
    ipv4: "Routers may fragment",
    ipv6: "Only the sender may",
    note: "Routers answer with ICMPv6 type 2, Packet Too Big",
  },
]

export interface WritingRow {
  rule: string
  right: string
  wrong: string
  source: string
}

export const WRITING_RULES: readonly WritingRow[] = [
  {
    rule: "No leading zeros in a group",
    right: "2001:db8::1",
    wrong: "2001:0db8::0001",
    source: "RFC 5952 4.1",
  },
  {
    rule: "Use :: for all of the longest run of zeros",
    right: "2001:db8::1",
    wrong: "2001:db8:0:0::1",
    source: "RFC 5952 4.2.1",
  },
  {
    rule: "Never use :: for one group",
    right: "2001:db8:0:1:1:1:1:1",
    wrong: "2001:db8::1:1:1:1:1",
    source: "RFC 5952 4.2.2",
  },
  {
    rule: "On a tie, shorten the first run",
    right: "2001:db8::1:0:0:1",
    wrong: "2001:db8:0:0:1::1",
    source: "RFC 5952 4.2.3",
  },
  { rule: "Lower case", right: "2001:db8::a", wrong: "2001:DB8::A", source: "RFC 5952 4.3" },
  {
    rule: "Dotted tail for IPv4-mapped",
    right: "::ffff:192.0.2.1",
    wrong: "::ffff:c000:201",
    source: "RFC 5952 5",
  },
  {
    rule: "Brackets when a port follows",
    right: "[2001:db8::1]:443",
    wrong: "2001:db8::1:443",
    source: "RFC 5952 6",
  },
  {
    rule: "One :: only",
    right: "2001:db8::1:0:0:1",
    wrong: "2001:db8::1::1",
    source: "RFC 4291 2.2",
  },
]
