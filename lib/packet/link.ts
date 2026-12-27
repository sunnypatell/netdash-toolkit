import { hex, hexBytes, macText, preview, secondsText, sizeText, textOf } from "./format"
import { ETHERTYPES, etherTypeText } from "./names"
import { addressPart, type Scope } from "./scope"
import type { Field, LayerKind, Next } from "./types"

// the type field shared by ethernet, vlan tags and snap: what comes next, by number
export function readEtherType(s: Scope, label = "Type"): Next | undefined {
  const type = s.u16(label, etherTypeText)
  const known = ETHERTYPES[type]
  if (!s.packet.what) s.packet.protocol = known?.name ?? hex(type)
  return known?.to ? { to: known.to } : undefined
}

export function ethernet(s: Scope, layer: Field): Next | void {
  const destination = s.mac("Destination")
  const source = s.mac("Source")
  layer.value = `${source} to ${destination}`
  s.packet.setAddresses(source, destination, true)
  // below 1536 the field is a length and an llc header follows (802.3)
  const size = s.peek16()
  if (size >= 0 && size < 0x600) {
    s.u16("Length", sizeText)
    return { to: "llc", end: s.pos + size }
  }
  return readEtherType(s)
}

export function vlan(s: Scope, layer: Field): Next | void {
  s.bits("Priority", 0, 3)
  s.bits("Drop eligible", 3, 1, (on) => (on ? "yes" : "no"))
  const id = s.bits("VLAN ID", 4, 12)
  s.skip(2)
  layer.value = `VLAN ${id}`
  if (!s.packet.quoting) s.packet.vlans.push(id)
  const size = s.peek16()
  if (size >= 0 && size < 0x600) {
    s.u16("Length", sizeText)
    return { to: "llc", end: s.pos + size }
  }
  return readEtherType(s)
}

const SAPS: Record<number, string> = {
  0x00: "null",
  0x42: "spanning tree",
  0xaa: "SNAP",
  0xe0: "IPX",
  0xf0: "NetBIOS",
  0xfe: "ISO (IS-IS)",
}

const SNAP_CISCO: Record<number, [string, LayerKind | undefined]> = {
  0x010b: ["per-VLAN spanning tree", "stp"],
  0x0111: ["UDLD", undefined],
  0x2000: ["CDP", "cdp"],
  0x2003: ["VTP", undefined],
  0x2004: ["DTP", undefined],
}

export function llc(s: Scope, layer: Field): Next | void {
  const sap = (value: number) => `${hex(value, 2)}${SAPS[value] ? ` (${SAPS[value]})` : ""}`
  const to = s.u8("Destination service", sap)
  s.u8("Source service", sap)
  const control = s.u8("Control", (v) => (v === 3 ? "0x03 (unnumbered)" : hex(v, 2)))
  layer.value = SAPS[to] ?? hex(to, 2)
  s.packet.protocol = SAPS[to] ?? "LLC"
  if (to === 0x42) return { to: "stp" }
  if (to !== 0xaa || control !== 3) return
  const vendor = hexBytes(s.raw("Organisation", 3, (b) => macText(b)))
  if (vendor === "00000c") {
    const [name, next] = SNAP_CISCO[s.peek16()] ?? ["unknown", undefined]
    s.u16("Protocol", (v) => `${hex(v)} (${name})`)
    s.packet.protocol = name
    layer.value = `Cisco ${name}`
    return next && { to: next }
  }
  if (vendor === "000000") return readEtherType(s, "Protocol")
  s.u16("Protocol", (v) => hex(v))
}

const SLL_TYPES = ["to this host", "broadcast", "multicast", "to another host", "sent by this host"]
const sllType = (v: number) => `${v} (${SLL_TYPES[v] ?? "unknown"})`
const hardware = (v: number) =>
  `${v}${v === 1 ? " (Ethernet)" : v === 772 ? " (loopback)" : v === 65534 ? " (none)" : ""}`

