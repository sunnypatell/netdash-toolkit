// packet headers as the rfcs draw them: a run of fields, each a number of bits

export interface HeaderField {
  id: string
  name: string
  // fits a one or two bit cell
  short?: string
  // absent for a field whose length varies
  bits?: number
  // the length in words, for a field without a fixed one
  length?: string
  text: string
  // what a normal value looks like, or what a strange one means
  check?: string
  // wireshark display filter
  filter?: string
  // present only when a flag or another field says so
  optional?: boolean
}

export const HEADER_IDS = [
  "ethernet",
  "vlan",
  "arp",
  "ipv4",
  "ipv6",
  "icmp",
  "tcp",
  "udp",
  "dns",
  "gre",
  "vxlan",
] as const

export type HeaderId = (typeof HEADER_IDS)[number]

export interface HeaderSpec {
  id: HeaderId
  label: string
  title: string
  size: string
  about: string
  source: string
  // bits per row on a wide screen; dns is drawn in 16 like its rfc
  width: 16 | 32
  fields: readonly HeaderField[]
}

export const HEADERS: readonly HeaderSpec[] = [
  {
    id: "ethernet",
    label: "Ethernet",
    title: "Ethernet II frame",
    size: "14 byte header, 4 byte trailer",
    about:
      "Every frame on a LAN. The largest payload is 1,500 bytes, unless the network allows jumbo frames. An 8 byte preamble goes first on the wire and never shows in a capture.",
    source: "IEEE 802.3, RFC 894",
    width: 32,
    fields: [
      {
        id: "destination",
        name: "Destination MAC address",
        bits: 48,
        text: "The next device on this link, not the final destination. For traffic that leaves the subnet it is the gateway.",
        check:
          "ff:ff:ff:ff:ff:ff is broadcast. An odd second digit, as in 01 or 33, means multicast.",
        filter: "eth.dst",
      },
      {
        id: "source",
        name: "Source MAC address",
        bits: 48,
        text: "The device that put the frame on this link. Switches learn their tables from it.",
        filter: "eth.src",
      },
      {
        id: "type",
        name: "EtherType",
        bits: 16,
        text: "What the payload is: 0x0800 IPv4, 0x86dd IPv6, 0x0806 ARP, 0x8100 a VLAN tag.",
        check: "A value of 1500 or less is a length instead, as in spanning tree frames.",
        filter: "eth.type",
      },
      {
        id: "payload",
        name: "Payload",
        length: "46 to 1,500 bytes",
        text: "The packet inside. Shorter ones are padded with zeros to 46 bytes.",
      },
      {
        id: "fcs",
        name: "Frame check sequence",
        short: "FCS",
        bits: 32,
        text: "CRC-32 over the frame. A switch drops the frame when it does not match.",
        check:
          "Usually stripped before capture. Rising CRC errors on a port point to cable, optics or duplex.",
        filter: "eth.fcs",
      },
    ],
  },
  {
    id: "vlan",
    label: "802.1Q tag",
    title: "802.1Q VLAN tag",
    size: "4 bytes",
    about:
      "Sits between the source MAC address and the EtherType on a trunk port. A second tag in front of it is QinQ.",
    source: "IEEE 802.1Q",
    width: 32,
    fields: [
      {
        id: "tpid",
        name: "Tag protocol identifier",
        short: "TPID",
        bits: 16,
        text: "0x8100 for a normal tag, 0x88a8 for a provider's outer tag.",
        filter: "eth.type",
      },
      {
        id: "pcp",
        name: "Priority code point",
        short: "PCP",
        bits: 3,
        text: "Priority from 0 to 7. Voice is commonly 5. Also called 802.1p or CoS.",
        filter: "vlan.priority",
      },
      {
        id: "dei",
        name: "Drop eligible indicator",
        short: "DEI",
        bits: 1,
        text: "The frame may be dropped first when a port is congested.",
        filter: "vlan.dei",
      },
      {
        id: "vid",
        name: "VLAN identifier",
        short: "VID",
        bits: 12,
        text: "The VLAN, from 1 to 4094. Zero carries a priority without a VLAN, 4095 is reserved.",
        check: "Frames in the native VLAN carry no tag at all.",
        filter: "vlan.id",
      },
    ],
  },
  {
    id: "arp",
    label: "ARP",
    title: "ARP message for IPv4 over Ethernet",
    size: "28 bytes",
    about:
      "Finds the MAC address behind an IPv4 address on the same link. Requests are broadcast, replies go back to the asker.",
    source: "RFC 826",
    width: 32,
    fields: [
      {
        id: "htype",
        name: "Hardware type",
        bits: 16,
        text: "1 for Ethernet.",
        filter: "arp.hw.type",
      },
      {
        id: "ptype",
        name: "Protocol type",
        bits: 16,
        text: "0x0800 for IPv4, the same numbers as EtherType.",
        filter: "arp.proto.type",
      },
      {
        id: "hlen",
        name: "Hardware length",
        short: "HLEN",
        bits: 8,
        text: "6, the bytes in a MAC address.",
        filter: "arp.hw.size",
      },
      {
        id: "plen",
        name: "Protocol length",
        short: "PLEN",
        bits: 8,
        text: "4, the bytes in an IPv4 address.",
        filter: "arp.proto.size",
      },
      {
        id: "operation",
        name: "Operation",
        bits: 16,
        text: "1 is a request, 2 is a reply.",
        filter: "arp.opcode",
      },
      {
        id: "sha",
        name: "Sender hardware address",
        bits: 48,
        text: "The MAC address of the sender. This is what others store in their ARP table.",
        check:
          "One IP address with two different values here is an address conflict or ARP spoofing.",
        filter: "arp.src.hw_mac",
      },
      {
        id: "spa",
        name: "Sender protocol address",
        bits: 32,
        text: "The IPv4 address of the sender. 0.0.0.0 means it is checking whether an address is free.",
        filter: "arp.src.proto_ipv4",
      },
      {
        id: "tha",
        name: "Target hardware address",
        bits: 48,
        text: "Zeros in a request, because that is the question.",
        filter: "arp.dst.hw_mac",
      },
      {
        id: "tpa",
        name: "Target protocol address",
        bits: 32,
        text: "The IPv4 address being looked for.",
        check:
          "Equal to the sender address it is a gratuitous ARP: a host announcing itself, or a failover.",
        filter: "arp.dst.proto_ipv4",
      },
    ],
  },
  {
    id: "ipv4",
    label: "IPv4",
    title: "IPv4 header",
    size: "20 to 60 bytes",
    about: "Carries a packet from host to host. Every router rewrites the TTL and the checksum.",
    source: "RFC 791, RFC 2474, RFC 3168",
    width: 32,
    fields: [
      {
        id: "version",
        name: "Version",
        bits: 4,
        text: "Always 4. Anything else is not an IPv4 packet.",
        filter: "ip.version",
      },
      {
        id: "ihl",
        name: "Header length",
        short: "IHL",
        bits: 4,
        text: "In units of 4 bytes, so 5 means 20 bytes. More than 5 means there are options.",
        filter: "ip.hdr_len",
      },
      {
        id: "dscp",
        name: "Differentiated services code point",
        short: "DSCP",
        bits: 6,
        text: "The traffic class for QoS. 46 (EF) is voice, 0 is best effort.",
        check: "If it is 0 at the far end, something on the path resets the marking.",
        filter: "ip.dsfield.dscp",
      },
      {
        id: "ecn",
        name: "Explicit congestion notification",
        short: "ECN",
        bits: 2,
        text: "Routers set it to 3 to report congestion instead of dropping the packet.",
        filter: "ip.dsfield.ecn",
      },
      {
        id: "length",
        name: "Total length",
        bits: 16,
        text: "Header and data in bytes, at most 65,535.",
        check:
          "Far above 1,500 in a capture is normal: the network card splits the packet after the capture point.",
        filter: "ip.len",
      },
      {
        id: "id",
        name: "Identification",
        bits: 16,
        text: "Groups the fragments of one packet.",
        check: "The same value twice in a capture often means the packet was captured twice.",
        filter: "ip.id",
      },
      {
        id: "reserved",
        name: "Reserved flag",
        short: "R",
        bits: 1,
        text: "Always 0.",
        filter: "ip.flags.rb",
      },
      {
        id: "df",
        name: "Don't fragment",
        short: "DF",
        bits: 1,
        text: "Routers must drop the packet when it is too big, and send ICMP type 3 code 4. Path MTU discovery depends on it.",
        filter: "ip.flags.df",
      },
      {
        id: "mf",
        name: "More fragments",
        short: "MF",
        bits: 1,
        text: "Set on every fragment except the last.",
        filter: "ip.flags.mf",
      },
      {
        id: "offset",
        name: "Fragment offset",
        bits: 13,
        text: "Where this fragment belongs, in units of 8 bytes.",
        check:
          "Only the first fragment holds the port numbers, so port rules cannot match the others.",
        filter: "ip.frag_offset",
      },
      {
        id: "ttl",
        name: "Time to live",
        short: "TTL",
        bits: 8,
        text: "Hops left. Each router subtracts 1, and at 0 sends ICMP type 11. Traceroute uses this.",
        check:
          "Linux and macOS start at 64, Windows at 128, many routers at 255. The gap tells you the hop count.",
        filter: "ip.ttl",
      },
      {
        id: "protocol",
        name: "Protocol",
        bits: 8,
        text: "What comes next: 1 ICMP, 6 TCP, 17 UDP, 47 GRE, 50 ESP, 89 OSPF.",
        filter: "ip.proto",
      },
      {
        id: "checksum",
        name: "Header checksum",
        bits: 16,
        text: "Covers this header only. Every router recalculates it, because the TTL changes.",
        check: "Wrong only on packets your own machine sends? The network card fills it in later.",
        filter: "ip.checksum",
      },
      {
        id: "source",
        name: "Source address",
        bits: 32,
        text: "Where it came from. NAT rewrites it.",
        filter: "ip.src",
      },
      {
        id: "destination",
        name: "Destination address",
        bits: 32,
        text: "Where it is going. It stays the same at every hop, unlike the MAC address.",
        filter: "ip.dst",
      },
      {
        id: "options",
        name: "Options",
        length: "0 to 40 bytes",
        optional: true,
        text: "Record route, timestamps and similar. Most firewalls drop packets that have them.",
        filter: "ip.opt.type",
      },
    ],
  },
  {
    id: "ipv6",
    label: "IPv6",
    title: "IPv6 header",
    size: "40 bytes, always",
    about:
      "A fixed size header with no checksum. Anything optional goes in extension headers behind it, and routers never fragment.",
    source: "RFC 8200",
    width: 32,
    fields: [
      {
        id: "version",
        name: "Version",
        bits: 4,
        text: "Always 6. Anything else is not an IPv6 packet.",
        filter: "ipv6.version",
      },
      {
        id: "class",
        name: "Traffic class",
        bits: 8,
        text: "6 bits of DSCP and 2 bits of ECN, the same as in IPv4.",
        filter: "ipv6.tclass",
      },
      {
        id: "flow",
        name: "Flow label",
        bits: 20,
        text: "One value per connection, so load balancers can keep its packets on one path.",
        filter: "ipv6.flow",
      },
      {
        id: "length",
        name: "Payload length",
        bits: 16,
        text: "Bytes after this header, extension headers included.",
        filter: "ipv6.plen",
      },
      {
        id: "next",
        name: "Next header",
        bits: 8,
        text: "What follows: 6 TCP, 17 UDP, 58 ICMPv6, or an extension header such as 44 for a fragment.",
        filter: "ipv6.nxt",
      },
      {
        id: "hops",
        name: "Hop limit",
        bits: 8,
        text: "Hops left, the TTL of IPv6.",
        check:
          "Neighbour discovery must arrive with 255, which proves that no router forwarded it.",
        filter: "ipv6.hlim",
      },
      {
        id: "source",
        name: "Source address",
        bits: 128,
        text: "Where it came from. A link-local fe80:: address here cannot be routed.",
        filter: "ipv6.src",
      },
      {
        id: "destination",
        name: "Destination address",
        bits: 128,
        text: "Where it is going.",
        filter: "ipv6.dst",
      },
    ],
  },
  {
    id: "icmp",
    label: "ICMP",
    title: "ICMP echo message",
    size: "8 bytes and data",
    about:
      "Type, code and checksum start every ICMP message. The rest depends on the type; this is ping. Error messages carry the header of the packet that failed instead.",
    source: "RFC 792",
    width: 32,
    fields: [
      {
        id: "type",
        name: "Type",
        bits: 8,
        text: "8 is an echo request, 0 the reply. 3 is destination unreachable, 11 time exceeded. ICMPv6 uses 128 and 129 for ping.",
        filter: "icmp.type",
      },
      {
        id: "code",
        name: "Code",
        bits: 8,
        text: "The detail within a type. 0 for ping.",
        filter: "icmp.code",
      },
      {
        id: "checksum",
        name: "Checksum",
        bits: 16,
        text: "Covers the whole message. ICMPv6 adds the IP addresses to it.",
        filter: "icmp.checksum",
      },
      {
        id: "identifier",
        name: "Identifier",
        bits: 16,
        text: "Tells one running ping from another. NAT uses it the way it uses a port.",
        filter: "icmp.ident",
      },
      {
        id: "sequence",
        name: "Sequence number",
        bits: 16,
        text: "Goes up by one with each request.",
        check: "Gaps in the replies are lost packets.",
        filter: "icmp.seq",
      },
      {
        id: "data",
        name: "Data",
        length: "32 bytes on Windows, 56 on Linux and macOS",
        text: "Comes back unchanged in the reply. Raise the size to test the path MTU.",
        filter: "data.data",
      },
    ],
  },
  {
    id: "tcp",
    label: "TCP",
    title: "TCP header",
    size: "20 to 60 bytes",
    about: "Turns packets into an ordered, reliable stream between two ports.",
    source: "RFC 9293, RFC 9768",
    width: 32,
    fields: [
      {
        id: "sport",
        name: "Source port",
        bits: 16,
        text: "On the client, a temporary port picked for this connection.",
        filter: "tcp.srcport",
      },
      {
        id: "dport",
        name: "Destination port",
        bits: 16,
        text: "The service, such as 443 for HTTPS.",
        filter: "tcp.dstport",
      },
      {
        id: "seq",
        name: "Sequence number",
        bits: 32,
        text: "Number of the first data byte in this packet. It starts at a random value.",
        check:
          "The same number seen twice is a retransmission. Wireshark shows it relative to the start.",
        filter: "tcp.seq",
      },
      {
        id: "ack",
        name: "Acknowledgment number",
        bits: 32,
        text: "The next byte the sender of this packet expects. Everything before it arrived.",
        check: "Three packets with the same value ask for a lost packet again.",
        filter: "tcp.ack",
      },
      {
        id: "offset",
        name: "Data offset",
        short: "Offset",
        bits: 4,
        text: "Header length in units of 4 bytes, so 5 means 20 bytes and no options.",
        filter: "tcp.hdr_len",
      },
      { id: "reserved", name: "Reserved", short: "Res", bits: 3, text: "Must be 0." },
      {
        id: "ae",
        name: "AE, accurate ECN",
        short: "AE",
        bits: 1,
        text: "Counts congestion marks together with CWR and ECE. Older texts call this bit NS or reserved.",
        filter: "tcp.flags.ae",
      },
      {
        id: "cwr",
        name: "CWR, congestion window reduced",
        short: "CWR",
        bits: 1,
        text: "The sender slowed down after an ECN echo.",
        filter: "tcp.flags.cwr",
      },
      {
        id: "ece",
        name: "ECE, ECN echo",
        short: "ECE",
        bits: 1,
        text: "A router on the path reported congestion. In a SYN it asks to use ECN.",
        filter: "tcp.flags.ece",
      },
      {
        id: "urg",
        name: "URG, urgent",
        short: "URG",
        bits: 1,
        text: "The urgent pointer is valid. Hardly used.",
        filter: "tcp.flags.urg",
      },
      {
        id: "ackflag",
        name: "ACK, acknowledge",
        short: "ACK",
        bits: 1,
        text: "The acknowledgment number is valid. Set on every packet after the first.",
        filter: "tcp.flags.ack",
      },
      {
        id: "psh",
        name: "PSH, push",
        short: "PSH",
        bits: 1,
        text: "Hand the data to the application now.",
        filter: "tcp.flags.push",
      },
      {
        id: "rst",
        name: "RST, reset",
        short: "RST",
        bits: 1,
        text: "End the connection at once.",
        check: "Right after a SYN it means the port is closed.",
        filter: "tcp.flags.reset",
      },
      {
        id: "syn",
        name: "SYN, synchronise",
        short: "SYN",
        bits: 1,
        text: "Open a connection. SYN alone is the first packet, SYN with ACK the second.",
        filter: "tcp.flags.syn",
      },
      {
        id: "fin",
        name: "FIN, finish",
        short: "FIN",
        bits: 1,
        text: "The sender has no more data.",
        filter: "tcp.flags.fin",
      },
      {
        id: "window",
        name: "Window",
        bits: 16,
        text: "How many bytes the receiver has room for, times the window scale agreed in the SYN.",
        check: "Zero means the receiving application is not keeping up, not the network.",
        filter: "tcp.window_size",
      },
      {
        id: "checksum",
        name: "Checksum",
        bits: 16,
        text: "Covers header, data and the IP addresses.",
        check: "Wrong only on packets your own machine sends? The network card fills it in later.",
        filter: "tcp.checksum",
      },
      {
        id: "urgent",
        name: "Urgent pointer",
        bits: 16,
        text: "Where urgent data ends, when URG is set.",
        filter: "tcp.urgent_pointer",
      },
      {
        id: "options",
        name: "Options",
        length: "0 to 40 bytes",
        optional: true,
        text: "In the SYN: maximum segment size, window scale, selective acknowledgment. Timestamps in every packet.",
        check:
          "An MSS of 1,460 fits a 1,500 byte MTU. Lower values usually mean a tunnel or MSS clamping.",
        filter: "tcp.options",
      },
    ],
  },
  {
    id: "udp",
    label: "UDP",
    title: "UDP header",
    size: "8 bytes",
    about: "Ports, a length and a checksum. No handshake, no order, no retransmission.",
    source: "RFC 768",
    width: 32,
    fields: [
      {
        id: "sport",
        name: "Source port",
        bits: 16,
        text: "Where a reply should go. 0 when none is expected.",
        filter: "udp.srcport",
      },
      {
        id: "dport",
        name: "Destination port",
        bits: 16,
        text: "The service, such as 53 for DNS.",
        filter: "udp.dstport",
      },
      {
        id: "length",
        name: "Length",
        bits: 16,
        text: "Header and data in bytes, at least 8.",
        filter: "udp.length",
      },
      {
        id: "checksum",
        name: "Checksum",
        bits: 16,
        text: "Covers header, data and the IP addresses. 0 means not used, which IPv6 allows only for some tunnels.",
        filter: "udp.checksum",
      },
      {
        id: "data",
        name: "Data",
        length: "up to 65,507 bytes over IPv4",
        text: "One complete message. Anything that does not fit the MTU gets fragmented.",
      },
    ],
  },
  {
    id: "dns",
    label: "DNS",
    title: "DNS message",
    size: "12 byte header and four sections",
    about: "Queries and answers share one format. Over TCP a 2 byte length goes first.",
    source: "RFC 1035, RFC 4035",
    width: 16,
    fields: [
      {
        id: "id",
        name: "ID",
        bits: 16,
        text: "Random number that ties an answer to its question.",
        filter: "dns.id",
      },
      {
        id: "qr",
        name: "QR, query or response",
        short: "QR",
        bits: 1,
        text: "0 is a query, 1 a response.",
        filter: "dns.flags.response",
      },
      {
        id: "opcode",
        name: "Opcode",
        bits: 4,
        text: "0 is a normal query, 4 a notify, 5 a dynamic update.",
        filter: "dns.flags.opcode",
      },
      {
        id: "aa",
        name: "AA, authoritative answer",
        short: "AA",
        bits: 1,
        text: "The answer comes from a server that hosts the zone, not from a cache.",
        filter: "dns.flags.authoritative",
      },
      {
        id: "tc",
        name: "TC, truncated",
        short: "TC",
        bits: 1,
        text: "The answer did not fit in UDP. The client asks again over TCP.",
        check: "If names with large answers fail, TCP port 53 is probably blocked.",
        filter: "dns.flags.truncated",
      },
      {
        id: "rd",
        name: "RD, recursion desired",
        short: "RD",
        bits: 1,
        text: "The client wants the server to do the whole lookup.",
        filter: "dns.flags.recdesired",
      },
      {
        id: "ra",
        name: "RA, recursion available",
        short: "RA",
        bits: 1,
        text: "The server does whole lookups. A public server that sets this for strangers is an open resolver.",
        filter: "dns.flags.recavail",
      },
      {
        id: "z",
        name: "Z, reserved",
        short: "Z",
        bits: 1,
        text: "Must be 0.",
        filter: "dns.flags.z",
      },
      {
        id: "ad",
        name: "AD, authentic data",
        short: "AD",
        bits: 1,
        text: "The resolver checked the DNSSEC signatures. Trust it only if you trust the path to the resolver.",
        filter: "dns.flags.authenticated",
      },
      {
        id: "cd",
        name: "CD, checking disabled",
        short: "CD",
        bits: 1,
        text: "The client asks for the answer even if DNSSEC fails. dig +cd sets it.",
        filter: "dns.flags.checkdisable",
      },
      {
        id: "rcode",
        name: "Response code",
        short: "RCODE",
        bits: 4,
        text: "0 no error, 2 server failure, 3 no such name, 5 refused.",
        filter: "dns.flags.rcode",
      },
      {
        id: "qdcount",
        name: "Question count",
        bits: 16,
        text: "Always 1 in practice.",
        filter: "dns.count.queries",
      },
      {
        id: "ancount",
        name: "Answer count",
        bits: 16,
        text: "Records in the answer section.",
        check: "0 with response code 0 means the name exists without that record type.",
        filter: "dns.count.answers",
      },
      {
        id: "nscount",
        name: "Authority count",
        bits: 16,
        text: "Records in the authority section.",
        filter: "dns.count.auth_rr",
      },
      {
        id: "arcount",
        name: "Additional count",
        bits: 16,
        text: "Records in the additional section, EDNS included.",
        filter: "dns.count.add_rr",
      },
      {
        id: "question",
        name: "Question",
        length: "varies",
        text: "The name, the record type and the class.",
        filter: "dns.qry.name",
      },
      {
        id: "answer",
        name: "Answer",
        length: "varies",
        optional: true,
        text: "The records asked for, each with its TTL.",
        filter: "dns.resp.name",
      },
      {
        id: "authority",
        name: "Authority",
        length: "varies",
        optional: true,
        text: "Name servers for a referral, or the SOA record that says how long to remember a miss.",
      },
      {
        id: "additional",
        name: "Additional",
        length: "varies",
        optional: true,
        text: "Addresses of the name servers, and the EDNS record with the buffer size.",
      },
    ],
  },
  {
    id: "gre",
    label: "GRE",
    title: "GRE header",
    size: "4 to 16 bytes",
    about: "Wraps almost any protocol for a trip across an IP network. IP protocol 47.",
    source: "RFC 2784, RFC 2890",
    width: 32,
    fields: [
      {
        id: "c",
        name: "C, checksum present",
        short: "C",
        bits: 1,
        text: "The checksum field is there.",
        filter: "gre.flags.checksum",
      },
      { id: "r", name: "Reserved", short: "R", bits: 1, text: "Must be 0." },
      {
        id: "k",
        name: "K, key present",
        short: "K",
        bits: 1,
        text: "The key field is there.",
        filter: "gre.flags.key",
      },
      {
        id: "s",
        name: "S, sequence number present",
        short: "S",
        bits: 1,
        text: "The sequence number field is there.",
        filter: "gre.flags.sequence_number",
      },
      { id: "reserved0", name: "Reserved", bits: 9, text: "Must be 0." },
      {
        id: "version",
        name: "Version",
        short: "Ver",
        bits: 3,
        text: "0. PPTP uses version 1.",
        filter: "gre.flags.version",
      },
      {
        id: "protocol",
        name: "Protocol type",
        bits: 16,
        text: "The EtherType of what is inside: 0x0800 IPv4, 0x6558 a whole Ethernet frame.",
        filter: "gre.proto",
      },
      {
        id: "checksum",
        name: "Checksum",
        bits: 16,
        optional: true,
        text: "Covers the header and the payload.",
        filter: "gre.checksum",
      },
      { id: "reserved1", name: "Reserved", bits: 16, optional: true, text: "Must be 0." },
      {
        id: "key",
        name: "Key",
        bits: 32,
        optional: true,
        text: "Tells tunnels between the same two addresses apart. It protects nothing.",
        check: "Both ends must use the same key, or the tunnel stays up and passes no traffic.",
        filter: "gre.key",
      },
      {
        id: "sequence",
        name: "Sequence number",
        bits: 32,
        optional: true,
        text: "Lets the receiver drop packets that arrive out of order.",
        filter: "gre.sequence_number",
      },
    ],
  },
  {
    id: "vxlan",
    label: "VXLAN",
    title: "VXLAN header",
    size: "8 bytes",
    about:
      "Carries whole Ethernet frames inside UDP, port 4789. The outer headers add 50 bytes over IPv4, so raise the MTU between the endpoints.",
    source: "RFC 7348",
    width: 32,
    fields: [
      {
        id: "flags",
        name: "Flags",
        bits: 8,
        text: "0x08, which says the network identifier is valid.",
        filter: "vxlan.flags",
      },
      { id: "reserved", name: "Reserved", bits: 24, text: "Must be 0." },
      {
        id: "vni",
        name: "VXLAN network identifier",
        short: "VNI",
        bits: 24,
        text: "The segment, about 16 million of them instead of 4,094 VLANs.",
        filter: "vxlan.vni",
      },
      { id: "reserved2", name: "Reserved", bits: 8, text: "Must be 0." },
      {
        id: "frame",
        name: "Ethernet frame",
        length: "the original frame, without its check sequence",
        text: "Starts with the inner destination MAC address.",
      },
    ],
  },
]

