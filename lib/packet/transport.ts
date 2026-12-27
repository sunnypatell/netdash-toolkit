import { ETHERTYPES, etherTypeText, portName, portText } from "./names"
import { hex, hexBytes, listText, preview, sizeText } from "./format"
import { looksLikeHttp } from "./apps"
import { isClientHelloStart } from "./tls"
import type { Scope } from "./scope"
import type { Field, LayerKind, Next } from "./types"

const TCP_FLAGS = [
  [7, "AE"],
  [8, "CWR"],
  [9, "ECE"],
  [10, "URG"],
  [11, "ACK"],
  [12, "PSH"],
  [13, "RST"],
  [14, "SYN"],
  [15, "FIN"],
] as const

const TCP_OPTIONS: Record<number, string> = {
  0: "End of options",
  1: "No operation",
  2: "Maximum segment size",
  3: "Window scale",
  4: "SACK permitted",
  5: "SACK blocks",
  8: "Timestamps",
  19: "MD5 signature",
  28: "User timeout",
  29: "TCP-AO",
  30: "Multipath TCP",
  34: "Fast Open cookie",
}

// by sound: an HTTPS, an SMB and an etcd, but a Redis and a SIP
const article = (name: string) =>
  /^([aeio]|[fhlmnrsx][^aeiouAEIOUa-z])/.test(name[0].toLowerCase() + name.slice(1)) ? "an" : "a"

function tcpOptions(s: Scope, length: number) {
  const known: { mss?: number } = {}
  s.group("Options", length, "", (options, field) => {
    const seen: string[] = []
    field.open = true
    while (options.left > 0) {
      const type = options.peek()
      const name = TCP_OPTIONS[type] ?? `Option ${type}`
      const single = type < 2
      const size = single ? 1 : options.peek(1)
      options.group(name, size === -1 ? 2 : size < 2 && !single ? -1 : size, "", (option, item) => {
        option.u8("Kind")
        if (single) return
        option.u8("Length", sizeText)
        if (type === 2) {
          known.mss = option.u16("Value", (v) => (item.value = sizeText(v)))
        } else if (type === 3) {
          option.u8("Shift", (v) => {
            item.value = `multiply the window by ${2 ** v}`
            return { value: String(v), bad: v > 14 }
          })
        } else if (type === 5) {
          const blocks: string[] = []
          while (option.left >= 8) {
            blocks.push(`${option.u32("Left edge")} to ${option.u32("Right edge")}`)
          }
          item.value = blocks.join(", ")
        } else if (type === 8) {
          const value = option.u32("Sender's clock")
          const echo = option.u32("Echoed clock")
          item.value = `${value}, echoing ${echo}`
        } else if (option.left > 0) {
          option.raw("Value", option.left, (b) => (item.value = hexBytes(b)))
        }
      })
      seen.push(name.toLowerCase())
      if (type === 0) break
    }
    field.value = [...new Set(seen)].filter((name) => name !== "no operation").join(", ")
    if (options.left > 0) options.raw("Padding", options.left, (b) => sizeText(b.length))
  })
  return known
}

