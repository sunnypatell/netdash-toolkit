import type { Finding } from "@/lib/findings"
import { isValidIPv4 } from "@/lib/network-utils"
import { asciiHost } from "@/lib/punycode"

// byte codec for dhcpv4 options: rfc 2132, 3046 (82), 3396 (long options), 3397 (119), 3442 (121)

export type OptionKind =
  | "ip"
  | "ips"
  | "text"
  | "u8"
  | "u16"
  | "u32"
  | "i32"
  | "seconds"
  | "bool"
  | "names"
  | "routes"
  | "client-id"
  | "codes"
  | "message"
  | "arch"
  | "relay"
  | "vendor"
  | "enterprise"
  | "fqdn"
  | "hex"

export interface OptionInfo {
  code: number
  name: string
  kind: OptionKind
  // what someone would type, for the options worth setting by hand
  example?: string
}

const option = (code: number, name: string, kind: OptionKind, example?: string): OptionInfo => ({
  code,
  name,
  kind,
  ...(example ? { example } : {}),
})

export const OPTIONS: readonly OptionInfo[] = [
  option(1, "Subnet mask", "ip", "255.255.255.0"),
  option(2, "Time offset", "i32"),
  option(3, "Router", "ips", "192.168.1.1"),
  option(4, "Time server", "ips"),
  option(5, "Name server (IEN 116)", "ips"),
  option(6, "DNS servers", "ips", "192.168.1.1, 9.9.9.9"),
  option(7, "Log server", "ips"),
  option(12, "Host name", "text", "printer-2"),
  option(13, "Boot file size", "u16"),
  option(15, "Domain name", "text", "corp.example.com"),
  option(17, "Root path", "text"),
  option(19, "IP forwarding", "bool"),
  option(23, "Default TTL", "u8"),
  option(26, "Interface MTU", "u16", "1400"),
  option(28, "Broadcast address", "ip", "192.168.1.255"),
  option(31, "Router discovery", "bool"),
  option(33, "Static routes (classful)", "ips"),
  option(35, "ARP cache timeout", "seconds"),
  option(42, "NTP servers", "ips", "192.168.1.5"),
  option(43, "Vendor-specific information", "vendor", "0x0104c0a8010a"),
  option(44, "WINS servers", "ips", "192.168.1.6"),
  option(46, "NetBIOS node type", "u8", "8"),
  option(47, "NetBIOS scope", "text"),
  option(50, "Requested address", "ip"),
  option(51, "Lease time", "seconds", "8h"),
  option(52, "Option overload", "u8"),
  option(53, "Message type", "message"),
  option(54, "Server identifier", "ip"),
  option(55, "Parameter request list", "codes"),
  option(56, "Message", "text"),
  option(57, "Maximum message size", "u16"),
  option(58, "Renewal time (T1)", "seconds"),
  option(59, "Rebinding time (T2)", "seconds"),
  option(60, "Vendor class", "text", "PXEClient"),
  option(61, "Client identifier", "client-id", "00:1a:2b:3c:4d:5e"),
  option(66, "TFTP server name", "text", "tftp.example.com"),
  option(67, "Boot file name", "text", "pxelinux.0"),
  option(77, "User class", "text"),
  option(80, "Rapid commit", "hex"),
  option(81, "Client FQDN", "fqdn"),
  option(82, "Relay agent information", "relay"),
  option(93, "Client architecture", "arch"),
  option(94, "Client network interface", "hex"),
  option(97, "Client machine identifier", "hex"),
  option(100, "POSIX time zone", "text"),
  option(101, "Time zone name", "text", "America/Toronto"),
  option(108, "IPv6-only preferred", "seconds", "30m"),
  option(114, "Captive portal", "text", "https://portal.example.com/api"),
  option(116, "Auto-configure", "bool"),
  option(118, "Subnet selection", "ip"),
  option(119, "Domain search", "names", "corp.example.com, example.com"),
  option(120, "SIP servers", "hex"),
  option(121, "Classless static routes", "routes", "10.0.0.0/8 via 192.168.1.1"),
  option(124, "Vendor-identifying class", "enterprise"),
  option(125, "Vendor-identifying information", "enterprise"),
  option(132, "VLAN ID (802.1Q, phones)", "hex"),
  option(138, "CAPWAP controllers", "ips", "192.168.1.10"),
  option(145, "Forcerenew nonce", "hex"),
  option(150, "TFTP server addresses", "ips", "10.0.0.5, 10.0.0.6"),
  option(240, "FortiManager address", "ips", "10.0.0.20"),
  option(241, "FortiManager name", "text", "fmg.example.com"),
  option(249, "Classless static routes (Microsoft)", "routes", "10.0.0.0/8 via 192.168.1.1"),
  option(252, "Proxy auto-config (WPAD)", "text", "http://wpad.example.com/wpad.dat"),
]

const BY_CODE = new Map(OPTIONS.map((info) => [info.code, info]))

export const optionInfo = (code: number): OptionInfo =>
  BY_CODE.get(code) ?? { code, name: "Unassigned or site-specific", kind: "hex" }

// ---- bytes ----

export const toHex = (data: Uint8Array | readonly number[], separator = ""): string =>
  Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join(separator)

// 0104.c0a8.010a, the way ios prints it
export const dottedHex = (data: Uint8Array): string =>
  toHex(data)
    .match(/.{1,4}/g)
    ?.join(".") ?? ""

const bytes = (values: readonly number[]) => Uint8Array.from(values)
const concat = (parts: ReadonlyArray<Uint8Array | readonly number[]>) =>
  bytes(parts.flatMap((part) => Array.from(part)))
const utf8 = (text: string) => new TextEncoder().encode(text)
const ipBytes = (address: string) => address.split(".").map(Number)
const ipText = (data: Uint8Array | readonly number[]) => Array.from(data).join(".")
const readUint = (data: Uint8Array) => data.reduce((value, byte) => value * 256 + byte, 0)
const uintBytes = (value: number, size: number) =>
  Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) % 256)
const isPrintable = (data: Uint8Array) => data.length > 0 && data.every((b) => b >= 32 && b < 127)
const latin = (data: Uint8Array) => String.fromCharCode(...data)

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string }
const good = <T>(value: T): Outcome<T> => ({ ok: true, value })
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error })

