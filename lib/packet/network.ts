import { onesSum } from "./checksum"
import {
  hex,
  hexBytes,
  ipText,
  listText,
  ipv6Text,
  plural,
  preview,
  secondsText,
  sizeText,
  textOf,
} from "./format"
import { dscpText, ecnText, ETHERTYPES, IP_PROTOCOLS, protocolName, protocolText } from "./names"
import { addressPart, FRAGMENT, type Packet, type Scope } from "./scope"
import type { Field, LayerKind, Next } from "./types"

const NO_NEXT = 59

export function byProtocol(packet: Packet, protocol: number, end?: number): Next {
  const known = IP_PROTOCOLS[protocol]
  const name = known?.name ?? `IP protocol ${protocol}`
  if (protocol === NO_NEXT) packet.say("IPv6", "IPv6 packet with no payload")
  else packet.say(name, `${name} packet`)
  return { to: known?.to ?? "data", end }
}

function firstFragment(packet: Packet) {
  if (packet.quoting) return
  packet.continued = "fragment"
  packet.report("info", "This is the first fragment. The rest of the packet is in later frames.")
}

// systems start at 64, 128 or 255, so the gap to the next one up is a fair guess at the path length
function hopNote(ttl: number): string | undefined {
  const start = [64, 128, 255].find((value) => value >= ttl) ?? 255
  if (start === ttl) return `Not routed yet, if it started at ${start}.`
  if (ttl < 32) return "Set low on purpose, as traceroute and routing protocols do, or nearly out."
  // no working path is much longer than this, so the start was some other number
  return start - ttl > 32
    ? undefined
    : `About ${plural(start - ttl, "hop")} from a start of ${start}.`
}

const IPV4_OPTIONS: Record<number, string> = {
  0: "End of options",
  1: "No operation",
  7: "Record route",
  68: "Timestamp",
  130: "Security",
  131: "Loose source route",
  136: "Stream ID",
  137: "Strict source route",
  148: "Router alert",
}

export function ip(s: Scope): Next | void {
  return { to: s.peek() >> 4 === 6 ? "ipv6" : "ipv4" }
}

function ipVersion(s: Scope, wanted: number) {
  const version = s.bits("Version", 0, 4, (v) => ({ value: String(v), bad: v !== wanted }))
  if (version === wanted) return
  s.packet.report(
    "broken",
    `The version field is ${version}, but an IPv${wanted} header has ${wanted} there.`
  )
}

export function ipv4(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const { bytes } = packet
  const start = s.pos
  packet.pseudo = null
  packet.missing = 0
  ipVersion(s, 4)
  const words = s.bits("Header length", 4, 4, (v) => ({ value: sizeText(v * 4), bad: v < 5 }))
  s.skip(1)
  s.bits("DSCP", 0, 6, dscpText)
  s.bits("ECN", 6, 2, ecnText)
  s.skip(1)
  const headerEnd = start + words * 4
  const total = s.u16("Total length", sizeText)
  const id = s.u16("Identification", (v) => hex(v))
  const flags = s.flags(
    "Flags",
    1,
    [
      [0, "reserved"],
      [1, "don't fragment"],
      [2, "more fragments"],
    ],
    (set) => set.join(", ") || "none"
  )
  // the flag byte also holds the top five bits of the offset
  s.pos -= 1
  const offset = s.bits("Fragment offset", 3, 13, (v) => sizeText(v * 8)) * 8
  s.skip(2)
  s.u8("Time to live", (v) => ({ value: String(v), note: hopNote(v) }))
  const protocol = s.u8("Protocol", protocolText)
  if (words >= 5 && headerEnd <= bytes.length) s.checksum("IPv4 header", start, headerEnd)
  else s.u16("Checksum", (v) => `${hex(v)}, not checked`)
  const sourceAt = s.pos
  const source = s.ip("Source", 4)
  const destination = s.ip("Destination", 4)
  let last = bytes.subarray(sourceAt + 4, sourceAt + 8)
  packet.setAddresses(source, destination)
  layer.value = `${source} to ${destination}`
  packet.say("IPv4", `IPv4 packet carrying ${protocolName(protocol)}`)

  if (words < 5) {
    packet.report("broken", "The IPv4 header length is impossible.", {
      evidence: `${sizeText(words * 4)}, the minimum is 20`,
    })
  }
  if (words > 5) {
    s.group("Options", headerEnd - s.pos, "", (options, field) => {
      const seen: string[] = []
      while (options.left > 0) {
        const type = options.peek()
        const name = IPV4_OPTIONS[type] ?? `Option ${type}`
        const single = type < 2
        const size = single ? 1 : options.peek(1)
        options.group(
          name,
          size === -1 ? 2 : size < 2 && !single ? -1 : size,
          "",
          (option, item) => {
            option.u8("Type")
            if (single) return
            option.u8("Length", sizeText)
            if (type === 7 || type === 131 || type === 137) {
              const pointer = option.u8("Pointer")
              const hops: string[] = []
              while (option.left >= 4) {
                // the transport checksum covers the final destination, not the next hop
                if (type !== 7 && pointer < size) last = option.rest.subarray(0, 4)
                hops.push(option.ip("Address", 4))
              }
              item.value = hops.join(", ")
            } else if (option.left > 0) {
              option.raw("Value", option.left, (b) => (item.value = hexBytes(b, " ")))
            }
          }
        )
        seen.push(name.toLowerCase())
        if (type === 0) break
      }
      field.value = seen.join(", ")
      if (options.left > 0) options.raw("Padding", options.left, (b) => sizeText(b.length))
    })
  }

  const end = lengthEnd(packet, "IPv4", start + total, total, s, Math.max(20, words * 4))
  const partial = flags.has("more fragments") || offset > 0
  packet.pseudo = {
    source: bytes.subarray(sourceAt, sourceAt + 4),
    destination: last,
    blocked: partial ? FRAGMENT : packet.cutReason,
  }
  if (offset > 0) {
    packet.say(
      "IPv4",
      `IPv4 fragment of ${protocolName(protocol)}`,
      `, ${sizeText(end - s.pos + packet.missing)} at offset ${offset} of packet ${hex(id)}`
    )
    return { to: "data", end }
  }
  if (partial) firstFragment(packet)
  return byProtocol(packet, protocol, end)
}

