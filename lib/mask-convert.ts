import { intToIpv4, ipv4ToInt, isValidIPv4, prefixToMaskInt } from "./network-utils"

export interface MaskInfo {
  prefix: number
  netmask: string
  wildcard: string
  hex: string
  binary: string
  decimal: number
  hostBits: number
  // rfc 3021: a /31 has 2 usable addresses, and a /32 addresses one host
  usableHosts: number
  totalAddresses: number
  // how many blocks of this size tile the whole address space
  blocksInIPv4Space: number
}

export function usableHostsFor(prefix: number): number {
  if (prefix === 32) return 1
  if (prefix === 31) return 2
  return 2 ** (32 - prefix) - 2
}

export function maskInfo(prefix: number): MaskInfo {
  const mask = prefixToMaskInt(prefix)
  return {
    prefix,
    netmask: intToIpv4(mask),
    wildcard: intToIpv4(~mask >>> 0),
    hex: `0x${mask.toString(16).padStart(8, "0")}`,
    binary: toBinary(mask),
    decimal: mask,
    hostBits: 32 - prefix,
    usableHosts: usableHostsFor(prefix),
    totalAddresses: 2 ** (32 - prefix),
    blocksInIPv4Space: 2 ** prefix,
  }
}

const octetsOf = (value: number) => intToIpv4(value).split(".").map(Number)

export const toBinary = (value: number): string =>
  octetsOf(value)
    .map((octet) => octet.toString(2).padStart(8, "0"))
    .join(".")

export type MaskForm = "prefix" | "netmask" | "wildcard" | "hex" | "binary" | "decimal" | "hosts"

export type MaskReading =
  | { kind: "mask"; prefix: number; form: MaskForm; hosts?: number }
  // 1 bits with gaps: no subnet has this mask, but an acl wildcard may
  | { kind: "gaps"; value: number }
  | { kind: "error"; message: string }

const error = (message: string): MaskReading => ({ kind: "error", message })

// null for a value whose 1 bits do not all come first
function prefixOf(value: number): number | null {
  const zeros = ~value >>> 0
  return (zeros & (zeros + 1)) === 0 ? 32 - Math.log2(zeros + 1) : null
}

function readBits(value: number, form: MaskForm): MaskReading {
  const prefix = prefixOf(value)
  if (prefix !== null) return { kind: "mask", prefix, form }
  const inverted = prefixOf(~value >>> 0)
  if (inverted !== null) return { kind: "mask", prefix: inverted, form: "wildcard" }
  return { kind: "gaps", value }
}

export function smallestPrefixFor(hosts: number): number | null {
  if (hosts < 1) return null
  for (let prefix = 32; prefix >= 0; prefix--) if (usableHostsFor(prefix) >= hosts) return prefix
  return null
}

function readHosts(hosts: number): MaskReading {
  const prefix = smallestPrefixFor(hosts)
  if (prefix === null) {
    return error("A subnet holds between 1 and 4,294,967,294 hosts.")
  }
  return { kind: "mask", prefix, form: "hosts", hosts }
}

