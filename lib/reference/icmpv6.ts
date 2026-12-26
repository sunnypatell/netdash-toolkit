import type { ICMPCodeSet, ICMPTypeEntry } from "./icmp"

// iana icmpv6-parameters, read 2026-12-24

export const ICMPV6_TYPES: readonly ICMPTypeEntry[] = [
  {
    type: 1,
    name: "Destination Unreachable",
    description: "The packet could not be delivered; the code says why",
    check: "The sender's address tells you which router or host gave up.",
    rfc: "RFC 4443",
  },
  {
    type: 2,
    name: "Packet Too Big",
    description: "The packet does not fit the next link; the message carries the size that does",
    check:
      "Routers never fragment IPv6, so blocking this makes large transfers hang. Never filter it.",
    rfc: "RFC 4443",
  },
  {
    type: 3,
    name: "Time Exceeded",
    description: "The hop limit or the reassembly timer ran out; traceroute is built on this",
    check: "Many of these outside a traceroute mean a routing loop.",
    rfc: "RFC 4443",
  },
  {
    type: 4,
    name: "Parameter Problem",
    description: "A field, next header or option was not understood; the message points at it",
    rfc: "RFC 4443",
  },
  {
    type: 100,
    name: "Private experimentation",
    description: "Error messages for experiments",
    rfc: "RFC 4443",
  },
  {
    type: 101,
    name: "Private experimentation",
    description: "Error messages for experiments",
    rfc: "RFC 4443",
  },
  {
    type: 128,
    name: "Echo Request",
    description: "The question half of a ping",
    rfc: "RFC 4443",
  },
  {
    type: 129,
    name: "Echo Reply",
    description: "The answer half of a ping",
    rfc: "RFC 4443",
  },
  {
    type: 130,
    name: "Multicast Listener Query",
    commonName: "MLD Query",
    description: "A router asks which multicast groups are wanted on the link",
    check: "Without a querier, switches with MLD snooping can stop forwarding multicast.",
    rfc: "RFC 2710",
  },
  {
    type: 131,
    name: "Multicast Listener Report",
    commonName: "MLDv1 Report",
    description: "A host joins a multicast group, version 1",
    rfc: "RFC 2710",
  },
  {
    type: 132,
    name: "Multicast Listener Done",
    description: "A host leaves a multicast group",
    rfc: "RFC 2710",
  },
  {
    type: 133,
    name: "Router Solicitation",
    commonName: "RS",
    description: "A host that just joined asks for routers, sent to ff02::2",
    rfc: "RFC 4861",
  },
  {
    type: 134,
    name: "Router Advertisement",
    commonName: "RA",
    description: "A router announces itself, its prefixes and whether to use DHCPv6",
    check:
      "No IPv6 default route on a host usually means these are not arriving. Unexpected ones mean a rogue router: turn on RA Guard.",
    rfc: "RFC 4861",
  },
  {
    type: 135,
    name: "Neighbor Solicitation",
    commonName: "NS",
    description: "Asks for the MAC address behind an IPv6 address, the job ARP does in IPv4",
    rfc: "RFC 4861",
  },
  {
    type: 136,
    name: "Neighbor Advertisement",
    commonName: "NA",
    description: "The answer to a neighbour solicitation",
    check: "Solicitations with no answer mean the address is not in use on that link.",
    rfc: "RFC 4861",
  },
  {
    type: 137,
    name: "Redirect Message",
    description: "A better first hop exists for this destination",
    rfc: "RFC 4861",
  },
  {
    type: 138,
    name: "Router Renumbering",
    description: "Changes prefixes on many routers at once; hardly used",
    rfc: "RFC 2894",
  },
  {
    type: 139,
    name: "ICMP Node Information Query",
    description: "Asks a host for its name or addresses",
    rfc: "RFC 4620",
  },
  {
    type: 140,
    name: "ICMP Node Information Response",
    description: "The answer to type 139",
    rfc: "RFC 4620",
  },
  {
    type: 141,
    name: "Inverse Neighbor Discovery Solicitation Message",
    description: "Asks for the IPv6 address behind a link address",
    rfc: "RFC 3122",
  },
  {
    type: 142,
    name: "Inverse Neighbor Discovery Advertisement Message",
    description: "The answer to type 141",
    rfc: "RFC 3122",
  },
  {
    type: 143,
    name: "Version 2 Multicast Listener Report",
    commonName: "MLDv2 Report",
    description: "A host lists the multicast groups it wants, sent to ff02::16",
    rfc: "RFC 9777",
  },
  {
    type: 144,
    name: "Home Agent Address Discovery Request Message",
    description: "Mobile IPv6 looks for its home agent",
    rfc: "RFC 6275",
  },
  {
    type: 145,
    name: "Home Agent Address Discovery Reply Message",
    description: "The answer to type 144",
    rfc: "RFC 6275",
  },
  {
    type: 146,
    name: "Mobile Prefix Solicitation",
    description: "A mobile host asks for its home prefixes",
    rfc: "RFC 6275",
  },
  {
    type: 147,
    name: "Mobile Prefix Advertisement",
    description: "The answer to type 146",
    rfc: "RFC 6275",
  },
  {
    type: 148,
    name: "Certification Path Solicitation Message",
    description: "Secure neighbour discovery asks for a router's certificates",
    rfc: "RFC 3971",
  },
  {
    type: 149,
    name: "Certification Path Advertisement Message",
    description: "The answer to type 148",
    rfc: "RFC 3971",
  },
  {
    type: 151,
    name: "Multicast Router Advertisement",
    description: "Lets snooping switches find multicast routers",
    rfc: "RFC 4286",
  },
  {
    type: 152,
    name: "Multicast Router Solicitation",
    description: "Asks multicast routers to advertise themselves",
    rfc: "RFC 4286",
  },
  {
    type: 153,
    name: "Multicast Router Termination",
    description: "A multicast router is leaving the link",
    rfc: "RFC 4286",
  },
  {
    type: 154,
    name: "FMIPv6 Messages",
    description: "Fast handover for mobile IPv6",
    rfc: "RFC 5568",
  },
  {
    type: 155,
    name: "RPL Control Message",
    description: "Routing for low power mesh networks",
    rfc: "RFC 6550",
  },
  {
    type: 156,
    name: "ILNPv6 Locator Update Message",
    description: "Experimental identifier and locator split",
    rfc: "RFC 6743",
  },
  {
    type: 157,
    name: "Duplicate Address Request",
    description: "Checks for a duplicate address across a low power mesh",
    rfc: "RFC 6775",
  },
  {
    type: 158,
    name: "Duplicate Address Confirmation",
    description: "The answer to type 157",
    rfc: "RFC 6775",
  },
  {
    type: 159,
    name: "MPL Control Message",
    description: "Multicast forwarding in low power meshes",
    rfc: "RFC 7731",
  },
  {
    type: 160,
    name: "Extended Echo Request",
    description: "Asks a router about one of its interfaces, for the PROBE tool",
    rfc: "RFC 8335",
  },
  {
    type: 161,
    name: "Extended Echo Reply",
    description: "Reply to an extended echo request",
    rfc: "RFC 8335",
  },
  {
    type: 200,
    name: "Private experimentation",
    description: "Informational messages for experiments",
    rfc: "RFC 4443",
  },
  {
    type: 201,
    name: "Private experimentation",
    description: "Informational messages for experiments",
    rfc: "RFC 4443",
  },
]