// where the ip packet says it ends, with a finding when that disagrees with the bytes we have
function lengthEnd(
  packet: Packet,
  name: string,
  declared: number,
  length: number,
  s: Scope,
  minimum: number
): number {
  if (length === 0) {
    packet.report("info", `The ${name} length is 0, which segmentation offload leaves behind.`, {
      why: "The system handed the network card one large packet to split. The bytes on the wire had real lengths.",
    })
    packet.missing = packet.lost
    return s.end
  }
  if (length < minimum) {
    packet.report("broken", `The ${name} length is shorter than its own header.`, {
      evidence: `${sizeText(length)}, the header needs ${minimum}`,
    })
    return s.end
  }
  if (declared > s.end) {
    const have = Math.max(0, s.end - (declared - length))
    packet.bounded = false
    packet.missing = declared - s.end
    // a tunnel's first fragment holds only the start of the packet inside
    if (packet.quoting || packet.continued) return s.end
    packet.report(
      "info",
      `The capture is cut short: ${name} says ${sizeText(length)} and ${have.toLocaleString("en-US")} are here.`,
      { why: "Capture tools keep only the first bytes when a snap length is set (tcpdump -s)." }
    )
    return s.end
  }
  packet.bounded = true
  return declared
}

export function ipv6(s: Scope, layer: Field): Next | void {
  const { packet } = s
  packet.pseudo = null
  packet.missing = 0
  ipVersion(s, 6)
  s.bits("DSCP", 4, 6, dscpText)
  s.bits("ECN", 10, 2, ecnText)
  s.bits("Flow label", 12, 20, (v) => hex(v, 5))
  s.skip(4)
  const length = s.u16("Payload length", sizeText)
  const protocol = s.u8("Next header", protocolText)
  s.u8("Hop limit", (v) => ({ value: String(v), note: hopNote(v) }))
  const sourceAt = s.pos
  const source = s.ip("Source", 16)
  const destination = s.ip("Destination", 16)
  packet.setAddresses(source, destination)
  layer.value = `${source} to ${destination}`
  packet.say("IPv6", `IPv6 packet carrying ${protocolName(protocol)}`)
  // zero is legal for a jumbogram, whose real length sits in a hop-by-hop option
  const jumbo = length === 0 && protocol === 0
  const isEmpty = length === 0 && (protocol === NO_NEXT || s.left === 0)
  const end = jumbo
    ? s.end
    : isEmpty
      ? s.pos
      : lengthEnd(packet, "IPv6", s.pos + length, length, s, 0)
  packet.pseudo = {
    source: packet.bytes.subarray(sourceAt, sourceAt + 16),
    destination: packet.bytes.subarray(sourceAt + 16, sourceAt + 32),
    blocked: packet.cutReason,
  }
  return byProtocol(packet, protocol, end)
}

const V6_OPTIONS: Record<number, string> = {
  0x00: "Pad1",
  0x01: "PadN",
  0x04: "Tunnel encapsulation limit",
  0x05: "Router alert",
  0x63: "RPL option",
  0xc2: "Jumbo payload",
  0xc9: "Home address",
}

export function v6Options(s: Scope, layer: Field): Next | void {
  const start = s.pos
  const protocol = s.u8("Next header", protocolText)
  const size = s.u8("Length", (v) => sizeText(v * 8 + 8)) * 8 + 8
  s.group("Options", start + size - s.pos, "", (options, field) => {
    const seen: string[] = []
    while (options.left > 0) {
      const type = options.peek()
      const name = V6_OPTIONS[type] ?? `Option ${hex(type, 2)}`
      if (type !== 0) options.need(2, name)
      options.group(name, type === 0 ? 1 : options.peek(1) + 2, "", (option, item) => {
        option.u8("Type", (v) => hex(v, 2))
        if (type === 0) return
        option.u8("Length", sizeText)
        if (type === 0xc2 && option.left === 4) {
          option.u32("Payload length", (v) => (item.value = sizeText(v)))
        } else if (type === 0xc9 && option.left === 16) {
          // rfc 6275: checksums count this address as the source
          if (s.packet.pseudo) s.packet.pseudo.source = option.rest
          item.value = option.ip("Address", 16)
        } else if (option.left > 0) {
          option.raw("Value", option.left, (b) => (item.value = hexBytes(b)))
        }
      })
      if (type > 1) seen.push(name)
    }
    field.value = seen.join(", ") || "padding only"
    layer.value = field.value
  })
  return byProtocol(s.packet, protocol)
}

