import { digest } from "@/lib/hash"
import {
  clip,
  endpointText,
  hex,
  hexBytes,
  looksLikeText,
  plural,
  preview,
  secondsText,
  sizeText,
  textOf,
} from "./format"
import { addressPart, type Packet, type Scope } from "./scope"
import type { Field, Next } from "./types"

const crc32 = (bytes: Uint8Array) => new DataView(digest("CRC32", bytes).buffer).getUint32(0)

export function data(s: Scope, layer: Field): Next | void {
  const size = s.left
  layer.value = sizeText(size)
  if (size > 0) s.raw(looksLikeText(s.rest) ? "Text" : "Bytes", size, (b) => preview(b, 48))
}

export function trailer(s: Scope, layer: Field): Next | void {
  const size = s.left
  const { bytes } = s.packet
  const isFrame = s.packet.firstLayer === "ethernet" && s.end === bytes.length
  // the frame check sequence is stored low byte first
  const check =
    isFrame && size >= 4
      ? ((bytes[s.end - 1] << 24) |
          (bytes[s.end - 2] << 16) |
          (bytes[s.end - 3] << 8) |
          bytes[s.end - 4]) >>>
        0
      : null
  const hasCheck = check !== null && check !== 0 && crc32(bytes.subarray(0, s.end - 4)) === check
  const padding = hasCheck ? size - 4 : size
  if (padding > 0) {
    s.raw("Padding", padding, (b) =>
      b.every((v) => v === 0) ? `${sizeText(b.length)} of zeros` : preview(b)
    )
  }
  if (hasCheck) {
    s.raw("Frame check sequence", 4, (b) => `${hexBytes(b)}, correct`)
    s.packet.goodChecksums.push("Ethernet frame check")
  }
  layer.value = [padding > 0 ? sizeText(padding) : "", hasCheck ? "frame check" : ""]
    .filter(Boolean)
    .join(" and ")
}

// seconds since 1900, or since 2036 once the top bit rolls over (rfc 4330 s3)
const ntpTime = (seconds: number, fraction: number) => {
  if (seconds === 0 && fraction === 0) return "not set"
  const unix = seconds - 2208988800 + (seconds < 0x80000000 ? 2 ** 32 : 0)
  return new Date(unix * 1000 + (fraction / 2 ** 32) * 1000)
    .toISOString()
    .replace("T", " ")
    .replace("Z", " UTC")
}
const NTP_MODES = [
  "reserved",
  "symmetric active",
  "symmetric passive",
  "client",
  "server",
  "broadcast",
  "control",
  "private",
]

export function ntp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  s.bits(
    "Leap warning",
    0,
    2,
    (v) => ["none", "61 second minute", "59 second minute", "clock not in sync"][v]
  )
  const version = s.bits("Version", 2, 3)
  const mode = s.bits("Mode", 5, 3, (v) => `${v} (${NTP_MODES[v]})`)
  s.skip(1)
  layer.value = `version ${version}, ${NTP_MODES[mode]}`
  const what = mode === 3 ? "request" : mode === 4 ? "reply" : `${NTP_MODES[mode]} message`
  packet.say("NTP", `NTP ${what}`)
  if (mode >= 6) {
    if (mode === 7)
      packet.report(
        "info",
        "NTP private mode (monlist) is what amplification attacks use. Few servers should answer it."
      )
    return
  }
  const stratum = s.u8("Stratum", (v) =>
    v === 0 ? "0 (not given)" : v === 1 ? "1 (primary clock)" : String(v)
  )
  const signed = (v: number) => (v > 127 ? v - 256 : v)
  s.u8("Poll interval", (v) => `${2 ** signed(v)} s`)
  s.u8("Precision", (v) => `${(2 ** signed(v) * 1e6).toPrecision(3)} µs`)
  const short = (v: number) => `${((v / 65536) * 1000).toFixed(3)} ms`
  s.u32("Root delay", short)
  s.u32("Root dispersion", short)
  const reference = s.raw("Reference", 4, (b) =>
    stratum > 1 ? addressPart(b).value : textOf(b).replace(/\.+$/, "") || "none"
  )
  let sent = ""
  for (const label of ["Reference time", "Originate time", "Receive time", "Transmit time"]) {
    s.raw(label, 8, (b) => {
      const view = new DataView(b.buffer, b.byteOffset, 8)
      sent = ntpTime(view.getUint32(0), view.getUint32(4))
      return sent
    })
  }
  if (mode === 4) {
    packet.detail = `, stratum ${stratum}${stratum === 1 ? ` (${textOf(reference).replace(/\.+$/, "")})` : ""}, clock says ${sent}`
  }
  if (s.left > 0) s.raw("Extensions and MAC", s.left, (b) => preview(b))
}