// every way hex gets written: a stream, colons, dashes, cisco dots, 0x01,0x04, or decimal lists
export function parseHex(text: string): Outcome<Uint8Array> {
  const tokens = text
    .replace(/["'{}()[\]]/g, " ")
    .replace(/\\x/gi, " 0x")
    .split(/[\s:,;.-]+/)
    .filter(Boolean)
  if (tokens.length === 0) return bad("Paste some hex, such as 0104c0a8010a.")

  const decimal =
    tokens.length > 1 &&
    tokens.some((token) => token.length === 3) &&
    tokens.every((token) => /^\d{1,3}$/.test(token) && Number(token) <= 255)
  if (decimal) return good(bytes(tokens.map(Number)))

  const bare = tokens.map((token) => token.replace(/^0x/i, ""))
  const stray = bare.join("").match(/[^0-9a-f]/i)
  if (stray) return bad(`"${stray[0]}" is not a hex digit. Use 0 to 9 and a to f.`)
  if (bare.length > 1 && bare.every((token) => token.length <= 2)) {
    return good(bytes(bare.map((token) => Number.parseInt(token, 16))))
  }
  const digits = bare.join("")
  if (digits.length % 2 !== 0) {
    return bad(`That is ${digits.length} hex digits. Bytes come in pairs, so one is missing.`)
  }
  return good(bytes((digits.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16))))
}

// ---- domain names (119) ----

const LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i

function toLabels(name: string): Outcome<string[]> {
  const trimmed = name.replace(/\.$/, "")
  const ascii = /[^\x21-\x7e]/.test(trimmed) ? asciiHost(trimmed) : trimmed
  const labels = ascii?.split(".")
  if (!ascii || !labels?.every((label) => LABEL.test(label))) {
    return bad(`"${name}" is not a domain name. Try one such as corp.example.com.`)
  }
  if (ascii.length > 253) return bad(`"${name}" is longer than the 253 characters DNS allows.`)
  return good(labels)
}

// rfc 1035 compression: a repeated ending becomes a two byte pointer to where it first appeared
export function encodeNames(names: readonly string[]): Outcome<Uint8Array> {
  const out: number[] = []
  const seen = new Map<string, number>()
  for (const name of names) {
    const labels = toLabels(name)
    if (!labels.ok) return labels
    let index = 0
    for (; index < labels.value.length; index++) {
      const rest = labels.value.slice(index).join(".").toLowerCase()
      const known = seen.get(rest)
      if (known !== undefined) {
        out.push(0xc0 | (known >> 8), known & 0xff)
        break
      }
      if (out.length < 0x4000) seen.set(rest, out.length)
      out.push(labels.value[index].length, ...utf8(labels.value[index]))
    }
    if (index === labels.value.length) out.push(0)
  }
  return good(bytes(out))
}

interface ReadName {
  name: string
  start: number
  end: number
  // where the first pointer in this name sends the reader
  pointer: number | null
}

export function decodeNames(data: Uint8Array): Outcome<ReadName[]> {
  const names: ReadName[] = []
  let position = 0
  while (position < data.length) {
    const start = position
    const labels: string[] = []
    let cursor = position
    let end: number | null = null
    let pointer: number | null = null
    // pointers may only go backwards, so a loop is impossible once each hop is lower than the last
    let floor = data.length
    for (;;) {
      if (cursor >= data.length) return bad("A name runs past the end of the option.")
      const length = data[cursor]
      if (length === 0) {
        end ??= cursor + 1
        break
      }
      if ((length & 0xc0) === 0xc0) {
        if (cursor + 1 >= data.length) return bad("A compression pointer is cut off.")
        const target = ((length & 0x3f) << 8) | data[cursor + 1]
        end ??= cursor + 2
        pointer ??= target
        if (target >= cursor || target >= floor) {
          return bad("A compression pointer does not point backwards.")
        }
        floor = target
        cursor = target
        continue
      }
      if (length > 63) return bad(`A label claims ${length} characters; the limit is 63.`)
      if (cursor + 1 + length > data.length) return bad("A name runs past the end of the option.")
      const label = data.slice(cursor + 1, cursor + 1 + length)
      if (!isPrintable(label)) return bad("A name holds bytes that are not text.")
      labels.push(latin(label))
      cursor += 1 + length
    }
    if (labels.length === 0) return bad("There is an empty name in the list.")
    names.push({ name: labels.join("."), start, end, pointer })
    position = end
  }
  return good(names)
}

// ---- classless routes (121, 249) ----

export interface ClasslessRoute {
  destination: string
  prefix: number
  gateway: string
}

const maskFor = (prefix: number) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0)
const addressValue = (address: string) => readUint(bytes(ipBytes(address)))
const addressText = (value: number) => ipText(uintBytes(value, 4))

function prefixFromMask(mask: string): number | null {
  const value = addressValue(mask)
  for (let prefix = 0; prefix <= 32; prefix++) if (maskFor(prefix) === value) return prefix
  return null
}

// "10.0.0.0/8 via 192.168.1.1", "ip route 10.0.0.0 255.0.0.0 192.168.1.1", "default 192.168.1.1"
export function parseRoute(line: string): Outcome<ClasslessRoute> {
  const words = line
    .replace(/^\s*(?:ip\s+route|route\s+add(?:\s+-net)?)\s+/i, "")
    .split(/\s*(?:->|=>|,)\s*|\s+/)
    .filter((word) => word && !/^(?:via|gw|gateway|mask|netmask)$/i.test(word))
  const example = "Write it as 10.0.0.0/8 via 192.168.1.1."
  if (words.length < 2) return bad(`"${line.trim()}" needs a destination and a gateway. ${example}`)

  let [target] = words
  let rest = words.slice(1)
  if (/^default$/i.test(target)) target = "0.0.0.0/0"
  const [destination, length] = target.split("/")
  if (!isValidIPv4(destination)) return bad(`"${target}" is not an IPv4 network. ${example}`)

  let prefix: number | null
  if (length !== undefined) {
    prefix = /^\d{1,2}$/.test(length) && Number(length) <= 32 ? Number(length) : null
  } else if (rest.length > 1 && isValidIPv4(rest[0])) {
    prefix = prefixFromMask(rest[0])
    rest = rest.slice(1)
  } else {
    return bad(`"${line.trim()}" has no prefix length. ${example}`)
  }
  if (prefix === null) return bad(`"${line.trim()}" has a mask that is not a prefix. ${example}`)

  const gateway = /^(?:on-?link|local|direct)$/i.test(rest[0]) ? "0.0.0.0" : rest[0]
  if (rest.length > 1 || !isValidIPv4(gateway)) {
    return bad(`"${rest.join(" ")}" is not a gateway address. ${example}`)
  }
  return good({
    destination: addressText((addressValue(destination) & maskFor(prefix)) >>> 0),
    prefix,
    gateway,
  })
}

export const encodeRoutes = (routes: readonly ClasslessRoute[]): Uint8Array =>
  concat(
    routes.map((route) => [
      route.prefix,
      ...ipBytes(route.destination).slice(0, Math.ceil(route.prefix / 8)),
      ...ipBytes(route.gateway),
    ])
  )

