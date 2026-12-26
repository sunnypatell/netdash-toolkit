import { compressIPv6, expandIPv6, isValidIPv6, splitIPv6Zone } from "@/lib/network-utils"

export type MacFormat = "colon" | "hyphen" | "cisco" | "quad" | "hp" | "bare" | "space"

export interface MacInfo {
  hex: string
  colon: string
  hyphen: string
  cisco: string
  bare: string
  oui: string
  nic: string
  detectedFormat: MacFormat
  // ieee 802: bit 0 of the first octet is the i/g bit, bit 1 is the u/l bit
  isMulticast: boolean
  isLocallyAdministered: boolean
  isBroadcast: boolean
  binary: string
  // rfc 4291 appendix a: insert fffe, then invert the u/l bit
  modifiedEui64: string
}

const octets = (hex: string): string[] => hex.match(/../g) ?? []
const quads = (hex: string): string[] => hex.match(/.{4}/g) ?? []

export interface Notation {
  id: MacFormat
  label: string
  seenIn: string
  // the case its own tools print
  upper: boolean
  write: (hex: string) => string
}

export const NOTATIONS: readonly Notation[] = [
  {
    id: "colon",
    label: "Colons",
    seenIn: "Linux, macOS, Juniper, Fortinet",
    upper: false,
    write: (hex) => octets(hex).join(":"),
  },
  {
    id: "hyphen",
    label: "Hyphens",
    seenIn: "Windows, RADIUS, IEEE documents",
    upper: true,
    write: (hex) => octets(hex).join("-"),
  },
  {
    id: "cisco",
    label: "Dotted",
    seenIn: "Cisco, Arista",
    upper: false,
    write: (hex) => quads(hex).join("."),
  },
  {
    id: "quad",
    label: "Hyphens, fours",
    seenIn: "Huawei, H3C",
    upper: false,
    write: (hex) => quads(hex).join("-"),
  },
  {
    id: "hp",
    label: "Two halves",
    seenIn: "HP ProCurve",
    upper: false,
    write: (hex) => `${hex.slice(0, 6)}-${hex.slice(6)}`,
  },
  {
    id: "bare",
    label: "No separators",
    seenIn: "Asset lists, DHCP exports",
    upper: false,
    write: (hex) => hex,
  },
  {
    id: "space",
    label: "Spaces",
    seenIn: "SNMP hex strings",
    upper: true,
    write: (hex) => octets(hex).join(" "),
  },
]

export function writeMac(hex: string, format: MacFormat, upper?: boolean): string {
  const notation = NOTATIONS.find((item) => item.id === format) ?? NOTATIONS[0]
  const text = notation.write(hex)
  return (upper ?? notation.upper) ? text.toUpperCase() : text.toLowerCase()
}

const SHAPES: Record<MacFormat, string> = {
  colon: "[0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5}",
  hyphen: "[0-9a-f]{1,2}(?:-[0-9a-f]{1,2}){5}",
  cisco: "[0-9a-f]{4}(?:\\.[0-9a-f]{4}){2}",
  quad: "[0-9a-f]{4}(?:-[0-9a-f]{4}){2}",
  hp: "[0-9a-f]{6}-[0-9a-f]{6}",
  bare: "[0-9a-f]{12}",
  space: "[0-9a-f]{2}(?: [0-9a-f]{2}){5}",
}

const WHOLE = NOTATIONS.map(({ id }) => ({ id, re: new RegExp(`^(?:${SHAPES[id]})$`, "i") }))

// bsd and macos drop leading zeros (8:0:27:1a:2b:3c), so octets are padded one by one
function toHex(text: string): string {
  const groups = text.split(/[:.\-\s]/)
  const padded = groups.length === 6 ? groups.map((group) => group.padStart(2, "0")) : groups
  return padded.join("").toUpperCase()
}

// one address and nothing else; use findMacs to pull them out of other text
export function detectMacFormat(input: string): MacFormat | null {
  const text = input.trim()
  return WHOLE.find(({ re }) => re.test(text))?.id ?? null
}