const STUN_METHODS: Record<number, string> = {
  1: "binding",
  3: "allocate",
  4: "refresh",
  6: "send",
  7: "data",
  8: "create permission",
  9: "channel bind",
}
const STUN_CLASSES = ["request", "indication", "success", "error"]
const STUN_ATTRIBUTES: Record<number, string> = {
  0x0001: "Mapped address",
  0x0006: "Username",
  0x0008: "Message integrity",
  0x0009: "Error",
  0x000a: "Unknown attributes",
  0x000d: "Lifetime",
  0x0012: "Peer address",
  0x0013: "Data",
  0x0014: "Realm",
  0x0015: "Nonce",
  0x0016: "Relayed address",
  0x0019: "Requested transport",
  0x001c: "Message integrity (SHA-256)",
  0x0020: "Mapped address (XOR)",
  0x0024: "Priority",
  0x0025: "Use this candidate",
  0x8022: "Software",
  0x8028: "Fingerprint",
  0x8029: "ICE controlled",
  0x802a: "ICE controlling",
  0x802b: "Response origin",
  0x802c: "Other address",
}

export function stun(s: Scope, layer: Field): Next | void {
  const base = s.pos
  const type = s.peek16()
  const kind = ((type >> 7) & 2) | ((type >> 4) & 1)
  const method = (type & 0xf) | ((type >> 1) & 0x70) | ((type >> 2) & 0xf80)
  const name = `${STUN_METHODS[method] ?? `method ${method}`} ${STUN_CLASSES[kind]}`
  s.u16("Type", (v) => `${hex(v)} (${name})`)
  const length = s.u16("Length", sizeText)
  const cookie = s.raw("Magic cookie", 4, (b) => hexBytes(b))
  const transaction = s.raw("Transaction ID", 12, (b) => hexBytes(b))
  const mask = Uint8Array.of(...cookie, ...transaction)
  layer.value = name
  s.packet.say("STUN", `STUN ${name}`)
  const end = Math.min(s.end, s.pos + length)
  while (s.pos + 4 <= end) {
    const code = s.peek16()
    const size = s.peek16(2)
    s.group(STUN_ATTRIBUTES[code] ?? `Attribute ${hex(code)}`, 4 + size, "", (item, field) => {
      item.u16("Type", (v) => hex(v))
      item.u16("Length", sizeText)
      if ([0x01, 0x12, 0x16, 0x20, 0x802b, 0x802c].includes(code) && item.left >= 8) {
        const hidden = code === 0x20 || code === 0x12 || code === 0x16
        item.u8("Reserved")
        const family = item.u8("Family", (v) => `${v} (${v === 1 ? "IPv4" : "IPv6"})`)
        const port =
          item.u16("Port", (v) => String(hidden ? v ^ 0x2112 : v)) ^ (hidden ? 0x2112 : 0)
        item.raw("Address", family === 1 ? 4 : 16, (b) => {
          const shown = addressPart(hidden ? b.map((byte, i) => byte ^ mask[i]) : b)
          field.value = endpointText(shown.value, port)
          field.entity = shown.entity
          if (code === 0x20) {
            s.packet.detail = `, the client appears as ${field.value}`
            s.packet.name(shown.value)
          }
          return shown
        })
      } else if (code === 0x09 && item.left >= 4) {
        item.u16("Reserved")
        const value = item.bits("Class", 5, 3) * 100 + item.bits("Number", 8, 8)
        item.skip(2)
        const reason = item.left > 0 ? textOf(item.raw("Reason", item.left, textOf)) : ""
        field.value = `${value} ${reason}`.trim()
        s.packet.detail = `, ${field.value}`
      } else if (code === 0x8028 && item.left === 4) {
        const wanted = (crc32(s.packet.bytes.subarray(base, item.pos - 4)) ^ 0x5354554e) >>> 0
        item.u32("Value", (v) => {
          field.value = v === wanted ? "correct" : "wrong"
          return { value: `${hex(v, 8)}, ${field.value}`, bad: v !== wanted }
        })
      } else if (code === 0x0d && item.left === 4) {
        item.u32("Seconds", (v) => (field.value = secondsText(v)))
      } else if (item.left > 0) {
        item.raw("Value", item.left, (b) => (field.value = preview(b)))
      }
    })
    const padding = (4 - (size % 4)) % 4
    if (padding > 0 && s.left >= padding) s.skip(padding)
  }
}