export function decodeRoutes(
  data: Uint8Array
): Outcome<Array<ClasslessRoute & { start: number; end: number }>> {
  const routes: Array<ClasslessRoute & { start: number; end: number }> = []
  let position = 0
  while (position < data.length) {
    const prefix = data[position]
    if (prefix > 32) return bad(`A route claims a /${prefix} network; the longest is /32.`)
    const octets = Math.ceil(prefix / 8)
    const end = position + 1 + octets + 4
    if (end > data.length) return bad("The last route is cut off.")
    const network = [...data.slice(position + 1, position + 1 + octets), 0, 0, 0, 0].slice(0, 4)
    routes.push({
      destination: ipText(network),
      prefix,
      gateway: ipText(data.slice(position + 1 + octets, end)),
      start: position,
      end,
    })
    position = end
  }
  return good(routes)
}

export const routeText = (route: ClasslessRoute) =>
  `${route.destination}/${route.prefix} via ${route.gateway === "0.0.0.0" ? "on-link" : route.gateway}`

// ---- encoding ----

export interface EncodedOption {
  code: number
  kind: OptionKind
  data: Uint8Array
  // the same value in words, for servers that take it that way
  values: string[]
}

export interface Encoded {
  options: EncodedOption[]
  // option 60 text these clients send, for servers that can match on it
  vendorClass?: string
  notes: Finding[]
}

const splitList = (text: string) => text.split(/[\s,;]+/).filter(Boolean)

function parseAddresses(text: string, one = false): Outcome<string[]> {
  const list = splitList(text)
  const wrong = list.find((address) => !isValidIPv4(address))
  if (list.length === 0) return bad("Enter an IPv4 address, such as 192.168.1.10.")
  if (wrong) return bad(`"${wrong}" is not an IPv4 address. Try one such as 192.168.1.10.`)
  if (one && list.length > 1) return bad("This option holds one address only.")
  if (list.length > 63) return bad(`One option holds 63 addresses at most; this is ${list.length}.`)
  return good(list)
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }
const FOREVER = 0xffffffff

// "8h", "1d 12h", "86400", "infinite"
export function parseSeconds(text: string): Outcome<number> {
  const trimmed = text.trim().toLowerCase()
  if (/^(?:infinite|infinity|forever)$/.test(trimmed)) return good(FOREVER)
  const parts = [...trimmed.matchAll(/(\d+)\s*([smhdw]?)[a-z]*\s*/g)]
  const consumed = parts.map((part) => part[0]).join("")
  const total = parts.reduce(
    (sum, [, amount, unit]) => sum + Number(amount) * (UNIT_SECONDS[unit] ?? 1),
    0
  )
  if (parts.length === 0 || consumed !== trimmed || total > FOREVER) {
    return bad(`"${text.trim()}" is not a length of time. Try 8h, 1d or 86400.`)
  }
  return good(total)
}

export function formatSeconds(seconds: number): string {
  if (seconds === FOREVER) return "infinite"
  const parts = (["d", "h", "m", "s"] as const).flatMap((unit) => {
    const size = UNIT_SECONDS[unit]
    const count = Math.floor(seconds / size)
    seconds %= size
    return count > 0 ? [`${count}${unit}`] : []
  })
  return parts.join(" ") || "0s"
}

const UINT_BYTES = { u8: 1, u16: 2, u32: 4 } as const

function encodeValue(code: number, kind: OptionKind, text: string): Outcome<EncodedOption> {
  const value = text.trim()
  const build = (data: Uint8Array, values: string[]): Outcome<EncodedOption> =>
    good({ code, kind, data, values })
  const asHex = (): Outcome<EncodedOption> => {
    const data = parseHex(value)
    return data.ok ? build(data.value, [toHex(data.value)]) : data
  }

  switch (kind) {
    case "ip":
    case "ips": {
      const list = parseAddresses(value, kind === "ip")
      return list.ok ? build(concat(list.value.map(ipBytes)), list.value) : list
    }
    case "u8":
    case "u16":
    case "u32": {
      const size = UINT_BYTES[kind]
      const number = Number(value)
      if (!/^\d+$/.test(value) || number >= 256 ** size) {
        return bad(
          `Option ${code} takes a whole number from 0 to ${(256 ** size - 1).toLocaleString("en-US")}.`
        )
      }
      return build(bytes(uintBytes(number, size)), [String(number)])
    }
    case "i32": {
      const number = Number(value)
      if (!/^-?\d+$/.test(value) || number !== (number | 0)) {
        return bad(`Option ${code} takes a whole number of seconds, such as -18000.`)
      }
      return build(bytes(uintBytes(number >>> 0, 4)), [String(number >>> 0)])
    }
    case "bool": {
      const on = /^(?:1|on|yes|true)$/i.test(value)
      if (!on && !/^(?:0|off|no|false)$/i.test(value)) return bad(`Option ${code} is on or off.`)
      return build(bytes([on ? 1 : 0]), [on ? "1" : "0"])
    }
    case "seconds": {
      const seconds = parseSeconds(value)
      return seconds.ok
        ? build(bytes(uintBytes(seconds.value, 4)), [String(seconds.value)])
        : seconds
    }
    case "names": {
      const names = splitList(value)
      if (names.length === 0) return bad("Enter a domain, such as corp.example.com.")
      const data = encodeNames(names)
      return data.ok ? build(data.value, names) : data
    }
    case "routes": {
      const routes: ClasslessRoute[] = []
      for (const line of value.split(/[\n;]+/).filter((part) => part.trim())) {
        const route = parseRoute(line)
        if (!route.ok) return route
        routes.push(route.value)
      }
      if (routes.length === 0) return bad("Enter a route, such as 10.0.0.0/8 via 192.168.1.1.")
      return build(
        encodeRoutes(routes),
        routes.map((route) => `${route.destination}/${route.prefix},${route.gateway}`)
      )
    }
    case "client-id": {
      const mac = value.replace(/[:.\s-]/g, "")
      if (/^[0-9a-f]{12}$/i.test(mac)) {
        const data = parseHex(`01${mac}`)
        return data.ok ? build(data.value, [toHex(data.value)]) : data
      }
      if (/^0x/i.test(value)) return asHex()
      if (!value) return bad("Enter a MAC address, some text, or hex that starts with 0x.")
      return build(concat([[0], utf8(value)]), [value])
    }
    case "text": {
      if (!value) return bad(`Option ${code} needs some text.`)
      if (/^0x[0-9a-f]+$/i.test(value)) return asHex()
      return build(utf8(value), [value])
    }
    default:
      return asHex()
  }
}

const note = (id: string, title: string, why?: string, fix?: string): Finding => ({
  id,
  severity: "info",
  title,
  ...(why ? { why } : {}),
  ...(fix ? { fix } : {}),
})

function lengthNotes(options: readonly EncodedOption[]): Finding[] {
  return options
    .filter((item) => item.data.length > 255)
    .map((item) => ({
      id: `long-${item.code}`,
      severity: "risk" as const,
      title: `Option ${item.code} is ${item.data.length} bytes, past the 255 one option can hold.`,
      why: "The server has to split it across repeated options (RFC 3396). Many servers and older clients do not.",
    }))
}