function cookedAddress(s: Scope, size: number) {
  s.raw("Address", 8, (b) => {
    const used = b.subarray(0, Math.min(size, 8))
    return size === 0 ? "none" : macText(used)
  })
}

function cookedNext(s: Scope, protocol: number): Next | undefined {
  const known = ETHERTYPES[protocol]
  s.packet.protocol = known?.name ?? hex(protocol)
  // 1 and 4 are linux's own numbers for raw 802.3 and 802.2 frames
  if (protocol === 4) return { to: "llc" }
  return known?.to ? { to: known.to } : undefined
}

export function sll(s: Scope, layer: Field): Next | void {
  const type = s.u16("Packet type", sllType)
  s.u16("Hardware type", hardware)
  const size = s.u16("Address length")
  cookedAddress(s, size)
  const protocol = s.u16("Protocol", etherTypeText)
  layer.value = SLL_TYPES[type] ?? `type ${type}`
  return cookedNext(s, protocol)
}

export function sll2(s: Scope, layer: Field): Next | void {
  const protocol = s.u16("Protocol", etherTypeText)
  s.u16("Reserved", (v) => hex(v))
  const device = s.u32("Interface index")
  s.u16("Hardware type", hardware)
  const type = s.u8("Packet type", sllType)
  const size = s.u8("Address length")
  cookedAddress(s, size)
  layer.value = `${SLL_TYPES[type] ?? `type ${type}`}, interface ${device}`
  return cookedNext(s, protocol)
}

// bsd numbers for ipv6 differ by system, all three are in use
const FAMILIES: Record<number, [string, LayerKind]> = {
  2: ["IPv4", "ipv4"],
  24: ["IPv6", "ipv6"],
  28: ["IPv6", "ipv6"],
  30: ["IPv6", "ipv6"],
}

export function loopback(s: Scope, layer: Field): Next | void {
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => s.peek(i))
  const family = a === 0 && b === 0 ? (c << 8) | d : (b << 8) | a
  const known = FAMILIES[family]
  s.u32("Address family", () => `${family}${known ? ` (${known[0]})` : ""}`)
  layer.value = known?.[0] ?? `family ${family}`
  return known && { to: known[1] }
}

const PPP_PROTOCOLS: Record<number, [string, LayerKind | undefined]> = {
  0x0021: ["IPv4", "ipv4"],
  0x0057: ["IPv6", "ipv6"],
  0x0281: ["MPLS", "mpls"],
  0x8021: ["IPCP", undefined],
  0x8057: ["IPv6CP", undefined],
  0x80fd: ["CCP", undefined],
  0xc021: ["LCP", undefined],
  0xc023: ["PAP", undefined],
  0xc025: ["LQR", undefined],
  0xc223: ["CHAP", undefined],
}
const PPP_CODES = [
  "",
  "Configure-Request",
  "Configure-Ack",
  "Configure-Nak",
  "Configure-Reject",
  "Terminate-Request",
  "Terminate-Ack",
  "Code-Reject",
  "Protocol-Reject",
  "Echo-Request",
  "Echo-Reply",
  "Discard-Request",
]
const PAP_CODES = ["", "Authenticate-Request", "Authenticate-Ack", "Authenticate-Nak"]
const CHAP_CODES = ["", "Challenge", "Response", "Success", "Failure"]
const LCP_OPTIONS: Record<number, string> = {
  1: "Maximum receive unit",
  2: "Async control map",
  3: "Authentication protocol",
  4: "Quality protocol",
  5: "Magic number",
  7: "Protocol field compression",
  8: "Address field compression",
}
const IPCP_OPTIONS: Record<number, string> = {
  2: "IP compression",
  3: "IP address",
  129: "Primary DNS",
  130: "Primary WINS",
  131: "Secondary DNS",
  132: "Secondary WINS",
}

