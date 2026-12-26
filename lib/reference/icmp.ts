// names are the IANA icmp-parameters registry's own wording, so type 8 is "Echo", not "Echo Request"

export interface ICMPTypeEntry {
  type: number
  // iana registry name, verbatim
  name: string
  // the name engineers use when the registry wording differs
  commonName?: string
  description: string
  // what it tells you when it turns up in a fault
  check?: string
  rfc: string
  deprecated?: boolean
}

export interface ICMPCodeEntry {
  code: number
  name: string
  // what the sender is saying, and where to look
  meaning: string
  // what traceroute prints beside the hop
  mark?: string
  rfc: string
}

export const ICMP_TYPES: readonly ICMPTypeEntry[] = [
  {
    type: 0,
    name: "Echo Reply",
    description: "Reply to an echo request; the second half of a ping",
    check: "Requests without replies mean the host is down, or a firewall drops one direction.",
    rfc: "RFC 792",
  },
  {
    type: 3,
    name: "Destination Unreachable",
    description: "The packet could not be delivered; the code says why",
    check: "The sender's address tells you which router or host gave up.",
    rfc: "RFC 792",
  },
  {
    type: 4,
    name: "Source Quench (Deprecated)",
    description: "Obsolete congestion signal; routers must not send it and hosts must ignore it",
    rfc: "RFC 6633",
    deprecated: true,
  },
  {
    type: 5,
    name: "Redirect",
    description: "A better first hop exists for this destination",
    check: "Seen when two routers share a subnet. Attackers can forge it, so many hosts ignore it.",
    rfc: "RFC 792",
  },
  {
    type: 6,
    name: "Alternate Host Address (Deprecated)",
    description: "Never deployed",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 8,
    name: "Echo",
    commonName: "Echo Request",
    description: "The question half of a ping",
    check: "Allow it from your monitoring at least, or every outage looks the same.",
    rfc: "RFC 792",
  },
  {
    type: 9,
    name: "Router Advertisement",
    description: "A router offers itself as gateway; DHCP replaced this for IPv4",
    rfc: "RFC 1256",
  },
  {
    type: 10,
    name: "Router Solicitation",
    description: "A host asks routers to advertise themselves",
    rfc: "RFC 1256",
  },
  {
    type: 11,
    name: "Time Exceeded",
    description: "The TTL or the reassembly timer ran out; traceroute is built on this",
    check: "Many of these outside a traceroute mean a routing loop.",
    rfc: "RFC 792",
  },
  {
    type: 12,
    name: "Parameter Problem",
    description: "A field in the IP header is wrong; the message points at the byte",
    rfc: "RFC 792",
  },
  {
    type: 13,
    name: "Timestamp",
    commonName: "Timestamp Request",
    description: "Asks for the host's clock",
    check: "Scanners report it as a low risk finding, because it reveals the system time.",
    rfc: "RFC 792",
  },
  {
    type: 14,
    name: "Timestamp Reply",
    description: "Carries the originate, receive and transmit times",
    rfc: "RFC 792",
  },
  {
    type: 15,
    name: "Information Request (Deprecated)",
    description: "A host asked for its network number; replaced by BOOTP and DHCP",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 16,
    name: "Information Reply (Deprecated)",
    description: "The answer to type 15",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 17,
    name: "Address Mask Request (Deprecated)",
    description: "A host asked for its subnet mask; replaced by DHCP",
    check: "Scanners flag hosts that still answer it.",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 18,
    name: "Address Mask Reply (Deprecated)",
    description: "The answer to type 17",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 30,
    name: "Traceroute (Deprecated)",
    description: "Never widely deployed; RFC 1393 itself is now Historic",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 31,
    name: "Datagram Conversion Error (Deprecated)",
    description: "Belonged to an IP successor that was dropped",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 32,
    name: "Mobile Host Redirect (Deprecated)",
    description: "Never deployed",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 33,
    name: "IPv6 Where-Are-You (Deprecated)",
    description: "Early IPv6 experiment, replaced by neighbour discovery",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 34,
    name: "IPv6 I-Am-Here (Deprecated)",
    description: "Early IPv6 experiment, replaced by neighbour discovery",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 35,
    name: "Mobile Registration Request (Deprecated)",
    description: "Never deployed",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 36,
    name: "Mobile Registration Reply (Deprecated)",
    description: "Never deployed",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 37,
    name: "Domain Name Request (Deprecated)",
    description: "Asked a host for its name; reverse DNS does this job",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 38,
    name: "Domain Name Reply (Deprecated)",
    description: "The answer to type 37",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 39,
    name: "SKIP (Deprecated)",
    description: "Belonged to a key management protocol that lost to IPsec IKE",
    rfc: "RFC 6918",
    deprecated: true,
  },
  {
    type: 40,
    name: "Photuris",
    description: "Security failure notification for the Photuris key management protocol",
    rfc: "RFC 2521",
  },
  {
    type: 41,
    name: "ICMP messages utilized by experimental mobility protocols such as Seamoby",
    commonName: "Experimental mobility",
    description: "Reserved for experiments with mobile hosts",
    rfc: "RFC 4065",
  },
  {
    type: 42,
    name: "Extended Echo Request",
    description: "Asks a router about one of its interfaces, for the PROBE tool",
    rfc: "RFC 8335",
  },
  {
    type: 43,
    name: "Extended Echo Reply",
    description: "Reply to an extended echo request",
    rfc: "RFC 8335",
  },
  {
    type: 253,
    name: "RFC3692-style Experiment 1",
    description: "Free for experiments on your own network",
    rfc: "RFC 4727",
  },
  {
    type: 254,
    name: "RFC3692-style Experiment 2",
    description: "Free for experiments on your own network",
    rfc: "RFC 4727",
  },
]