const finish = (
  options: EncodedOption[],
  notes: Finding[] = [],
  vendorClass?: string
): Outcome<Encoded> =>
  good({
    options,
    notes: [...lengthNotes(options), ...notes],
    ...(vendorClass ? { vendorClass } : {}),
  })

// ---- option 43 and friends, by the device that reads them ----

export const VENDOR_IDS = [
  "unifi",
  "cisco",
  "cisco-wifi7",
  "meraki",
  "aruba",
  "aruba-instant",
  "ruckus",
  "ruckus-zd",
  "fortiap",
  "fortimanager",
  "generic",
] as const
export type VendorId = (typeof VENDOR_IDS)[number]

export interface VendorProfile {
  label: string
  field: string
  example: string
  hint: string
  vendorClass?: string
}

export const VENDORS: Record<VendorId, VendorProfile> = {
  unifi: {
    label: "UniFi",
    field: "Controller address",
    example: "192.168.1.10",
    hint: "The address of the UniFi console or network application.",
    vendorClass: "ubnt",
  },
  cisco: {
    label: "Cisco WLC (Catalyst 9800, AireOS)",
    field: "Controller addresses",
    example: "192.168.10.5, 192.168.10.20",
    hint: "Management address of each controller, primary first.",
    vendorClass: "Cisco AP",
  },
  "cisco-wifi7": {
    label: "Cisco Wi-Fi 7 AP, run as Catalyst",
    field: "Controller addresses",
    example: "192.168.10.5",
    hint: "For 9170 series access points, which ship able to run either way.",
    vendorClass: "Cisco Wireless AP",
  },
  meraki: {
    label: "Cisco Wi-Fi 7 AP, run as Meraki",
    field: "Address to carry",
    example: "192.168.10.5",
    hint: "Cisco's format keeps an address in front of the byte that picks Meraki.",
    vendorClass: "Cisco Wireless AP",
  },
  aruba: {
    label: "Aruba campus AP",
    field: "Controller address",
    example: "192.168.20.5",
    hint: "Sent as text, not as four bytes.",
    vendorClass: "ArubaAP",
  },
  "aruba-instant": {
    label: "Aruba Instant with AirWave",
    field: "Group, AirWave address and key",
    example: "Branch:Store2,192.168.20.8,shared-key",
    hint: "Three parts with commas and no spaces: organisation, address, shared key.",
    vendorClass: "ArubaInstantAP",
  },
  ruckus: {
    label: "Ruckus SmartZone",
    field: "Controller addresses",
    example: "192.168.1.120",
    hint: "Control plane address of each SmartZone.",
    vendorClass: "Ruckus CPE",
  },
  "ruckus-zd": {
    label: "Ruckus ZoneDirector",
    field: "Controller addresses",
    example: "192.168.40.11",
    hint: "Address of each ZoneDirector.",
    vendorClass: "Ruckus CPE",
  },
  fortiap: {
    label: "FortiAP to FortiGate (option 138)",
    field: "FortiGate addresses",
    example: "192.168.1.99",
    hint: "FortiAP reads option 138 by default, highest priority first.",
  },
  fortimanager: {
    label: "FortiGate to FortiManager (240, 241)",
    field: "FortiManager address or name",
    example: "10.0.0.20",
    hint: "An address goes in option 240, a host name in 241.",
  },
  generic: {
    label: "Anything else, sub-options by hand",
    field: "Sub-options",
    example: "1 192.168.1.10\n2 text hello\n3 0x0fa0",
    hint: "One per line: a number, then an address, text, or hex that starts with 0x.",
  },
}

const addressOption = (code: number, list: readonly string[]): EncodedOption => ({
  code,
  kind: "ips",
  data: concat(list.map(ipBytes)),
  values: [...list],
})

const vendorOption = (data: Uint8Array): EncodedOption => ({
  code: 43,
  kind: "vendor",
  data,
  values: [toHex(data)],
})

const subOption = (type: number, data: Uint8Array): Outcome<Uint8Array> =>
  data.length > 255
    ? bad(`Sub-option ${type} is ${data.length} bytes; 255 is the most it can hold.`)
    : good(concat([[type, data.length], data]))

function parseSubOptions(text: string): Outcome<Uint8Array> {
  const parts: Uint8Array[] = []
  for (const line of text.split("\n").filter((part) => part.trim())) {
    const match = /^\s*(0x[0-9a-f]{1,2}|\d{1,3})\s*[:=\s]\s*(.*)$/i.exec(line)
    const type = match ? Number(match[1]) : Number.NaN
    if (!match || type > 255 || !match[2].trim()) {
      return bad(`"${line.trim()}" needs a number and a value, such as 1 192.168.1.10.`)
    }
    const typed = /^(ip|text|hex|u8|u16|u32)\s+(.+)$/i.exec(match[2].trim())
    const value = (typed ? typed[2] : match[2]).trim()
    const kind = (typed?.[1].toLowerCase() ??
      (/^0x/i.test(value)
        ? "hex"
        : splitList(value).every(isValidIPv4)
          ? "ip"
          : "text")) as OptionKind
    const encoded = encodeValue(type, kind === "ip" ? "ips" : kind, value)
    if (!encoded.ok) return encoded
    const part = subOption(type, encoded.value.data)
    if (!part.ok) return part
    parts.push(part.value)
  }
  return parts.length > 0 ? good(concat(parts)) : bad("Add a sub-option, such as 1 192.168.1.10.")
}

export function encodeVendor(vendor: VendorId, text: string): Outcome<Encoded> {
  const { vendorClass } = VENDORS[vendor]
  const shared = note(
    "vendor-class",
    vendorClass
      ? `These devices start option 60 with "${vendorClass}".`
      : "Option 43 means something different to every vendor.",
    "If other brands share the subnet, hand this out only to the devices that match."
  )
  const wrap = (data: Outcome<Uint8Array>, notes: Finding[] = [shared]) =>
    data.ok ? finish([vendorOption(data.value)], notes, vendorClass) : data

  switch (vendor) {
    case "generic":
      return wrap(parseSubOptions(text))
    case "aruba-instant": {
      const value = text.trim()
      if (value.split(",").length < 2 || /\s/.test(value)) {
        return bad("Use commas and no spaces, such as Branch,192.168.20.8,shared-key.")
      }
      return wrap(good(utf8(value)))
    }
    case "fortimanager": {
      const value = text.trim()
      if (splitList(value).every(isValidIPv4) && value) {
        const list = parseAddresses(value, true)
        return list.ok ? finish([addressOption(240, list.value)]) : list
      }
      const labels = toLabels(value)
      return labels.ok
        ? finish([{ code: 241, kind: "text", data: utf8(value), values: [value] }])
        : bad("Enter an address such as 10.0.0.20, or a name such as fmg.example.com.")
    }
  }

  const list = parseAddresses(text, vendor === "unifi" || vendor === "aruba")
  if (!list.ok) return list
  const packed = concat(list.value.map(ipBytes))
  switch (vendor) {
    case "unifi":
      return wrap(subOption(1, packed))
    case "cisco":
      return wrap(subOption(0xf1, packed))
    case "cisco-wifi7":
    case "meraki":
      return wrap(subOption(0xf3, concat([packed, [vendor === "meraki" ? 1 : 2]])), [
        shared,
        note(
          "f3",
          "Only the Cisco Wireless 9170 series reads the f3 form.",
          vendor === "meraki"
            ? "Meraki MR access points find the dashboard on their own and need no option 43."
            : "Older Cisco access points need the f1 form, so give them their own pool."
        ),
      ])
    case "aruba":
      return wrap(good(utf8(list.value[0])))
    case "ruckus":
      return wrap(subOption(6, utf8(list.value.join(","))))
    case "ruckus-zd":
      return wrap(subOption(3, utf8(list.value.join(","))))
    default:
      return finish([addressOption(138, list.value)])
  }
}