const ROUTING_TYPES: Record<number, string> = {
  0: "source route, deprecated",
  2: "Mobile IPv6",
  3: "RPL",
  4: "segment routing",
}

export function routing(s: Scope, layer: Field): Next | void {
  const start = s.pos
  const protocol = s.u8("Next header", protocolText)
  const size = s.u8("Length", (v) => sizeText(v * 8 + 8)) * 8 + 8
  const type = s.u8("Routing type", (v) => `${v} (${ROUTING_TYPES[v] ?? "unknown"})`)
  const left = s.u8("Segments left")
  layer.value = `${ROUTING_TYPES[type] ?? `type ${type}`}, ${plural(left, "segment")} left`
  const end = start + size
  const addresses: Uint8Array[] = []
  if (type === 4) {
    const last = s.u8("Last entry")
    s.u8("Flags", (v) => hex(v, 2))
    s.u16("Tag")
    for (let i = 0; i <= last && s.pos + 16 <= end; i++) {
      addresses.push(s.raw(`Segment ${i}`, 16, addressPart))
    }
  } else if (type === 3) {
    // rfc 6554: each address leaves out the bytes it shares with the current destination
    const middle = 16 - s.bits("Shared bytes, middle addresses", 0, 4)
    const final = 16 - s.bits("Shared bytes, last address", 4, 4)
    const stop = end - s.bits("Padding", 8, 4, sizeText)
    s.skip(4)
    while (s.pos + final <= stop) {
      const size = s.pos + final === stop ? final : middle
      const full = new Uint8Array(16)
      if (s.packet.pseudo) full.set(s.packet.pseudo.destination)
      s.raw(`Address ${addresses.length + 1}`, size, (b) => {
        full.set(b, 16 - size)
        return addressPart(full)
      })
      addresses.push(full)
    }
  } else {
    s.u32("Reserved")
    while (s.pos + 16 <= end) {
      addresses.push(s.raw(`Address ${addresses.length + 1}`, 16, addressPart))
    }
  }
  if (end > s.pos) s.raw("Data", end - s.pos, (b) => preview(b))
  // the transport checksum covers the final destination, not the next segment
  const final = type === 4 ? addresses[0] : addresses[addresses.length - 1]
  if (left > 0 && final && s.packet.pseudo) s.packet.pseudo.destination = final
  return byProtocol(s.packet, protocol)
}

export function fragment(s: Scope, layer: Field): Next | void {
  const protocol = s.u8("Next header", protocolText)
  s.u8("Reserved")
  const offset = s.bits("Fragment offset", 0, 13, (v) => sizeText(v * 8)) * 8
  const more = s.bits("More fragments", 15, 1, (v) => (v ? "yes" : "no"))
  s.skip(2)
  const id = s.u32("Identification", (v) => hex(v, 8))
  layer.value = `offset ${offset}, ${more ? "more follow" : "last one"}`
  if ((offset > 0 || more) && s.packet.pseudo) {
    s.packet.pseudo.blocked = FRAGMENT
  }
  if (offset === 0) {
    if (more) firstFragment(s.packet)
    return byProtocol(s.packet, protocol)
  }
  s.packet.say(
    "IPv6",
    `IPv6 fragment of ${protocolName(protocol)}`,
    `, ${sizeText(s.left + s.packet.missing)} at offset ${offset} of packet ${hex(id, 8)}`
  )
  return { to: "data" }
}

export function ah(s: Scope, layer: Field): Next | void {
  const start = s.pos
  const protocol = s.u8("Next header", protocolText)
  const size = s.u8("Length", (v) => sizeText((v + 2) * 4)) * 4 + 8
  s.u16("Reserved")
  const spi = s.u32("SPI", (v) => hex(v, 8))
  const sequence = s.u32("Sequence")
  s.raw("Integrity check", start + size - s.pos, (b) => hexBytes(b))
  layer.value = `SPI ${hex(spi, 8)}, sequence ${sequence}`
  return byProtocol(s.packet, protocol)
}

export function esp(s: Scope, layer: Field): Next | void {
  const spi = s.u32("SPI", (v) => hex(v, 8))
  const sequence = s.u32("Sequence")
  if (s.left > 0) {
    s.raw("Encrypted payload", s.left, (b) => ({
      value: sizeText(b.length),
      note: "The inner packet needs the keys of this security association.",
    }))
  }
  layer.value = `SPI ${hex(spi, 8)}, sequence ${sequence}`
  s.packet.say("ESP", "Encrypted IPsec (ESP) packet", `, SPI ${hex(spi, 8)}, sequence ${sequence}`)
}

