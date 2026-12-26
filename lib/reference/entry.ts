// one row shape for every bundled table, so one search and one renderer serve them all

export interface ReferenceLink {
  label: string
  href: string
}

export interface ReferenceEntry {
  table: TableId
  // what someone types or reads off a screen: "443", "/24", "0x0806"
  key: string
  name: string
  // how a sentence refers to it when "<table subject> <key>" would read wrong
  subject?: string
  // a short qualifier beside the name: "TCP and UDP", "Deprecated"
  note?: string
  text: string
  // what it tells you when it turns up in a fault
  check?: string
  source?: ReferenceLink
  aliases?: readonly string[]
  // heading it sits under when its table is shown whole
  group?: string
  // assigned but seldom met, so it never outranks a common meaning of the same number
  rare?: boolean
  tool?: ReferenceLink
}

export const TABLE_IDS = [
  "ports",
  "protocols",
  "icmp",
  "icmpv6",
  "http",
  "dns-types",
  "dns-codes",
  "ipv4",
  "ipv6",
  "masks",
  "dhcp",
  "tcp-flags",
  "headers",
  "ethertypes",
  "vlans",
  "dscp",
  "distance",
  "communities",
  "cabling",
  "osi",
] as const

export type TableId = (typeof TABLE_IDS)[number]

export interface ReferenceTableInfo {
  id: TableId
  label: string
  about: string
  // reads before a key: "Port" 443, "DHCP option" 66. empty when the key stands alone
  subject: string
  // words that narrow a search to this table: "vlan 1002", "option 66"
  words: readonly string[]
  source: ReferenceLink
  tool?: ReferenceLink
}

const iana = (path: string, label = "IANA registry"): ReferenceLink => ({
  label,
  href: `https://www.iana.org/assignments/${path}`,
})

export const rfc = (number: number): ReferenceLink => ({
  label: `RFC ${number}`,
  href: `https://www.rfc-editor.org/rfc/rfc${number}`,
})

export const toolLink = (
  slug: string,
  label: string,
  params?: Record<string, string>
): ReferenceLink => ({
  label,
  href: `/tools/${slug}/${params ? `?${new URLSearchParams(params)}` : ""}`,
})

export const headerLink = (header: string, label: string, field?: string): ReferenceLink =>
  toolLink("protocol-reference", label, { header, ...(field && { field }) })