export function ppp(s: Scope, layer: Field): Next | void {
  if (s.peek16() === 0xff03) s.u16("Address and control", (v) => hex(v))
  // an odd first byte is the one-byte compressed form
  const protocol = s.uint("Protocol", s.peek() & 1 ? 1 : 2, (v) => {
    const name = PPP_PROTOCOLS[v]?.[0]
    return `${hex(v)}${name ? ` (${name})` : ""}`
  })
  const [name, to] = PPP_PROTOCOLS[protocol] ?? [hex(protocol), undefined]
  layer.value = name
  s.packet.protocol = `PPP ${name}`
  if (to) return { to }
  if (protocol < 0x8000 || s.left < 4) return
  const codes = protocol === 0xc023 ? PAP_CODES : protocol === 0xc223 ? CHAP_CODES : PPP_CODES
  const code = s.u8("Code", (v) => `${v}${codes[v] ? ` (${codes[v]})` : ""}`)
  s.u8("Identifier")
  const length = s.u16("Length", sizeText)
  const what = codes[code] ?? `code ${code}`
  layer.value = `${name} ${what}`
  s.packet.say(`PPP ${name}`, `PPP ${name} ${what}`)
  const end = Math.min(s.end, s.pos + length - 4)
  if (protocol === 0xc023 && code === 1) {
    for (const label of ["Peer ID", "Password"]) {
      const size = s.u8(`${label} length`)
      s.raw(label, size, textOf)
    }
    s.packet.report("risk", "The PPP password is readable: PAP sends it in clear text.")
    return
  }
  if (codes !== PPP_CODES || code < 1 || code > 4) return
  const names = protocol === 0x8021 ? IPCP_OPTIONS : protocol === 0xc021 ? LCP_OPTIONS : {}
  while (s.pos < end) {
    const type = s.peek()
    const size = s.peek(1)
    s.group(names[type] ?? `Option ${type}`, size < 2 ? -1 : size, "", (o, field) => {
      o.u8("Type")
      o.u8("Length")
      if (o.left === 0) return
      const isAddress = protocol === 0x8021 && o.left === 4 && type !== 2
      o.raw("Value", o.left, (b) => {
        const shown = isAddress ? addressPart(b) : { value: hexBytes(b) }
        field.value =
          type === 1 && protocol === 0xc021 && b.length === 2
            ? String((b[0] << 8) | b[1])
            : shown.value
        return shown
      })
    })
  }
}

const PPPOE_CODES: Record<number, string> = {
  0x00: "session data",
  0x07: "offer (PADO)",
  0x09: "initiation (PADI)",
  0x19: "request (PADR)",
  0x65: "session confirmation (PADS)",
  0xa7: "terminate (PADT)",
}
const PPPOE_TAGS: Record<number, string> = {
  0x0000: "End of list",
  0x0101: "Service name",
  0x0102: "Access concentrator",
  0x0103: "Host unique ID",
  0x0104: "Cookie",
  0x0105: "Vendor specific",
  0x0110: "Relay session ID",
  0x0120: "Maximum payload",
  0x0201: "Service name error",
  0x0202: "Access concentrator error",
  0x0203: "Generic error",
}

export function pppoe(s: Scope, layer: Field): Next | void {
  s.bits("Version", 0, 4)
  s.bits("Type", 4, 4)
  s.skip(1)
  const code = s.u8("Code", (v) => `${hex(v, 2)} (${PPPOE_CODES[v] ?? "unknown"})`)
  const session = s.u16("Session ID")
  const length = s.u16("Payload length", sizeText)
  layer.value = code === 0 ? `session ${session}` : (PPPOE_CODES[code] ?? hex(code, 2))
  if (code === 0) return { to: "ppp", end: s.pos + length }
  s.packet.say("PPPoE", `PPPoE ${PPPOE_CODES[code] ?? `code ${hex(code, 2)}`}`)
  const end = Math.min(s.end, s.pos + length)
  while (s.pos < end) {
    const type = s.peek16()
    const size = s.peek16(2)
    if (size < 0) s.need(4, "Tag")
    s.group(PPPOE_TAGS[type] ?? `Tag ${hex(type)}`, size + 4, "", (tag, field) => {
      tag.u16("Type", (v) => hex(v))
      tag.u16("Length")
      tag.raw("Value", size, (b) => (field.value = preview(b)))
    })
  }
  return { to: "trailer" }
}