const HTTP_METHODS =
  /^(GET|HEAD|POST|PUT|DELETE|CONNECT|OPTIONS|TRACE|PATCH|PROPFIND|PRI|NOTIFY|M-SEARCH|SUBSCRIBE|INVITE|ACK|BYE|CANCEL|REGISTER|PRACK|UPDATE|INFO|REFER|MESSAGE|PUBLISH|ANNOUNCE|DESCRIBE|SETUP|PLAY|TEARDOWN) \S+ (HTTP|SIP|RTSP)\/\d/
const HTTP_ANSWER = /^(HTTP|SIP|RTSP)\/\d(\.\d)? \d{3}/

export function looksLikeHttp(bytes: Uint8Array): boolean {
  const first = bytes[0]
  if (first < 0x41 || first > 0x5a) return false
  const line = String.fromCharCode(...bytes.subarray(0, 2048))
  return HTTP_METHODS.test(line) || HTTP_ANSWER.test(line)
}

function secret(packet: Packet, field: Field, name: string) {
  const [scheme, value = ""] = field.value.split(/\s+/, 2)
  if (/^basic$/i.test(scheme)) {
    try {
      field.note = `Decodes to ${atob(value)}`
      packet.report("risk", "This request carries a user name and password in clear text.", {
        evidence: `${name}: Basic, which is base64 and not encryption`,
      })
    } catch {
      field.note = "Not valid base64."
    }
  } else if (/^(bearer|token)$/i.test(scheme)) {
    packet.report("risk", "This request carries its login in clear text.", {
      evidence: `${name}: ${scheme}`,
      why: "Anyone on the path can copy it and use it until it expires.",
    })
  }
}

export function http(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const { bytes } = packet
  const readLine = () => {
    const at = bytes.indexOf(10, s.pos)
    const next = at < 0 || at >= s.end ? s.end : at + 1
    return { size: next - s.pos, text: textOf(bytes.subarray(s.pos, next)).replace(/\.{1,2}$/, "") }
  }
  const first = readLine()
  const answer = HTTP_ANSWER.test(first.text)
  s.put(answer ? "Status line" : "Request line", first.size, first.text)
  const [a = "", b = "", ...others] = first.text.split(" ")
  const family = /(HTTP|SIP|RTSP)\//.exec(first.text)?.[1] ?? "HTTP"
  const headers = new Map<string, string>()
  while (s.left > 0) {
    const { size, text } = readLine()
    if (size <= 2 && text === "") {
      s.put("End of headers", size, "blank line")
      break
    }
    const colon = text.indexOf(":")
    if (colon <= 0) {
      s.put("Text", size, clip(text, 200))
      continue
    }
    const name = text.slice(0, colon)
    const value = text.slice(colon + 1).trim()
    headers.set(name.toLowerCase(), value)
    const field = s.put(name, size, value)
    if (/^(proxy-)?authorization$/i.test(name)) secret(packet, field, name)
  }
  const service =
    family === "HTTP" &&
    (packet.flow?.destination.port === 1900 || packet.flow?.source.port === 1900)
      ? "SSDP"
      : family
  layer.label = service
  const host = headers.get("host") ?? ""
  const target = family === "HTTP" && !b.startsWith("http") && b.startsWith("/") ? `${host}${b}` : b
  layer.value = answer ? `${b} ${others.join(" ")}`.trim() : `${a} ${clip(target, 120)}`
  const type = headers.get("content-type")
  packet.say(
    service,
    answer ? `${service} answer ${layer.value}` : `${service} ${a} request`,
    answer ? (type ? `, ${type}` : "") : ` for ${clip(target, 120)}`
  )
  if (host) packet.name(host.replace(/:\d+$/, ""))
  if (s.left > 0)
    s.raw("Body", s.left, (body) => ({ value: preview(body, 60), note: sizeText(body.length) }))
}

export function ssh(s: Scope, layer: Field): Next | void {
  s.raw("Banner", s.left, (b) => (layer.value = textOf(b).replace(/\.{1,2}$/, "")))
  s.packet.say("SSH", "SSH version exchange", `, ${layer.value}`)
}

const SYSLOG_LEVELS = [
  "emergency",
  "alert",
  "critical",
  "error",
  "warning",
  "notice",
  "informational",
  "debug",
]

export function syslog(s: Scope, layer: Field): Next | void {
  const text = textOf(s.rest)
  const priority = /^<(\d{1,3})>/.exec(text)
  if (!priority) return
  const value = Number(priority[1])
  layer.value = `${SYSLOG_LEVELS[value & 7]}, facility ${value >> 3}`
  s.put("Priority", priority[0].length, `${value} (${layer.value})`)
  const message = s.left > 0 ? textOf(s.raw("Message", s.left, (b) => clip(textOf(b), 400))) : ""
  s.packet.say("Syslog", `Syslog ${SYSLOG_LEVELS[value & 7]} message`, `: ${clip(message, 120)}`)
}