export const REFERENCE_TABLES: readonly ReferenceTableInfo[] = [
  {
    id: "ports",
    label: "Ports",
    about: "TCP and UDP services, and what goes wrong when one faces the internet",
    subject: "Port",
    words: ["port", "ports", "tcp", "udp", "service"],
    source: iana("service-names-port-numbers", "IANA service names and port numbers"),
    tool: toolLink("port-reference", "Port Reference"),
  },
  {
    id: "protocols",
    label: "IP protocols",
    about: "The number in the IPv4 Protocol and IPv6 Next Header fields",
    subject: "IP protocol",
    words: ["ip", "protocol", "proto"],
    source: iana("protocol-numbers", "IANA protocol numbers"),
    tool: toolLink("protocol-reference", "Protocol Reference", { tab: "protocols" }),
  },
  {
    id: "icmp",
    label: "ICMP",
    about: "Types and codes for IPv4, with what each unreachable code tells you",
    subject: "ICMP type",
    words: ["icmp", "type", "code"],
    source: iana("icmp-parameters", "IANA ICMP parameters"),
    tool: toolLink("protocol-reference", "Protocol Reference", { tab: "icmp" }),
  },
  {
    id: "icmpv6",
    label: "ICMPv6",
    about: "Types and codes for IPv6, including neighbour discovery",
    subject: "ICMPv6 type",
    words: ["icmpv6", "icmp6", "type", "code"],
    source: iana("icmpv6-parameters", "IANA ICMPv6 parameters"),
    tool: toolLink("protocol-reference", "Protocol Reference", { tab: "icmpv6" }),
  },
  {
    id: "http",
    label: "HTTP status codes",
    about: "Every registered code, plus the ones nginx and Cloudflare made up",
    subject: "HTTP",
    words: ["http", "status", "code", "error"],
    source: iana("http-status-codes", "IANA HTTP status codes"),
    tool: toolLink("http-headers", "HTTP Headers"),
  },
  {
    id: "dns-types",
    label: "DNS record types",
    about: "What each record holds and its number on the wire",
    subject: "DNS type",
    words: ["dns", "type", "record", "rr", "rrtype"],
    source: iana("dns-parameters", "IANA DNS parameters"),
    tool: toolLink("dns-tools", "DNS Lookup"),
  },
  {
    id: "dns-codes",
    label: "DNS response codes",
    about: "NXDOMAIN, SERVFAIL and the rest, with where to look next",
    subject: "DNS response code",
    words: ["dns", "rcode", "code", "error"],
    source: iana("dns-parameters", "IANA DNS parameters"),
    tool: toolLink("dns-tools", "DNS Lookup"),
  },
  {
    id: "ipv4",
    label: "IPv4 ranges",
    about: "Private, shared and reserved blocks. Type any address to see which one holds it",
    subject: "",
    words: ["ip", "ipv4", "range", "address", "block"],
    source: iana("iana-ipv4-special-registry", "IANA IPv4 special-purpose registry"),
    tool: toolLink("cidr-reference", "CIDR Reference"),
  },
  {
    id: "ipv6",
    label: "IPv6 ranges",
    about: "Special-purpose prefixes and well-known multicast groups",
    subject: "",
    words: ["ip", "ipv6", "range", "address", "prefix"],
    source: iana("iana-ipv6-special-registry", "IANA IPv6 special-purpose registry"),
    tool: toolLink("ipv6-reference", "IPv6 Reference", { tab: "special" }),
  },
  {
    id: "masks",
    label: "Subnet masks",
    about: "Mask, wildcard and host count for every prefix length",
    subject: "",
    words: ["mask", "netmask", "subnet", "cidr", "prefix", "wildcard"],
    source: rfc(4632),
    tool: toolLink("cidr-reference", "CIDR Reference"),
  },
  {
    id: "dhcp",
    label: "DHCP options",
    about: "What a server can hand out, by option number",
    subject: "DHCP option",
    words: ["dhcp", "option", "bootp"],
    source: iana("bootp-dhcp-parameters", "IANA BOOTP and DHCP parameters"),
    tool: toolLink("dhcp-options", "DHCP Option Encoder"),
  },
  {
    id: "tcp-flags",
    label: "TCP flags",
    about: "Single flags and the combinations a capture shows, with tcpdump letters",
    subject: "",
    words: ["tcp", "flag", "flags"],
    source: iana("tcp-parameters", "IANA TCP parameters"),
    tool: toolLink("protocol-reference", "Protocol Reference", { tab: "tcp-flags" }),
  },
  {
    id: "headers",
    label: "Packet headers",
    about: "Field by field diagrams from Ethernet to DNS",
    subject: "",
    words: ["header", "headers", "packet", "frame", "format", "diagram"],
    source: { label: "RFC Editor", href: "https://www.rfc-editor.org/" },
    tool: toolLink("protocol-reference", "Protocol Reference"),
  },
  {
    id: "ethertypes",
    label: "EtherTypes",
    about: "The two bytes in a frame that say what it carries",
    subject: "EtherType",
    words: ["ethertype", "ethernet", "type", "frame"],
    source: iana("ieee-802-numbers", "IANA IEEE 802 numbers"),
    tool: toolLink("protocol-reference", "Protocol Reference", { tab: "ethertypes" }),
  },
  {
    id: "vlans",
    label: "VLAN IDs",
    about: "Reserved numbers and the ranges switches treat differently",
    subject: "VLAN",
    words: ["vlan", "vid"],
    source: { label: "IEEE 802.1Q", href: "https://1.ieee802.org/" },
    tool: toolLink("vlan-manager", "VLAN Manager"),
  },
  {
    id: "dscp",
    label: "DSCP and QoS",
    about: "Traffic classes with their decimal value and ToS byte",
    subject: "DSCP",
    words: ["dscp", "qos", "tos"],
    source: iana("dscp-registry", "IANA DSCP registry"),
    tool: headerLink("ipv4", "Where it sits in the IPv4 header", "dscp"),
  },
  {
    id: "distance",
    label: "Route preference",
    about: "Cisco administrative distance and Junos preference, lowest wins",
    subject: "",
    words: ["ad", "admin", "administrative", "distance", "preference", "route"],
    source: {
      label: "Cisco route selection",
      href: "https://www.cisco.com/c/en/us/support/docs/ip/enhanced-interior-gateway-routing-protocol-eigrp/8651-21.html",
    },
    tool: toolLink("routing-tools", "Routing Tools", { tab: "admin-distance" }),
  },
  {
    id: "communities",
    label: "BGP communities",
    about: "The well-known values every router should understand",
    subject: "BGP community",
    words: ["bgp", "community", "communities"],
    source: iana("bgp-well-known-communities", "IANA BGP well-known communities"),
  },
  {
    id: "cabling",
    label: "Cabling and PoE",
    about: "Copper and fibre categories, connector pinouts and power classes",
    subject: "",
    words: ["cable", "cabling", "copper", "fiber", "fibre", "ethernet"],
    source: { label: "ANSI/TIA-568", href: "https://tiaonline.org/" },
    tool: toolLink("cable-calculator", "Cable Calculator"),
  },
  {
    id: "osi",
    label: "OSI layers",
    about: "The seven layers and what breaks at each",
    subject: "OSI layer",
    words: ["osi", "layer", "model"],
    source: { label: "ISO/IEC 7498-1", href: "https://www.iso.org/standard/20269.html" },
    tool: toolLink("packet-decoder", "Packet Decoder"),
  },
]

const BY_ID = new Map(REFERENCE_TABLES.map((table) => [table.id, table]))

export const tableInfo = (id: TableId): ReferenceTableInfo => BY_ID.get(id)!

// "Port 443", "/24", "SYN, ACK"
export function subjectOf(entry: ReferenceEntry): string {
  if (entry.subject) return entry.subject
  const { subject } = tableInfo(entry.table)
  return subject ? `${subject} ${entry.key}` : entry.key
}

export const sourceOf = (entry: ReferenceEntry): ReferenceLink =>
  entry.source ?? tableInfo(entry.table).source

export const toolOf = (entry: ReferenceEntry): ReferenceLink | undefined =>
  entry.tool ?? tableInfo(entry.table).tool

// "RFC 1191" opens the rfc; other citations stay on the table's own registry
export function cite(text: string): ReferenceLink | undefined {
  const match = /^RFC (\d+)/.exec(text)
  return match ? rfc(Number(match[1])) : undefined
}
