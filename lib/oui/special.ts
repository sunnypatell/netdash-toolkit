import { compressIPv6 } from "@/lib/network-utils"

export type UseKind = "virtual" | "protocol" | "group" | "placeholder"

export interface KnownUse {
  prefix: string
  kind: UseKind
  // completes "00:0c:29:12:34:56 is ..."
  what: string
  detail?: string
}

interface Entry {
  prefix: string
  kind: UseKind
  what: string | ((hex: string) => string)
  detail?: string | ((hex: string) => string | undefined)
}

const byte = (hex: string, index: number) =>
  Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
const ipv4At = (hex: string, index: number) =>
  [0, 1, 2, 3].map((offset) => byte(hex, index + offset)).join(".")

const IPV4_GROUPS: Record<string, string> = {
  "224.0.0.1": "all hosts",
  "224.0.0.2": "all routers",
  "224.0.0.5": "OSPF",
  "224.0.0.6": "OSPF designated routers",
  "224.0.0.9": "RIP",
  "224.0.0.10": "EIGRP",
  "224.0.0.13": "PIM",
  "224.0.0.18": "VRRP",
  "224.0.0.22": "IGMP",
  "224.0.0.102": "HSRP version 2 and GLBP",
  "224.0.0.251": "mDNS",
  "224.0.0.252": "LLMNR",
  "224.0.1.1": "NTP",
  "224.0.1.129": "PTP",
}

const IPV6_GROUPS: Record<string, string> = {
  "ff02::1": "all nodes",
  "ff02::2": "all routers",
  "ff02::5": "OSPFv3",
  "ff02::6": "OSPFv3 designated routers",
  "ff02::9": "RIPng",
  "ff02::a": "EIGRP",
  "ff02::d": "PIM",
  "ff02::12": "VRRP",
  "ff02::16": "MLD",
  "ff02::fb": "mDNS",
  "ff02::1:2": "DHCPv6 servers and relays",
  "ff02::1:3": "LLMNR",
}

const named = (address: string, names: Record<string, string>) =>
  names[address] ? `${address} (${names[address]})` : address

function ipv4Group(hex: string): string {
  if (hex === "01005E7FFFFA") return "IPv4 multicast for 239.255.255.250 (SSDP)"
  if (byte(hex, 3) > 0x7f) return "a multicast address in the IANA range"
  return `IPv4 multicast for ${named(`224.${byte(hex, 3)}.${byte(hex, 4)}.${byte(hex, 5)}`, IPV4_GROUPS)}`
}

function ipv6Group(hex: string): string {
  const address = compressIPv6(`ff02:0:0:0:0:0:${hex.slice(4, 8)}:${hex.slice(8)}`)
  if (hex.startsWith("3333FF")) {
    const solicited = `ff02::1:ff${hex.slice(6, 8)}:${hex.slice(8)}`.toLowerCase()
    return `IPv6 neighbour discovery for ${solicited}`
  }
  return `IPv6 multicast for ${named(address, IPV6_GROUPS)}`
}

const vm = (prefix: string, what: string, detail?: Entry["detail"]): Entry => ({
  prefix,
  kind: "virtual",
  what,
  detail,
})
const protocol = (prefix: string, what: Entry["what"], detail?: string): Entry => ({
  prefix,
  kind: "protocol",
  what,
  detail,
})
const group = (prefix: string, what: Entry["what"], detail?: string): Entry => ({
  prefix,
  kind: "group",
  what,
  detail,
})

const FLOATS =
  "It moves between routers, so the same address on two devices or in front of several IP addresses is normal."