const BGP_TYPES = ["", "open", "update", "notification", "keepalive", "route refresh"]
const BGP_ERRORS: Record<number, string> = {
  1: "message header error",
  2: "open message error",
  3: "update message error",
  4: "hold timer expired",
  5: "state machine error",
  6: "session ceased",
}
const BGP_CEASE = [
  "",
  "maximum prefixes reached",
  "administrative shutdown",
  "peer removed",
  "administrative reset",
  "connection rejected",
  "other configuration change",
  "connection collision",
  "out of resources",
  "hard reset",
  "BFD down",
]
const BGP_CAPABILITIES: Record<number, string> = {
  1: "Multiprotocol",
  2: "Route refresh",
  5: "Extended next hop",
  6: "Extended message",
  9: "Role",
  64: "Graceful restart",
  65: "Four byte AS numbers",
  69: "Additional paths",
  70: "Enhanced route refresh",
  71: "Long-lived graceful restart",
  73: "Host name",
}
const BGP_ATTRIBUTES: Record<number, string> = {
  1: "Origin",
  2: "AS path",
  3: "Next hop",
  4: "MED",
  5: "Local preference",
  6: "Atomic aggregate",
  7: "Aggregator",
  8: "Communities",
  9: "Originator ID",
  10: "Cluster list",
  14: "Reachable routes (multiprotocol)",
  15: "Withdrawn routes (multiprotocol)",
  16: "Extended communities",
  17: "AS4 path",
  18: "AS4 aggregator",
  26: "AIGP",
  32: "Large communities",
  35: "Only to customer",
}
const family = (v: number) =>
  `${v}${v === 1 ? " (IPv4)" : v === 2 ? " (IPv6)" : v === 25 ? " (L2VPN)" : ""}`

function prefixes(s: Scope, label: string, size: 4 | 16 = 4): string[] {
  const found: string[] = []
  // peers that agreed on additional paths put a number before each prefix, and nothing here says so
  const fits = (extra: number) => {
    let at = 0
    let defaults = 0
    while (at < s.left) {
      const length = s.peek(at + extra)
      if (length < 0 || length > size * 8 || (length === 0 && ++defaults > 1)) return false
      at += extra + 1 + Math.ceil(length / 8)
    }
    return at === s.left
  }
  const hasPath = !fits(0) && fits(4)
  while (s.left > 0) {
    const path = hasPath ? s.u32("Path ID") : null
    const length = s.peek()
    s.raw(label, 1 + Math.ceil(length / 8), (b) => {
      const full = new Uint8Array(size)
      full.set(b.subarray(1, 1 + size))
      found.push(`${addressPart(full).value}/${length}${path === null ? "" : ` (path ${path})`}`)
      return { value: found[found.length - 1], bad: length > size * 8 }
    })
  }
  return found
}

function asPath(s: Scope): string {
  const parts: string[] = []
  // nothing in the message says which width is in use, so take the one that fits
  const fits = (width: number) => {
    let at = 0
    while (at < s.left) at += 2 + Math.max(0, s.peek(at + 1)) * width
    return at === s.left
  }
  const width = fits(4) ? 4 : 2
  while (s.left >= 2) {
    const kind = s.u8("Segment type", (v) =>
      v === 1 ? "1 (set)" : v === 2 ? "2 (sequence)" : String(v)
    )
    const count = s.u8("AS count")
    const list: number[] = []
    for (let i = 0; i < count; i++) list.push(s.uint("AS", width))
    parts.push(kind === 1 ? `{${list.join(",")}}` : list.join(" "))
  }
  return parts.join(" ")
}

const firstOf = (routes: readonly string[]) =>
  `${routes.slice(0, 3).join(", ")}${routes.length > 3 ? ` and ${routes.length - 3} more` : ""}`