export function macInfo(hex: string, detectedFormat: MacFormat = "bare"): MacInfo {
  const bytes = octets(hex.toUpperCase())
  const first = Number.parseInt(bytes[0], 16)
  const flipped = (first ^ 0x02).toString(16).padStart(2, "0").toUpperCase()
  return {
    hex: hex.toUpperCase(),
    colon: bytes.join(":"),
    hyphen: bytes.join("-"),
    cisco: writeMac(hex, "cisco"),
    bare: hex.toUpperCase(),
    oui: bytes.slice(0, 3).join(":"),
    nic: bytes.slice(3).join(":"),
    detectedFormat,
    isMulticast: (first & 0x01) !== 0,
    isLocallyAdministered: (first & 0x02) !== 0,
    isBroadcast: /^f{12}$/i.test(hex),
    binary: bytes.map((byte) => Number.parseInt(byte, 16).toString(2).padStart(8, "0")).join(" "),
    modifiedEui64: `${flipped}${bytes[1]}:${bytes[2]}FF:FE${bytes[3]}:${bytes[4]}${bytes[5]}`,
  }
}

export function parseMac(input: string): MacInfo | null {
  const text = input.trim()
  const format = detectMacFormat(text)
  return format ? macInfo(toHex(text), format) : null
}

export function formatMac(info: MacInfo, format: MacFormat): string {
  if (format === "bare") return info.bare
  return format === "colon" || format === "hyphen" ? info[format] : writeMac(info.hex, format)
}

export interface MacMatch {
  hex: string
  // as it was written, with its place in the text
  text: string
  index: number
  // a dhcp client identifier: 01 for ethernet, then the address
  clientId?: boolean
}

const JOINED = NOTATIONS.filter(({ id }) => id !== "space").map(({ id }) => SHAPES[id])

// the guards keep pieces of ipv6 addresses and uuids out; SEP is how cisco names its phones
const EMBEDDED = new RegExp(
  "(?<![0-9a-z]|::|(?:^|[^0-9a-z])[0-9a-f]{1,4}[:.-])(?:0x|SEP)?" +
    `(01[0-9a-f]{2}\\.[0-9a-f]{4}\\.[0-9a-f]{4}\\.[0-9a-f]{2}|${JOINED.join("|")})` +
    "(?![0-9a-z]|::|[:.-][0-9a-z])",
  "gi"
)
// six pairs in a row are only an address when nothing else shares their column
const SPACED = new RegExp(
  `(?<=^|[:=]\\s*|["\\t]| {2})(${SHAPES.space})(?=\\s*(?:$|["\\t,;]| {2}))`,
  "gim"
)

export function findMacs(text: string): MacMatch[] {
  const found: MacMatch[] = []
  for (const pattern of [EMBEDDED, SPACED]) {
    for (const match of text.matchAll(pattern)) {
      const written = match[1]
      const clientId = written.length === 17 && /^\w{4}\.\w{4}\.\w{4}\.\w{2}$/.test(written)
      const hex = toHex(written)
      found.push({
        hex: clientId ? hex.slice(2) : hex,
        text: written,
        index: match.index + match[0].length - written.length,
        ...(clientId ? { clientId } : {}),
      })
    }
  }
  return found.sort((a, b) => a.index - b.index)
}

// everything around the addresses stays as it was
export function rewriteMacs(text: string, write: (hex: string) => string): string {
  let out = ""
  let from = 0
  for (const match of findMacs(text)) {
    out += text.slice(from, match.index) + write(match.hex)
    from = match.index + match.text.length
  }
  return out + text.slice(from)
}

// the address an eui-64 was made from, given that id or a whole ipv6 address that ends in it
export function macFromEui64(input: string): string | null {
  const text = splitIPv6Zone(input.trim().replace(/\/\d+$/, "")).address
  const pairs = text.split(/[:-]/)
  if (pairs.length === 8 && pairs.every((pair) => /^[0-9a-f]{2}$/i.test(pair))) {
    const hex = macInside(pairs.join(""))
    // written with the local bit set, it has been through the ipv6 inversion already
    const inverted = hex !== null && (Number.parseInt(hex.slice(0, 2), 16) & 0x02) !== 0
    return hex && inverted ? flipLocalBit(hex) : hex
  }
  if (!text.includes(":") || !isValidIPv6(text)) return null
  const hex = macInside(expandIPv6(text).replaceAll(":", "").slice(16))
  return hex && flipLocalBit(hex)
}

function macInside(id: string): string | null {
  if (id.slice(6, 10).toLowerCase() !== "fffe") return null
  return (id.slice(0, 6) + id.slice(10)).toUpperCase()
}

function flipLocalBit(hex: string): string {
  const first = Number.parseInt(hex.slice(0, 2), 16) ^ 0x02
  return (first.toString(16).padStart(2, "0") + hex.slice(2)).toUpperCase()
}

export const eui64 = (hex: string) => `${hex.slice(0, 6)}FFFE${hex.slice(6)}`

export const linkLocalOf = (info: MacInfo) => compressIPv6(`fe80:0:0:0:${info.modifiedEui64}`)
