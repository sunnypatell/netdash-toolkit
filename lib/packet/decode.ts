import * as apps from "./apps"
import { detectFirstLayer } from "./detect"
import { dhcp, dhcpv6 } from "./dhcp"
import { dns, dnsTcp } from "./dns"
import { listText, plural } from "./format"
import * as link from "./link"
import * as network from "./network"
import { CutShort, flowText, Packet, Scope } from "./scope"
import { snmp } from "./snmp"
import { tls } from "./tls"
import * as transport from "./transport"
import type { DecodedPacket, Field, FirstLayer, LayerKind, Next } from "./types"

type Decoder = (s: Scope, layer: Field) => Next | void

const DECODERS: Record<LayerKind, [label: string, read: Decoder]> = {
  ethernet: ["Ethernet", link.ethernet],
  sll: ["Linux cooked capture", link.sll],
  sll2: ["Linux cooked capture v2", link.sll2],
  loopback: ["BSD loopback", link.loopback],
  ppp: ["PPP", link.ppp],
  ip: ["IP", network.ip],
  unknown: ["Bytes", apps.data],
  vlan: ["VLAN tag", link.vlan],
  llc: ["LLC", link.llc],
  arp: ["ARP", link.arp],
  mpls: ["MPLS", link.mpls],
  pppoe: ["PPPoE", link.pppoe],
  eapol: ["802.1X", link.eapol],
  stp: ["Spanning tree", link.stp],
  lldp: ["LLDP", link.lldp],
  cdp: ["CDP", link.cdp],
  lacp: ["LACP", link.lacp],
  ipv4: ["IPv4", network.ipv4],
  ipv6: ["IPv6", network.ipv6],
  "hop-by-hop": ["IPv6 hop-by-hop options", network.v6Options],
  "destination-options": ["IPv6 destination options", network.v6Options],
  routing: ["IPv6 routing", network.routing],
  fragment: ["IPv6 fragment", network.fragment],
  ah: ["IPsec AH", network.ah],
  esp: ["IPsec ESP", network.esp],
  icmp: ["ICMP", network.icmp],
  "icmp-extension": ["ICMP extension", network.icmpExtension],
  icmpv6: ["ICMPv6", network.icmpv6],
  igmp: ["IGMP", network.igmp],
  gre: ["GRE", network.gre],
  ospf: ["OSPF", network.ospf],
  vrrp: ["VRRP", network.vrrp],
  tcp: ["TCP", transport.tcp],
  udp: ["UDP", transport.udp],
  vxlan: ["VXLAN", transport.vxlan],
  geneve: ["Geneve", transport.geneve],
  dns: ["DNS", dns],
  "dns-tcp": ["DNS over TCP", dnsTcp],
  dhcp: ["DHCP", dhcp],
  dhcpv6: ["DHCPv6", dhcpv6],
  tls: ["TLS", tls],
  ntp: ["NTP", apps.ntp],
  snmp: ["SNMP", snmp],
  stun: ["STUN", apps.stun],
  quic: ["QUIC", apps.quic],
  ike: ["IKE", apps.ike],
  "nat-t": ["IPsec NAT traversal", apps.natT],
  wireguard: ["WireGuard", apps.wireguard],
  syslog: ["Syslog", apps.syslog],
  bgp: ["BGP", apps.bgp],
  hsrp: ["HSRP", apps.hsrp],
  bfd: ["BFD", apps.bfd],
  http: ["HTTP", apps.http],
  ssh: ["SSH", apps.ssh],
  data: ["Data", apps.data],
  trailer: ["Padding", apps.trailer],
}

// enough for any real stack; a crafted packet can nest tunnels far deeper
const MAX_LAYERS = 40
const FILLER: LayerKind[] = ["data", "trailer"]

export function decodePacket(
  bytes: Uint8Array,
  firstLayer: FirstLayer | "auto" = "auto",
  lost = 0
): DecodedPacket {
  const first = firstLayer === "auto" ? detectFirstLayer(bytes) : firstLayer
  const packet = new Packet(bytes, first, lost)
  if (bytes.length > 0) walk(packet, first)
  packet.layers.forEach((layer, i) => number(layer, String(i)))

  if (packet.goodChecksums.length > 0) {
    const names = [...new Set(packet.goodChecksums)]
    packet.report("ok", `Checksums are correct: ${listText(names)}.`)
  }
  const what = packet.what || (packet.protocol ? `Frame carrying ${packet.protocol}` : "")
  return {
    bytes,
    firstLayer: first,
    layers: packet.layers,
    findings: packet.findings,
    source: packet.flow ? flowText(packet.flow.source) : "",
    destination: packet.flow ? flowText(packet.flow.destination) : "",
    protocol: packet.protocol || "Unknown",
    info: packet.sentence ?? `${what.replace(/,$/, "")}${packet.detail}`,
    verdict: verdict(packet, what),
    entities: [...packet.names],
  }
}