// ---- the other jobs ----

export function encodeRouteJob(text: string): Outcome<Encoded> {
  const primary = encodeValue(121, "routes", text)
  if (!primary.ok) return primary
  const { data, values } = primary.value
  const notes: Finding[] = []
  if (!values.some((value) => value.startsWith("0.0.0.0/0,"))) {
    const gateway = values.map((value) => value.split(",")[1]).find((ip) => ip !== "0.0.0.0")
    notes.push({
      id: "default-route",
      severity: "risk",
      title: "There is no default route in this list.",
      why: "A client that accepts option 121 must ignore the router in option 3 (RFC 3442), so it would lose its way out. Add the gateway as a route.",
      fix: `0.0.0.0/0 via ${gateway ?? "192.168.1.1"}`,
    })
  }
  notes.push(
    note(
      "option-249",
      "Option 249 carries the same bytes for older Windows clients.",
      "Windows Vista and later read 121. Send both only if something on the network still asks for 249."
    )
  )
  return finish([primary.value, { code: 249, kind: "routes", data, values }], notes)
}

export function encodeSearchJob(text: string): Outcome<Encoded> {
  const names = encodeValue(119, "names", text)
  if (!names.ok) return names
  const plain = names.value.values.reduce(
    (sum, name) => sum + name.replace(/\.$/, "").length + 2,
    0
  )
  const saved = plain - names.value.data.length
  return finish(
    [names.value],
    saved > 0
      ? [
          note(
            "compressed",
            `Shared endings are written once, which saves ${saved} ${saved === 1 ? "byte" : "bytes"}.`
          ),
        ]
      : []
  )
}

export function encodeBootJob(server: string, file: string): Outcome<Encoded> {
  const options: EncodedOption[] = []
  const notes: Finding[] = []
  const hosts = splitList(server)
  if (hosts.length === 0 && !file.trim()) return bad("Enter a TFTP server, a boot file, or both.")
  if (hosts.length > 0) {
    const name = hosts[0]
    if (!isValidIPv4(name)) {
      const labels = toLabels(name)
      if (!labels.ok) return labels
    }
    options.push({ code: 66, kind: "text", data: utf8(name), values: [name] })
    if (hosts.every(isValidIPv4)) {
      options.push(addressOption(150, hosts))
      notes.push(
        note(
          "66-or-150",
          "Option 66 is text and holds one server. Option 150 is addresses and can hold several.",
          "Cisco phones prefer 150. Most other phones and PXE clients read 66."
        )
      )
    } else if (hosts.length > 1) {
      return bad("Option 66 holds one name. To list several servers, give their addresses.")
    }
  }
  if (file.trim()) {
    options.push({ code: 67, kind: "text", data: utf8(file.trim()), values: [file.trim()] })
    notes.push(
      note(
        "bios-uefi",
        "BIOS and UEFI clients need different boot files.",
        "One option 67 cannot serve both. Match on option 93 (client architecture) if the network has each kind."
      )
    )
  }
  return finish(
    options.sort((a, b) => a.code - b.code),
    notes
  )
}

// one option per line: "42 10.0.0.1, 10.0.0.2"
export function encodeListJob(text: string): Outcome<Encoded> {
  const options: EncodedOption[] = []
  for (const line of text.split("\n").filter((part) => part.trim())) {
    const match = /^\s*(?:option\s+)?(\d{1,3})\s*[:=\s]\s*(.*)$/i.exec(line)
    const code = Number(match?.[1])
    if (!match || code < 1 || code > 254) {
      return bad(`"${line.trim()}" needs an option number from 1 to 254, then its value.`)
    }
    if (options.some((item) => item.code === code)) {
      return bad(`Option ${code} is listed twice. Put all its values on one line.`)
    }
    const known = BY_CODE.get(code)
    const value = match[2]
    const kind =
      known?.kind ??
      (/^0x/i.test(value) ? "hex" : splitList(value).every(isValidIPv4) ? "ips" : "text")
    const encoded = encodeValue(code, kind, value)
    if (!encoded.ok) return bad(`Option ${code}: ${encoded.error}`)
    options.push(encoded.value)
  }
  if (options.length === 0) return bad("Add an option, such as 42 192.168.1.5.")
  return finish(options)
}

// type, length, value; anything past 255 bytes repeats the code (rfc 3396)
export function toWire(options: ReadonlyArray<Pick<EncodedOption, "code" | "data">>): Uint8Array {
  return concat(
    options.flatMap(({ code, data }) => {
      const chunks: Uint8Array[] = []
      for (let start = 0; start === 0 || start < data.length; start += 255) {
        const part = data.slice(start, start + 255)
        chunks.push(concat([[code, part.length], part]))
      }
      return chunks
    })
  )
}

// ---- decoding ----

export interface Part {
  hex: string
  meaning: string
}

export interface DecodedOption {
  code: number
  name: string
  data: Uint8Array
  value: string
  parts: Part[]
  problem: string | null
}

type Reading = Pick<DecodedOption, "value" | "parts"> & { problem?: string }

const whole = (data: Uint8Array, value: string, problem?: string): Reading => ({
  value,
  parts: [{ hex: toHex(data, " "), meaning: value }],
  ...(problem ? { problem } : {}),
})

const wrongLength = (data: Uint8Array, expected: string): Reading =>
  whole(data, toHex(data, " "), `Expected ${expected}, but this is ${data.length} bytes.`)

const textOf = (data: Uint8Array): string => {
  const trimmed = data.at(-1) === 0 ? data.slice(0, -1) : data
  return isPrintable(trimmed) ? latin(trimmed) : new TextDecoder().decode(trimmed)
}

const macText = (data: Uint8Array) => toHex(data, ":")