// "/24", "10.0.0.0/24 dev eth0", "10/8", "mask 24", "mask-length 24"; the 1 of GigabitEthernet0/1 is not a length
const LENGTHS = [
  /(?:(?:^|\s)|(?:^|[^\w.])\d+(?:\.\d+)+\s*)\/\s*(\d+)(?=[\s,;)"'\]]|$)/,
  /^(?:net(?:work)?\s+)?[\da-f.]+\s*\/\s*(\d+)$/i,
  /(?:mask|(?:mask|prefix)-?len(?:gth)?):?\s+(\d{1,2})(?=\s|$)/i,
]

// a keypad in much of europe types a comma for the dot, and no host count has four such groups
const COMMA_QUAD = /^(?![1-4](?:,\d{3}){3}$)\d{1,3}(?:,\d{1,3}){3}$/
// "permit 10.0.0.0 3.255.255.255": in an access list the second number is always a wildcard
const SHORT_WILDCARD =
  /\b(?:permit|deny)\b.*?\s\d+(?:\.\d+){3}\s+((?:1|3|7|15|31|63|127)(?:\.255){3})(?=\s|$)/i

// any way a mask gets written down, or null while there is nothing to read
export function readMask(input: string): MaskReading | null {
  const typed = input.trim()
  const text = COMMA_QUAD.test(typed) ? typed.replaceAll(",", ".") : typed
  if (!text) return null

  const length = LENGTHS.map((pattern) => pattern.exec(text)?.[1]).find(Boolean)
  if (length) {
    const prefix = Number(length)
    return prefix <= 32
      ? { kind: "mask", prefix, form: "prefix" }
      : error(`/${length} is too long: IPv4 prefix lengths run from /0 to /32.`)
  }

  const bits = text.replace(/^0b/i, "").replace(/[.\s_]/g, "")
  if (/^[01]+$/.test(bits) && bits.length > 12) {
    return bits.length === 32
      ? readBits(parseInt(bits, 2), "binary")
      : error(`A binary mask has 32 digits, and this one has ${bits.length}.`)
  }

  const count =
    /^([1-9]\d{0,2}(?:,\d{3})+|\d+)[\s,]*(hosts?|users?|devices?|ips?|addresses)?$/i.exec(text)
  if (count) {
    const number = Number(count[1].replaceAll(",", ""))
    if (count[2]) return readHosts(number)
    if (number <= 32) return { kind: "mask", prefix: number, form: "prefix" }
    const asMask = number >= 2 ** 31 && number < 2 ** 32 ? prefixOf(number) : null
    return asMask === null ? readHosts(number) : { kind: "mask", prefix: asMask, form: "decimal" }
  }

  const hex =
    /^(?:0x)?([0-9a-f]{2})[:.\s]?([0-9a-f]{2})[:.\s]?([0-9a-f]{2})[:.\s]?([0-9a-f]{2})$/i.exec(text)
  if (hex && /0x|[a-f:]/i.test(text)) {
    return readBits(parseInt(hex.slice(1).join(""), 16), "hex")
  }

  const bsd = /(?:\s0x|mask:?\s+)([0-9a-f]{8})(?=\s|$)/i.exec(text)
  if (bsd) return readBits(parseInt(bsd[1], 16), "hex")

  const short = SHORT_WILDCARD.exec(text)
  if (short) return readDotted(short[1])

  const quads = [...text.matchAll(/(?:^|[\s/:])(\d+(?:\.\d+){3})(?=[\s/]|$)/g)].map(
    ([, quad]) => quad
  )
  const [first, ...others] = quads
  // the mask comes second, or third in a line of route -n and of busybox ifconfig
  const mask =
    others.find((quad, index) => isMaskOf(quads[index], quad)) ??
    others.find((quad) => quad === "0.0.0.0") ??
    quads.find((quad) => quad.startsWith("255."))
  if (mask) return readDotted(mask)
  if (first) return others.length > 0 ? notMask(others[0]) : readDotted(first)
  if (/^\d+(?:\.\d+)+$/.test(text))
    return error("A dotted mask has four numbers, such as 255.255.255.0.")
  return error("Not a mask. Try /24, 255.255.255.0, 0.0.0.255, 0xffffff00 or 500 hosts.")
}

// 3.255.255.255 after 3.0.0.0 is the end of a block, and 0.0.0.0 may be a gateway that is not set
function isMaskOf(address: string, quad: string): boolean {
  if (/^(?:0|255)\./.test(quad)) return quad !== "0.0.0.0"
  if (!isValidIPv4(address) || !isValidIPv4(quad)) return false
  const value = ipv4ToInt(quad)
  if (value >= 0x80000000) return prefixOf(value) !== null
  return prefixOf(~value >>> 0) !== null && (ipv4ToInt(address) & value) === 0
}

const notMask = (text: string): MaskReading =>
  isValidIPv4(text)
    ? error(`${text} looks like an address, not a mask. Add its length, such as ${text}/24.`)
    : readDotted(text)

function readDotted(text: string): MaskReading {
  if (!isValidIPv4(text)) {
    const high = text.split(".").find((octet) => Number(octet) > 255)
    return error(
      high
        ? `${high} is above 255, the most one octet can hold.`
        : "Write each octet without a leading zero."
    )
  }
  const value = ipv4ToInt(text)
  const read = readBits(value, "netmask")
  return read.kind === "gaps" && !/^(?:0|255)\./.test(text) ? notMask(text) : read
}

export interface WildcardOctet {
  wildcard: number
  meaning: string
}

export interface WildcardMeaning {
  comparedBits: number
  // addresses one acl line with this wildcard matches
  matches: number
  octets: WildcardOctet[]
}

// a wildcard compares the 0 bits and ignores the 1 bits, wherever they are
export function explainWildcard(value: number): WildcardMeaning {
  const ignored = toBinary(value).replace(/[^1]/g, "").length
  return {
    comparedBits: 32 - ignored,
    matches: 2 ** ignored,
    octets: octetsOf(value).map((wildcard) => ({ wildcard, meaning: octetMeaning(wildcard) })),
  }
}

function octetMeaning(wildcard: number): string {
  if (wildcard === 0) return "Must match the address"
  if (wildcard === 255) return "Can be anything"
  // the values it lets through when the address has a 0 here
  const values = Array.from({ length: 256 }, (_, octet) => octet).filter(
    (octet) => (octet & ~wildcard) === 0
  )
  const shown = values.slice(0, 4).join(", ")
  return values.length > 4
    ? `${values.length} values: with 0 in the address, ${shown} and so on up to ${values.at(-1)}`
    : `${values.length} values: with 0 in the address, ${shown}`
}
