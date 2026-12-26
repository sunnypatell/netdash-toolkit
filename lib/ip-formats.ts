import { addressToBigInt, bigIntToAddress } from "@/lib/net/cidr"
import { refang, reverseName } from "@/lib/net/target"
import { expandIPv6, intToIpv4, ipv4ToInt, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"

export const MAX_IPV4_INT = 0xffffffff
const MAX_IPV6_INT = (1n << 128n) - 1n

export interface SpecialUseScope {
  name: string
  source: string
  routable: boolean
}

const scope = (cidr: string, name: string, source: string, routable = false) => {
  const [address, length] = cidr.split("/")
  const start = ipv4ToInt(address)
  return { start, end: start + 2 ** (32 - Number(length)) - 1, name, source, routable }
}

// iana ipv4 special-purpose registry, read 2026-12-24, plus multicast; narrow blocks first
const SPECIAL_USE = [
  scope("255.255.255.255/32", "Limited broadcast", "RFC 919"),
  scope("0.0.0.0/8", "This network", "RFC 791"),
  scope("10.0.0.0/8", "Private", "RFC 1918"),
  scope("100.64.0.0/10", "Carrier-grade NAT", "RFC 6598"),
  scope("127.0.0.0/8", "Loopback", "RFC 1122"),
  scope("169.254.0.0/16", "Link-local", "RFC 3927"),
  scope("172.16.0.0/12", "Private", "RFC 1918"),
  scope("192.0.0.9/32", "Port Control Protocol anycast", "RFC 7723", true),
  scope("192.0.0.10/32", "TURN anycast", "RFC 8155", true),
  scope("192.0.0.0/24", "IETF protocol assignments", "RFC 6890"),
  scope("192.0.2.0/24", "Documentation (TEST-NET-1)", "RFC 5737"),
  scope("192.88.99.0/24", "6to4 relay anycast (deprecated)", "RFC 7526"),
  scope("192.168.0.0/16", "Private", "RFC 1918"),
  scope("198.18.0.0/15", "Benchmarking", "RFC 2544"),
  scope("198.51.100.0/24", "Documentation (TEST-NET-2)", "RFC 5737"),
  scope("203.0.113.0/24", "Documentation (TEST-NET-3)", "RFC 5737"),
  scope("224.0.0.0/4", "Multicast", "RFC 5771"),
  scope("240.0.0.0/4", "Reserved", "RFC 1112"),
]

const PUBLIC: SpecialUseScope = { name: "Public", source: "RFC 6890", routable: true }

export function specialUseScope(value: number): SpecialUseScope {
  return SPECIAL_USE.find(({ start, end }) => value >= start && value <= end) ?? PUBLIC
}

export interface OtherReading {
  address: string
  how: string
}

export interface Reading {
  version: 4 | 6
  value: bigint
  // canonical text: dotted quad, or rfc 5952
  address: string
  zone?: string
  // completes "Read as ..."
  how: string
  // the digits the address came from, once the url around them is gone
  written: string
  // what else the same digits can mean
  others: OtherReading[]
  notes: string[]
}

type Candidate = { version: 4 | 6; value: bigint; how: string }

const v4 = (value: bigint | number, how: string): Candidate => ({
  version: 4,
  value: BigInt(value),
  how,
})

const swapBytes = (value: number): number =>
  (((value & 0xff) << 24) | ((value & 0xff00) << 8) | ((value >>> 8) & 0xff00) | (value >>> 24)) >>>
  0

const fromOctets = (octets: readonly number[]): number | null =>
  octets.length === 4 && octets.every((octet) => octet >= 0 && octet <= 255)
    ? octets.reduce((sum, octet) => sum * 256 + octet, 0)
    : null

// the url standard's own host parser, so this is what a browser really does with the text
export function browserReads(host: string): string | "name" | "rejected" {
  if (!host || /[\s/@?#:\\]/.test(host)) return "rejected"
  try {
    const name = new URL(`http://${host}/`).hostname.replace(/^\[|\]$/g, "")
    return isValidIPv4(name) || name.includes(":") ? name : "name"
  } catch {
    return "rejected"
  }
}

const COUNT = ["", "", "two", "three"]

function describeNumeric(text: string): string {
  if (/[^0-9a-fx.]/i.test(text)) return "an address in disguised digits"
  const parts = text.replace(/\.$/, "").split(".")
  const bases = [
    ...new Set(
      parts.map((item) => (/^0x/i.test(item) ? "hex" : /^0\d/.test(item) ? "octal" : "decimal"))
    ),
  ]
  const mixed = bases.length > 1
  if (parts.length === 1) {
    return bases[0] === "decimal" ? "one 32-bit integer" : `one ${bases[0]} number`
  }
  const style = mixed ? ` mixing ${bases.join(" and ")}` : ` in ${bases[0]}`
  return parts.length < 4
    ? `a ${COUNT[parts.length]}-part short form${style}`
    : `four parts${style}`
}

// 192.168.010.001 comes from equipment that pads each number, and means 10 rather than octal 8
function padded(text: string): Candidate | null {
  const parts = text.split(".")
  if (parts.length !== 4 || !parts.every((item) => /^\d{1,4}$/.test(item))) return null
  const value = fromOctets(parts.map(Number))
  return value === null ? null : v4(value, "decimal, with the leading zeros dropped")
}

function binary(text: string): Candidate | null {
  const groups = text.replace(/^0b/i, "").split(/[.\s_]+/)
  if (!groups.every((group) => /^[01]+$/.test(group))) return null
  const digits = groups.join("")
  if (/^0b/i.test(text)) {
    return digits.length <= 32 ? v4(BigInt(`0b${digits}`), "binary") : null
  }
  if (groups.length === 4 && groups.every((group) => group.length <= 8)) {
    // 10.10.10.10 is an ordinary address, so at least one group has to look like bits
    if (!groups.some((group) => group.length > 3)) return null
    return v4(fromOctets(groups.map((group) => Number.parseInt(group, 2)))!, "binary octets")
  }
  if (digits.length === 32) return v4(BigInt(`0b${digits}`), "32 binary digits")
  if (digits.length === 128) {
    return { version: 6, value: BigInt(`0b${digits}`), how: "128 binary digits" }
  }
  return null
}

function hexGroups(text: string): Candidate | null {
  const groups = text.replace(/^\\x/i, "").split(/\\x|[.:\s-]/i)
  if (groups.length !== 4 || !groups.every((group) => /^[0-9a-f]{1,2}$/i.test(group))) return null
  const letters = groups.some((group) => /[a-f]/i.test(group))
  const separated = !text.includes(".") && groups.every((group) => group.length === 2)
  if (!letters && !separated) return null
  return v4(fromOctets(groups.map((group) => Number.parseInt(group, 16)))!, "hex octets")
}

function reverseZone(text: string): Candidate | null {
  const name = text.replace(/\.$/, "").toLowerCase()
  if (name.endsWith(".in-addr.arpa")) {
    const octets = name.slice(0, -13).split(".").reverse()
    const value = octets.every((octet) => /^\d{1,3}$/.test(octet))
      ? fromOctets(octets.map(Number))
      : null
    return value === null ? null : v4(value, "a reverse DNS name")
  }
  if (name.endsWith(".ip6.arpa")) {
    const nibbles = name.slice(0, -9).split(".").reverse()
    if (nibbles.length !== 32 || !nibbles.every((nibble) => /^[0-9a-f]$/.test(nibble))) return null
    return { version: 6, value: BigInt(`0x${nibbles.join("")}`), how: "a reverse DNS name" }
  }
  return null
}

function plainIPv6(text: string, how: string): Candidate | null {
  if (!text.includes(":") || !isValidIPv6(text)) return null
  return { version: 6, value: addressToBigInt(text.replace(/%.*$/, ""))!.value, how }
}

function describeIPv6Text(text: string): string {
  if (/\d\.\d/.test(text)) return "IPv6 with a dotted IPv4 tail"
  return text.includes("::") ? "compressed IPv6" : "IPv6 written in full"
}

// every way the text can be read, the most likely one first
function candidates(text: string): Candidate[] {
  if (isValidIPv4(text)) return [v4(ipv4ToInt(text), "dotted decimal")]
  const unc = /^([0-9a-f-]+)(?:s[^.]*)?\.ipv6-literal\.net\.?$/i.exec(text)
  const v6 =
    plainIPv6(text, describeIPv6Text(text)) ??
    (unc && plainIPv6(unc[1].replaceAll("-", ":"), "a Windows ipv6-literal.net name"))
  if (v6) return [v6]

  if (/^0x[0-9a-f]{32}$/i.test(text)) {
    return [{ version: 6, value: BigInt(text), how: "one 128-bit hex number" }]
  }

  const found: Array<Candidate | null> = [reverseZone(text), binary(text)]
  const browser = browserReads(text)
  // "0x" alone is zero to a browser, and half a number to someone still typing
  const numeric =
    isValidIPv4(browser) && !/(?:^|\.)0x(?:\.|$)/i.test(text)
      ? v4(ipv4ToInt(browser), describeNumeric(text))
      : null
  if (/^[0-9a-f]{8}$/i.test(text)) {
    const value = Number.parseInt(text, 16)
    const hex = [
      v4(value, "eight hex digits"),
      v4(swapBytes(value), "eight hex digits in reversed byte order, as in /proc/net/tcp"),
    ]
    // a leading zero on eight digits is a hex dump far more often than an octal number
    found.push(...(text.startsWith("0") ? [...hex, numeric] : [numeric, ...hex]))
  } else if (/^\d{3}(?:\.\d{3}){3}$/.test(text)) {
    found.push(padded(text), numeric)
  } else {
    found.push(numeric, padded(text))
  }
  found.push(hexGroups(text))

  if (/^0o[0-7]+$/i.test(text) && Number(text) <= MAX_IPV4_INT)
    found.push(v4(Number(text), "octal"))
  if (/^-\d{1,10}$/.test(text) && Number(text) >= -(2 ** 31)) {
    found.push(v4(Number(text) >>> 0, "a signed 32-bit integer"))
  }
  if (/^0x[0-9a-f]{9,31}$/i.test(text) || /^[0-9a-f]{32}$/i.test(text)) {
    const value = BigInt(`0x${text.replace(/^0x/i, "")}`)
    found.push({ version: 6, value, how: "one 128-bit hex number" })
  } else if (/^\d{10,39}$/.test(text) && BigInt(text) > BigInt(MAX_IPV4_INT)) {
    if (BigInt(text) <= MAX_IPV6_INT)
      found.push({ version: 6, value: BigInt(text), how: "one 128-bit integer" })
  }
  return found.filter((candidate) => candidate !== null)
}

const HOST =
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:([^/?#@\s]*)@)?(\[[^\]]+\]|[^/?#:@\s]+)(?::\d*)?(?:[/?#].*)?$/i

// the last label of a host name has letters, which keeps version numbers out
const IN_NAME = /(?:^|[^0-9a-z])(\d{1,3})([-.])(\d{1,3})\2(\d{1,3})\2(\d{1,3})(?=[^0-9].*[a-z]$)/i

const textOf = ({ version, value }: Candidate) => bigIntToAddress(value, version)

function toReading(found: Candidate[], written: string, notes: string[]): Reading {
  const [first, ...rest] = found
  const address = textOf(first)
  const others = new Map<string, string>()
  for (const other of rest) {
    const text = textOf(other)
    if (text !== address && !others.has(text)) others.set(text, other.how)
  }
  const zone = first.version === 6 ? /%(?:25)?([^%/\]]+)$/.exec(written)?.[1] : undefined
  return {
    version: first.version,
    value: first.value,
    address,
    ...(zone ? { zone } : {}),
    how: first.how,
    written,
    others: [...others].map(([other, how]) => ({ address: other, how })),
    notes,
  }
}

// any notation at all, on its own or inside a url, a host:port or a host name
export function readAddress(input: string): Reading | null {
  const text = refang(input.trim().replace(/^["'`<(]+|["'`>),;]+$/g, ""))
  if (!text || text.length > 2000) return null
  const bare = text.replace(/^\[([^\]]+)\]$/, "$1")
  const whole = candidates(bare)
  if (whole.length > 0) return toReading(whole, bare, [])

  const length = /^(.+?)\s*\/\s*\d{1,3}$/.exec(text)
  const single = length && candidates(length[1])
  if (single && single.length > 0) {
    return toReading(single, length[1], [
      "The prefix length was left out, only the address counts.",
    ])
  }

  const [, user, rawHost] = HOST.exec(text) ?? []
  if (!rawHost) return null
  const host = rawHost.replace(/^\[|\]$/g, "").replace(/%25/g, "%")
  const inUrl = candidates(host)
  if (inUrl.length > 0) {
    const notes =
      user === undefined
        ? []
        : [`Everything before the @ is a user name. The host is ${host}, not ${user}.`]
    return toReading(inUrl, host, notes)
  }

  const named = IN_NAME.exec(host)
  const octets = named && fromOctets([named[1], named[3], named[4], named[5]].map(Number))
  if (octets === null || octets === undefined) return null
  return toReading([v4(octets, "an address written in a host name")], host, [
    "The name contains this address. DNS decides where the name really goes, so look it up to be sure.",
  ])
}

export interface ReaderResult {
  who: string
  // null when the reader refuses the text
  address: string | null
  detail?: string
}

// the same digits, as three families of software read them: where they differ, filters get bypassed
export function howOthersRead(written: string): ReaderResult[] {
  if (isValidIPv4(written) || /[g-np-wyz:]/i.test(written)) return []
  const browser = browserReads(written)
  const digits = /^0*\d+(?:\.0*\d+){3}$/.test(written)
    ? fromOctets(written.split(".").map(Number))
    : null
  return [
    {
      who: "Browsers, curl, ping",
      address: browser === "name" || browser === "rejected" ? null : browser,
      detail: browser === "name" ? "Taken for a host name and looked up in DNS" : undefined,
    },
    {
      who: "Strict parsers: inet_pton, Python 3.9.5 and later, Go 1.17 and later",
      address: null,
    },
    ...(digits !== null
      ? [
          {
            who: "Parsers that drop leading zeros: older Python and Go, many regular expressions",
            address: intToIpv4(digits),
          },
        ]
      : []),
  ]
}

export interface Form {
  id: string
  label: string
  value: string
  description?: string
}

const hexOf = (value: number | bigint, digits: number) => value.toString(16).padStart(digits, "0")

// the spellings inet_aton takes with fewer than four parts
function shortForms(octets: readonly number[]): string {
  const [a, b, c, d] = octets
  return [`${a}.${((b << 16) | (c << 8) | d) >>> 0}`, `${a}.${b}.${(c << 8) | d}`].join(", ")
}

export function ipv4Forms(value: number): Form[] {
  const dotted = intToIpv4(value)
  const octets = dotted.split(".").map(Number)
  const hex = hexOf(value, 8)
  return [
    { id: "dotted", label: "Dotted decimal", value: dotted },
    { id: "integer", label: "Integer", value: String(value) },
    ...(value > 0x7fffffff
      ? [{ id: "signed", label: "Signed integer", value: String(value | 0) }]
      : []),
    { id: "hex", label: "Hex", value: `0x${hex.toUpperCase()}` },
    {
      id: "octets-hex",
      label: "Hex octets",
      value: octets.map((octet) => `0x${hexOf(octet, 2)}`).join("."),
    },
    { id: "octal", label: "Octal", value: value === 0 ? "0" : `0${value.toString(8)}` },
    {
      id: "octets-octal",
      label: "Octal octets",
      value: octets.map((octet) => octet.toString(8).padStart(4, "0")).join("."),
    },
    { id: "short", label: "Short forms", value: shortForms(octets) },
    {
      id: "binary",
      label: "Binary",
      value: octets.map((octet) => octet.toString(2).padStart(8, "0")).join("."),
    },
    {
      id: "swapped",
      label: "Reversed bytes",
      value: hexOf(swapBytes(value), 8).toUpperCase(),
      description: "How Linux prints it in /proc/net/tcp",
    },
  ]
}

const hexPair = (value: bigint) =>
  `${((value >> 16n) & 0xffffn).toString(16)}:${(value & 0xffffn).toString(16)}`

export function ipv4Relatives(value: number): Form[] {
  const dotted = intToIpv4(value)
  const { routable } = specialUseScope(value)
  const mapped = bigIntToAddress((0xffffn << 32n) | BigInt(value), 6)
  const sixToFour = bigIntToAddress(((0x2002n << 32n) | BigInt(value)) << 80n, 6)
  const nat64 = bigIntToAddress((0x64ff9bn << 96n) | BigInt(value), 6)
  return [
    { id: "ptr", label: "Reverse name", value: reverseName(dotted) },
    { id: "mapped", label: "IPv4-mapped IPv6", value: mapped },
    { id: "mapped-hex", label: "Mapped, in hex", value: `::ffff:${hexPair(BigInt(value))}` },
    {
      id: "nat64",
      label: "NAT64",
      value: nat64,
      description: routable
        ? undefined
        : "Only public addresses may use this prefix (RFC 6052), so a translator should drop it",
    },
    {
      id: "6to4",
      label: "6to4 site prefix",
      value: `${sixToFour}/48`,
      description: routable
        ? "Deprecated since 2015 (RFC 7526)"
        : "Only defined for public addresses",
    },
  ]
}

export function ipv6Forms(value: bigint): Form[] {
  const compressed = bigIntToAddress(value, 6)
  const expanded = expandIPv6(compressed)
  const hex = hexOf(value, 32)
  const tail = intToIpv4(Number(value & 0xffffffffn))
  return [
    { id: "compressed", label: "Compressed", value: compressed },
    { id: "expanded", label: "Expanded", value: expanded },
    { id: "url", label: "In a URL", value: `http://[${compressed}]/` },
    { id: "ptr", label: "Reverse name", value: reverseName(expanded) },
    ...(value >> 32n === 0xffffn
      ? [{ id: "hex-tail", label: "In hex groups", value: `::ffff:${hexPair(value)}` }]
      : value >> 32n === 0x64ff9bn << 64n
        ? [{ id: "dotted-tail", label: "Dotted tail", value: `64:ff9b::${tail}` }]
        : []),
    { id: "integer", label: "Integer", value: value.toString() },
    { id: "hex", label: "Hex", value: `0x${hex}` },
    {
      id: "unc",
      label: "Windows file path",
      value: `${compressed.includes(".") ? expanded.replaceAll(":", "-") : compressed.replaceAll(":", "-").replace(/^-/, "0-").replace(/-$/, "-0")}.ipv6-literal.net`,
    },
    {
      id: "binary",
      label: "Binary",
      value: value.toString(2).padStart(128, "0").match(/.{16}/g)!.join(" "),
    },
  ]
}

export const formsOf = (reading: Reading): Form[] =>
  reading.version === 4
    ? [...ipv4Forms(Number(reading.value)), ...ipv4Relatives(Number(reading.value))]
    : ipv6Forms(reading.value)

export const FORMAT_HINTS = ["dotted", "decimal", "binary", "hex", "octal"] as const
export type FormatHint = (typeof FORMAT_HINTS)[number]

// old links kept the base in a second parameter; this writes it into the number itself
export function withFormat(value: string, format: string | null): string {
  const text = value.trim()
  if (format === "hex") {
    const parts = text.replace(/^0x/i, "").split(/[.:\s]+/)
    return parts.every((part) => /^[0-9a-f]+$/i.test(part))
      ? parts.map((part) => `0x${part}`).join(".")
      : text
  }
  if (format === "octal" && /^(?:0o)?[0-7]+$/i.test(text)) return `0o${text.replace(/^0o/i, "")}`
  if (format === "binary") {
    const parts = text.replace(/^0b/i, "").split(/[.\s]+/)
    if (!parts.every((part) => /^[01]+$/.test(part))) return text
    return parts.length === 4
      ? parts.map((part) => part.padStart(8, "0")).join(".")
      : `0b${parts.join("")}`
  }
  return text
}

export interface ListRow {
  input: string
  reading: Reading | null
}

// a pasted list: one entry a line, or several addresses on one line
export function readList(text: string): ListRow[] {
  return text
    .split(/[\r\n,;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line): ListRow[] => {
      const reading = readAddress(line)
      if (reading || !/\s/.test(line)) return [{ input: line, reading }]
      // words around an address in a log line are not entries that failed
      const inside = line
        .split(/\s+/)
        .map((token) => ({ input: token, reading: readAddress(token) }))
        .filter((row) => row.reading && /[.:]/.test(row.reading.written))
      return inside.length > 0 ? inside : [{ input: line, reading: null }]
    })
}