function bgpUpdate(s: Scope): string {
  const withdrawnSize = s.u16("Withdrawn routes length", sizeText)
  let withdrawn: string[] = []
  let announced: string[] = []
  let path = ""
  // rfc 4724: an update that withdraws nothing marks the end of the first full table
  let isEnd = false
  if (withdrawnSize > 0) {
    s.group("Withdrawn routes", withdrawnSize, "", (group, field) => {
      withdrawn = prefixes(group, "Prefix")
      field.value = withdrawn.join(", ")
    })
  }
  const size = s.u16("Path attributes length", sizeText)
  if (size > 0) {
    s.group("Path attributes", size, "", (group, field) => {
      const names: string[] = []
      field.open = true
      while (group.left >= 3) {
        const long = (group.peek() & 0x10) !== 0
        const code = group.peek(1)
        const length = long ? group.peek16(2) : group.peek(2)
        const name = BGP_ATTRIBUTES[code] ?? `Attribute ${code}`
        group.group(name, length + (long ? 4 : 3), "", (item, shown) => {
          item.flags("Flags", 1, [
            [0, "optional"],
            [1, "transitive"],
            [2, "partial"],
            [3, "extended length"],
          ])
          item.u8("Type")
          item.uint("Length", long ? 2 : 1, sizeText)
          if (code === 1)
            item.u8("Origin", (v) => (shown.value = ["IGP", "EGP", "incomplete"][v] ?? `${v}`))
          else if (code === 2 || code === 17) {
            shown.value = asPath(item) || "empty"
            path = shown.value
          } else if (code === 3 || code === 9) shown.value = item.ip("Address", 4)
          else if (code === 4 || code === 5) item.u32("Value", (v) => (shown.value = String(v)))
          else if (code === 8) {
            const list: string[] = []
            while (item.left >= 4) list.push(`${item.u16("AS")}:${item.u16("Value")}`)
            shown.value = list.join(", ")
          } else if (code === 32) {
            const list: string[] = []
            while (item.left >= 12) {
              list.push(`${item.u32("AS")}:${item.u32("Value 1")}:${item.u32("Value 2")}`)
            }
            shown.value = list.join(", ")
          } else if (code === 14 && item.left >= 5) {
            const afi = item.u16("Family", family)
            const safi = item.u8("Subfamily", (v) => `${v}${v === 1 ? " (unicast)" : ""}`)
            const hop = item.u8("Next hop length", sizeText)
            item.raw("Next hop", hop, (b) =>
              b.length === 32 ? addressPart(b.subarray(0, 16)) : addressPart(b)
            )
            item.u8("Reserved")
            if (safi === 1 && afi <= 2) {
              const found = prefixes(item, "Prefix", afi === 2 ? 16 : 4)
              announced.push(...found)
              shown.value = found.join(", ")
            } else {
              shown.value = `${family(afi)}, subfamily ${safi}`
              announced.push(`routes of family ${afi}/${safi}`)
            }
          } else if (code === 15 && item.left >= 3) {
            const afi = item.u16("Family", family)
            const safi = item.u8("Subfamily", (v) => `${v}${v === 1 ? " (unicast)" : ""}`)
            if (item.left === 0) {
              isEnd = true
              shown.value = "none, end of table"
            } else if (safi === 1 && afi <= 2) {
              const found = prefixes(item, "Prefix", afi === 2 ? 16 : 4)
              withdrawn.push(...found)
              shown.value = found.join(", ")
            } else {
              shown.value = `${family(afi)}, subfamily ${safi}`
              withdrawn.push(`routes of family ${afi}/${safi}`)
            }
          } else if (item.left > 0) item.raw("Value", item.left, (b) => (shown.value = preview(b)))
        })
        names.push(name.toLowerCase())
      }
      field.value = names.join(", ")
    })
  }
  if (s.left > 0) {
    s.group("Announced routes", s.left, "", (group, field) => {
      const found = prefixes(group, "Prefix")
      announced = [...found, ...announced]
      field.value = found.join(", ")
    })
  }
  const parts = [
    announced.length
      ? `announcing ${firstOf(announced)}${path && path !== "empty" ? ` via AS path ${path}` : ""}`
      : "",
    withdrawn.length ? `withdrawing ${firstOf(withdrawn)}` : "",
  ].filter(Boolean)
  const empty = size === 0 || isEnd ? "end of table" : "attributes only"
  return parts.join(", ") || empty
}