const ICMP_TYPES: Record<number, string> = {
  0: "echo reply",
  3: "destination unreachable",
  4: "source quench",
  5: "redirect",
  8: "echo request",
  9: "router advertisement",
  10: "router solicitation",
  11: "time exceeded",
  12: "parameter problem",
  13: "timestamp request",
  14: "timestamp reply",
  15: "information request",
  16: "information reply",
  17: "address mask request",
  18: "address mask reply",
  42: "extended echo request",
  43: "extended echo reply",
}
const ICMP_CODES: Record<number, string[]> = {
  3: [
    "network unreachable",
    "host unreachable",
    "protocol unreachable",
    "port unreachable",
    "fragmentation needed",
    "source route failed",
    "network unknown",
    "host unknown",
    "source host isolated",
    "network prohibited",
    "host prohibited",
    "network unreachable for this type of service",
    "host unreachable for this type of service",
    "blocked by a filter",
    "host precedence violation",
    "precedence cutoff",
  ],
  5: [
    "for the network",
    "for the host",
    "for this service and network",
    "for this service and host",
  ],
  11: ["TTL ran out in transit", "fragment reassembly timed out"],
  12: ["pointer shows the error", "missing option", "bad length"],
}

function quoteNext(s: Scope, kind: LayerKind, words: number): Next {
  s.packet.quoting = true
  const size = words * (kind === "ipv6" ? 8 : 4)
  // rfc 4884: when the quote's length is given, extension objects follow it
  return size > 0 && size < s.left
    ? { to: kind, end: s.pos + size, rest: "icmp-extension" }
    : { to: kind }
}

export function icmp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const type = s.u8("Type", (v) => `${v} (${ICMP_TYPES[v] ?? "unknown"})`)
  const code = s.u8("Code", (v) => {
    const name = ICMP_CODES[type]?.[v]
    return name ? `${v} (${name})` : String(v)
  })
  s.checksum("ICMP", start, s.end)
  const name = ICMP_TYPES[type] ?? `type ${type}`
  const reason = ICMP_CODES[type]?.[code]
  layer.value = reason ? `${name}, ${reason}` : name
  packet.say("ICMP", `ICMP ${name}${reason ? ` (${reason})` : ""}`)
  if (type === 0 || type === 8 || (type >= 13 && type <= 18)) {
    const id = s.u16("Identifier")
    const sequence = s.u16("Sequence")
    if (type === 13 || type === 14) {
      const clock = (v: number) =>
        v >= 0x80000000 ? `${v} (not UTC)` : `${(v / 3600000).toFixed(3)} h past midnight UTC`
      for (const label of ["Originated", "Received", "Transmitted"]) s.u32(label, clock)
    } else if (type === 17 || type === 18) {
      s.ip("Mask", 4)
    }
    const size = s.left
    if (size > 0) s.raw("Data", size, (b) => ({ value: preview(b), note: sizeText(size) }))
    layer.value += `, id ${id}, sequence ${sequence}`
    if (type === 8 || type === 0) {
      packet.say(
        "ICMP",
        `Ping ${type === 8 ? "request" : "reply"} (ICMP ${name})`,
        `, sequence ${sequence}, ${packet.dataText(size + packet.missing)}`
      )
    }
    return
  }
  if (type === 5) {
    const gateway = s.ip("Better gateway", 4)
    packet.detail = `, use ${gateway} instead`
    return quoteNext(s, "ipv4", 0)
  }
  if (type === 3 || type === 11 || type === 12) {
    let words = 0
    if (type === 12) s.u8("Pointer")
    else s.u8("Unused")
    words = s.u8("Quote length", (v) => (v ? sizeText(v * 4) : "not given"))
    if (type === 3 && code === 4) {
      const mtu = s.u16("Next-hop MTU")
      packet.detail = `, the next hop takes at most ${sizeText(mtu)}`
    } else {
      s.u16("Unused")
    }
    return quoteNext(s, "ipv4", words)
  }
}

export function icmpExtension(s: Scope, layer: Field): Next | void {
  const start = s.pos
  s.bits("Version", 0, 4)
  s.skip(2)
  s.checksum("ICMP extension", start, s.end)
  const seen: string[] = []
  while (s.left >= 4) {
    const size = s.peek16()
    const kind = s.peek(2)
    s.group(
      kind === 1 ? "MPLS label stack" : `Object ${kind}`,
      size < 4 ? -1 : size,
      "",
      (object, field) => {
        object.u16("Length", sizeText)
        object.u8("Class")
        object.u8("Type")
        while (kind === 1 && object.left >= 4) {
          const label = object.bits("Label", 0, 20)
          object.bits("Traffic class", 20, 3)
          object.bits("Bottom of stack", 23, 1, (on) => (on ? "yes" : "no"))
          object.bits("TTL", 24, 8)
          object.skip(4)
          field.value += `${field.value ? ", " : ""}${label}`
        }
        if (object.left > 0) object.raw("Value", object.left, (b) => preview(b))
      }
    )
    seen.push(kind === 1 ? "MPLS labels" : `object ${kind}`)
  }
  layer.value = seen.join(", ")
}