export const headerById = (id: HeaderId): HeaderSpec => HEADERS.find((header) => header.id === id)!

export interface PlacedField {
  field: HeaderField
  // first bit from the start of the header; unknown once a varying field came before
  start: number | null
}

export function placeFields(header: HeaderSpec): PlacedField[] {
  let start: number | null = 0
  return header.fields.map((field) => {
    const placed = { field, start }
    start = start === null || field.bits === undefined ? null : start + field.bits
    return placed
  })
}

// "byte 8", "byte 6, bit 3"
export function positionText(start: number | null): string {
  if (start === null) return "varies"
  const byte = Math.floor(start / 8)
  return start % 8 === 0 ? `byte ${byte}` : `byte ${byte}, bit ${start % 8}`
}

export function sizeText(field: HeaderField): string {
  const { bits, length } = field
  if (bits === undefined) return length ?? "varies"
  if (bits < 8 || bits % 8 !== 0) return `${bits} ${bits === 1 ? "bit" : "bits"}`
  return `${bits / 8} ${bits === 8 ? "byte" : "bytes"}`
}

export interface DiagramCell {
  field: HeaderField
  // columns it takes in its row
  span: number
  // the field began in the row before
  continued: boolean
}

export interface DiagramRow {
  // offset of the row's first byte, null after a field of varying length
  byte: number | null
  // whole rows the single cell stands for, so an ipv6 address reads as four
  rows: number
  cells: DiagramCell[]
}

// cuts the fields into rows of 32 or 16 bits; a field that fills whole rows stays one block
export function layOut(header: HeaderSpec, width: 16 | 32): DiagramRow[] {
  const rows: DiagramRow[] = []
  let byte: number | null = 0
  let open: DiagramRow | null = null
  let used = 0

  const close = () => {
    open = null
    used = 0
    if (byte !== null) byte += width / 8
  }
  const row = (): DiagramRow => {
    if (open) return open
    open = { byte, rows: 1, cells: [] }
    rows.push(open)
    return open
  }

  for (const field of header.fields) {
    if (field.bits === undefined) {
      row().cells.push({ field, span: width - used, continued: false })
      close()
      byte = null
      continue
    }
    let left = field.bits
    while (left > 0) {
      const continued = left < field.bits
      if (used === 0 && left >= width) {
        const whole = Math.floor(left / width)
        rows.push({ byte, rows: whole, cells: [{ field, span: width, continued }] })
        left -= whole * width
        if (byte !== null) byte += (whole * width) / 8
        continue
      }
      const span = Math.min(left, width - used)
      row().cells.push({ field, span, continued })
      used += span
      left -= span
      if (used === width) close()
    }
  }
  return rows
}