export function tcp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const source = s.u16("Source port", portText)
  const destination = s.u16("Destination port", portText)
  packet.setPorts(source, destination)
  layer.value = `${source} to ${destination}`
  if (!packet.quoting) packet.say("TCP", "TCP segment")
  s.u32("Sequence number")
  const acknowledged = s.u32("Acknowledgment number")
  const words = s.bits("Header length", 0, 4, (v) => ({ value: sizeText(v * 4), bad: v < 5 }))
  const flags = s.flags("Flags", 2, TCP_FLAGS)
  const window = s.u16("Window", (v) => ({
    value: String(v),
    note: flags.has("SYN") ? undefined : "Before scaling: the factor is agreed in the handshake.",
  }))
  s.checksum("TCP", start, s.end, 6)
  s.u16("Urgent pointer")
  const header = start + words * 4
  const known = header > s.pos ? tcpOptions(s, header - s.pos) : {}
  const payload = s.left + packet.missing

  const names = ["SYN", "FIN", "RST", "PSH", "URG", "ACK"].filter((flag) => flags.has(flag))
  const label =
    names.filter((flag) => flag !== "PSH").join("-") ||
    (names.length ? "PSH" : "segment with no flags")
  layer.value = `${source} to ${destination}, ${label}${payload ? `, ${packet.dataText(payload)}` : ""}`
  if (words < 5) {
    packet.report("broken", "The TCP header length is impossible.", {
      evidence: `${sizeText(words * 4)}, the minimum is 20`,
    })
    return
  }
  if (flags.has("SYN") && (flags.has("FIN") || flags.has("RST"))) {
    packet.report(
      "risk",
      `No real TCP stack sends ${listText(names)} together. This looks like a scan or a crafted packet.`
    )
  } else if (names.length === 0) {
    packet.report("risk", "A TCP segment with no flags at all is a null scan or a crafted packet.")
  } else if (flags.has("FIN") && flags.has("URG") && flags.has("PSH") && !flags.has("ACK")) {
    packet.report("risk", "FIN, PSH and URG without ACK is a Christmas tree scan.")
  }

  const service = portName(flags.has("ACK") ? source : destination)?.replace(/,? alternate$/i, "")
  const opening = service ? `${article(service)} ${service} connection` : "a connection"
  let detail = ""
  if (flags.has("SYN")) {
    detail = `, ${flags.has("ACK") ? "accepting" : "opening"} ${opening}`
    if (known.mss) detail += ` (MSS ${known.mss})`
  } else if (flags.has("RST")) {
    detail = ", ending the connection at once"
  } else if (flags.has("FIN")) {
    detail = ", closing its side"
  } else if (payload === 0 && flags.has("ACK")) {
    detail = `, acknowledging up to ${acknowledged}${window === 0 ? " and asking the sender to stop" : ""}`
  }
  if (payload > 0) detail += `, ${packet.dataText(payload)}`
  packet.say("TCP", `TCP ${label}`, detail)
  if (s.left > 0) return { to: overTcp(s, source, destination) }
}

function overTcp(s: Scope, source: number, destination: number): LayerKind {
  const on = (port: number) => source === port || destination === port
  if (s.peek() >= 20 && s.peek() <= 24 && s.peek(1) === 3 && s.peek(2) <= 4) return "tls"
  if (looksLikeHttp(s.rest)) return "http"
  if (s.left >= 4 && String.fromCharCode(...s.rest.subarray(0, 4)) === "SSH-") return "ssh"
  if (on(179) && s.rest.subarray(0, 16).every((byte) => byte === 0xff)) return "bgp"
  if (on(53)) return "dns-tcp"
  return "data"
}

export function udp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const source = s.u16("Source port", portText)
  const destination = s.u16("Destination port", portText)
  packet.setPorts(source, destination)
  layer.value = `${source} to ${destination}`
  const room = s.end - start
  const length = s.u16("Length", (v) => ({ value: sizeText(v), bad: v < 8 && v !== 0 }))
  const short = length > room && !packet.pseudo?.blocked && !packet.quoting
  if (short) {
    packet.report(
      packet.bounded ? "broken" : "info",
      `UDP says ${sizeText(length)} but ${packet.bounded ? "the IP packet holds" : "the capture has"} ${room}.`
    )
  } else if (length < 8 && length !== 0) {
    packet.report("broken", "The UDP length is shorter than its own 8 byte header.", {
      evidence: sizeText(length),
    })
  }
  const end = length >= 8 && length <= room ? start + length : s.end
  if (s.peek16() === 0) {
    const overV6 = packet.pseudo?.source.length === 16
    const note = overV6
      ? "Over IPv6 only tunnels may leave it out. Any other receiver drops the packet."
      : "Optional over IPv4."
    s.u16("Checksum", () => ({ value: "0x0000, not used", note }))
  } else if (short) {
    s.u16("Checksum", (v) => `${hex(v)}, not checked`)
  } else {
    s.checksum("UDP", start, end, 17)
  }
  const payload = end - s.pos
  if (end < s.end) {
    packet.report("info", `UDP ends ${sizeText(s.end - end)} before the IP packet does.`, {
      why: "Receivers ignore the extra bytes. They are UDP options at best and hidden data at worst.",
    })
  }
  // the length covers the whole datagram, also when a capture or a fragment holds less of it
  const size =
    length < 8 ? payload + packet.missing : short && packet.bounded ? payload : length - 8
  packet.say("UDP", "UDP datagram", `, ${sizeText(size)} of data`)
  if (payload > 0) return { to: overUdp(s, source, destination, size), end, rest: "data" }
}