const ICMPV6_TYPES: Record<number, string> = {
  1: "destination unreachable",
  2: "packet too big",
  3: "time exceeded",
  4: "parameter problem",
  128: "echo request",
  129: "echo reply",
  130: "multicast listener query",
  131: "multicast listener report",
  132: "multicast listener done",
  133: "router solicitation",
  134: "router advertisement",
  135: "neighbour solicitation",
  136: "neighbour advertisement",
  137: "redirect",
  143: "multicast listener report (v2)",
  155: "RPL control",
}
const ICMPV6_CODES: Record<number, string[]> = {
  1: [
    "no route",
    "blocked by a filter",
    "beyond the scope of the source",
    "address unreachable",
    "port unreachable",
    "source address failed policy",
    "route rejected",
  ],
  3: ["hop limit ran out in transit", "fragment reassembly timed out"],
  4: ["wrong header field", "unknown next header", "unknown option"],
}
const ND_OPTIONS: Record<number, string> = {
  1: "Source link address",
  2: "Target link address",
  3: "Prefix",
  4: "Redirected packet",
  5: "MTU",
  14: "Nonce",
  24: "Route",
  25: "DNS servers",
  31: "DNS search list",
  37: "Captive portal",
  38: "NAT64 prefix",
}
const PREFERENCE = ["medium", "high", "reserved", "low"]

// one dns name and where the next one starts; only dhcp option 119 may point back (rfc 3397)
function plainName(b: Uint8Array, at: number): { name: string; next: number } {
  const parts: string[] = []
  let next = 0
  let limit = at
  for (let i = at; i < b.length;) {
    const size = b[i++]
    if (size >= 0xc0) {
      const target = ((size & 0x3f) << 8) | (b[i] ?? 0xff)
      next ||= i + 1
      // always further back than before, so a circle ends
      if (target >= limit) return { name: "", next }
      i = limit = target
    } else if (size === 0) {
      return { name: parts.join("."), next: next || i }
    } else {
      parts.push(textOf(b.subarray(i, i + size)))
      i += size
    }
  }
  return { name: "", next: next || b.length }
}

export function plainNames(b: Uint8Array): string[] {
  const names: string[] = []
  for (let i = 0; i < b.length;) {
    const { name, next } = plainName(b, i)
    if (name) names.push(name)
    i = next
  }
  return names
}

function ndOptions(s: Scope): Record<number, string> {
  const seen: Record<number, string> = {}
  while (s.left >= 2) {
    const type = s.peek()
    const size = s.peek(1) * 8
    s.group(ND_OPTIONS[type] ?? `Option ${type}`, size || -1, "", (option, field) => {
      option.u8("Type")
      option.u8("Length", (v) => sizeText(v * 8))
      if ((type === 1 || type === 2) && option.left === 6) {
        field.value = option.mac("MAC")
      } else if (type === 3) {
        const prefix = option.u8("Prefix length")
        option.bits("On link", 0, 1, (v) => (v ? "yes" : "no"))
        option.bits("Autonomous addresses", 1, 1, (v) => (v ? "yes, hosts may use SLAAC" : "no"))
        option.skip(1)
        option.u32("Valid for", secondsText)
        option.u32("Preferred for", secondsText)
        option.u32("Reserved")
        field.value = `${option.ip("Prefix", 16)}/${prefix}`
      } else if (type === 5) {
        option.u16("Reserved")
        option.u32("MTU", (v) => (field.value = String(v)))
      } else if (type === 24) {
        const prefix = option.u8("Prefix length")
        option.bits("Preference", 3, 2, (v) => PREFERENCE[v])
        option.skip(1)
        option.u32("Lifetime", secondsText)
        option.raw("Prefix", option.left, (b) => {
          const full = new Uint8Array(16)
          full.set(b.subarray(0, 16))
          return (field.value = `${ipv6Text(full)}/${prefix}`)
        })
      } else if (type === 25) {
        option.u16("Reserved")
        option.u32("Lifetime", secondsText)
        const servers: string[] = []
        while (option.left >= 16) servers.push(option.ip("Server", 16))
        field.value = servers.join(", ")
      } else if (type === 31) {
        option.u16("Reserved")
        option.u32("Lifetime", secondsText)
        option.raw("Domains", option.left, (b) => (field.value = plainNames(b).join(", ")))
      } else if (option.left > 0) {
        option.raw("Value", option.left, (b) => (field.value = preview(b)))
      }
    })
    seen[type] = s.fields[s.fields.length - 1].value
  }
  return seen
}