const EAPOL_TYPES = ["EAP packet", "Start", "Logoff", "Key", "ASF alert", "MKA"]
const EAP_CODES = ["", "Request", "Response", "Success", "Failure"]
const EAP_TYPES: Record<number, string> = {
  1: "Identity",
  2: "Notification",
  3: "Nak",
  4: "MD5 challenge",
  13: "EAP-TLS",
  21: "EAP-TTLS",
  25: "PEAP",
  26: "MSCHAPv2",
  43: "EAP-FAST",
  55: "TEAP",
}

export function eapol(s: Scope, layer: Field): Next | void {
  s.u8("Version")
  const type = s.u8("Type", (v) => `${v} (${EAPOL_TYPES[v] ?? "unknown"})`)
  const length = s.u16("Length", sizeText)
  layer.value = EAPOL_TYPES[type] ?? `type ${type}`
  s.packet.say("802.1X", `802.1X ${layer.value}`)
  if (type !== 0 || length < 4) return
  const code = s.u8("EAP code", (v) => `${v} (${EAP_CODES[v] ?? "unknown"})`)
  s.u8("EAP identifier")
  const size = s.u16("EAP length", sizeText)
  layer.value = `EAP ${EAP_CODES[code] ?? `code ${code}`}`
  if (size > 4) {
    const method = s.u8("EAP type", (v) => `${v} (${EAP_TYPES[v] ?? "unknown"})`)
    layer.value += `, ${EAP_TYPES[method] ?? `type ${method}`}`
    const data = Math.min(size - 5, s.left)
    if (method === 1 && data > 0) {
      s.raw("Identity", data, textOf)
    } else if (data > 0) {
      s.raw("EAP data", data, (b) => preview(b))
    }
  }
  s.packet.say("802.1X", `802.1X ${layer.value}`)
  return { to: "trailer" }
}

export function mpls(s: Scope, layer: Field): Next | void {
  const labels: number[] = []
  for (let bottom = false; !bottom;) {
    s.group("Label", 4, "", (inner, field) => {
      const label = inner.bits("Label", 0, 20)
      inner.bits("Traffic class", 20, 3)
      bottom = inner.bits("Bottom of stack", 23, 1, (on) => (on ? "yes" : "no")) === 1
      const ttl = inner.bits("TTL", 24, 8)
      inner.skip(4)
      labels.push(label)
      field.value = `${label}, TTL ${ttl}`
    })
  }
  layer.value = `${labels.length === 1 ? "label" : "labels"} ${labels.join(", ")}`
  const nibble = s.peek() >> 4
  if (nibble === 4) return { to: "ipv4" }
  if (nibble === 6) return { to: "ipv6" }
  s.packet.say("MPLS", `MPLS frame with ${layer.value}`)
}

