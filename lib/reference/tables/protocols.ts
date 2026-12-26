import { cite, headerLink, type ReferenceEntry } from "../entry"
import { IP_PROTOCOL_NUMBERS } from "../protocol-numbers"

const ALIASES: Readonly<Record<number, readonly string[]>> = {
  4: ["ipip", "ip-in-ip"],
  41: ["6in4", "6to4"],
  50: ["ipsec"],
  51: ["ipsec"],
  58: ["icmpv6", "icmp6"],
  89: ["ospf"],
  112: ["carp"],
  115: ["l2tpv3"],
  136: ["udp-lite"],
}

const HEADERS: Readonly<Record<number, string>> = {
  1: "icmp",
  4: "ipv4",
  6: "tcp",
  17: "udp",
  41: "ipv6",
  47: "gre",
}

export const entries: readonly ReferenceEntry[] = IP_PROTOCOL_NUMBERS.map((row) => ({
  table: "protocols",
  key: String(row.number),
  name: row.name,
  ...(row.ipv6ExtensionHeader && { note: "IPv6 extension header" }),
  text: `${row.description}.`,
  ...(row.check && { check: row.check }),
  source: cite(row.rfc ?? ""),
  aliases: [...(ALIASES[row.number] ?? []), `0x${row.number.toString(16).padStart(2, "0")}`],
  ...(row.seldom && { rare: true }),
  tool: HEADERS[row.number]
    ? headerLink(HEADERS[row.number], `${row.name} header, field by field`)
    : undefined,
}))