export function icmpv6(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const type = s.u8("Type", (v) => `${v} (${ICMPV6_TYPES[v] ?? "unknown"})`)
  const code = s.u8("Code", (v) => {
    const name = ICMPV6_CODES[type]?.[v]
    return name ? `${v} (${name})` : String(v)
  })
  s.checksum("ICMPv6", start, s.end, 58)
  const name = ICMPV6_TYPES[type] ?? `type ${type}`
  const reason = ICMPV6_CODES[type]?.[code]
  layer.value = reason ? `${name}, ${reason}` : name
  packet.say("ICMPv6", `ICMPv6 ${name}${reason ? ` (${reason})` : ""}`)
  if (type === 128 || type === 129) {
    const id = s.u16("Identifier")
    const sequence = s.u16("Sequence")
    const size = s.left
    if (size > 0) s.raw("Data", size, (b) => ({ value: preview(b), note: sizeText(size) }))
    layer.value += `, id ${id}, sequence ${sequence}`
    packet.say(
      "ICMPv6",
      `Ping ${type === 128 ? "request" : "reply"} (ICMPv6 ${name})`,
      `, sequence ${sequence}, ${packet.dataText(size + packet.missing)}`
    )
  } else if (type >= 1 && type <= 4) {
    let words = 0
    if (type === 2) {
      packet.detail = `, the next hop takes at most ${sizeText(s.u32("MTU"))}`
    } else if (type === 4) {
      s.u32("Pointer")
    } else {
      words = s.u8("Quote length", (v) => (v ? sizeText(v * 8) : "not given"))
      s.raw("Unused", 3, (b) => hexBytes(b))
    }
    return quoteNext(s, "ipv6", words)
  } else if (type === 133) {
    s.u32("Reserved")
    ndOptions(s)
  } else if (type === 134) {
    s.u8("Hop limit for hosts")
    s.flags("Flags", 1, [
      [0, "managed addresses (DHCPv6)"],
      [1, "other settings (DHCPv6)"],
      [2, "home agent"],
      [5, "proxy"],
    ])
    s.pos -= 1
    s.bits("Router preference", 3, 2, (v) => PREFERENCE[v])
    s.skip(1)
    const lifetime = s.u16("Router lifetime", (v) =>
      v === 0 ? "0, not a default router" : secondsText(v)
    )
    s.u32("Reachable time", (v) => (v ? `${v} ms` : "not given"))
    s.u32("Retransmit timer", (v) => (v ? `${v} ms` : "not given"))
    const seen = ndOptions(s)
    packet.detail = `${seen[3] ? `, prefix ${seen[3]}` : ""}${lifetime === 0 ? ", not a default router" : ""}`
  } else if (type === 135 || type === 136 || type === 137) {
    if (type === 136) {
      s.flags("Flags", 4, [
        [0, "router"],
        [1, "solicited"],
        [2, "override"],
      ])
    } else {
      s.u32("Reserved")
    }
    const target = s.ip("Target", 16)
    if (type === 137) s.ip("Destination", 16)
    const seen = ndOptions(s)
    packet.name(target)
    packet.detail =
      type === 135
        ? `, asking who has ${target}`
        : type === 136
          ? `, ${target} is at ${seen[2] ?? "the sender"}`
          : `, use ${target} instead`
    layer.value = `${name} for ${target}`
  } else if (type >= 130 && type <= 132) {
    const newer = type === 130 && s.left >= 24
    s.u16("Maximum response delay", (v) => `${newer ? floatCode(v, 12) : v} ms`)
    s.u16("Reserved")
    const group = s.ip("Group", 16)
    if (type !== 130) packet.detail = `, group ${group}`
    if (type === 130 && s.left >= 4) {
      s.bits("Suppress router processing", 4, 1, (v) => (v ? "yes" : "no"))
      s.bits("Robustness", 5, 3)
      s.skip(1)
      s.u8("Query interval", (v) => `${floatCode(v, 4)} s`)
      const count = s.u16("Number of sources")
      for (let i = 0; i < count; i++) s.ip("Source", 16)
    }
  } else if (type === 143) {
    s.u16("Reserved")
    const groups = groupRecords(s, s.u16("Number of records"), 16)
    packet.detail = groups.length ? `, ${groups.join(", ")}` : ""
  }
}

const RECORD_TYPES = [
  "",
  "only these sources",
  "all but these sources",
  "changed to only these sources",
  "changed to all but these sources",
  "allow new sources",
  "block old sources",
]

const sourceList = (from: readonly string[]) =>
  from.length > 3 ? `${from.slice(0, 3).join(", ")} and ${from.length - 3} more` : listText(from)

// igmpv3 and mldv2 write a large value as a small floating point number (rfc 3376, 3810)
const floatCode = (code: number, bits: 4 | 12) => {
  const exponent = (code >> bits) & 7
  return code >> (bits + 3) ? ((code & (2 ** bits - 1)) | (2 ** bits)) * 2 ** (exponent + 3) : code
}