function overUdp(s: Scope, source: number, destination: number, size: number): LayerKind {
  const on = (...ports: number[]) => ports.some((port) => source === port || destination === port)
  if (s.peek16(4) === 0x2112 && s.peek16(6) === 0xa442) return "stun"
  if (on(53, 5353, 5355, 137)) return "dns"
  if (on(67, 68)) return "dhcp"
  if (on(546, 547)) return "dhcpv6"
  if (on(123)) return "ntp"
  if (on(161, 162)) return "snmp"
  if (on(4789, 8472)) return "vxlan"
  if (on(6081)) return "geneve"
  if (on(1985)) return "hsrp"
  if (on(3784, 4784)) return "bfd"
  if (on(4500)) return "nat-t"
  if (on(500)) return "ike"
  if (on(514)) return "syslog"
  if (looksLikeHttp(s.rest)) return "http"
  const first = s.peek()
  const isWireGuard = first >= 1 && first <= 4 && s.peek(1) === 0 && s.peek16(2) === 0
  if (isWireGuard && (on(51820) || [148, 92, 64][first - 1] === size)) return "wireguard"
  if (first >= 0xc0 && isQuicVersion(s)) return "quic"
  if (on(443) && first >= 0x40) return "quic"
  if (size > 20 && isClientHelloStart(s.rest)) return "tls"
  return "data"
}

const isQuicVersion = (s: Scope) => {
  const version = s.peek16(1) * 65536 + s.peek16(3)
  return version === 0 || version === 1 || version === 0x6b3343cf || version >>> 8 === 0xff0000
}

export function vxlan(s: Scope, layer: Field): Next | void {
  s.flags("Flags", 1, [[4, "network ID present"]])
  s.raw("Reserved", 3, (b) => hexBytes(b))
  const id = s.uint("Network ID (VNI)", 3)
  s.u8("Reserved")
  layer.value = `VNI ${id}`
  s.packet.tunnelName = `VXLAN (VNI ${id})`
  s.packet.say("VXLAN", `VXLAN tunnel packet, VNI ${id},`)
  return { to: "ethernet" }
}

export function geneve(s: Scope, layer: Field): Next | void {
  s.bits("Version", 0, 2)
  const size = s.bits("Options length", 2, 6, (v) => sizeText(v * 4)) * 4
  s.skip(1)
  s.flags("Flags", 1, [
    [0, "control"],
    [1, "critical options"],
  ])
  const type = s.u16("Protocol", etherTypeText)
  const id = s.uint("Network ID (VNI)", 3)
  s.u8("Reserved")
  if (size > 0) {
    s.group("Options", size, sizeText(size), (options) => {
      while (options.left >= 4) {
        const words = options.peek(3) & 0x1f
        options.group("Option", 4 + words * 4, "", (option, field) => {
          const vendor = option.u16("Class", (v) => hex(v))
          const kind = option.u8("Type", (v) => hex(v, 2))
          option.bits("Length", 3, 5, (v) => sizeText(v * 4))
          option.skip(1)
          field.value = `class ${hex(vendor)}, type ${hex(kind, 2)}`
          if (option.left > 0) option.raw("Value", option.left, (b) => preview(b))
        })
      }
    })
  }
  layer.value = `VNI ${id}`
  s.packet.tunnelName = `Geneve (VNI ${id})`
  s.packet.say("Geneve", `Geneve tunnel packet, VNI ${id},`)
  const to = ETHERTYPES[type]?.to
  return to && { to }
}