export const ICMP_UNREACHABLE_CODES: readonly ICMPCodeEntry[] = [
  {
    code: 0,
    name: "Net Unreachable",
    meaning:
      "A router has no route to the network. Check the routing table on the router that sent it.",
    mark: "!N",
    rfc: "RFC 792",
  },
  {
    code: 1,
    name: "Host Unreachable",
    meaning:
      "The last router got no ARP answer. The host is off, has another address, or is in another VLAN.",
    mark: "!H",
    rfc: "RFC 792",
  },
  {
    code: 2,
    name: "Protocol Unreachable",
    meaning:
      "The host is up but does not speak that IP protocol, such as GRE arriving where no tunnel is set up.",
    mark: "!P",
    rfc: "RFC 792",
  },
  {
    code: 3,
    name: "Port Unreachable",
    meaning:
      "The host is up and nothing listens on that UDP port. A firewall reject rule often sends it too, and Unix traceroute stops on it.",
    rfc: "RFC 792",
  },
  {
    code: 4,
    name: "Fragmentation Needed and Don't Fragment was Set",
    meaning:
      "The packet is too big for the next link, and the message carries the size that fits. If a firewall drops these, small requests work and large transfers hang.",
    mark: "!F",
    rfc: "RFC 792, RFC 1191",
  },
  {
    code: 5,
    name: "Source Route Failed",
    meaning: "A source-routed packet could not follow its list of hops. Most networks block these.",
    mark: "!S",
    rfc: "RFC 792",
  },
  {
    code: 6,
    name: "Destination Network Unknown",
    meaning: "Read it as code 0. RFC 1812 tells routers not to send this one.",
    rfc: "RFC 1122",
  },
  {
    code: 7,
    name: "Destination Host Unknown",
    meaning: "The link layer itself says the host does not exist. Rare on Ethernet.",
    rfc: "RFC 1122",
  },
  {
    code: 8,
    name: "Source Host Isolated",
    meaning: "Obsolete. RFC 1812 tells routers to send code 0 or 1 instead.",
    rfc: "RFC 1122",
  },
  {
    code: 9,
    name: "Communication with Destination Network is Administratively Prohibited",
    meaning: "A filter refuses the whole network. Current routers send code 13 for this.",
    rfc: "RFC 1122",
  },
  {
    code: 10,
    name: "Communication with Destination Host is Administratively Prohibited",
    meaning:
      "A filter refuses this host. Linux firewalls send it when a rule rejects with icmp-host-prohibited, the default on older Red Hat systems.",
    rfc: "RFC 1122",
  },
  {
    code: 11,
    name: "Destination Network Unreachable for Type of Service",
    meaning: "There is a route, but not for the requested type of service. Rare.",
    rfc: "RFC 1122",
  },
  {
    code: 12,
    name: "Destination Host Unreachable for Type of Service",
    meaning: "The host is reachable, but not with the requested type of service. Rare.",
    rfc: "RFC 1122",
  },
  {
    code: 13,
    name: "Communication Administratively Prohibited",
    meaning:
      "A router or firewall rule refused it, such as a Cisco ACL deny. The sender's address is the device with the rule.",
    mark: "!X",
    rfc: "RFC 1812",
  },
  {
    code: 14,
    name: "Host Precedence Violation",
    meaning: "The first router refuses the priority the packet asked for. Rare.",
    mark: "!V",
    rfc: "RFC 1812",
  },
  {
    code: 15,
    name: "Precedence cutoff in effect",
    meaning: "The network only accepts traffic above a priority set by its operators. Rare.",
    mark: "!C",
    rfc: "RFC 1812",
  },
]