export function arp(s: Scope, layer: Field): Next | void {
  s.u16("Hardware type", (v) => `${v}${v === 1 ? " (Ethernet)" : ""}`)
  const protocol = s.u16("Protocol type", etherTypeText)
  const macSize = s.u8("Hardware address length")
  const ipSize = s.u8("Protocol address length")
  const op = s.u16(
    "Operation",
    (v) => `${v} (${["", "request", "reply", "reverse request", "reverse reply"][v] || "other"})`
  )
  const readMac = (label: string) =>
    macSize === 6 ? s.mac(label) : hexBytes(s.raw(label, macSize, (b) => hexBytes(b) || "none"))
  const readIp = (label: string) =>
    protocol === 0x0800 && ipSize === 4
      ? s.ip(label, 4)
      : hexBytes(s.raw(label, ipSize, (b) => hexBytes(b) || "none"))
  const senderMac = readMac("Sender MAC")
  const sender = readIp("Sender IP")
  const targetMac = readMac("Target MAC")
  const target = readIp("Target IP")

  let sentence = `ARP message ${op} from ${sender} about ${target}`
  // rfc 903: a machine that does not know its own address, so the ip fields say nothing yet
  if (op === 3) {
    const whose = targetMac === senderMac ? "its own IP address" : `the IP address of ${targetMac}`
    sentence = `Reverse ARP request: ${senderMac} asks for ${whose}`
  } else if (op === 4) {
    sentence = `Reverse ARP reply: ${targetMac} is ${target}`
  } else if (op === 1 && sender === "0.0.0.0") {
    sentence = `ARP probe: ${senderMac} asks whether ${target} is free`
  } else if (sender === target) {
    sentence = `ARP announcement: ${sender} is at ${senderMac}`
  } else if (op === 1) {
    sentence = `ARP request: ${sender} asks who has ${target}`
  } else if (op === 2) {
    sentence = `ARP reply: ${sender} is at ${senderMac}`
  }
  layer.value = sentence.slice(sentence.indexOf(": ") + 2)
  s.packet.say(op === 3 || op === 4 ? "RARP" : "ARP", sentence)
  s.packet.sentence = sentence
  s.packet.name(sender, target)
  return { to: "trailer" }
}

const bridge = (label: string) => (s: Scope) => {
  let id = ""
  s.group(label, 8, "", (inner, field) => {
    const priority = inner.bits("Priority", 0, 4, (v) => String(v * 4096))
    const system = inner.bits("System ID (VLAN)", 4, 12)
    inner.skip(2)
    id = `${priority * 4096 + system}/${inner.mac("MAC")}`
    field.value = id
  })
  return id
}
const seconds256 = (v: number) => `${v / 256} s`
const PORT_ROLES = ["unknown", "alternate or backup", "root", "designated"]