function groupRecords(s: Scope, count: number, size: 4 | 16): string[] {
  const groups: string[] = []
  for (let i = 0; i < count; i++) {
    const aux = s.peek(1) * 4
    const sources = s.peek16(2)
    s.group(
      "Group record",
      sources < 0 ? 4 + size : 4 + size + sources * size + aux,
      "",
      (r, field) => {
        const type = r.u8("Record type", (v) => `${v} (${RECORD_TYPES[v] ?? "unknown"})`)
        r.u8("Auxiliary length")
        r.u16("Number of sources")
        const group = r.ip("Group", size)
        const from: string[] = []
        for (let j = 0; j < sources; j++) from.push(r.ip("Source", size))
        // "only these" with an empty list is how a host leaves
        const leaving = (type === 3 || type === 1) && sources === 0
        field.value =
          type === 6
            ? `blocking ${sourceList(from)} for ${group}`
            : `${leaving ? "leaving" : "joining"} ${group}`
        groups.push(field.value)
      }
    )
  }
  return groups
}

const IGMP_TYPES: Record<number, string> = {
  0x11: "membership query",
  0x12: "membership report (v1)",
  0x13: "DVMRP",
  0x14: "PIM version 1",
  0x15: "Cisco trace",
  0x16: "membership report",
  0x17: "leave group",
  0x1e: "multicast traceroute answer",
  0x1f: "multicast traceroute",
  0x22: "membership report (v3)",
  0x30: "multicast router advertisement",
  0x31: "multicast router solicitation",
  0x32: "multicast router termination",
}
// the rest of these is a group; other protocols that borrow the header put something else there
const ONE_GROUP = [0x11, 0x12, 0x16, 0x17]

export function igmp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const type = s.u8("Type", (v) => `${hex(v, 2)} (${IGMP_TYPES[v] ?? "unknown"})`)
  const newer = type === 0x11 && s.left >= 11
  if (ONE_GROUP.includes(type))
    s.u8("Maximum response time", (v) => `${(newer ? floatCode(v, 4) : v) / 10} s`)
  else s.u8(type === 0x22 ? "Reserved" : "Code")
  s.checksum("IGMP", start, s.end)
  layer.value = IGMP_TYPES[type] ?? `type ${hex(type, 2)}`
  packet.say("IGMP", `IGMP ${layer.value}`)
  if (type === 0x22) {
    s.u16("Reserved")
    const groups = groupRecords(s, s.u16("Number of records"), 4)
    packet.detail = groups.length ? `, ${groups.join(", ")}` : ""
    return
  }
  if (!ONE_GROUP.includes(type)) return
  const group = s.ip("Group", 4)
  packet.detail = group === "0.0.0.0" ? ", for every group" : `, group ${group}`
  if (type === 0x11 && s.left >= 4) {
    s.bits("Suppress router processing", 4, 1, (v) => (v ? "yes" : "no"))
    s.bits("Robustness", 5, 3)
    s.skip(1)
    s.u8("Query interval", (v) => `${floatCode(v, 4)} s`)
    const count = s.u16("Number of sources")
    for (let i = 0; i < count; i++) s.ip("Source", 4)
  }
}

const OSPF_TYPES = [
  "",
  "hello",
  "database description",
  "link state request",
  "link state update",
  "link state acknowledgment",
]

export function ospf(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const version = s.u8("Version")
  const type = s.u8("Type", (v) => `${v} (${OSPF_TYPES[v] ?? "unknown"})`)
  const length = s.u16("Length", sizeText)
  const router = ipText(s.raw("Router ID", 4, ipText))
  const area = ipText(s.raw("Area", 4, ipText))
  const end = Math.min(s.end, start + length)
  layer.label = `OSPFv${version}`
  layer.value = `${OSPF_TYPES[type] ?? `type ${type}`}, router ${router}, area ${area}`
  packet.say(
    `OSPFv${version}`,
    `OSPFv${version} ${OSPF_TYPES[type] ?? `type ${type}`}`,
    `, router ${router} in area ${area}`
  )
  if (version === 3) {
    // an authentication trailer replaces the checksum (rfc 7166)
    if (s.end > start + length) s.u16("Checksum", (v) => `${hex(v)}, unused with authentication`)
    else s.checksum("OSPF", start, start + length, 89)
    s.u8("Instance ID")
    s.u8("Reserved")
    if (type === 1) {
      s.u32("Interface ID")
      s.u8("Priority")
      s.raw("Options", 3, (b) => hexBytes(b))
      s.u16("Hello interval", secondsText)
      s.u16("Dead interval", secondsText)
      neighbours(s, end, layer)
    }
    return
  }
  if (version !== 2) return
  // the v2 checksum leaves out the eight authentication bytes
  const auth = s.peek16(2)
  s.u16("Checksum", (v) => {
    if (auth === 2) return `${hex(v)}, unused with cryptographic authentication`
    if (packet.quoting || start + length > packet.bytes.length) return `${hex(v)}, not checked`
    const sum = onesSum(
      packet.bytes,
      start + 24,
      start + length,
      onesSum(packet.bytes, start, start + 16)
    )
    if (sum === 0xffff) {
      packet.goodChecksums.push("OSPF")
      return `${hex(v)}, correct`
    }
    packet.report("broken", "The OSPF checksum is wrong.", { evidence: hex(v) })
    return { value: `${hex(v)}, wrong`, bad: true }
  })
  s.u16(
    "Authentication type",
    (v) => `${v} (${["none", "clear text password", "cryptographic"][v] ?? "unknown"})`
  )
  s.raw("Authentication", 8, (b) => (auth === 1 ? textOf(b).replace(/\.+$/, "") : hexBytes(b)))
  if (auth === 1)
    packet.report(
      "risk",
      "The OSPF password is readable: this area uses clear text authentication."
    )
  if (type === 1) {
    s.raw("Network mask", 4, ipText)
    s.u16("Hello interval", secondsText)
    s.u8("Options", (v) => hex(v, 2))
    s.u8("Priority")
    s.u32("Dead interval", secondsText)
    neighbours(s, end, layer)
  }
}