export interface ICMPCodeSet {
  type: number
  name: string
  codes: readonly ICMPCodeEntry[]
}

export const ICMP_CODE_SETS: readonly ICMPCodeSet[] = [
  { type: 3, name: "Destination Unreachable", codes: ICMP_UNREACHABLE_CODES },
  {
    type: 5,
    name: "Redirect",
    codes: [
      {
        code: 0,
        name: "Redirect Datagram for the Network (or subnet)",
        meaning: "Use another router for the whole network. Routers should send code 1 instead.",
        rfc: "RFC 792",
      },
      {
        code: 1,
        name: "Redirect Datagram for the Host",
        meaning: "Use another router for this one address. This is the redirect you will see.",
        rfc: "RFC 792",
      },
      {
        code: 2,
        name: "Redirect Datagram for the Type of Service and Network",
        meaning: "The same as code 0, for one type of service. Rare.",
        rfc: "RFC 792",
      },
      {
        code: 3,
        name: "Redirect Datagram for the Type of Service and Host",
        meaning: "The same as code 1, for one type of service. Rare.",
        rfc: "RFC 792",
      },
    ],
  },
  {
    type: 11,
    name: "Time Exceeded",
    codes: [
      {
        code: 0,
        name: "Time to Live exceeded in Transit",
        meaning: "A router counted the TTL down to zero. One per hop is how traceroute works.",
        rfc: "RFC 792",
      },
      {
        code: 1,
        name: "Fragment Reassembly Time Exceeded",
        meaning:
          "The destination got some fragments but not all in time. A firewall is dropping fragments, or the path loses packets.",
        rfc: "RFC 792",
      },
    ],
  },
  {
    type: 12,
    name: "Parameter Problem",
    codes: [
      {
        code: 0,
        name: "Pointer indicates the error",
        meaning: "The pointer in the message is the offset of the bad byte in the IP header.",
        rfc: "RFC 792",
      },
      {
        code: 1,
        name: "Missing a Required Option",
        meaning: "The network expects a security option that was not there.",
        rfc: "RFC 1108",
      },
      {
        code: 2,
        name: "Bad Length",
        meaning: "A length in the header does not match the packet.",
        rfc: "RFC 792",
      },
    ],
  },
]