export function stp(s: Scope, layer: Field): Next | void {
  s.u16("Protocol", (v) => (v === 0 ? "0 (spanning tree)" : hex(v)))
  const version = s.u8("Version", (v) => {
    const name = ["STP", "", "RSTP", "MSTP", "SPB"][v]
    return `${v}${name ? ` (${name})` : ""}`
  })
  const type = s.u8("BPDU type", (v) =>
    v === 0x80 ? "0x80 (topology change)" : v === 2 ? "0x02 (rapid)" : hex(v, 2)
  )
  const name = ["STP", "", "RSTP", "MSTP", "SPB"][version] || "Spanning tree"
  if (type === 0x80) {
    layer.value = "topology change notification"
    s.packet.say(name, `${name} topology change notification`)
    return { to: "trailer" }
  }
  let change = false
  s.group("Flags", 1, "", (inner, field) => {
    const on = (v: number) => (v ? "yes" : "no")
    inner.bits("Topology change acknowledged", 0, 1, on)
    inner.bits("Agreement", 1, 1, on)
    inner.bits("Forwarding", 2, 1, on)
    inner.bits("Learning", 3, 1, on)
    const role = inner.bits("Port role", 4, 2, (v) => PORT_ROLES[v])
    inner.bits("Proposal", 6, 1, on)
    change = inner.bits("Topology change", 7, 1, on) === 1
    const raw = inner.peek()
    inner.skip(1)
    field.value = `${hex(raw, 2)}${type === 2 ? `, ${PORT_ROLES[role]} port` : ""}${change ? ", topology change" : ""}`
  })
  // from version 3 on, this place names the root of the sender's region, and the sender comes later
  const regional = version >= 3 && type === 2
  const root = bridge("Root bridge")(s)
  const cost = s.u32(regional ? "Path cost to root, outside the region" : "Path cost to root")
  let self = bridge(regional ? "Regional root" : "Sending bridge")(s)
  let inside = 0
  s.u16("Port ID", (v) => `${hex(v)} (priority ${(v >> 12) * 16}, port ${v & 0xfff})`)
  s.u16("Message age", seconds256)
  s.u16("Max age", seconds256)
  s.u16("Hello time", seconds256)
  s.u16("Forward delay", seconds256)
  const about = change ? " and signals a topology change" : ""
  layer.value = `root ${root}, cost ${cost}`
  if (regional) {
    s.packet.say(name, `${name} message`)
    s.packet.sentence = `${name}: a bridge in the region of ${self} reaches root ${root}${about}`
  }
  if (version >= 2 && s.left > 0) s.u8("Version 1 length")
  if (regional) {
    if (s.left < 2) return { to: "trailer" }
    const size = s.u16("Version 3 length", sizeText)
    if (size < 64) return { to: "trailer" }
    const end = Math.min(s.end, s.pos + size)
    s.u8("Configuration format")
    s.raw("Region name", 32, (b) => textOf(b).replace(/\.+$/, "") || "none")
    s.u16("Revision")
    s.raw("VLAN mapping digest", 16, (b) => hexBytes(b))
    inside = s.u32("Path cost inside the region")
    self = bridge("Sending bridge")(s)
    s.u8("Remaining hops")
    while (s.pos + 16 <= end) {
      s.group(`Instance ${s.peek16(1) & 0xfff}`, 16, "", (instance, field) => {
        instance.u8("Flags", (v) => hex(v, 2))
        const regionalRoot = bridge("Regional root")(instance)
        const path = instance.u32("Path cost inside the region")
        instance.u8("Bridge priority", (v) => String((v >> 4) * 4096))
        instance.u8("Port priority", (v) => String((v >> 4) * 16))
        instance.u8("Remaining hops")
        field.value = `root ${regionalRoot}, cost ${path}`
      })
    }
  }
  const isRoot = root === self
  const path = regional ? `${cost} outside its region and ${inside} inside` : String(cost)
  layer.value = isRoot ? `root is ${root}` : `root ${root}, cost ${path}`
  s.packet.say(name, `${name} from ${self}`)
  s.packet.sentence = isRoot
    ? `${name}: bridge ${self} says it is the root${about}`
    : `${name}: bridge ${self} reaches root ${root} at cost ${path}${about}`
  return { to: "trailer" }
}

const LLDP_TLVS: Record<number, string> = {
  0: "End",
  1: "Chassis ID",
  2: "Port ID",
  3: "Time to live",
  4: "Port description",
  5: "System name",
  6: "System description",
  7: "Capabilities",
  8: "Management address",
  127: "Vendor specific",
}
const CHASSIS_TYPES = [
  "",
  "chassis component",
  "interface alias",
  "port component",
  "MAC address",
  "network address",
  "interface name",
  "local",
]
const PORT_TYPES = [
  "",
  "interface alias",
  "port component",
  "MAC address",
  "network address",
  "interface name",
  "agent circuit ID",
  "local",
]
const LLDP_CAPABILITIES = [
  "other",
  "repeater",
  "bridge",
  "access point",
  "router",
  "telephone",
  "cable modem",
  "station",
].map((name, i) => [15 - i, name] as const)

const lldpId = (kind: string, b: Uint8Array) =>
  kind === "MAC address" && b.length === 6
    ? macText(b)
    : kind === "network address" && (b.length === 5 || b.length === 17)
      ? addressPart(b.subarray(1)).value
      : preview(b)

// vendor tlvs worth naming: 802.1, 802.3 and lldp-med
const LLDP_VENDORS: Record<string, [name: string, subtypes: string[]]> = {
  "0080c2": [
    "802.1",
    [
      "",
      "port VLAN",
      "port and protocol VLAN",
      "VLAN name",
      "protocol identity",
      "",
      "management VLAN",
      "link aggregation",
      "congestion notification",
      "ETS configuration",
      "ETS recommendation",
      "priority flow control",
      "application priority",
    ],
  ],
  "00120f": ["802.3", ["", "MAC and PHY", "power over Ethernet", "link aggregation", "frame size"]],
  "0012bb": [
    "LLDP-MED",
    [
      "",
      "capabilities",
      "network policy",
      "location",
      "extended power",
      "hardware revision",
      "firmware revision",
      "software revision",
      "serial number",
      "manufacturer",
      "model",
      "asset ID",
    ],
  ],
}