export const ICMPV6_CODE_SETS: readonly ICMPCodeSet[] = [
  {
    type: 1,
    name: "Destination Unreachable",
    codes: [
      {
        code: 0,
        name: "No route to destination",
        meaning:
          "A router has no route. If your own router sent it, the IPv6 default route is missing.",
        rfc: "RFC 4443",
      },
      {
        code: 1,
        name: "Communication with destination administratively prohibited",
        meaning: "A firewall rule refused it. The sender's address is the device with the rule.",
        rfc: "RFC 4443",
      },
      {
        code: 2,
        name: "Beyond scope of source address",
        meaning:
          "The packet left with a link-local source but had to be routed. The host picked the wrong source address.",
        rfc: "RFC 4443",
      },
      {
        code: 3,
        name: "Address unreachable",
        meaning:
          "Neighbour discovery got no answer on the last link. The host is off or the address is not in use.",
        rfc: "RFC 4443",
      },
      {
        code: 4,
        name: "Port unreachable",
        meaning: "The host is up and nothing listens on that UDP port.",
        rfc: "RFC 4443",
      },
      {
        code: 5,
        name: "Source address failed ingress/egress policy",
        meaning:
          "The source address is not allowed on that link, usually an anti-spoofing filter. Check which prefix the host used.",
        rfc: "RFC 4443",
      },
      {
        code: 6,
        name: "Reject route to destination",
        meaning: "A route on the router says to refuse this prefix.",
        rfc: "RFC 4443",
      },
      {
        code: 7,
        name: "Error in Source Routing Header",
        meaning: "A low power mesh could not follow the listed path.",
        rfc: "RFC 6550",
      },
      {
        code: 8,
        name: "Headers too long",
        meaning: "A router could not process that much header before forwarding.",
        rfc: "RFC 8883",
      },
      {
        code: 9,
        name: "Error in P-Route",
        meaning: "A projected route in a low power mesh failed.",
        rfc: "RFC 9914",
      },
    ],
  },
  {
    type: 3,
    name: "Time Exceeded",
    codes: [
      {
        code: 0,
        name: "Hop limit exceeded in transit",
        meaning:
          "A router counted the hop limit down to zero. One per hop is how traceroute works.",
        rfc: "RFC 4443",
      },
      {
        code: 1,
        name: "Fragment reassembly time exceeded",
        meaning:
          "Some fragments never arrived. Firewalls that drop IPv6 fragments are the usual cause.",
        rfc: "RFC 4443",
      },
    ],
  },
  {
    type: 4,
    name: "Parameter Problem",
    codes: [
      {
        code: 0,
        name: "Erroneous header field encountered",
        meaning: "The pointer in the message is the offset of the bad field.",
        rfc: "RFC 4443",
      },
      {
        code: 1,
        name: "Unrecognized Next Header type encountered",
        meaning: "The host does not speak that protocol, the IPv6 form of protocol unreachable.",
        rfc: "RFC 4443",
      },
      {
        code: 2,
        name: "Unrecognized IPv6 option encountered",
        meaning: "An option was marked as required and the node does not know it.",
        rfc: "RFC 4443",
      },
      {
        code: 3,
        name: "IPv6 First Fragment has incomplete IPv6 Header Chain",
        meaning: "All headers must fit in the first fragment, and here they did not.",
        rfc: "RFC 7112",
      },
      {
        code: 4,
        name: "SR Upper-layer Header Error",
        meaning: "A segment routing packet ended at a node that cannot read its payload.",
        rfc: "RFC 8754",
      },
      {
        code: 5,
        name: "Unrecognized Next Header type encountered by intermediate node",
        meaning: "A router on the path refuses to forward a header it does not know.",
        rfc: "RFC 8883",
      },
      {
        code: 6,
        name: "Extension header too big",
        meaning: "One extension header is larger than a router will process.",
        rfc: "RFC 8883",
      },
      {
        code: 7,
        name: "Extension header chain too long",
        meaning: "All extension headers together are more than a router will process.",
        rfc: "RFC 8883",
      },
      {
        code: 8,
        name: "Too many extension headers",
        meaning: "There are more extension headers than a router will process.",
        rfc: "RFC 8883",
      },
      {
        code: 9,
        name: "Too many options in extension header",
        meaning: "One header holds more options than a router will process.",
        rfc: "RFC 8883",
      },
      {
        code: 10,
        name: "Option too big",
        meaning: "One option is larger than a router will process.",
        rfc: "RFC 8883",
      },
    ],
  },
]
