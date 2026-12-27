import { parseDuration } from "@/lib/duration"
import type { Finding } from "@/lib/findings"
import { isValidIPv4 } from "@/lib/network-utils"
import { asciiHost } from "@/lib/punycode"
import { entries as REGISTERED } from "@/lib/reference/tables/dhcp"

// byte codec for dhcpv4 options: rfc 2132, 3046 (82), 3361 (120), 3396 (long options), 3397 (119), 3442 (121)

export type OptionKind =
  | "ip"
  | "ips"
  | "text"
  | "u8"
  | "u16"
  | "u32"
  | "u16s"
  | "i32"
  | "seconds"
  | "bool"
  | "names"
  | "routes"
  | "sip"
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

const COMMON: readonly OptionInfo[] = [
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
  option(120, "SIP servers", "sip"),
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

const REGISTERED_NAMES = new Map(REGISTERED.map((entry) => [Number(entry.key), entry.name]))

// the rest of the registry that holds one plain type, by the rfc of each
const SELDOM: Partial<Record<OptionKind, readonly number[]>> = {
  ip: [16, 32],
  ips: [
    8, 9, 10, 11, 21, 41, 45, 48, 49, 65, 68, 69, 70, 71, 72, 73, 74, 75, 76, 85, 89, 92, 112, 136,
    142,
  ],
  text: [14, 18, 40, 62, 64, 86, 87, 98, 113, 161, 209, 210],
  bool: [20, 27, 29, 30, 34, 36, 39],
  u8: [37],
  u16: [22],
  u16s: [25, 117],
  u32: [152, 154, 155],
  seconds: [24, 38, 91, 153, 211],
}

export const OPTIONS: readonly OptionInfo[] = [
  ...COMMON,
  ...Object.entries(SELDOM).flatMap(([kind, codes]) =>
    codes.map((code) => option(code, REGISTERED_NAMES.get(code) ?? "", kind as OptionKind))
  ),
].sort((a, b) => a.code - b.code)

const BY_CODE = new Map(OPTIONS.map((info) => [info.code, info]))
const COMMON_CODES = new Set(COMMON.map((info) => info.code))

// in the registry without a format, so people put what they like in there
const NO_FORMAT = new Set([95, 128, 129, 132])
// a destination with its router, and a network with its mask
const PAIRED = new Set([21, 33])

export const optionInfo = (code: number): OptionInfo =>
  BY_CODE.get(code) ?? {
    code,
    name: REGISTERED_NAMES.get(code) ?? "Unassigned or site-specific",
    kind: "hex",
  }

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

const splitList = (text: string) => text.split(/[\s,;]+/).filter(Boolean)

// every way hex gets written: a stream, colons, dashes, cisco dots, 0x01,0x04, or decimal lists
export function parseHex(text: string): Outcome<Uint8Array> {
  const addresses = splitList(text.replace(/["']/g, " "))
  if (addresses.length > 0 && addresses.every(isValidIPv4))
    return good(concat(addresses.map(ipBytes)))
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

function parseAddresses(text: string, one = false): Outcome<string[]> {
  const list = splitList(text)
  const wrong = list.find((address) => !isValidIPv4(address))
  if (list.length === 0) return bad("Enter an IPv4 address, such as 192.168.1.10.")
  if (wrong) return bad(`"${wrong}" is not an IPv4 address. Try one such as 192.168.1.10.`)
  if (one && list.length > 1) return bad("This option holds one address only.")
  if (list.length > 63) return bad(`One option holds 63 addresses at most; this is ${list.length}.`)
  return good(list)
}

const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 }
const FOREVER = 0xffffffff

// "8h", "1d 12h", "86400", "infinite"
export function parseSeconds(text: string): Outcome<number> {
  const trimmed = text.trim().toLowerCase()
  if (/^(?:infinite|infinity|forever)$/.test(trimmed)) return good(FOREVER)
  const total = Math.round(parseDuration(trimmed, 1) ?? Infinity)
  if (total > FOREVER) {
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
const aboutOption = (code: number, error: string) =>
  error.startsWith("Option ") ? error : `Option ${code}: ${error}`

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
      const on = /^(?:0?1|on|yes|true)$/i.test(value)
      if (!on && !/^(?:00?|off|no|false)$/i.test(value)) return bad(`Option ${code} is on or off.`)
      return build(bytes([on ? 1 : 0]), [on ? "1" : "0"])
    }
    case "arch":
    case "u16s": {
      if (/^0x/i.test(value)) {
        const given = asHex()
        const odd = given.ok && given.value.data.length % 2 > 0
        return odd ? bad(`Option ${code} takes two bytes for each number.`) : given
      }
      const list = splitList(value)
      if (!list.length || !list.every((n) => /^(?:0|[1-9]\d*)$/.test(n) && Number(n) < 65536)) {
        return bad(`Option ${code} takes whole numbers from 0 to 65,535, with commas between them.`)
      }
      return build(concat(list.map((n) => uintBytes(Number(n), 2))), list)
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
    case "sip": {
      const list = splitList(value)
      if (/^(?:0x|0[01][0-9a-f: ]+$)/i.test(value)) return asHex()
      if (list.length === 0) return bad("Enter an address, or a name such as sip.example.com.")
      if (list.every(isValidIPv4)) return build(concat([[1], ...list.map(ipBytes)]), list)
      if (list.some(isValidIPv4)) {
        return bad(`Option ${code} holds addresses or names, and not both.`)
      }
      // one at a time, so no ending is shared: where a pointer counts from is not written down
      const names = list.map((name) => encodeNames([name]))
      return (
        names.find((name) => !name.ok) ??
        build(concat([[0], ...names.flatMap((name) => (name.ok ? [name.value] : []))]), list)
      )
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
    case "codes": {
      const codes = splitList(value)
      const decimal = codes.length > 0 && codes.every((item) => /^[1-9]\d{0,2}$/.test(item))
      return decimal && codes.every((item) => Number(item) <= 255)
        ? build(bytes(codes.map(Number)), codes)
        : asHex()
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
    hint: "One per line: a number, then an address, text, or hex that starts with 0x. A value that is a number needs its size first, such as u16 4000.",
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
    if (!typed && /^\d+$/.test(value)) {
      return bad(
        `Sub-option ${type}: ${value} could be a number or text. Write u8, u16 or u32 in front of a number, or text in front of text.`
      )
    }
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

// how a typed value is meant, or why that cannot be told
function listKind(code: number, value: string): Outcome<OptionKind> {
  const known = BY_CODE.get(code)?.kind
  if (/^0x/i.test(value)) return good(known ?? "hex")
  if (known && !/^(?:hex|vendor|relay|enterprise|fqdn|message)$/.test(known)) return good(known)
  const number = /^(?:0|[1-9]\d*)$/.test(value) ? Number(value) : Infinity
  if ((!known || NO_FORMAT.has(code)) && number <= 0xffffffff) {
    const hex = toHex(uintBytes(number, number > 0xffff ? 4 : number > 0xff ? 2 : 1))
    return bad(
      `Option ${code} has no set type here, so ${value} could be a number or text. Give its bytes after 0x: 0x${hex} for the number, 0x${toHex(utf8(value))} for the text.`
    )
  }
  if (known && number < Infinity) {
    return bad(`Option ${code} has a format of its own. Give its bytes in hex after 0x.`)
  }
  if (known) return good(known)
  return good(splitList(value).every(isValidIPv4) ? "ips" : "text")
}

// bytes typed for an option with a type still have to fit it
function encodeRaw(code: number, kind: OptionKind, value: string): Outcome<EncodedOption> {
  const given = parseHex(value)
  if (!given.ok) return given
  const { value: said, problem } = readKind(kind, given.value)
  if (problem) return bad(problem)
  const encoded = encodeValue(
    code,
    kind,
    said.replace(/^.*\((\d+) seconds\)$|^(-?\d+) seconds$/, "$1$2")
  )
  return encoded.ok ? good({ ...encoded.value, data: given.value }) : encoded
}

// one option per line: "42 10.0.0.1, 10.0.0.2"
export function encodeListJob(text: string): Outcome<Encoded> {
  const options: EncodedOption[] = []
  const notes: Finding[] = []
  for (const line of text.split("\n").filter((part) => part.trim())) {
    const match = /^\s*(?:option\s+)?(\d{1,3})\s*[:=\s]\s*(.*)$/i.exec(line)
    const code = Number(match?.[1])
    if (!match || code < 1 || code > 254) {
      return bad(`"${line.trim()}" needs an option number from 1 to 254, then its value.`)
    }
    if (options.some((item) => item.code === code)) {
      return bad(`Option ${code} is listed twice. Put all its values on one line.`)
    }
    const value = match[2].trim()
    const kind = listKind(code, value)
    if (!kind.ok) return kind
    const encoded =
      isTyped(kind.value) && /^0x/i.test(value)
        ? encodeRaw(code, kind.value, value)
        : encodeValue(code, kind.value, value)
    if (!encoded.ok) return bad(aboutOption(code, encoded.error))
    if (PAIRED.has(code) && encoded.value.data.length % 8 > 0) {
      return bad(
        `Option ${code} takes addresses in pairs: ${code === 21 ? "a network, then its mask" : "a destination, then its router"}.`
      )
    }
    options.push(encoded.value)
    const name = REGISTERED_NAMES.get(code)
    // phones and thin clients read text in numbers the registry has since given away
    if (name && !BY_CODE.has(code) && !NO_FORMAT.has(code) && !/^0x/i.test(value)) {
      notes.push(
        note(
          `own-format-${code}`,
          `Option ${code} is registered as "${name}", which has a format of its own.`,
          `This sends your ${kind.value === "ips" ? "addresses" : "text"} as typed, for a phone or thin client that reads it that way. For the registered use, give the bytes after 0x.`
        )
      )
    }
  }
  if (options.length === 0) return bad("Add an option, such as 42 192.168.1.5.")
  return finish(options, notes)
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

const counted = (count: number) => `${count} ${count === 1 ? "byte" : "bytes"}`

const whole = (data: Uint8Array, value: string, problem?: string): Reading => ({
  value: value || "empty",
  parts: [{ hex: toHex(data, " "), meaning: value || "empty" }],
  ...(problem ? { problem } : {}),
})

const wrongLength = (data: Uint8Array, expected: string): Reading =>
  whole(data, toHex(data, " "), `Expected ${expected}, but this is ${counted(data.length)}.`)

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
    if (type === 1 && addresses === 1 && items.length === 1 && readUint(body) > 0) {
      return `UniFi controller: ${list[0]}`
    }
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

// rfc 3004: each class behind its own length. some clients send bare text instead
function readClasses(data: Uint8Array): Reading | null {
  const parts: Part[] = []
  for (let position = 0; position < data.length;) {
    const end = position + 1 + data[position]
    if (end === position + 1 || end > data.length) return null
    const name = data.slice(position + 1, end)
    parts.push({
      hex: toHex(data.slice(position, end), " "),
      meaning: isPrintable(name) ? latin(name) : toHex(name, " "),
    })
    position = end
  }
  return parts.length > 0 ? { value: parts.map((part) => part.meaning).join(", "), parts } : null
}

// rfc 3361: the first byte says what follows it
function readSip(data: Uint8Array): Reading {
  if (data[0] !== 0 && data[0] !== 1) {
    return whole(
      data,
      toHex(data, " "),
      "Expected a first byte of 1 before addresses, or 0 before names."
    )
  }
  const list = readKind(data[0] === 1 ? "ips" : "names", data.slice(1))
  if (list.problem) return { ...whole(data, toHex(data, " ")), problem: list.problem }
  const meaning = data[0] === 1 ? "Addresses follow" : "Names follow"
  return { ...list, parts: [{ hex: toHex([data[0]]), meaning }, ...list.parts] }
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
      if (data.length !== size) return wrongLength(data, counted(size))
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
    case "text": {
      if (data.length === 0) return wrongLength(data, "some text")
      const text = textOf(data)
      const shown = text.replace(/\r?\n$/, "")
      if (shown === "") return whole(data, "empty")
      // tabs and line breaks may stand inside a text, but not open it
      if (!/^[^\p{Cc}\ufffd](?:[^\p{Cc}\ufffd]|[\t\r\n])*$/u.test(shown)) {
        return whole(data, toHex(data, " "), "Expected text, but these bytes are not text.")
      }
      return whole(data, shown === text ? text : `${shown} (with a line break at the end)`)
    }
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
    case "arch":
    case "u16s": {
      if (data.length === 0 || data.length % 2 !== 0) return wrongLength(data, "groups of 2 bytes")
      const parts = Array.from({ length: data.length / 2 }, (_, i) => {
        const pair = data.slice(i * 2, i * 2 + 2)
        const number = readUint(pair)
        const meaning =
          kind === "arch" ? (ARCHITECTURES[number] ?? `Type ${number}`) : String(number)
        return { hex: toHex(pair, " "), meaning }
      })
      return {
        value: parts.map((part) => part.meaning).join(kind === "arch" ? "; " : ", "),
        parts,
      }
    }
    case "sip":
      return readSip(data)
    case "relay":
      return readRelay(data)
    case "vendor":
      return readVendor(data, vendorClass)
    case "enterprise":
      return readEnterprise(data)
    case "fqdn":
      return readFqdn(data)
    default:
      return whole(data, isPrintable(data) ? latin(data) : toHex(data, " "))
  }
}

export function decodeOption(code: number, data: Uint8Array, vendorClass?: string): DecodedOption {
  const info = optionInfo(code)
  // no home agents at all is a value too (rfc 2132)
  const kind = code === 68 && data.length === 0 ? "hex" : info.kind
  const reading =
    PAIRED.has(code) && data.length % 8 > 0
      ? wrongLength(data, "groups of 8 bytes")
      : (code === 77 && readClasses(data)) || readKind(kind, data, vendorClass)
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
    const known = decoded.every((item) => COMMON_CODES.has(item.code) && !item.problem)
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

// ---- reading a paste ----

export interface Paste {
  data: Uint8Array
  // named in the text, such as "option 43 hex ..."
  code: number | null
  // what the paste also sets that is not in the data, and why
  left?: string
}

// od fills up its last group, which holds 8 bytes at most
const FILLED = 8

// 0000  63 82 53 63 ...  c.Sc, as wireshark, tcpdump -X, hexdump -C, xxd and Format-Hex print it
function readDump(text: string): Paste | null {
  const out: number[] = []
  const around: string[] = []
  let last: number[] = []
  let base = 16
  // the bytes in a row, which the second offset gives away
  let width = 0
  // how much text stands beside the bytes
  let beside = 0
  let wide = false
  let starred = false
  let left: string | undefined
  for (const line of text.split("\n").filter((item) => item.trim())) {
    const [, offset, colon, rest] =
      /^\s*(?:0x)?(0[0-9a-f]{3,15})(:?)(?:\s+(\S.*?))?\s*$/i.exec(line) ?? []
    if (!offset) {
      if (line.trim() === "*") starred = true
      // ios xe puts the number of each packet on a line of its own
      else if (out.length > 0 && !/^\s*\d{1,3}\s*$/.test(line) && parseHex(line).ok) return null
      else around.push(line)
      continue
    }
    // od counts in octal
    const octal = Number.parseInt(offset, 8)
    const fits = octal <= out.length && octal > out.length - (rest ? 1 : FILLED)
    if (out.length > 0 && Number.parseInt(offset, 16) > out.length && fits) base = 8
    const at = Number.parseInt(offset, base)
    if (at === 0 && out.length > 0) {
      left = "There is more than one packet in this dump, and only the first is read."
      break
    }
    // the text beside the first row can look like hex, and the next offset tells them apart
    if (out.length > 0 && width === 0) {
      width = starred && at % last.length > 0 ? 16 : starred ? last.length : at
      last = last.slice(0, width)
      out.length = last.length
    }
    // hexdump prints equal lines once, then a star
    while (starred && last.length > 0 && out.length < at && at < 65536) out.push(...last)
    starred = false
    // plain hexdump and od swap the bytes of each group, and fill up the last one
    const swapped = !colon && (offset.length === 6 || offset.length === 7)
    if (swapped && !rest && at < out.length && at > out.length - FILLED) out.length = at
    if (at !== out.length) return null
    last = []
    const tokens = (rest ?? "").split(/\s{3,}/)[0].split(/\s+/)
    // eight digits, a space and eight more is plain hex as well as an offset and a group
    if (!colon && offset.length === 8 && tokens[0].length === 8 && out.length === 0) wide = true
    let size = tokens[0].length
    let taken = 0
    for (const token of tokens) {
      if (!/^(?:[0-9a-f]{2}){1,8}$/i.test(token) || token.length > size) break
      if (width > 0 && last.length >= width) break
      taken++
      size = token.length
      const pairs = (token.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16))
      last.push(...(swapped ? pairs.reverse() : pairs))
    }
    out.push(...last)
    beside = tokens.slice(taken).join(" ").length
  }
  if (out.length === 0 || (width === 0 && wide && beside === 0)) return null
  // one row alone does not say how wide it is
  if (width === 0 && beside > 0 && beside <= 16) out.length = Math.min(out.length, 16)
  return { data: bytes(out), code: Number(MENTION.exec(around.join("\n"))?.[1]) || null, left }
}

// one option a config sets, or a part of one. without data it is left out, by name
interface Setting {
  name: string
  code?: number
  // a part inside the option, and the vendor class or option space it belongs to
  part?: number
  from?: string
  // null when a value is there but its bytes are not
  data?: Outcome<Uint8Array> | null
  // dnsmasq sends these on its own, and a line without a value stops it
  off?: boolean
}

// the words each server uses in place of an option number
const codeTable = (list: string) =>
  new Map(list.split(/\s+/).map((item) => [item.split("=")[0], Number(item.split("=")[1])]))
const ISC_CODES =
  codeTable(`subnet-mask=1 time-offset=2 routers=3 time-servers=4 name-servers=5 ien116-name-servers=5
domain-name-servers=6 log-servers=7 cookie-servers=8 lpr-servers=9 impress-servers=10
resource-location-servers=11 host-name=12 boot-size=13 merit-dump=14 domain-name=15 swap-server=16
root-path=17 extensions-path=18 ip-forwarding=19 non-local-source-routing=20 policy-filter=21
max-dgram-reassembly=22 default-ip-ttl=23 path-mtu-aging-timeout=24 path-mtu-plateau-table=25
interface-mtu=26 all-subnets-local=27 broadcast-address=28 perform-mask-discovery=29
mask-supplier=30 router-discovery=31 router-solicitation-address=32 static-routes=33
trailer-encapsulation=34 arp-cache-timeout=35 ieee802-3-encapsulation=36 default-tcp-ttl=37
tcp-keepalive-interval=38 tcp-keepalive-garbage=39 nis-domain=40 nis-servers=41 ntp-servers=42
vendor-encapsulated-options=43 netbios-name-servers=44 netbios-dd-server=45 netbios-node-type=46
netbios-scope=47 font-servers=48 x-display-manager=49 nwip-domain=62 nwip-domain-name=62
nisplus-domain=64 nisplus-domain-name=64 nisplus-servers=65 mobile-ip-home-agent=68 smtp-server=69
pop-server=70 nntp-server=71 www-server=72 finger-server=73 irc-server=74 streettalk-server=75
streettalk-directory-assistance-server=76 nds-servers=85 nds-tree-name=86 nds-context=87
bcms-controller-address=89 uap-servers=98 netinfo-server-address=112 netinfo-server-tag=113
auto-config=116 name-service-search=117 pana-agent=136 ipv4-address-andsf=142
loader-configfile=209 loader-pathprefix=210 loader-reboottime=211
dhcp-lease-time=51 dhcp-server-identifier=54 dhcp-message=56
dhcp-max-message-size=57 dhcp-renewal-time=58 dhcp-rebinding-time=59 vendor-class-identifier=60 dhcp-client-identifier=61 tftp-server-name=66
bootfile-name=67 boot-file-name=67 user-class=77 pcode=100 tcode=101 v6-only-preferred=108 default-url=114 subnet-selection=118
domain-search=119 classless-static-route=121 capwap-ac-v4=138 tftp-server-address=150`)
const DNSMASQ_CODES =
  codeTable(`netmask=1 time-offset=2 router=3 dns-server=6 log-server=7 lpr-server=9 hostname=12
boot-file-size=13 domain-name=15 swap-server=16 root-path=17 extension-path=18 ip-forward-enable=19
non-local-source-routing=20 policy-filter=21 max-datagram-reassembly=22 default-ttl=23 mtu=26
all-subnets-local=27 broadcast=28 router-discovery=31 router-solicitation=32 static-route=33
trailer-encapsulation=34 arp-timeout=35 ethernet-encap=36 tcp-ttl=37 tcp-keepalive=38 nis-domain=40
nis-server=41 ntp-server=42 vendor-encap=43 netbios-ns=44 netbios-dd=45 netbios-nodetype=46
netbios-scope=47 x-windows-fs=48 x-windows-dm=49 lease-time=51 t1=58 t2=59 vendor-class=60
nis+-domain=64 nis+-server=65 tftp-server=66 bootfile-name=67 mobile-ip-home=68 smtp-server=69
pop3-server=70 nntp-server=71 irc-server=74 user-class=77 rapid-commit=80 client-arch=93
client-interface-id=94 client-machine-id=97 vendor-id-encap=125 posix-timezone=100
tzdb-timezone=101 ipv6-only=108 captive-portal=114 domain-search=119 sip-server=120
classless-static-route=121 tftp-server-address=150`)
const CISCO_CODES = codeTable(
  "default-router=3 dns-server=6 domain-name=15 netbios-name-server=44 netbios-node-type=46 client-identifier=61"
)
const FORTIOS_CODES = codeTable(
  "netmask=1 default-gateway=3 dns-server=6 domain=15 ntp-server=42 wins-server=44 wifi-ac=138 tftp-server=150"
)
const ROUTEROS_CODES = codeTable(
  "gateway=3 dns-server=6 domain=15 ntp-server=42 wins-server=44 boot-file-name=67"
)
const WINDOWS_CODES = codeTable("router=3 dnsserver=6 dnsdomain=15 winsserver=44 wpad=252")

// for an option space that no line ties to an option
const PART_OF_ANOTHER = "(a part of another option, usually 43)"

const inside = (part: number, data: Outcome<Uint8Array> | null) =>
  data?.ok ? subOption(part, data.value) : data

const COLON_HEX = /^[0-9a-f]{1,2}(?::[0-9a-f]{1,2})+$/i
const QUOTED = /^(["'])(.*)\1$/s
const ESCAPED: Record<string, string> = { t: "\t", n: "\n", r: "\r", b: "\b" }

const unquote = (text: string) => QUOTED.exec(text.trim())?.[2] ?? text.trim()
const isTyped = (kind: OptionKind) => /^(?:ips?|[iu]\d+s?|seconds|bool|names|routes)$/.test(kind)

// the bytes behind a value, once it is known what kind of value it is
function valueBytes(code: number, kind: OptionKind, raw: string): Outcome<Uint8Array> {
  let value = raw.replace(/["']/g, "").trim()
  if (value === raw && (/^0x/i.test(value) || COLON_HEX.test(value))) return parseHex(value)
  if (kind === "text") return good(utf8(unquote(raw)))
  if (!isTyped(kind)) return parseHex(value)
  if (kind === "routes") {
    // isc writes these as a list of decimal bytes
    if (/^\d+(?:[\s,]+\d+)+$/.test(value)) return good(bytes(splitList(value).map(Number)))
    value = value.replace(/([^,\s]+\/\d+)\s*(?:,|\s-\s)\s*([\d.]+)\s*,?/g, "$1 via $2;")
  }
  if (kind === "i32" && /^\d+$/.test(value)) value = String(Number(value) | 0)
  const encoded = encodeValue(code, kind, value)
  return encoded.ok ? good(encoded.value.data) : bad(aboutOption(code, encoded.error))
}

const ISC_TYPES: ReadonlyArray<readonly [RegExp, OptionKind]> = [
  [/^(?:array of )?ip-address$/i, "ips"],
  [/^text$/i, "text"],
  [/^string$/i, "hex"],
  [/^boolean$/i, "bool"],
  [/^domain-(?:list|name)\b/i, "names"],
  [/^(?:(?:un)?signed )?integer 8$/i, "u8"],
  [/^(?:(?:un)?signed )?integer 16$/i, "u16"],
  [/^unsigned integer 32$/i, "u32"],
  [/^(?:signed )?integer 32$/i, "i32"],
]

// dhcpd takes quoted text for any option, with a backslash for an escape
function iscBytes(code: number, raw: string, type?: string): Outcome<Uint8Array> | null {
  if (type && /^array of (?:(?:un)?signed )?integer 8$/i.test(type)) {
    const list = splitList(raw).map(Number)
    return list.every((byte) => byte >= 0 && byte < 256) ? good(bytes(list)) : null
  }
  const kind = type ? ISC_TYPES.find(([pattern]) => pattern.test(type))?.[1] : optionInfo(code).kind
  const quoted = QUOTED.exec(raw)?.[2]
  if (!kind) return null
  if (quoted === undefined || kind === "names") return valueBytes(code, kind, raw)
  const text = latin(utf8(quoted)).replace(
    /\\(?:x([0-9a-f]{2})|([0-7]{3})|(.))/gi,
    (_, hex, octal, char) =>
      char ? (ESCAPED[char] ?? char) : String.fromCharCode(parseInt(hex ?? octal, hex ? 16 : 8))
  )
  return good(bytes(Array.from(text, (char) => char.charCodeAt(0))))
}

// dnsmasq goes by the looks of a value, except for the options it knows as text or a time
const DNSMASQ_OWN = new Set([1, 3, 6, 12, 15, 28])
const DNSMASQ_TEXT = new Set([12, 15, 17, 18, 40, 64, 66, 67, 100, 101])
// how wide it writes a number. for the rest it takes the fewest bytes that hold it
const DNSMASQ_BYTES = codeTable(
  "2=4 13=2 19=1 20=1 22=2 23=1 26=2 27=1 31=1 34=1 35=4 36=1 37=1 38=4 46=1 93=2 108=4"
)

function dnsmasqBytes(code: number, value: string): Outcome<Uint8Array> {
  const { kind } = optionInfo(code)
  // without a value it sends the option empty
  if (!value) return good(bytes([]))
  if (kind === "names") return valueBytes(code, kind, value)
  if (value.includes('"') || DNSMASQ_TEXT.has(code)) {
    const text = value.replace(/"((?:[^"\\]|\\.)*)"/g, (_, quoted: string) =>
      quoted.replace(/\\([tnbr"\\])/g, (_escape, char: string) => ESCAPED[char] ?? char)
    )
    return good(utf8(text))
  }
  // it takes the first number and the last letter of these, whatever stands between
  const time = [51, 58, 59].includes(code) ? /^(\d+).*?([wdhm]?)$/i.exec(value) : null
  if (time) return valueBytes(code, "seconds", time[1] + time[2])
  if (COLON_HEX.test(value)) return parseHex(value)
  const number = /^(-?\d+)([bsi]?)$/.exec(value)
  if (number) {
    const amount = Number(number[1])
    const size =
      { b: 1, s: 2, i: 4 }[number[2]] ??
      DNSMASQ_BYTES.get(`${code}`) ??
      (amount < 0 || amount > 0xffff ? 4 : amount > 0xff ? 2 : 1)
    return good(bytes(uintBytes(amount >>> 0, 4).slice(4 - size)))
  }
  const parts = value.split(",").map((part) => part.trim().split("/"))
  if (parts.every(([address, prefix]) => isValidIPv4(address) && /^\d*$/.test(prefix ?? ""))) {
    if (code > 0 && !value.includes("/") && parts.some(([address]) => address === "0.0.0.0")) {
      return bad(`Option ${code}: dnsmasq puts its own address where this line says 0.0.0.0.`)
    }
    const list = parts.map(([address, prefix]) =>
      prefix
        ? [Number(prefix), ...ipBytes(address).slice(0, Math.ceil(Number(prefix) / 8))]
        : ipBytes(address)
    )
    return good(concat(code === 120 ? [[1], ...list] : list))
  }
  if (code === 120) {
    const names = encodeNames(splitList(value))
    return names.ok ? good(concat([[0], names.value])) : names
  }
  return kind === "ips" || kind === "ip" ? valueBytes(code, kind, value) : good(utf8(value))
}

// dhcp-option=tag:lan,option:router,10.0.0.1
function readDnsmasq(line: string): Setting[] | null {
  const argument = /^(?:-+|list\s+|option\s+)?dhcp[-_]option(?:[-_]force)?\s*[=\s]\s*(.+)$/i
    .exec(line)?.[1]
    .replace(/^'(.*)'$/, "$1")
  if (!argument) return null
  for (let rest: string | undefined = argument; rest !== undefined;) {
    const [, head, tail]: Array<string | undefined> =
      /^\s*([^,]*?)\s*(?:,\s*(.*?)\s*)?$/.exec(rest) ?? []
    if (!head || /^(?:vi-encap|option6):/i.test(head)) break
    const [, way, from] = /^(vendor|encap):(.*)$/i.exec(head) ?? []
    const [, part, inner] = /^(\d{1,3})\s*,\s*(.+)$/.exec((way && tail) || "") ?? []
    if (way) {
      if (!inner) break
      // dnsmasq gives a part no type of its own
      const data = inside(Number(part), dnsmasqBytes(0, inner))
      return [
        {
          name: `${head},${part}`,
          code: Number(way === "encap" ? from : 43),
          part: Number(part),
          from,
          data,
        },
      ]
    }
    const named: string | undefined = /^option:(.+)$/i.exec(head)?.[1].toLowerCase()
    const code = named ? DNSMASQ_CODES.get(named) : Number(head)
    if (code) {
      const name = `option ${code}`
      if (tail === "") return [{ name, code }]
      if (!tail && DNSMASQ_OWN.has(code)) return [{ name, code, off: true }]
      return [{ name, code, data: dnsmasqBytes(code, tail ?? "") }]
    }
    rest = named ? undefined : tail
  }
  return [{ name: `dhcp-option=${argument}` }]
}

// '10.0.0.1' is an address, s'10.0.0.1' the same as text, and parts can stand side by side
function routerosBytes(code: number, raw: string): Outcome<Uint8Array> | null {
  const value = raw.replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1")
  if (value.includes("$(")) return null
  const parts = value.match(/s?'[^']*'|0x[0-9a-f]+|[^'\s]+/gi) ?? []
  const { kind } = optionInfo(code)
  if (parts.length === 1 && isTyped(kind) && !/^(?:s'|0x)/i.test(value)) {
    return valueBytes(code, kind, value)
  }
  const read = parts.map((part): Outcome<Uint8Array> => {
    const inner = part.replace(/^s?'(.*)'$/i, "$1")
    if (/^0x/i.test(part)) return parseHex(part)
    if (/^s'/i.test(part)) return good(utf8(inner))
    if (isValidIPv4(inner)) return good(bytes(ipBytes(inner)))
    return good(/^\d{1,3}$/.test(inner) && +inner < 256 ? bytes([+inner]) : utf8(inner))
  })
  return read.find((part) => !part.ok) ?? good(concat(read.flatMap((p) => (p.ok ? [p.value] : []))))
}

function readRouteros(line: string): Setting[] | null {
  const given = [...line.matchAll(/(?:^|\s)([\w-]+)=("(?:[^"\\]|\\.)*"|'[^']*'|\S+)/g)]
  if (!/^(?:\/ip|add|set)\b/i.test(line) || given.length === 0) return null
  const keys = new Map(given.map(([, key, value]) => [key.toLowerCase(), value]))
  const code = Number(keys.get("code"))
  const value = keys.get("value")
  if (code && value) return [{ name: `option ${code}`, code, data: routerosBytes(code, value) }]
  const bits = Number(keys.get("netmask"))
  const mask: Setting[] =
    bits > 0 && bits <= 32
      ? [{ name: "netmask", code: 1, data: good(bytes(uintBytes(maskFor(bits), 4))) }]
      : []
  return [
    ...mask,
    ...[...ROUTEROS_CODES].flatMap(([key, number]) => {
      const text = unquote(keys.get(key) ?? "")
      if (!text) return []
      return [{ name: key, code: number, data: valueBytes(number, optionInfo(number).kind, text) }]
    }),
  ]
}

// -Value 0x01,0x04 or ([byte[]](1,4)) or "10.0.0.1","10.0.0.2"
function windowsBytes(code: number, raw: string): Outcome<Uint8Array> | null {
  const list = (raw.match(/"(?:[^"`]|`.)*"|'[^']*'|[^\s,"']+/g) ?? []).map((item) =>
    item.startsWith('"') ? unquote(item).replace(/`(.)/g, "$1") : unquote(item)
  )
  if (list.length === 0 || /^(?:\$|::|\[)/.test(list[0])) return null
  const { kind } = optionInfo(code)
  // without 0x these are decimal
  const numbers = list.map((item) => (/^(?:0x[0-9a-f]+|\d+)$/i.test(item) ? Number(item) : NaN))
  if (list.every(isValidIPv4) && kind !== "text") return good(concat(list.map(ipBytes)))
  const words = kind === "u16s"
  if (list.length > 1 && !words && numbers.every((n) => n < 256)) return good(bytes(numbers))
  if (isTyped(kind)) {
    return valueBytes(code, kind, numbers.some(Number.isNaN) ? list.join(",") : numbers.join(","))
  }
  if (list.length === 1 && (kind === "text" || /[g-wyz]/i.test(list[0]))) return good(utf8(list[0]))
  // one bare number: how many bytes it takes is in the definition
  return /^\d{1,3}$/.test(list[0]) && list.length === 1 ? null : parseHex(list.join(" "))
}

function readWindows(line: string): Setting[] | null {
  if (!/\s-(?:optionid|dnsserver|router|dnsdomain|winsserver|wpad)\s/i.test(line)) return null
  if (/\b(?:get|remove)-|optiondefinition\b/i.test(line)) return []
  const given = new Map(
    [
      ...line.matchAll(
        /\s-(\w+)\s+(?:[@(\s]|\[[\w.]+(?:\[\])?\])*((?:"(?:[^"`]|`.)*"|'[^']*'|\s*,\s*|(?!\s)[^"'(),])*)/g
      ),
    ].map(([, key, value]) => [key.toLowerCase(), value.trim()])
  )
  const code = Number(given.get("optionid"))
  const value = given.get("value") ?? ""
  const from = given.get("vendorclass")
  // these numbers count inside option 43, and the type behind them is not in the paste
  if (from) {
    const data = inside(code, windowsBytes(0, value))
    return [{ name: `${from} option ${code}`, code: 43, part: code, from, data }]
  }
  const settings: Setting[] = [...WINDOWS_CODES].flatMap(([key, number]) =>
    given.has(key)
      ? [{ name: `-${key}`, code: number, data: windowsBytes(number, given.get(key)!) }]
      : []
  )
  if (!code) return settings
  return [...settings, { name: `option ${code}`, code, data: windowsBytes(code, value) }]
}

interface Spaces {
  // names a dhcpd config makes up
  defined: ReadonlyMap<string, { code: number; type: string }>
  // the option each of its option spaces travels in
  carriers: ReadonlyMap<string, number>
}

// lines that only compare, log or ask for an option, or open an option space
const COMPARES =
  /^(?:(?:else\s+)?(?:if|elsif)|match|(?:sub)?class|log|request|require|set\s+[\w-]+\s*=)\b.*(?:\boption\s+[a-z]|\()|^option\s+space\s/i

const DEFINITION = /^option\s+([\w.-]+)\s+code\s+(\d{1,3})\s*=\s*(.*?);?$/i

function iscSpaces(lines: readonly string[]): Spaces {
  const defined = new Map<string, { code: number; type: string }>()
  const carriers = new Map<string, number>()
  for (const line of lines) {
    const [, name, code, type] = DEFINITION.exec(line) ?? []
    if (type) defined.set(name.toLowerCase(), { code: Number(code), type })
    const encapsulated = /^encapsulate\s+([\w-]+)/i.exec(type ?? "")?.[1]
    if (encapsulated) carriers.set(encapsulated.toLowerCase(), Number(code))
    const vendor = /^vendor-option-space\s+([\w-]+)/i.exec(line)?.[1]
    if (vendor) carriers.set(vendor.toLowerCase(), 43)
  }
  return { defined, carriers }
}

function iscCode(key: string): number | undefined {
  if (/classless.*route/.test(key)) return key.startsWith("ms-") ? 249 : 121
  return ISC_CODES.get(key) ?? (Number(/^option-(\d{1,3})$/.exec(key)?.[1]) || undefined)
}

function readIsc(line: string, { defined, carriers }: Spaces): Setting[] | null {
  const [, name, rest] = /^option\s+([a-z][\w.-]*)\s*((?:\s|[=!~]).+?);?$/i.exec(line) ?? []
  if (!name) return null
  const key = name.toLowerCase().replace(/^dhcp\./, "")
  const value = rest.trim()
  const known = defined.get(key)
  const [space, inner] = key.split(".")
  // an expression, which dhcpd works out for each client
  if (/^[=!~]/.test(value)) return [{ name }]
  if (inner) {
    const code = carriers.get(space)
    if (!known || !code) return [{ name: `${name} ${PART_OF_ANOTHER}` }]
    const data = inside(known.code, iscBytes(known.code, value, known.type))
    return [{ name, code, part: known.code, from: space, data }]
  }
  const code = known?.code ?? iscCode(key)
  if (code) return [{ name, code, data: iscBytes(code, value, known?.type) }]
  return /-/.test(name) || line.endsWith(";") ? [{ name }] : null
}

const NODE_TYPES: Record<string, string> = { b: "1", p: "2", m: "4", h: "8" }

// Domain-Name (15), length 16: "corp.example.com", from tcpdump -v
const TCPDUMP = /^[\w-]+\s+(?:\(\d+\)|option \d+), length \d/i

function readNamed(line: string): Setting[] | null {
  if (TCPDUMP.test(line)) return null
  // fortios 5 and older: set option1 43 '0104c0a8010a'
  const [, id, hex] = /^set\s+option\d\s+(\d{1,3})\s+(\S+)$/i.exec(line) ?? []
  if (hex) return [{ name: `option ${id}`, code: Number(id), data: parseHex(hex) }]
  const [, set, name, number, value] =
    /^(set\s+)?([a-z-]+)(\d?)\s+(\S.*)$/i.exec(line) ?? ([] as Array<string | undefined>)
  const code = (set ? FORTIOS_CODES : CISCO_CODES).get(name?.toLowerCase() ?? "")
  if (!code || !value) return null
  const data = valueBytes(
    code,
    optionInfo(code).kind,
    value.replace(/^([bpmh])-node$/i, (_, type) => NODE_TYPES[type.toLowerCase()])
  )
  return [{ name: `${name}${number}`, code, ...(number ? { part: Number(number) } : {}), data }]
}

// one line for each field, and no line for a type that is left at its default, hex
function fortiosBytes(code: number, fields: readonly string[]): Outcome<Uint8Array> | undefined {
  const field = (name: string) =>
    fields
      .map((line) => new RegExp(`^set\\s+${name}\\s+(\\S.*)$`, "i").exec(line)?.[1])
      .find(Boolean)
  const type = field("type")?.toLowerCase()
  const ip = field("ip")
  const value = field("value")
  if (ip && (type ?? "ip") === "ip") return valueBytes(code, "ips", ip)
  if (!value) return undefined
  if (type === "string") return good(utf8(unquote(value)))
  if (type === "fqdn") return valueBytes(code, "names", value)
  const data = parseHex(value)
  if (data.ok || type) return data
  return bad(
    `Option ${code} has no type here, and FortiOS then takes the value for hex. ${data.error}`
  )
}

const isPairs = (text: string) => /^(?:0x)?(?:[0-9a-f]{2}[ :]?)+$/i.test(text)

// the type words cisco, juniper, huawei and netsh put in front of a value
const TYPE_WORDS: ReadonlyArray<readonly [RegExp, OptionKind]> = [
  [/^(?:hex|hex-string|byte-stream|binary)$/i, "hex"],
  [/^(?:ascii|string|text)$/i, "text"],
  [/^(?:ip|ip-?address)$/i, "ips"],
  [/^byte$/i, "u8"],
  [/^(?:word|(?:unsigned-)?short)$/i, "u16"],
  [/^(?:dword|(?:unsigned-)?integer)$/i, "u32"],
  [/^flag$/i, "bool"],
]

// what stands behind an option number: a type word and a value, or the value alone
function numberedBytes(code: number, text: string): Outcome<Uint8Array> | null {
  const rest = text.replace(/;\s*$/, "").trim()
  const { kind } = optionInfo(code)
  // fortios and pfsense give the type a field of its own
  const field =
    /(?:^|\s)type\s+(.+?)\s+(?:set\s+)?(?:value|ip)\s+("[^"]*"(?:\s+"[^"]*")*|.+)$/i.exec(rest)
  if (field) {
    const [, type, value] = field
    if (/^hex\b/i.test(type) || (/^string\b/i.test(type) && isPairs(value.replaceAll(":", "")))) {
      return parseHex(value)
    }
    const given = /^(?:text|string)\b/i.test(type) ? "text" : isTyped(kind) ? kind : "ips"
    return valueBytes(code, given, value)
  }
  const listed = /^\(.*\), \d+ bytes?\s+hex\s+(\S+)/i.exec(rest)
  if (listed) return parseHex(listed[1])

  const word = /^(?:array\s+)?([\w-]+)\s+(?:\[\s*)?(.+?)\]?$/.exec(rest)
  const said = word && TYPE_WORDS.find(([pattern]) => pattern.test(word[1]))?.[1]
  if (said === "text") return good(utf8(unquote(word![2])))
  if (said) {
    // junos counts a byte stream in decimal
    const decimal = /^byte-stream$/i.test(word![1]) && /^"?\d{1,3}(?:\s+\d{1,3})+"?$/.test(word![2])
    return decimal
      ? good(bytes(splitList(unquote(word![2])).map(Number)))
      : valueBytes(code, said, word![2])
  }

  const plain = (/(?:^|\s)value\s*[:=]?\s*(\S.*)$/i.exec(rest)?.[1] ?? rest).replace(/^[:=]\s*/, "")
  const value = unquote(plain)
  if (!/^[\w./]/.test(value)) return null
  // nobody writes a number with a zero in front, or with letters
  const size = { u8: 2, u16: 4, u32: 8, i32: 8 }[kind as string]
  if (value.length === size && /^(?:0\d*|(?=.*[a-f])[0-9a-f]+)$/i.test(value))
    return parseHex(value)
  if (/^(?:[0-9a-f]{2} ?){4,}$/i.test(value) && !(isTyped(kind) && /^[1-9]\d*$/.test(value))) {
    const data = parseHex(value)
    if (data.ok && (kind !== "text" || isPrintable(data.value))) return data
  }
  if (kind === "text")
    return plain === value && /\s/.test(value) ? null : valueBytes(code, kind, plain)
  return isTyped(kind) || !/^[\w.-]*[g-z][\w.-]*$/i.test(value) || /^0x/i.test(value)
    ? valueBytes(code, kind, plain)
    : good(utf8(value))
}

const MENTION =
  /(?:^|\W)(?:option|optionid|optionvalue|code|number)"?\W{0,4}(\d{1,3})(?:\s+sub-option\s+(\d{1,3}))?(?![\w\]])/i

const HEX_RUN =
  /(?<![\w:-])(?:(?:0x)?[0-9a-f]{2}([ :.-]?)[0-9a-f]{2}(?:\1[0-9a-f]{2})+|[0-9a-f]{4}(?:\.[0-9a-f]{2,4})+|[0-9a-f]{4}(?: [0-9a-f]{2,4})+|0x[0-9a-f]{1,2}(?:[,\s]+0x[0-9a-f]{1,2})+)(?![\w:])/gi

const HEX_LABEL =
  /\bhex\s+"?((?:0x)?[0-9a-f][0-9a-f.: ]*)(?![0-9a-z])|\b(?:colons|value|data)\W+((?:[0-9a-f]{2}:)+[0-9a-f]{2})(?![\w:])/i

// hex among other words. digits alone may be decimal, and six pairs a mac address
function hexIn(text: string): Outcome<Uint8Array> | null {
  const labelled = HEX_LABEL.exec(text)
  const runs = (text.match(HEX_RUN) ?? [])
    .filter(
      (run) =>
        (/\d/.test(run) && /[a-f]/i.test(run)) ||
        /0x|^(?:0\d|\d{12})\d*$|^\d\d(?::\d\d){3}/i.test(run)
    )
    .filter((run) => {
      const data = parseHex(run)
      return !/^(?:..[:-]){5}..$/.test(run) || (data.ok && readSubOptions(data.value))
    })
    .sort((a, b) => b.length - a.length)
  return (
    [labelled?.[1] ?? labelled?.[2] ?? "", ...runs].map(parseHex).find((data) => data.ok) ?? null
  )
}

function fromLines(lines: readonly string[]): Setting[] {
  const spaces = iscSpaces(lines)
  const settings: Setting[] = []
  for (const [i, line] of lines.entries()) {
    if (DEFINITION.test(line) || COMPARES.test(line)) continue
    const named =
      readDnsmasq(line) ??
      readWindows(line) ??
      readRouteros(line) ??
      readIsc(line, spaces) ??
      readNamed(line)
    if (named) {
      settings.push(...named)
      continue
    }
    const mention = MENTION.exec(line)
    const code = Number(mention?.[1])
    if (!mention || code < 1 || code > 254) continue
    const rest = line.slice(mention.index + mention[0].length)
    // the value may stand on the lines below, up to the next option
    const below = lines.slice(i + 1)
    const end = below.findIndex((next) => /^(?:next|end|exit|)$/i.test(next) || MENTION.test(next))
    const fields = below.slice(0, end < 0 ? undefined : end)
    if (/^set\s+code\s+\d+$/i.test(line)) {
      const above = lines.slice(0, i)
      const start = above.findLastIndex((l) => !/^set\s+type\s/i.test(l)) + 1
      const data = fortiosBytes(code, [...above.slice(start), ...fields])
      settings.push({ name: `option ${code}`, code, data })
      continue
    }
    const block = [rest, ...fields].join(" ")
    const first = numberedBytes(code, rest)
    const data = first?.ok
      ? first
      : (hexIn(rest) ??
        [numberedBytes(code, block)].find((read) => read?.ok) ??
        hexIn(block) ??
        first)
    if (!data?.ok && TCPDUMP.test(line)) continue
    const part = mention[2] ? Number(mention[2]) : undefined
    settings.push({
      name: `option ${code}`,
      code,
      part,
      data:
        (part === undefined ? data : inside(part, data)) ?? (/\w/.test(rest) ? null : undefined),
    })
  }
  return settings
}

// the types a kea definition can give
const KEA_TYPES: Readonly<Record<string, OptionKind>> = {
  "ipv4-address": "ips",
  string: "text",
  binary: "hex",
  boolean: "bool",
  fqdn: "names",
  uint8: "u8",
  uint16: "u16",
  uint32: "u32",
  int32: "i32",
}

function keaBytes(
  code: number,
  data: string,
  csv: string | undefined,
  type: string | undefined
): Outcome<Uint8Array> | null {
  const kind = type ? KEA_TYPES[type] : optionInfo(code).kind
  // kea takes bytes for the options it has no definition of
  const undefinedHere =
    !type && csv !== "true" && (code >= 224 || [0, 43, 61, 77].includes(code)) && isPairs(data)
  if (csv === "false" || type === "binary" || undefinedHere) {
    const quoted = /^'(.*)'$/.exec(data)
    return quoted ? good(utf8(quoted[1])) : parseHex(data)
  }
  if (kind === "text") return good(utf8(data.replace(/\\,/g, ",")))
  if (kind && isTyped(kind)) {
    return valueBytes(code, kind, /^0x/i.test(data) ? String(Number(data)) : data)
  }
  const list = splitList(data)
  if (list.length > 0 && list.every(isValidIPv4)) return good(concat(list.map(ipBytes)))
  return type || /^\d+$/.test(data) ? null : parseHex(data)
}

function fromKea(text: string): Setting[] {
  const objects = text
    .replace(/"user-context"\s*:\s*\{[^{}]*\}\s*,?/gi, "")
    .match(/\{[^{}]*\}/g) ?? [text]
  const entries = objects.map((object) => {
    const fields = [...object.matchAll(/"([\w-]+)"\s*:\s*("(?:[^"\\]|\\.)*"|[\w.-]+)/g)]
    return new Map(fields.map(([, key, value]) => [key, jsonText(value)]))
  })
  const spaceOf = (entry: ReadonlyMap<string, string>) => entry.get("space") ?? "dhcp4"
  const definitions = entries.filter((entry) => entry.has("type") && entry.has("code"))
  return entries.flatMap((entry): Setting[] => {
    const data = entry.get("data")
    const given = entry.get("name")
    if (data === undefined || (!given && !entry.has("code"))) return []
    const space = spaceOf(entry)
    const definition = definitions.find(
      (item) =>
        spaceOf(item) === space &&
        (item.get("name") === given || item.get("code") === entry.get("code"))
    )
    const named = given === "v4-captive-portal" ? 114 : iscCode(given ?? "")
    const code = Number(entry.get("code") ?? definition?.get("code") ?? named ?? 0)
    const type = definition?.get("type")
    const csv = entry.get("csv-format")
    if (space === "dhcp4") {
      const name = given ?? `option ${code}`
      return [code ? { name, code, data: keaBytes(code, data, csv, type) } : { name }]
    }
    const name = `${space}.${given ?? code}`
    const carrier =
      space === "vendor-encapsulated-options-space"
        ? 43
        : Number(definitions.find((item) => item.get("encapsulate") === space)?.get("code") ?? 0)
    const part = entry.has("code") || definition ? code : 0
    if (!carrier || !part) return [{ name: `${name} ${PART_OF_ANOTHER}` }]
    const inner = inside(part, keaBytes(type ? part : 0, data, csv, type))
    return [{ name, code: carrier, part, from: space, data: inner }]
  })
}

function jsonText(value: string): string {
  try {
    return String(JSON.parse(value))
  } catch {
    return value
  }
}

// FGT60F (options) # set code 43, where the sign does not open a comment
const FORTIOS_PROMPT =
  /^[ \t]*[\w.-]+ (?:\([\w.-]+\) )?# *(?=(?:config|edit|set|next|end|show)\b)/gim

// an escaped quote opens nothing, and trying each one freezes the page on a long line
const withoutComments = (text: string) =>
  text
    .replace(FORTIOS_PROMPT, "")
    .replace(
      /(?<!\\)("(?:[^"\\\n]|\\.)*")|\/\*[\s\S]*?\*\/|(^|[\s;{}])(?:#|\/\/).*$|^\s*!.*$/gm,
      "$1$2"
    )

// one line for every statement, with a command prompt cut off
const statements = (text: string): string[] =>
  text
    .replace(/[`\\]\r?\n\s*/g, " ")
    .replace(/,[ \t]*\r?\n\s*/g, ", ")
    .replace(
      /(?<!\\)("(?:[^"\\\n]|\\.)*")|(;)(?=\s|\}|option\b|$)|(?<![$\w])\{[ \t]*\n?|(?<=[\s;]|^)\}/gm,
      (all, quoted, end) => quoted ?? (end ? ";\n" : "\n")
    )
    .split("\n")
    .map((line) => line.trim().replace(/^[\w.-]+(?:\([\w-]+\))?[#>]\s*/, ""))

// a powershell variable stands for whatever the paste gives it
function withVariables(text: string): string {
  const given = new Map(
    [...text.matchAll(/^\s*\$(\w+)\s*=\s*(\S.*?)\s*;?\s*$/gm)].map(([, name, value]) => [
      name.toLowerCase(),
      value,
    ])
  )
  return text.replace(/(-\w+\s+)\$(\w+)/g, (all, flag, name) =>
    given.has(name.toLowerCase()) ? flag + given.get(name.toLowerCase()) : all
  )
}

// takes hex on its own, a hex dump, or lines from any server config
export function readPaste(text: string): Outcome<Paste> {
  if (!text.trim()) return bad("")
  const dump = readDump(text)
  if (dump) return good(dump)
  const plain = parseHex(text)
  if (plain.ok) return good({ data: plain.value, code: null })

  const live = withoutComments(text)
  if (!live.trim()) return bad("Every line here is a comment, so nothing is set.")
  const bare = parseHex(live)
  if (bare.ok) return good({ data: bare.value, code: Number(MENTION.exec(text)?.[1]) || null })

  const settings = /"data"\s*:/i.test(live)
    ? fromKea(live)
    : fromLines(statements(withVariables(live)))
  const read: Setting[] = []
  for (const setting of settings) {
    const { code, part, from, data } = setting
    if (!code || !data?.ok) continue
    const others = read.filter((item) => item.code === code)
    const same = others.find((item) => item.part === part && item.from === from)
    if (same?.data?.ok && toHex(same.data.value) === toHex(data.value)) continue
    const mixed = (item: Setting) =>
      item.from !== from || item.part === undefined || part === undefined
    if (same || others.some(mixed)) {
      return bad(`Option ${code} is in there twice with different values. Paste one of them.`)
    }
    read.push(setting)
  }
  const options: RawOption[] = []
  for (const { code, data } of read) {
    if (!code || !data?.ok) continue
    const known = options.find((item) => item.code === code)
    if (known) known.data = concat([known.data, data.value])
    else options.push({ code, data: data.value })
  }

  const missing = settings.filter(({ data, off }) => !data?.ok && !off)
  const names = [...new Set(missing.map(({ name }) => name))]
  const turnedOff = [...new Set(settings.filter(({ off }) => off).map(({ name }) => name))].map(
    (name) => `This turns ${name} off: without a value, dnsmasq leaves it out of its replies.`
  )
  const left =
    [
      ...turnedOff,
      ...(names.length > 0
        ? [
            `Left out: ${names.join(", ")}, since this paste alone does not give the bytes for ${names.length === 1 ? "it" : "them"}.`,
          ]
        : []),
    ].join(" ") || undefined
  if (options.length === 1) return good({ ...options[0], left })
  // the cookie marks a list of options, so nothing about it has to be guessed
  if (options.length > 1) return good({ data: concat([COOKIE, toWire(options)]), code: null, left })

  const [first] = missing
  if (first?.data && !first.data.ok) return first.data
  if (first?.code && first.data === undefined)
    return bad(`Option ${first.code} is there without a value. Paste the whole line.`)
  if (names.length > 0) {
    return bad(`This paste alone does not give the bytes for ${names.join(", ")}.`)
  }
  if (left) return bad(left)
  const lines = statements(live)
  // the hex in there is a transaction id or the cookie
  const tcpdump = lines.some((line) => TCPDUMP.test(line))
  const data = tcpdump ? null : hexIn(live)
  if (data?.ok) return good({ data: data.value, code: null })
  if (!tcpdump && !/\b(?:option|dhcp)/i.test(live)) return plain
  return bad(
    lines.some((line) => DEFINITION.test(line) || COMPARES.test(line))
      ? "Nothing here gives a DHCP option a value."
      : "No line here gives a DHCP option a value in a form this page can read. It reads hex, packet dumps, and lines from ISC dhcpd, Kea, dnsmasq, Cisco IOS, Windows, RouterOS and FortiOS."
  )
}