const MESSAGES = [
  "",
  "Discover",
  "Offer",
  "Request",
  "Decline",
  "ACK",
  "NAK",
  "Release",
  "Inform",
  "Force renew",
]

const ARCHITECTURES: Record<number, string> = {
  0: "BIOS",
  6: "UEFI, 32-bit x86",
  7: "UEFI, 64-bit x86",
  9: "UEFI, 64-bit x86 (EBC)",
  10: "UEFI, 32-bit ARM",
  11: "UEFI, 64-bit ARM",
  15: "UEFI HTTP boot, 32-bit x86",
  16: "UEFI HTTP boot, 64-bit x86",
  19: "UEFI HTTP boot, 64-bit ARM",
}

interface SubOption {
  type: number
  data: Uint8Array
}

function readSubOptions(data: Uint8Array): SubOption[] | null {
  const items: SubOption[] = []
  let position = 0
  while (position < data.length) {
    // pxe and some vendors close the list with ff
    if (data[position] === 255 && position === data.length - 1 && items.length > 0) break
    const length = data[position + 1]
    if (length === undefined || position + 2 + length > data.length) return null
    items.push({ type: data[position], data: data.slice(position + 2, position + 2 + length) })
    position += 2 + length
  }
  return items.length > 0 ? items : null
}

const RELAY_NAMES: Record<number, string> = {
  1: "Circuit ID",
  2: "Remote ID",
  4: "DOCSIS device class",
  5: "Link selection",
  6: "Subscriber ID",
  9: "Vendor-specific",
  10: "Relay flags",
  11: "Server identifier override",
  12: "Relay agent ID",
  150: "Link selection (Cisco)",
  151: "Virtual subnet (VRF)",
  152: "Server identifier override (Cisco)",
}

function relayValue({ type, data }: SubOption): string {
  if ([5, 11, 150, 152].includes(type) && data.length === 4) return ipText(data)
  // catalyst default: format 0, length 4, vlan, module, port
  if (type === 1 && data.length === 6 && data[0] === 0 && data[1] === 4) {
    return `VLAN ${data[2] * 256 + data[3]}, module ${data[4]}, port ${data[5]}`
  }
  if (type === 2 && data.length === 8 && data[0] === 0 && data[1] === 6) {
    return `Switch ${macText(data.slice(2))}`
  }
  if (data.length > 2 && data[0] === 1 && data[1] === data.length - 2) {
    const inner = data.slice(2)
    if (isPrintable(inner)) return `"${latin(inner)}"`
  }
  if (isPrintable(data)) return `"${latin(data)}"`
  if (type === 2 && data.length === 6) return macText(data)
  return toHex(data, " ")
}

const subPart = (item: SubOption, meaning: string): Part => ({
  hex: toHex([item.type, item.data.length, ...item.data], " "),
  meaning,
})

function readRelay(data: Uint8Array): Reading {
  const items = readSubOptions(data)
  if (!items) return whole(data, toHex(data, " "), "The sub-option lengths do not add up.")
  const described = items.map((item) => {
    const name = RELAY_NAMES[item.type] ?? `Sub-option ${item.type}`
    return { item, text: `${name}: ${relayValue(item)}` }
  })
  return {
    value: described.map(({ text }) => text).join("; "),
    parts: described.map(({ item, text }) => subPart(item, text)),
  }
}

const PXE_SUBS: Record<number, string> = {
  6: "PXE discovery control",
  8: "PXE boot servers",
  9: "PXE boot menu",
  10: "PXE menu prompt",
  71: "PXE boot item",
}

function readVendor(data: Uint8Array, vendorClass?: string): Reading {
  if (isPrintable(data)) return whole(data, `Text: ${latin(data)}`)
  const items = readSubOptions(data)
  if (!items) return whole(data, toHex(data, " "))
  const pxe = vendorClass?.startsWith("PXEClient")
  const describe = ({ type, data: body }: SubOption): string => {
    const addresses = body.length > 0 && body.length % 4 === 0 ? body.length / 4 : 0
    const list = Array.from({ length: addresses }, (_, i) => ipText(body.slice(i * 4, i * 4 + 4)))
    const text = isPrintable(body) ? latin(body) : null
    if (pxe && PXE_SUBS[type]) return `${PXE_SUBS[type]}: ${toHex(body, " ")}`
    if (type === 0xf1 && addresses) return `Cisco controllers: ${list.join(", ")}`
    if (type === 0xf3 && body.length % 4 === 1 && body.length > 4) {
      const mode = { 1: "Meraki", 2: "Catalyst" }[body[body.length - 1]] ?? "unknown mode"
      const ips = Array.from({ length: (body.length - 1) / 4 }, (_, i) =>
        ipText(body.slice(i * 4, i * 4 + 4))
      )
      return `Cisco Wi-Fi 7: run as ${mode}, controllers ${ips.join(", ")}`
    }
    if ((type === 3 || type === 6) && text?.split(",").every(isValidIPv4)) {
      return `Ruckus ${type === 6 ? "SmartZone" : "ZoneDirector"}: ${text.replaceAll(",", ", ")}`
    }
    if (type === 1 && addresses === 1 && items.length === 1) return `UniFi controller: ${list[0]}`
    if (text && text.length > 2) return `Sub-option ${type}: "${text}"`
    if (addresses)
      return `Sub-option ${type}: ${toHex(body, " ")} (${list.join(", ")} as addresses)`
    return `Sub-option ${type}: ${toHex(body, " ") || "empty"}`
  }
  const parts = items.map((item) => subPart(item, describe(item)))
  return { value: parts.map((part) => part.meaning).join("; "), parts }
}

function readEnterprise(data: Uint8Array): Reading {
  const parts: Part[] = []
  let position = 0
  while (position < data.length) {
    const length = data[position + 4]
    if (length === undefined || position + 5 + length > data.length) {
      return whole(data, toHex(data, " "), "The vendor lengths do not add up.")
    }
    const enterprise = readUint(data.slice(position, position + 4))
    const body = data.slice(position + 5, position + 5 + length)
    parts.push({
      hex: toHex(data.slice(position, position + 5 + length), " "),
      meaning: `Enterprise ${enterprise}: ${isPrintable(body) ? `"${latin(body)}"` : toHex(body, " ")}`,
    })
    position += 5 + length
  }
  return { value: parts.map((part) => part.meaning).join("; "), parts }
}

function readClientId(data: Uint8Array): Reading {
  const body = data.slice(1)
  if (data[0] === 1 && body.length === 6) return whole(data, `Ethernet ${macText(body)}`)
  if (data[0] === 255 && data.length > 5) {
    return {
      value: `IAID ${toHex(data.slice(1, 5))}, DUID ${toHex(data.slice(5))}`,
      parts: [
        { hex: "ff", meaning: "RFC 4361 identifier" },
        { hex: toHex(data.slice(1, 5), " "), meaning: "Interface (IAID)" },
        { hex: toHex(data.slice(5), " "), meaning: "Device (DUID)" },
      ],
    }
  }
  if (data[0] === 0 && isPrintable(body)) return whole(data, `"${latin(body)}"`)
  return whole(data, isPrintable(data) ? `"${latin(data)}"` : toHex(data, " "))
}