function neighbours(s: Scope, end: number, layer: Field) {
  const designated = ipText(s.raw("Designated router", 4, ipText))
  s.raw("Backup designated router", 4, ipText)
  const seen: string[] = []
  while (s.pos + 4 <= end) seen.push(ipText(s.raw("Neighbour", 4, ipText)))
  layer.value += `, ${seen.length ? plural(seen.length, "neighbour") : "no neighbours yet"}`
  s.packet.detail += `, designated router ${designated}, ${seen.length ? `neighbours ${seen.join(", ")}` : "no neighbours yet"}`
}

export function vrrp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const version = s.bits("Version", 0, 4)
  s.bits("Type", 4, 4, (v) => (v === 1 ? "1 (advertisement)" : String(v)))
  s.skip(1)
  const id = s.u8("Virtual router ID")
  const priority = s.u8("Priority", (v) =>
    v === 255 ? "255 (owns the address)" : v === 0 ? "0 (giving up the role)" : String(v)
  )
  const count = s.u8("Number of addresses")
  if (version === 3) {
    s.bits("Interval", 4, 12, (v) => `${v / 100} s`)
    s.skip(2)
  } else {
    s.u8("Authentication type")
    s.u8("Interval", secondsText)
  }
  const size = version === 3 && packet.pseudo?.source.length === 16 ? 16 : 4
  // over ipv4, rfc 5798 counts the pseudo header and rfc 9568 does not; routers do either
  s.checksum("VRRP", start, s.end, version === 3 ? 112 : undefined, size === 4)
  const addresses: string[] = []
  for (let i = 0; i < count; i++) addresses.push(s.ip("Virtual address", size))
  if (version === 2 && s.left >= 8) s.raw("Authentication data", 8, (b) => preview(b))
  layer.label = `VRRPv${version}`
  layer.value = `router ${id}, priority ${priority}, ${addresses.join(", ")}`
  packet.say(
    `VRRPv${version}`,
    `VRRPv${version} advertisement`,
    `, virtual router ${id} holds ${addresses.join(", ") || "no address"} at priority ${priority}`
  )
}

const GRE_FLAGS = [
  [0, "checksum"],
  [1, "routing"],
  [2, "key"],
  [3, "sequence"],
  [4, "strict source route"],
  [8, "acknowledgment"],
] as const

export function gre(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const start = s.pos
  const flags = s.flags("Flags", 2, GRE_FLAGS)
  s.pos -= 2
  const version = s.bits("Version", 13, 3, (v) => (v === 1 ? "1 (PPTP)" : String(v)))
  s.skip(2)
  const parts: string[] = []
  const type = s.peek16()
  const next = greNext(s, type)
  if (flags.has("checksum")) {
    s.checksum("GRE", start, s.end)
    s.u16("Reserved")
  }
  if (flags.has("key")) {
    if (version === 1) {
      s.u16("Payload length", sizeText)
      parts.push(`call ${s.u16("Call ID")}`)
    } else {
      parts.push(`key ${s.u32("Key")}`)
    }
  }
  if (flags.has("sequence")) parts.push(`sequence ${s.u32("Sequence")}`)
  if (flags.has("acknowledgment")) s.u32("Acknowledgment")
  layer.value = parts.join(", ") || next.name
  packet.tunnelName = `GRE${parts.length ? ` (${parts[0]})` : ""}`
  packet.say("GRE", `GRE tunnel carrying ${next.name}`)
  if (type === 0x88be && flags.has("sequence") && s.left >= 8) {
    s.bits("ERSPAN version", 0, 4, (v) => String(v + 1))
    s.bits("VLAN", 4, 12)
    s.bits("Session ID", 22, 10)
    s.bits("Port index", 44, 20)
    s.skip(8)
  }
  return next.to && { to: next.to }
}

function greNext(s: Scope, type: number): { name: string; to?: LayerKind } {
  const special: Record<number, { name: string; to?: LayerKind }> = {
    0x88be: { name: "ERSPAN", to: "ethernet" },
    0x2000: { name: "CDP", to: "cdp" },
    0x2001: { name: "NHRP" },
  }
  const known = special[type] ?? ETHERTYPES[type] ?? { name: hex(Math.max(type, 0)) }
  s.u16("Protocol", (v) => `${hex(v)} (${known.name})`)
  return known
}