const ENTRIES: readonly Entry[] = [
  vm("005056", "a VMware virtual machine", "This range is handed out by vCenter or set by hand."),
  vm("000C29", "a VMware virtual machine", "This range is made up by the host itself."),
  vm("000569", "a VMware virtual machine", "An old VMware range."),
  vm("001C14", "a VMware virtual machine"),
  vm(
    "00155D",
    "a Hyper-V virtual machine",
    "Windows also uses this range for WSL and its sandbox."
  ),
  vm("001DD8", "a Hyper-V virtual machine", "This range is the System Center address pool."),
  vm("0003FF", "a Microsoft Virtual PC machine"),
  vm("080027", "a VirtualBox virtual machine"),
  vm("0A0027", "a VirtualBox host-only adapter"),
  vm("525400", "a QEMU or KVM virtual machine", "The default range for libvirt."),
  vm(
    "FE5400",
    "the host side of a KVM virtual machine",
    "libvirt gives the host's tap interface the guest's address with FE in front."
  ),
  vm("00163E", "a Xen virtual machine or an LXC container"),
  vm("001C42", "a Parallels virtual machine"),
  vm("BC2411", "a Proxmox virtual machine or container"),
  vm("506B8D", "a Nutanix AHV virtual machine"),
  vm("589CFC", "a bhyve virtual machine on FreeBSD"),
  vm("0021F6", "an Oracle VM virtual machine"),
  vm("0242", "a Docker container", (hex) =>
    hex.length === 12
      ? `Docker usually spells the container's IPv4 address in the last four octets, here ${ipv4At(hex, 2)}.`
      : undefined
  ),
  vm("0A58", "a Kubernetes pod", (hex) =>
    hex.length === 12
      ? `The CNI plugins spell the pod's IPv4 address in the last four octets, here ${ipv4At(hex, 2)}.`
      : undefined
  ),
  vm("4201", "a Google Cloud virtual machine", (hex) =>
    hex.length === 12
      ? `The last four octets are its internal IPv4 address, ${ipv4At(hex, 2)}.`
      : undefined
  ),
  vm("02004C4F4F50", "the Windows loopback adapter"),

  protocol("00005E0001", (hex) => `a VRRP virtual router${numbered(hex, 5, ", ID ")}`, FLOATS),
  protocol(
    "00005E0002",
    (hex) => `a VRRP virtual router for IPv6${numbered(hex, 5, ", ID ")}`,
    FLOATS
  ),
  protocol(
    "00005E0053",
    "a documentation address",
    "RFC 9542 sets this range aside for examples, so it should not be on a real network."
  ),
  protocol("00000C07AC", (hex) => `an HSRP virtual router${numbered(hex, 5, ", group ")}`, FLOATS),
  protocol("00000C9FF", (hex) => `an HSRP version 2 virtual router${hsrpGroup(hex)}`, FLOATS),
  protocol("000573A00", (hex) => `an HSRP virtual router for IPv6${hsrpGroup(hex)}`, FLOATS),
  protocol(
    "0007B4",
    (hex) =>
      hex.length === 12
        ? `a GLBP virtual router, group ${((byte(hex, 3) & 3) << 8) | byte(hex, 4)}, forwarder ${byte(hex, 5)}`
        : "a GLBP virtual router",
    FLOATS
  ),
  protocol(
    "00090F09",
    (hex) => `a FortiGate cluster address${numbered(hex, 4, ", group ")}`,
    FLOATS
  ),
  protocol("001B1700", (hex) => `a Palo Alto firewall pair${numbered(hex, 4, ", group ")}`, FLOATS),
  protocol("02BF", (hex) => `a Windows load-balancing cluster${clusterIp(hex)}`, FLOATS),
  protocol("03BF", (hex) => `a Windows load-balancing cluster${clusterIp(hex)}`, FLOATS),

  group(
    "01005E",
    ipv4Group,
    "32 IPv4 groups share each of these addresses, so the group could be another with the same last 23 bits."
  ),
  group("3333", ipv6Group),
  group("0180C2000000", "spanning tree"),
  group("0180C2000001", "Ethernet pause frames"),
  group("0180C2000002", "LACP and other slow protocols"),
  group("0180C2000003", "802.1X authentication"),
  group("0180C2000008", "spanning tree between provider bridges"),
  group("0180C200000E", "LLDP"),
  group("0180C2", "a group address reserved for bridges by IEEE 802.1"),
  group("01000CCCCCCC", "Cisco discovery and trunking (CDP, VTP, DTP, UDLD)"),
  group("01000CCCCCCD", "Cisco per-VLAN spanning tree"),
  group("011B19000000", "PTP clock synchronisation"),
  group("010ECF", "PROFINET"),
  group("010CCD01", "IEC 61850 GOOSE messages"),
  group("010CCD04", "IEC 61850 sampled values"),

  {
    prefix: "FFFFFFFFFFFF",
    kind: "group",
    what: "the broadcast address",
    detail: "Every device on the segment receives it.",
  },
  {
    prefix: "000000000000",
    kind: "placeholder",
    what: "an empty address",
    detail:
      "Tables show it when nobody answered, and loopback interfaces have it. It is not a Xerox device, whatever the prefix says.",
  },
  {
    prefix: "020000000000",
    kind: "placeholder",
    what: "a stand-in for the real address",
    detail: "Android and iOS give it to apps instead of the address of the phone.",
  },
]

function numbered(hex: string, index: number, label: string): string {
  return hex.length >= index * 2 + 2 ? `${label}${byte(hex, index)}` : ""
}

function hsrpGroup(hex: string): string {
  return hex.length === 12 ? `, group ${Number.parseInt(hex.slice(9), 16)}` : ""
}

function clusterIp(hex: string): string {
  return hex.length === 12 ? ` for ${ipv4At(hex, 2)}` : ""
}

const LONGEST_FIRST = [...ENTRIES].sort((a, b) => b.prefix.length - a.prefix.length)

// addresses that mean something whoever the block is registered to
export function knownUse(hex: string): KnownUse | null {
  const entry = LONGEST_FIRST.find(({ prefix }) => hex.startsWith(prefix))
  if (!entry) return null
  const { prefix, kind, what, detail } = entry
  return {
    prefix,
    kind,
    what: typeof what === "string" ? what : what(hex),
    detail: typeof detail === "function" ? detail(hex) : detail,
  }
}

// "docker" and "hsrp" are not vendors, but people look for their prefixes the same way
export function searchUses(query: string): KnownUse[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2)
  if (words.length === 0) return []
  return ENTRIES.flatMap(({ prefix }) => {
    const use = knownUse(prefix)
    if (!use) return []
    const text = `${use.what} ${use.detail ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word)) ? [use] : []
  })
}