function readFqdn(data: Uint8Array): Reading {
  if (data.length < 3) return wrongLength(data, "at least 3 bytes")
  const body = data.slice(3)
  const names = data[0] & 0x04 ? decodeNames(body) : null
  const name = names?.ok ? names.value.map((entry) => entry.name).join(", ") : textOf(body)
  const who = data[0] & 0x01 ? "the server" : "the client"
  return {
    value: name || "no name",
    parts: [
      { hex: toHex(data.slice(0, 1)), meaning: `Flags: ${who} updates the forward record` },
      { hex: toHex(data.slice(1, 3), " "), meaning: "Old result codes, unused" },
      { hex: toHex(body, " "), meaning: name || "no name" },
    ],
  }
}

function readKind(kind: OptionKind, data: Uint8Array, vendorClass?: string): Reading {
  switch (kind) {
    case "ip":
      return data.length === 4 ? whole(data, ipText(data)) : wrongLength(data, "4 bytes")
    case "ips": {
      if (data.length === 0 || data.length % 4 !== 0) return wrongLength(data, "groups of 4 bytes")
      const parts = Array.from({ length: data.length / 4 }, (_, i) => {
        const address = data.slice(i * 4, i * 4 + 4)
        return { hex: toHex(address, " "), meaning: ipText(address) }
      })
      return { value: parts.map((part) => part.meaning).join(", "), parts }
    }
    case "u8":
    case "u16":
    case "u32": {
      const size = UINT_BYTES[kind]
      if (data.length !== size) return wrongLength(data, `${size} ${size === 1 ? "byte" : "bytes"}`)
      return whole(data, String(readUint(data)))
    }
    case "i32":
      return data.length === 4
        ? whole(data, `${readUint(data) | 0} seconds`)
        : wrongLength(data, "4 bytes")
    case "bool":
      return data.length === 1 ? whole(data, data[0] ? "On" : "Off") : wrongLength(data, "1 byte")
    case "seconds": {
      if (data.length !== 4) return wrongLength(data, "4 bytes")
      const seconds = readUint(data)
      const text = formatSeconds(seconds)
      return whole(data, seconds === FOREVER ? text : `${text} (${seconds} seconds)`)
    }
    case "text":
      return data.length === 0 ? wrongLength(data, "some text") : whole(data, textOf(data))
    case "names": {
      const names = decodeNames(data)
      if (!names.ok) return whole(data, toHex(data, " "), names.error)
      return {
        value: names.value.map((entry) => entry.name).join(", "),
        parts: names.value.map((entry) => ({
          hex: toHex(data.slice(entry.start, entry.end), " "),
          meaning:
            entry.pointer === null
              ? entry.name
              : `${entry.name} (the ending is shared, from byte ${entry.pointer})`,
        })),
      }
    }
    case "routes": {
      const routes = decodeRoutes(data)
      if (!routes.ok) return whole(data, toHex(data, " "), routes.error)
      return {
        value: routes.value.map(routeText).join("; "),
        parts: routes.value.map((route) => ({
          hex: toHex(data.slice(route.start, route.end), " "),
          meaning: routeText(route),
        })),
      }
    }
    case "client-id":
      return readClientId(data)
    case "codes": {
      const parts = Array.from(data, (code) => ({
        hex: toHex([code]),
        meaning: `${code} ${optionInfo(code).name}`,
      }))
      return { value: Array.from(data).join(", "), parts }
    }
    case "message":
      return data.length === 1
        ? whole(data, MESSAGES[data[0]] || `Type ${data[0]}`)
        : wrongLength(data, "1 byte")
    case "arch": {
      if (data.length === 0 || data.length % 2 !== 0) return wrongLength(data, "groups of 2 bytes")
      const parts = Array.from({ length: data.length / 2 }, (_, i) => {
        const pair = data.slice(i * 2, i * 2 + 2)
        return {
          hex: toHex(pair, " "),
          meaning: ARCHITECTURES[readUint(pair)] ?? `Type ${readUint(pair)}`,
        }
      })
      return { value: parts.map((part) => part.meaning).join("; "), parts }
    }
    case "relay":
      return readRelay(data)
    case "vendor":
      return readVendor(data, vendorClass)
    case "enterprise":
      return readEnterprise(data)
    case "fqdn":
      return readFqdn(data)
    default:
      return whole(data, isPrintable(data) ? latin(data) : toHex(data, " ") || "empty")
  }
}

export function decodeOption(code: number, data: Uint8Array, vendorClass?: string): DecodedOption {
  const info = optionInfo(code)
  const reading = readKind(info.kind, data, vendorClass)
  return { code, name: info.name, data, problem: null, ...reading }
}

interface RawOption {
  code: number
  data: Uint8Array
}

// walks type, length, value and joins repeats of one code (rfc 3396)
export function readField(data: Uint8Array): { options: RawOption[]; problem: string | null } {
  const options: RawOption[] = []
  let position = 0
  while (position < data.length) {
    const code = data[position]
    if (code === 255) break
    if (code === 0) {
      position++
      continue
    }
    const length = data[position + 1]
    const left = data.length - position - 2
    if (length === undefined || length > left) {
      return {
        options,
        problem: `Option ${code} says it is ${length ?? "?"} bytes long, but ${Math.max(0, left)} are left. The paste may be cut short.`,
      }
    }
    const value = data.slice(position + 2, position + 2 + length)
    const known = options.find((item) => item.code === code)
    if (known) known.data = concat([known.data, value])
    else options.push({ code, data: value })
    position += 2 + length
  }
  return { options, problem: null }
}

export interface PacketSummary {
  clientMac: string
  offered: string | null
  server: string | null
  relay: string | null
}

export interface Decoded {
  options: DecodedOption[]
  // "guess" means the bytes alone decided it, so the reader may want another
  how: "packet" | "field" | "option" | "guess"
  packet?: PacketSummary
  problem: string | null
}

const COOKIE = [0x63, 0x82, 0x53, 0x63]
const HEADER_LENGTH = 236

const cookieAt = (data: Uint8Array) =>
  data.findIndex((_, i) => COOKIE.every((byte, offset) => data[i + offset] === byte))

function decodeField(options: readonly RawOption[]): DecodedOption[] {
  const vendor = options.find((item) => item.code === 60)
  const vendorClass = vendor && isPrintable(vendor.data) ? latin(vendor.data) : undefined
  return options.map((item) => decodeOption(item.code, item.data, vendorClass))
}

