import { lookupLocal, macFlags } from "@/lib/oui-vendors"
import { hexBytes, ipv4Text } from "./format"

const GROUPS: Record<string, string> = {
  ffffffffffff: "Broadcast",
  "0180c2000000": "Spanning tree bridges",
  "0180c2000002": "Slow protocols (LACP)",
  "0180c2000003": "802.1X authenticators",
  "0180c200000e": "LLDP neighbours",
  "01000ccccccc": "Cisco CDP, VTP and UDLD",
  "01000ccccccd": "Cisco per-VLAN spanning tree",
}

export function macNote(bytes: Uint8Array): string | undefined {
  const text = hexBytes(bytes)
  if (GROUPS[text]) return GROUPS[text]
  if (text.startsWith("01005e")) {
    return `IPv4 multicast, group ending ${ipv4Text(bytes.subarray(3)).replace(/^\d+/, (n) => `${+n & 127}`)}`
  }
  if (text.startsWith("3333")) return "IPv6 multicast"
  // vrrp and hsrp share one virtual mac per group
  if (text.startsWith("00005e0001")) return `VRRP virtual router ${bytes[5]}`
  if (text.startsWith("00005e0002")) return `VRRP virtual router ${bytes[5]} for IPv6`
  if (text.startsWith("00000c07ac")) return `HSRP virtual router ${bytes[5]}`
  if (text === "000000000000") return "All zero"
  const vendor = lookupLocal(text.slice(0, 6))
  if (vendor) return vendor
  const flags = macFlags(text.slice(0, 6))
  if (flags.multicast) return "Multicast"
  return flags.locallyAdministered ? "Locally assigned: random, or a virtual machine" : undefined
}