export function bgp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const seen: string[] = []
  let detail = ""
  // the message the detail came from, which need not be the first one
  let lead = ""
  const isMessage = () => s.left >= 19 && s.rest.subarray(0, 16).every((byte) => byte === 0xff)
  while (isMessage()) {
    const length = s.peek16(16)
    const type = s.peek(18)
    const name = BGP_TYPES[type] ?? `type ${type}`
    if (length > s.left) packet.goesOn("BGP message", s.left, length)
    seen.push(name)
    packet.say("BGP", `BGP ${lead || name}`, detail)
    s.group(
      `${name[0]?.toUpperCase()}${name.slice(1)}`,
      length < 19 ? -1 : length,
      "",
      (m, field) => {
        field.open = true
        m.raw("Marker", 16, (b) => (b.every((v) => v === 0xff) ? "all ones" : hexBytes(b)))
        m.u16("Length", sizeText)
        m.u8("Type", (v) => `${v} (${name})`)
        if (type === 1) {
          m.u8("Version")
          const as = m.u16("AS", (v) =>
            v === 23456 ? "23456 (stands in for a four byte AS)" : String(v)
          )
          const hold = m.u16("Hold time", secondsText)
          const id = m.ip("Router ID", 4)
          let number = as
          const size = m.u8("Parameters length", sizeText)
          if (size > 0) {
            m.group("Parameters", size, "", (all, group) => {
              const names: string[] = []
              while (all.left >= 2) {
                const kind = all.u8("Parameter", (v) => `${v}${v === 2 ? " (capabilities)" : ""}`)
                const stop = all.u8("Length", sizeText) + all.pos
                while (kind === 2 && all.pos + 2 <= Math.min(stop, all.end)) {
                  const code = all.peek()
                  const label = BGP_CAPABILITIES[code] ?? `Capability ${code}`
                  all.group(label, all.peek(1) + 2, "", (cap, item) => {
                    cap.u8("Code")
                    cap.u8("Length", sizeText)
                    if (code === 65 && cap.left === 4)
                      number = cap.u32("AS", (v) => (item.value = String(v)))
                    else if (code === 1 && cap.left === 4) {
                      const afi = cap.u16("Family", family)
                      cap.u8("Reserved")
                      const safi = cap.u8("Subfamily", (v) => `${v}${v === 1 ? " (unicast)" : ""}`)
                      item.value = `${{ 1: "IPv4", 2: "IPv6", 25: "L2VPN" }[afi] ?? `family ${afi}`} ${{ 1: "unicast", 2: "multicast", 4: "labelled", 70: "EVPN", 128: "VPN" }[safi] ?? safi}`
                    } else if (cap.left > 0)
                      cap.raw("Value", cap.left, (b) => (item.value = preview(b)))
                  })
                  names.push(label.toLowerCase())
                }
                if (all.pos < stop) all.raw("Value", stop - all.pos, (b) => preview(b))
              }
              group.value = [...new Set(names)].join(", ")
            })
          }
          field.value = `AS${number}, router ${id}, hold ${hold} s`
          detail = `, AS${number} with router ID ${id}`
          lead = name
          packet.name(`AS${number}`)
        } else if (type === 2) {
          field.value = bgpUpdate(m)
          detail ||= `, ${field.value}`
          lead ||= name
        } else if (type === 3) {
          const code = m.u8("Error", (v) => `${v} (${BGP_ERRORS[v] ?? "unknown"})`)
          const sub = m.u8("Detail", (v) =>
            code === 6 && BGP_CEASE[v] ? `${v} (${BGP_CEASE[v]})` : `${v}`
          )
          const reason = (code === 6 && BGP_CEASE[sub]) || BGP_ERRORS[code] || `error ${code}`
          if (m.left > 0) m.raw("Data", m.left, (b) => preview(b))
          field.value = reason
          detail = `, ${reason}`
          lead = name
        }
      }
    )
  }
  if (s.left > 0) s.raw("Data", s.left, (b) => preview(b))
  layer.value = [...new Set(seen)].join(", ") || "part of a BGP stream"
  packet.say(
    "BGP",
    `BGP ${lead || (seen[0] ?? "data")}`,
    seen.length > 1 ? `${detail} (${plural(seen.length, "message")})` : detail
  )
}

const varint = (s: Scope, label: string) => {
  const size = 1 << (Math.max(0, s.peek()) >> 6)
  let value = 0
  s.raw(label, size, (b) => {
    value = b.reduce((sum, byte, i) => sum * 256 + (i === 0 ? byte & 0x3f : byte), 0)
    return String(value)
  })
  return value
}
const QUIC_VERSIONS: Record<number, string> = {
  0: "version negotiation",
  1: "QUIC v1",
  0x6b3343cf: "QUIC v2",
}
const quicVersion = (v: number) =>
  QUIC_VERSIONS[v] ??
  (v >>> 8 === 0xff0000
    ? `draft ${v & 0xff}`
    : (v & 0x0f0f0f0f) === 0x0a0a0a0a
      ? "GREASE"
      : hex(v, 8))