function decodePacket(data: Uint8Array, cookie: number): Decoded {
  const { options, problem } = readField(data.slice(cookie + 4))
  if (cookie < HEADER_LENGTH) return { options: decodeField(options), how: "field", problem }

  const header = data.slice(cookie - HEADER_LENGTH, cookie)
  // option 52 says the two old header fields hold more options, file before sname
  const overload = options.find((item) => item.code === 52)?.data[0] ?? 0
  const extra = [
    ...(overload & 1 ? readField(header.slice(108, 236)).options : []),
    ...(overload & 2 ? readField(header.slice(44, 108)).options : []),
  ]
  const address = (offset: number) => {
    const text = ipText(header.slice(offset, offset + 4))
    return text === "0.0.0.0" ? null : text
  }
  return {
    options: decodeField([...options, ...extra]),
    how: "packet",
    packet: {
      clientMac: macText(header.slice(28, 34)),
      offered: address(16),
      server: address(20),
      relay: address(24),
    },
    problem,
  }
}

const looksLikeRelay = (data: Uint8Array) => {
  const items = readSubOptions(data)
  return (
    items !== null &&
    items.every((item) => RELAY_NAMES[item.type]) &&
    items.some((item) => (item.type === 1 || item.type === 2) && item.data.length >= 6)
  )
}

// codes whose number also turns up as a common sub-option number
const SHARED_WITH_SUB_OPTIONS = new Set([1, 2, 3, 4, 5, 6, 240, 241])

// a payload with no label: the first shape that reads cleanly from end to end
function guessCode(data: Uint8Array): number | null {
  const items = readSubOptions(data)
  if (items?.length === 1 && (items[0].type === 0xf1 || items[0].type === 0xf3)) return 43
  if (looksLikeRelay(data)) return 82
  const names = decodeNames(data)
  if (names.ok && names.value.every((entry) => entry.name.split(".").every((l) => LABEL.test(l)))) {
    if (names.value.some((entry) => entry.name.includes("."))) return 119
  }
  const routes = decodeRoutes(data)
  if (routes.ok && data.length > 0) {
    const tidy = routes.value.every((route) => {
      const value = addressValue(route.destination)
      return (value & maskFor(route.prefix)) >>> 0 === value && data[route.start] !== 1
    })
    if (tidy) return 121
  }
  return items || isPrintable(data) ? 43 : null
}

export function decodeBytes(data: Uint8Array, code: number | null): Decoded {
  const cookie = cookieAt(data)
  if (cookie >= 0) return decodePacket(data, cookie)

  if (code !== null) {
    // the header was pasted along with the value
    const wrapped = data[0] === code && data[1] === data.length - 2
    return {
      options: [decodeOption(code, wrapped ? data.slice(2) : data)],
      how: "option",
      problem: null,
    }
  }

  const field = readField(data)
  if (field.problem === null && field.options.length > 0) {
    const decoded = decodeField(field.options)
    const known = decoded.every((item) => BY_CODE.has(item.code) && !item.problem)
    if (field.options.some((item) => item.code === 53) || (known && decoded.length > 1)) {
      return { options: decoded, how: "field", problem: null }
    }
    if (known && !SHARED_WITH_SUB_OPTIONS.has(field.options[0].code)) {
      return { options: decoded, how: "field", problem: null }
    }
  }
  const guess = guessCode(data)
  if (guess !== null) return { options: [decodeOption(guess, data)], how: "guess", problem: null }
  return {
    options: field.options.length > 0 && !field.problem ? decodeField(field.options) : [],
    how: "field",
    problem:
      field.problem ??
      (field.options.length > 0 ? null : "These bytes do not read as DHCP options."),
  }
}

// reads one kind on request, even where the bytes look like another
export function decodeAsField(data: Uint8Array): Decoded {
  const cookie = cookieAt(data)
  if (cookie >= 0) return decodePacket(data, cookie)
  const { options, problem } = readField(data)
  return { options: decodeField(options), how: "field", problem }
}

const NAMED_CODES: Array<[RegExp, number]> = [
  [/vendor-encapsulated-options/i, 43],
  [/ms-classless|option-249/i, 249],
  [/classless[\w-]*route/i, 121],
  [/domain-search/i, 119],
]

export interface Paste {
  data: Uint8Array
  // named in the text, such as "option 43 hex ..."
  code: number | null
}

// 0000  63 82 53 63 ...  c.Sc, from wireshark or tcpdump -X
function readDump(text: string): Uint8Array | null {
  const lines = text.split("\n").filter((line) => line.trim())
  const out: number[] = []
  for (const line of lines) {
    const match = /^\s*(?:0x)?([0-9a-f]{4,8}):?\s+(\S.*)$/i.exec(line)
    if (!match || Number.parseInt(match[1], 16) !== out.length) return null
    const start = out.length
    for (const token of match[2].split(/\s+/)) {
      if (!/^(?:[0-9a-f]{2}|[0-9a-f]{4})$/i.test(token) || out.length - start >= 16) break
      for (const pair of token.match(/../g) ?? []) out.push(Number.parseInt(pair, 16))
    }
  }
  return out.length > 0 ? bytes(out) : null
}

// takes hex on its own, a hex dump, or a line from any server config
export function readPaste(text: string): Outcome<Paste> {
  if (!text.trim()) return bad("")
  const dump = readDump(text)
  if (dump) return good({ data: dump, code: null })
  const plain = parseHex(text)
  if (plain.ok) return good({ data: plain.value, code: null })

  const code =
    /(?:^|\W)(?:option|optionid|code|number|dhcp-option)(?:=(?:tag:[^,]*,)?|"?\W{0,4}\s*)(\d{1,3})(?![\d\]])/i.exec(
      text
    )?.[1] ?? NAMED_CODES.find(([pattern]) => pattern.test(text))?.[1]
  const candidates = [
    /\bhex\s+"?((?:0x)?[0-9a-f][0-9a-f.: ]*)/i,
    /"data"\s*:\s*"([^"]+)"/i,
    /\bvalue\s*[=:]?\s*["']?((?:0x)?[0-9a-f][0-9a-fx.:, ]*)/i,
    /dhcp-option=(?:tag:[^,]*,)?\d{1,3},([0-9a-f:]+)/i,
    /option\s+[\w.-]+\s+((?:[0-9a-f]{1,2}:)+[0-9a-f]{1,2})/i,
  ].flatMap((pattern) => pattern.exec(text)?.[1] ?? [])
  const runs = [...text.matchAll(/(?<![\w])(?:[0-9a-f]{2}[ :.-]?){3,}(?![\w])/gi)].map(
    ([run]) => run
  )
  runs.sort((a, b) => b.length - a.length)

  for (const candidate of [...candidates, ...runs]) {
    const data = parseHex(candidate)
    if (data.ok && data.value.length > 0) {
      return good({ data: data.value, code: code === undefined ? null : Number(code) })
    }
  }
  return plain
}