function walk(packet: Packet, first: LayerKind) {
  const rests: Array<{ kind: LayerKind; start: number; end: number }> = []
  let at = 0
  let end = packet.bytes.length
  let next: Next | void = { to: first }
  while (next) {
    const stop = Math.max(at, Math.min(next.end ?? end, end))
    if (stop < end) rests.push({ kind: next.rest ?? "trailer", start: stop, end })
    end = stop
    if (FILLER.includes(next.to) && at === end) break
    if (packet.layers.length >= MAX_LAYERS) {
      packet.report("broken", `Stopped after ${MAX_LAYERS} headers inside each other.`)
      break
    }
    const kind = next.to
    const step = readLayer(packet, kind, at, end)
    at = step.at
    next = step.next
    if (!next && !step.stopped && at < end && !FILLER.includes(kind)) next = { to: "data" }
  }
  packet.quoting = false
  for (const rest of rests.reverse()) readLayer(packet, rest.kind, rest.start, rest.end)
}

function readLayer(packet: Packet, kind: LayerKind, start: number, end: number) {
  const [label, read] = DECODERS[kind]
  // "ip" only picks a version, so it leaves no layer of its own
  const isPick = kind === "ip"
  const layer: Field = { id: "", label, value: "", start, end, open: true, children: [] }
  const scope = new Scope(packet, layer.children!, start, end)
  if (!isPick) packet.layers.push(layer)
  try {
    const next = read(scope, layer)
    layer.end = scope.pos
    return { at: scope.pos, next, stopped: false }
  } catch (error) {
    if (!(error instanceof CutShort)) throw error
    layer.end = Math.max(...layer.children!.map((field) => field.end), start)
    explain(packet, layer, error)
    return { at: layer.end, next: undefined, stopped: true }
  }
}

function explain(packet: Packet, layer: Field, error: CutShort) {
  if (packet.quoting) {
    layer.note = "Routers quote only the start of a packet, so the rest is not here."
    return
  }
  if (error.missing > 0 && (packet.continued || !packet.bounded)) {
    packet.cut = layer.label
    if (packet.continued) return
    packet.report("info", `The bytes stop inside the ${layer.label} header: ${error.reason}.`, {
      evidence: `${plural(packet.bytes.length, "byte")} in all`,
    })
    return
  }
  layer.bad = true
  packet.report("broken", `${layer.label}: the lengths do not add up. ${error.reason}.`)
}

function number(field: Field, id: string) {
  field.id = id
  field.children?.forEach((child, i) => number(child, `${id}.${i}`))
}

function verdict(packet: Packet, what: string): string {
  const { flow, quote, tunnels, vlans } = packet
  if (packet.bytes.length === 0) return "There are no bytes to decode."
  if (packet.firstLayer === "unknown") {
    const size = packet.bytes.length
    return `${plural(size, "byte")} that ${size === 1 ? "does" : "do"} not start like a frame or an IP packet.`
  }
  let text = packet.sentence
  if (text === null) {
    const ends = flow ? ` from ${flowText(flow.source)} to ${flowText(flow.destination)}` : ""
    const about = quote
      ? `, about a packet from ${flowText(quote.source)} to ${flowText(quote.destination)}`
      : ""
    text = `${what || "Bytes"}${ends}${packet.detail}${about}`
  }
  // both were collected from the outside in, and the sentence goes from the inside out
  if (vlans.length > 0) text += `, on VLAN ${vlans.toReversed().join(" inside VLAN ")}`
  if (tunnels.length > 0) text += `, inside ${tunnels.toReversed().join(", inside ")}`
  const cut = packet.cut
    ? packet.continued
      ? ` The rest is in ${packet.continued === "fragment" ? "later fragments" : "the next segment"}.`
      : ` The bytes stop inside the ${packet.cut} header.`
    : ""
  return `${text.replace(/\.$/, "")}.${cut}`
}

// the smallest fields covering a byte, first to last; bits that share a byte all count
export function fieldsAt(layers: readonly Field[], byte: number): Field[] {
  return layers.flatMap((field) => {
    if (byte < field.start || byte >= field.end) return []
    const inside = field.children ? fieldsAt(field.children, byte) : []
    if (inside.length === 0) return [field]
    // a row of flags reads best as a whole first, then bit by bit
    const isFlags = field.id.includes(".") && inside.length > 1 && inside.every((item) => item.bits)
    return isFlags ? [field, ...inside] : inside
  })
}

export function findField(layers: readonly Field[], id: string): Field | null {
  let list: readonly Field[] = layers
  let found: Field | null = null
  for (const part of id.split(".")) {
    found = list[Number(part)] ?? null
    if (!found) return null
    list = found.children ?? []
  }
  return found
}

// wireshark's picture of a few bits: "...1 0000 0000 0010"
export function bitPicture(bytes: Uint8Array, field: Field): string | null {
  if (!field.bits) return null
  const { from, width } = field.bits
  const bits = Array.from(bytes.subarray(field.start, field.end), (byte) =>
    byte.toString(2).padStart(8, "0")
  ).join("")
  const shown = Array.from(bits, (bit, i) => (i >= from && i < from + width ? bit : ".")).join("")
  return shown.match(/.{4}/g)!.join(" ")
}