export function quic(s: Scope, layer: Field): Next | void {
  const { packet } = s
  if (s.peek() < 0x80) {
    s.raw("Protected packet", s.left, (b) => ({
      value: sizeText(b.length),
      note: "A short header packet gives no version, so QUIC is a guess from the port.",
    }))
    layer.value = "probably, short header"
    packet.say(
      "QUIC",
      "UDP datagram, probably QUIC",
      `, ${sizeText(s.end - s.start + packet.missing)} encrypted`
    )
    return
  }
  const seen: string[] = []
  let detail = ""
  // several long header packets can share one datagram
  while (s.left > 6 && s.peek() >= 0x80) {
    const version = s.peek16(1) * 65536 + s.peek16(3)
    const bits = (s.peek() >> 4) & 3
    const order =
      version === 0x6b3343cf
        ? ["retry", "initial", "0-RTT", "handshake"]
        : ["initial", "0-RTT", "handshake", "retry"]
    const name = version === 0 ? "version negotiation" : order[bits]
    s.bits("Header form", 0, 1, () => "long")
    s.bits("Fixed bit", 1, 1)
    s.bits("Packet type", 2, 2, () => name)
    s.bits("Protected bits", 4, 4)
    s.skip(1)
    s.u32("Version", (v) => `${hex(v, 8)} (${quicVersion(v)})`)
    const read = (label: string) => {
      const size = s.u8(`${label} length`, sizeText)
      return hexBytes(s.raw(label, size, (b) => hexBytes(b) || "empty"))
    }
    const target = read("Destination connection ID")
    read("Source connection ID")
    seen.push(name)
    detail ||=
      version === 0 ? "" : `, ${quicVersion(version)}, connection ${target || "without an ID"}`
    if (version === 0) {
      while (s.left >= 4) s.u32("Offered version", (v) => `${hex(v, 8)} (${quicVersion(v)})`)
      break
    }
    if (name === "retry") {
      const token = Math.max(0, s.left - 16)
      s.raw("Retry token", token, (b) => preview(b))
      s.raw("Integrity tag", s.left, (b) => hexBytes(b))
      break
    }
    if (name === "initial") {
      const token = varint(s, "Token length")
      if (token > 0) s.raw("Token", token, (b) => preview(b))
    }
    const size = varint(s, "Length")
    s.raw("Protected payload", Math.min(size, s.left), (b) => ({
      value: sizeText(b.length),
      note:
        name === "initial"
          ? "Holds the TLS hello, encrypted with keys that come from the connection ID."
          : undefined,
    }))
  }
  if (s.left > 0)
    s.raw("Rest", s.left, (b) =>
      b.every((v) => v === 0) ? `${sizeText(b.length)} of zeros` : sizeText(b.length)
    )
  layer.value = seen.join(", ")
  packet.say("QUIC", `QUIC ${seen[0]} packet`, detail)
}

const IKE_EXCHANGES: Record<number, string> = {
  2: "main mode",
  4: "aggressive mode",
  5: "informational",
  32: "quick mode",
  34: "IKE_SA_INIT",
  35: "IKE_AUTH",
  36: "CREATE_CHILD_SA",
  37: "INFORMATIONAL",
}

export function ike(s: Scope, layer: Field): Next | void {
  const initiator = hexBytes(s.raw("Initiator SPI", 8, (b) => hexBytes(b)))
  s.raw("Responder SPI", 8, (b) => (b.every((v) => v === 0) ? "not chosen yet" : hexBytes(b)))
  s.u8("Next payload")
  const major = s.bits("Major version", 0, 4)
  s.bits("Minor version", 4, 4)
  s.skip(1)
  const exchange = s.u8("Exchange", (v) => `${v} (${IKE_EXCHANGES[v] ?? "unknown"})`)
  const flags =
    major === 2
      ? s.flags("Flags", 1, [
          [2, "response"],
          [3, "higher version"],
          [4, "initiator"],
        ])
      : s.flags("Flags", 1, [
          [5, "authentication only"],
          [6, "commit"],
          [7, "encrypted"],
        ])
  s.u32("Message ID")
  s.u32("Length", sizeText)
  if (s.left > 0) s.raw("Payloads", s.left, (b) => preview(b))
  const name = IKE_EXCHANGES[exchange] ?? `exchange ${exchange}`
  layer.value = name
  s.packet.say(
    `IKEv${major}`,
    `IKEv${major} ${name}${major === 2 ? (flags.has("response") ? " response" : " request") : ""}`,
    `, SPI ${initiator}`
  )
}

// udp 4500 carries ike behind four zero bytes, keepalives of one byte, and esp
export function natT(s: Scope, layer: Field): Next | void {
  if (s.left === 1) {
    s.u8("Keepalive", (v) => hex(v, 2))
    layer.value = "keepalive"
    s.packet.say("NAT-T", "IPsec NAT keepalive")
    return
  }
  if (s.peek16() !== 0 || s.peek16(2) !== 0) {
    layer.value = "encrypted packet"
    return { to: "esp" }
  }
  s.u32("Non-ESP marker", () => "zero, so IKE follows")
  layer.value = "IKE"
  return { to: "ike" }
}

