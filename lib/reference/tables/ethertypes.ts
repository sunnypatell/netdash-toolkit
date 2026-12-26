import { cite, headerLink, type ReferenceEntry } from "../entry"

type Row = readonly [value: number, name: string, text: string, source?: string]

const IN_USE: readonly Row[] = [
  [0x0800, "IPv4", "Internet Protocol version 4.", "RFC 894"],
  [0x0806, "ARP", "Finds the MAC address behind an IPv4 address.", "RFC 826"],
  [0x0842, "Wake-on-LAN", "Magic packet that turns a computer on. Not in the IANA list."],
  [0x22f3, "TRILL", "Routing between switches.", "RFC 6325"],
  [
    0x6558,
    "Transparent Ethernet bridging",
    "Ethernet frames inside GRE, NVGRE or Geneve.",
    "RFC 1701",
  ],
  [
    0x8035,
    "RARP",
    "Asked for an address before BOOTP. VMware sends it after a virtual machine moves, so switches learn the new port.",
    "RFC 903",
  ],
  [0x8100, "802.1Q VLAN tag", "Four extra bytes with the VLAN ID and priority."],
  [0x86dd, "IPv6", "Internet Protocol version 6.", "RFC 2464"],
  [0x8808, "Ethernet flow control", "Pause frames, and priority flow control for storage."],
  [0x8809, "Slow protocols", "LACP link aggregation and link OAM."],
  [0x8847, "MPLS", "Labelled packets.", "RFC 5332"],
  [0x8848, "MPLS, upstream label", "Labelled multicast.", "RFC 5332"],
  [0x8863, "PPPoE discovery", "Finds the provider's access concentrator.", "RFC 2516"],
  [
    0x8864,
    "PPPoE session",
    "The dial-in session itself. It takes 8 bytes, which is why the MTU is 1492.",
    "RFC 2516",
  ],
  [0x888e, "802.1X", "Port authentication, EAP over LAN. The WPA2 and WPA3 handshakes use it too."],
  [0x8892, "PROFINET", "Real-time traffic between industrial controllers. Not in the IANA list."],
  [0x88a4, "EtherCAT", "Real-time control of drives and sensors. Not in the IANA list."],
  [0x88a8, "802.1ad service tag", "The outer tag when a provider carries customer VLANs (QinQ)."],
  [0x88b5, "Local experimental 1", "Free for tests on your own network."],
  [0x88b6, "Local experimental 2", "Free for tests on your own network."],
  [0x88b8, "GOOSE", "Trip signals in electrical substations, IEC 61850. Not in the IANA list."],
  [0x88c7, "802.11 pre-authentication", "Wi-Fi clients sign in to the next access point early."],
  [0x88cc, "LLDP", "Devices announce their name and port to neighbours."],
  [0x88e5, "MACsec", "Encrypted Ethernet, 802.1AE."],
  [0x88e7, "Provider backbone bridging", "MAC in MAC, 802.1ah."],
  [0x88f5, "MVRP", "Switches register VLANs with each other."],
  [0x88f7, "PTP", "Precision Time Protocol without IP, IEEE 1588."],
  [
    0x8902,
    "Connectivity fault management",
    "Ethernet OAM, 802.1ag and Y.1731. Not in the IANA list.",
  ],
  [0x8906, "FCoE", "Fibre Channel storage over Ethernet. Not in the IANA list."],
  [0x8914, "FIP", "Logs in to an FCoE network. Not in the IANA list."],
  [
    0x8915,
    "RoCE",
    "Remote memory access, version 1. Version 2 uses UDP 4791. Not in the IANA list.",
  ],
  [0x893f, "802.1BR", "Port extender tag. Not in the IANA list."],
  [0x894f, "NSH", "Service chaining.", "RFC 8300"],
  [0x9000, "Loopback", "Test frames. Cisco switches send one every 10 seconds to find loops."],
  [0x9100, "QinQ, before 802.1ad", "Outer VLAN tag on older equipment. Not in the IANA list."],
]

const SELDOM: readonly Row[] = [
  [0x0600, "Xerox NS IDP", "Xerox network systems."],
  [
    0x6002,
    "DEC MOP remote console",
    "Old DEC management. Cisco routers used to send it by default.",
  ],
  [0x6003, "DECnet Phase IV", "Old DEC routing."],
  [0x6004, "DEC LAT", "Old DEC terminal servers."],
  [0x809b, "AppleTalk", "Apple networking before IP."],
  [0x80f3, "AppleTalk ARP", "Address resolution for AppleTalk."],
  [0x8137, "IPX", "Novell NetWare."],
  [0x880b, "PPP", "Point-to-Point Protocol.", "RFC 9542"],
]

const text = (value: number) => `0x${value.toString(16).padStart(4, "0")}`

const HEADERS: Readonly<Record<number, readonly [string, string]>> = {
  0x0800: ["ipv4", "IPv4 header, field by field"],
  0x0806: ["arp", "ARP message, field by field"],
  0x8100: ["vlan", "802.1Q tag, field by field"],
  0x86dd: ["ipv6", "IPv6 header, field by field"],
}

const read = (rows: readonly Row[], rare: boolean): ReferenceEntry[] =>
  rows.map(([value, name, about, source]) => {
    const header = HEADERS[value] ?? ["ethernet", "Ethernet frame, field by field"]
    return {
      table: "ethertypes",
      key: text(value),
      name,
      text: about,
      ...(source && { source: cite(source) }),
      // "0800" and the decimal some switches print
      aliases: [text(value).slice(2), String(value)],
      ...(rare && { rare }),
      tool: headerLink(header[0], header[1]),
    }
  })

export const entries: readonly ReferenceEntry[] = [
  ...read(IN_USE, false),
  ...read(SELDOM, true),
].sort((a, b) => a.key.localeCompare(b.key))