export function lldp(s: Scope, layer: Field): Next | void {
  const seen: Record<number, string> = {}
  while (s.left >= 2) {
    const header = s.peek16()
    const type = header >> 9
    const size = header & 0x1ff
    s.group(LLDP_TLVS[type] ?? `TLV ${type}`, size + 2, "", (tlv, field) => {
      tlv.bits("Type", 0, 7)
      tlv.bits("Length", 7, 9)
      tlv.skip(2)
      if (type === 1 || type === 2) {
        const kinds = type === 1 ? CHASSIS_TYPES : PORT_TYPES
        const kind = tlv.u8("Subtype", (v) => `${v} (${kinds[v] ?? "unknown"})`)
        tlv.raw("ID", tlv.left, (b) => (field.value = lldpId(kinds[kind] ?? "", b)))
      } else if (type === 3) {
        tlv.u16("Seconds", (v) => (field.value = secondsText(v)))
      } else if (type >= 4 && type <= 6) {
        tlv.raw("Text", tlv.left, (b) => (field.value = textOf(b) || "empty"))
      } else if (type === 7) {
        tlv.flags("Supported", 2, LLDP_CAPABILITIES)
        const enabled = tlv.flags("Enabled", 2, LLDP_CAPABILITIES)
        field.value = [...enabled].join(", ") || "none enabled"
      } else if (type === 8) {
        const length = tlv.u8("Address length")
        tlv.u8("Address family", (v) => (v === 1 ? "1 (IPv4)" : v === 2 ? "2 (IPv6)" : String(v)))
        tlv.raw("Address", length - 1, (b) => {
          const shown = addressPart(b)
          field.value = shown.value
          return shown
        })
        tlv.u8("Interface numbering")
        tlv.u32("Interface number")
        const oid = tlv.u8("Object ID length")
        if (oid > 0) tlv.raw("Object ID", oid, (b) => hexBytes(b))
      } else if (type === 127) {
        const oui = tlv.raw("Organisation", 3, macText)
        const [name, subtypes] = LLDP_VENDORS[hexBytes(oui)] ?? [macText(oui), []]
        const kind = subtypes[tlv.peek()]
        const subtype = tlv.u8("Subtype", (v) => (kind ? `${v} (${kind})` : String(v)))
        field.value = `${name} ${kind || `subtype ${subtype}`}`
        if (kind === "port VLAN" && tlv.left === 2) {
          tlv.u16("Port VLAN", (v) => (field.value = `port VLAN ${v}`))
        } else if (tlv.left > 0) {
          tlv.raw("Value", tlv.left, (b) => preview(b))
        }
      }
      seen[type] = field.value
    })
    if (type === 0) break
  }
  const system = seen[5] || seen[1] || "unknown system"
  layer.value = `${system}, port ${seen[2] ?? "unknown"}`
  s.packet.say("LLDP", `LLDP neighbour ${layer.value}`)
  s.packet.sentence = `LLDP: ${system} announces itself on port ${seen[2] ?? "unknown"}`
  return { to: "trailer" }
}

const CDP_TLVS: Record<number, string> = {
  0x01: "Device ID",
  0x02: "Addresses",
  0x03: "Port ID",
  0x04: "Capabilities",
  0x05: "Software version",
  0x06: "Platform",
  0x08: "Protocol hello",
  0x09: "VTP domain",
  0x0a: "Native VLAN",
  0x0b: "Duplex",
  0x0e: "Voice VLAN",
  0x10: "Power draw",
  0x11: "MTU",
  0x12: "Trust",
  0x13: "Untrusted port class",
  0x14: "System name",
  0x16: "Management addresses",
  0x17: "Location",
  0x1a: "Power available",
}