const WIREGUARD = ["", "handshake initiation", "handshake response", "cookie reply", "data"]

export function wireguard(s: Scope, layer: Field): Next | void {
  const type = s.u8("Type", (v) => `${v} (${WIREGUARD[v]})`)
  s.raw("Reserved", 3, (b) => hexBytes(b))
  s.u32(type === 4 || type === 3 ? "Receiver" : "Sender", (v) => hex(v, 8))
  if (type === 2) s.u32("Receiver", (v) => hex(v, 8))
  if (type === 4)
    s.raw("Counter", 8, (b) =>
      String(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true))
    )
  if (s.left > 0) s.raw("Encrypted", s.left, (b) => sizeText(b.length))
  layer.value = WIREGUARD[type]
  s.packet.say("WireGuard", `WireGuard ${WIREGUARD[type]}`)
}

const HSRP_MESSAGES = ["hello", "coup", "resign", "advertisement"]
const HSRP_INTERFACE = ["", "dormant", "passive", "active"]
const HSRP_STATES: Record<number, string> = {
  0: "initial",
  1: "learn",
  2: "listen",
  4: "speak",
  8: "standby",
  16: "active",
}

export function hsrp(s: Scope, layer: Field): Next | void {
  if (s.peek() !== 0) {
    s.packet.say("HSRP", "HSRP version 2 message")
    return
  }
  s.u8("Version")
  const kind = s.u8("Message", (v) => `${v} (${HSRP_MESSAGES[v] ?? "unknown"})`)
  s.packet.say("HSRP", `HSRP ${HSRP_MESSAGES[kind] ?? "message"}`)
  if (kind === 3) {
    s.u16("Type", (v) => (v === 1 ? "1 (interface state)" : String(v)))
    s.u16("Length", sizeText)
    const state = s.u8("State", (v) => `${v} (${HSRP_INTERFACE[v] ?? "unknown"})`)
    s.u8("Reserved")
    s.u16("Active groups")
    s.u16("Passive groups")
    layer.value = `interface ${HSRP_INTERFACE[state] ?? "state unknown"}`
    s.packet.detail = `, ${layer.value}`
    return
  }
  if (kind > 3) return
  const state = s.u8("State", (v) => `${v} (${HSRP_STATES[v] ?? "unknown"})`)
  s.u8("Hello time", secondsText)
  s.u8("Hold time", secondsText)
  const priority = s.u8("Priority")
  const group = s.u8("Group")
  s.u8("Reserved")
  s.raw("Password", 8, (b) => textOf(b).replace(/\.+$/, "") || "none")
  const address = s.ip("Virtual address", 4)
  layer.value = `group ${group}, ${HSRP_STATES[state] ?? "unknown"}, priority ${priority}`
  s.packet.detail = `, ${HSRP_STATES[state] ?? "unknown"} router for ${address} in group ${group} at priority ${priority}`
}

const BFD_STATES = ["admin down", "down", "init", "up"]
const BFD_REASONS = [
  "no diagnostic",
  "control detection time expired",
  "echo failed",
  "neighbour signalled down",
  "forwarding plane reset",
  "path down",
  "concatenated path down",
  "administratively down",
  "reverse concatenated path down",
]

export function bfd(s: Scope, layer: Field): Next | void {
  s.bits("Version", 0, 3)
  const reason = s.bits("Diagnostic", 3, 5, (v) => `${v} (${BFD_REASONS[v] ?? "unknown"})`)
  s.skip(1)
  const state = s.bits("State", 0, 2, (v) => `${v} (${BFD_STATES[v]})`)
  s.flags("Flags", 1, [
    [2, "poll"],
    [3, "final"],
    [4, "control plane independent"],
    [5, "authenticated"],
    [6, "demand"],
    [7, "multipoint"],
  ])
  s.u8("Detection multiplier")
  s.u8("Length", sizeText)
  s.u32("My discriminator", (v) => hex(v, 8))
  s.u32("Your discriminator", (v) => (v === 0 ? "not known yet" : hex(v, 8)))
  const interval = (v: number) => `${v / 1000} ms`
  s.u32("Minimum transmit interval", interval)
  s.u32("Minimum receive interval", interval)
  s.u32("Minimum echo interval", (v) => (v === 0 ? "echo not used" : interval(v)))
  if (s.left > 0) s.raw("Authentication", s.left, (b) => hexBytes(b))
  layer.value = `${BFD_STATES[state]}${reason ? `, ${BFD_REASONS[reason] ?? `code ${reason}`}` : ""}`
  s.packet.say("BFD", "BFD control packet", `, session ${layer.value}`)
}
