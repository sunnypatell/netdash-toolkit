import type { Finding } from "@/lib/findings"

// a header, a field inside it, or one bit: everything in the tree has the same shape
export interface Field {
  // position in the tree, for example "2.5.1"
  id: string
  label: string
  value: string
  // byte range in the packet, end exclusive
  start: number
  end: number
  // set when the field is narrower than its bytes; `from` counts from the top bit of `start`
  bits?: { from: number; width: number }
  note?: string
  bad?: boolean
  // an address or name that has its own lookup page
  entity?: string
  // starts unfolded
  open?: boolean
  children?: Field[]
}

export type FirstLayer =
  | "ethernet"
  | "sll"
  | "sll2"
  | "ip"
  | "ppp"
  | "loopback"
  | "tcp"
  | "udp"
  | "dns"
  | "tls"
  | "unknown"

export type LayerKind =
  | FirstLayer
  | "vlan"
  | "llc"
  | "arp"
  | "mpls"
  | "pppoe"
  | "eapol"
  | "stp"
  | "lldp"
  | "cdp"
  | "lacp"
  | "ipv4"
  | "ipv6"
  | "hop-by-hop"
  | "destination-options"
  | "routing"
  | "fragment"
  | "ah"
  | "esp"
  | "icmp"
  | "icmp-extension"
  | "icmpv6"
  | "igmp"
  | "gre"
  | "ospf"
  | "vrrp"
  | "vxlan"
  | "geneve"
  | "dns-tcp"
  | "dhcp"
  | "dhcpv6"
  | "ntp"
  | "snmp"
  | "stun"
  | "quic"
  | "ike"
  | "nat-t"
  | "wireguard"
  | "syslog"
  | "bgp"
  | "hsrp"
  | "bfd"
  | "http"
  | "ssh"
  | "data"
  | "trailer"

// where decoding goes after a header; it starts wherever the header stopped reading
export interface Next {
  to: LayerKind
  end?: number
  // what the bytes past `end` are, when they are not plain padding
  rest?: LayerKind
}

export interface DecodedPacket {
  bytes: Uint8Array
  firstLayer: FirstLayer
  layers: Field[]
  findings: Finding[]
  // host, with the port when there is one
  source: string
  destination: string
  protocol: string
  // the packet list column: the verdict without its endpoints
  info: string
  verdict: string
  // public addresses and names inside the verdict
  entities: string[]
}
