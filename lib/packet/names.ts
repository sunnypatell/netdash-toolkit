import { COMMON_PORTS } from "@/lib/reference/ports"
import { hex } from "./format"
import type { LayerKind } from "./types"

interface Known {
  name: string
  // the decoder that reads it, when there is one
  to?: LayerKind
}

export const ETHERTYPES: Record<number, Known> = {
  0x0800: { name: "IPv4", to: "ipv4" },
  0x0806: { name: "ARP", to: "arp" },
  0x0842: { name: "Wake-on-LAN" },
  0x6558: { name: "Ethernet", to: "ethernet" },
  0x8035: { name: "RARP", to: "arp" },
  0x8100: { name: "802.1Q VLAN tag", to: "vlan" },
  0x8137: { name: "IPX" },
  0x86dd: { name: "IPv6", to: "ipv6" },
  0x8808: { name: "Ethernet flow control" },
  0x8809: { name: "Slow protocols", to: "lacp" },
  0x880b: { name: "PPP", to: "ppp" },
  0x8847: { name: "MPLS", to: "mpls" },
  0x8848: { name: "MPLS multicast", to: "mpls" },
  0x8863: { name: "PPPoE discovery", to: "pppoe" },
  0x8864: { name: "PPPoE session", to: "pppoe" },
  0x888e: { name: "802.1X", to: "eapol" },
  0x88a8: { name: "802.1ad service tag", to: "vlan" },
  0x88cc: { name: "LLDP", to: "lldp" },
  0x88e5: { name: "MACsec" },
  0x88f7: { name: "PTP" },
  0x8902: { name: "Connectivity fault management" },
  0x8906: { name: "FCoE" },
  0x894f: { name: "NSH" },
  0x9000: { name: "Loopback test" },
  0x9100: { name: "QinQ service tag", to: "vlan" },
}

export const etherTypeText = (value: number) =>
  `${hex(value)}${ETHERTYPES[value] ? ` (${ETHERTYPES[value].name})` : ""}`

export const IP_PROTOCOLS: Record<number, Known> = {
  0: { name: "IPv6 hop-by-hop options", to: "hop-by-hop" },
  1: { name: "ICMP", to: "icmp" },
  2: { name: "IGMP", to: "igmp" },
  4: { name: "IPv4", to: "ipv4" },
  6: { name: "TCP", to: "tcp" },
  9: { name: "IGRP" },
  17: { name: "UDP", to: "udp" },
  33: { name: "DCCP" },
  41: { name: "IPv6", to: "ipv6" },
  43: { name: "IPv6 routing header", to: "routing" },
  44: { name: "IPv6 fragment header", to: "fragment" },
  46: { name: "RSVP" },
  47: { name: "GRE", to: "gre" },
  50: { name: "ESP", to: "esp" },
  51: { name: "AH", to: "ah" },
  58: { name: "ICMPv6", to: "icmpv6" },
  59: { name: "nothing" },
  60: { name: "IPv6 destination options", to: "destination-options" },
  88: { name: "EIGRP" },
  89: { name: "OSPF", to: "ospf" },
  97: { name: "Ethernet in IP" },
  103: { name: "PIM" },
  112: { name: "VRRP", to: "vrrp" },
  115: { name: "L2TPv3" },
  132: { name: "SCTP" },
  135: { name: "Mobile IPv6" },
  136: { name: "UDP-Lite" },
  137: { name: "MPLS in IP", to: "mpls" },
  143: { name: "Ethernet", to: "ethernet" },
}

export const protocolName = (value: number) => IP_PROTOCOLS[value]?.name ?? `protocol ${value}`

export const protocolText = (value: number) =>
  `${value}${IP_PROTOCOLS[value] ? ` (${IP_PROTOCOLS[value].name})` : ""}`

const MORE_PORTS: Record<number, string> = {
  67: "DHCP server",
  68: "DHCP client",
  88: "Kerberos",
  135: "Windows RPC",
  179: "BGP",
  546: "DHCPv6 client",
  547: "DHCPv6 server",
  1812: "RADIUS",
  1813: "RADIUS accounting",
  1900: "SSDP",
  2049: "NFS",
  3478: "STUN",
  1985: "HSRP",
  3784: "BFD",
  4784: "BFD multihop",
  4789: "VXLAN",
  5060: "SIP",
  5061: "SIP over TLS",
  5353: "mDNS",
  5355: "LLMNR",
  5985: "WinRM",
  6081: "Geneve",
  8472: "VXLAN on Linux",
}

const PORT_NAMES = new Map([
  ...COMMON_PORTS.map((entry): [number, string] => [entry.port, entry.service]),
  ...Object.entries(MORE_PORTS).map(([port, name]): [number, string] => [Number(port), name]),
])

export const portName = (port: number) => PORT_NAMES.get(port)

export const portText = (port: number) => {
  const name = portName(port)
  return name ? `${port} (${name})` : String(port)
}

const DSCP: Record<number, string> = {
  0: "default",
  8: "CS1",
  10: "AF11",
  12: "AF12",
  14: "AF13",
  16: "CS2",
  18: "AF21",
  20: "AF22",
  22: "AF23",
  24: "CS3",
  26: "AF31",
  28: "AF32",
  30: "AF33",
  32: "CS4",
  34: "AF41",
  36: "AF42",
  38: "AF43",
  40: "CS5",
  44: "voice admit",
  46: "EF",
  48: "CS6",
  56: "CS7",
}

export const dscpText = (value: number) => `${value}${DSCP[value] ? ` (${DSCP[value]})` : ""}`
export const ecnText = (value: number) =>
  ["0 (not ECN capable)", "1 (ECT 1)", "2 (ECT 0)", "3 (congestion experienced)"][value]