export function cdp(s: Scope, layer: Field): Next | void {
  s.u8("Version")
  s.u8("Hold time", secondsText)
  s.u16("Checksum", (v) => hex(v))
  const seen: Record<number, string> = {}
  while (s.left >= 4) {
    const type = s.peek16()
    const size = s.peek16(2)
    s.group(CDP_TLVS[type] ?? `TLV ${hex(type)}`, size < 4 ? -1 : size, "", (tlv, field) => {
      tlv.u16("Type", (v) => hex(v))
      tlv.u16("Length", sizeText)
      if (type === 0x02 || type === 0x16) {
        const found: string[] = []
        const count = tlv.u32("Number of addresses")
        for (let i = 0; i < count && tlv.left > 0; i++) {
          tlv.u8("Protocol type")
          const length = tlv.u8("Protocol length")
          tlv.raw("Protocol", length, (b) => hexBytes(b))
          const bytes = tlv.u16("Address length")
          tlv.raw("Address", bytes, (b) => {
            const shown = addressPart(b)
            found.push(shown.value)
            return shown
          })
        }
        field.value = found.join(", ")
      } else if (type === 0x0a && tlv.left === 2) tlv.u16("VLAN", (v) => (field.value = `${v}`))
      else if (type === 0x0b && tlv.left === 1)
        tlv.u8("Duplex", (v) => (field.value = v ? "full" : "half"))
      else if (tlv.left > 0) tlv.raw("Value", tlv.left, (b) => (field.value = preview(b, 60)))
      seen[type] = field.value
    })
  }
  const device = seen[1] ?? "unknown device"
  layer.value = `${device}, port ${seen[3] ?? "unknown"}`
  s.packet.say("CDP", `CDP neighbour ${layer.value}`)
  s.packet.sentence = `CDP: ${device}${seen[6] ? ` (${seen[6]})` : ""} announces itself on port ${seen[3] ?? "unknown"}`
  return { to: "trailer" }
}

const LACP_STATE = [
  [0, "expired"],
  [1, "defaulted"],
  [2, "distributing"],
  [3, "collecting"],
  [4, "in sync"],
  [5, "aggregatable"],
  [6, "fast timeout"],
  [7, "active"],
] as const

export function lacp(s: Scope, layer: Field): Next | void {
  const subtype = s.u8("Subtype", (v) => `${v}${v === 1 ? " (LACP)" : v === 2 ? " (marker)" : ""}`)
  if (subtype !== 1) {
    layer.label = "Slow protocol"
    s.packet.say("Slow protocol", `Slow protocol frame, subtype ${subtype}`)
    return
  }
  s.u8("Version")
  const seen: string[] = []
  for (const who of ["Actor", "Partner"]) {
    s.group(who, 20, "", (tlv, field) => {
      tlv.u8("Type")
      tlv.u8("Length", sizeText)
      tlv.u16("System priority")
      const system = tlv.mac("System")
      const key = tlv.u16("Key")
      tlv.u16("Port priority")
      const port = tlv.u16("Port")
      const state = tlv.flags("State", 1, LACP_STATE)
      tlv.raw("Reserved", 3, (b) => hexBytes(b))
      field.value = `${system}, key ${key}, port ${port}`
      seen.push(`${system}${state.has("in sync") ? "" : " (not in sync)"}`)
    })
  }
  layer.value = `${seen[0]} with ${seen[1]}`
  s.packet.say("LACP", "LACP")
  // 802.1ax: a system of zeros stands for a partner that has not been heard yet
  s.packet.sentence = seen[1].startsWith("00:00:00:00:00:00")
    ? `LACP: ${seen[0]} offers to bundle links, and has heard no partner yet`
    : `LACP: ${seen[0]} is bundling links with ${seen[1]}`
  if (s.left > 0) s.raw("Collector and padding", s.left, (b) => preview(b))
}
