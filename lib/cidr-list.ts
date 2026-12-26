import {
  addressToBigInt,
  blockAt,
  rangeOf,
  widthOf,
  type AddressRange,
  type IpVersion,
} from "@/lib/net/cidr"
import { intToIpv4, ipv4ToInt, isValidIPv4, parsePrefixText } from "@/lib/network-utils"

// reads prefixes out of whatever a list was pasted from: configs, acls, csv, whois, notes

export interface ListEntry {
  line: number
  // as written, so a result can point back at it
  text: string
  range: AddressRange
}

export interface ListProblem {
  line: number
  text: string
  reason: string
}

export interface ParsedList {
  entries: ListEntry[]
  problems: ListProblem[]
  // entries such as 10.0.0.5/24, read as the network they sit in
  hostBits: number
  // lines that also said "any", which would have covered everything
  anyLines: number
  // next hops, gateways, broadcasts and area numbers beside an entry, left out
  asides: number
}

const COMMENT_LINE = /^\s*(?:[#!;]|\/\/|(?:access-list\s+\S+\s+|\d+\s+)?(?:remark|description)\b)/i
const TRAILING_COMMENT = /#.*$|\s(?:!|\/\/).*$/
const DEFANGED = /\[(\.|dot|:)\]|\((\.|dot)\)/gi
// a copy from a web page or a chat brings zero-width characters along
const SEPARATORS = /[\s\u200b-\u200d\u2060,;"'`()[\]{}<>=|]+/
const DASH = /^[-\u2013\u2014]$/
const RANGE_WORD = /^(?:[-\u2013\u2014]|to|through|thru)$/i
const PLAIN = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?$/
const MASK_WORD = /^(?:(?:net|subnet-?)?mask|wildcard):?$/i
const ASIDE_WORD = /^(?:gateway|gw|brd|broadcast|area):?$/i
const RULE_WORD = /^(?:pass|block|allow|deny|permit|proto|port)$/i

export function parseCidrList(text: string): ParsedList {
  const list: ParsedList = { entries: [], problems: [], hostBits: 0, anyLines: 0, asides: 0 }
  text.split(/\r\n|\r|\n/).forEach((raw, index) => readLine(raw, index + 1, list))
  return list
}

function readLine(raw: string, line: number, list: ParsedList): void {
  if (!raw.trim() || COMMENT_LINE.test(raw)) return
  const trimmed = raw.trim()
  const tokens = PLAIN.test(trimmed) ? [trimmed] : tokenize(raw)
  if (tokens.length === 0) return

  const entriesBefore = list.entries.length
  const problemsBefore = list.problems.length
  const route = isRoute(tokens)
  const everything = tokens.find((token) =>
    (route ? /^(?:any[46]?|default)$/i : /^any[46]?$/i).test(token)
  )

  for (let i = 0; i < tokens.length; i++) {
    const read = readToken(tokens, i)
    if (!read) continue
    const source = tokens.slice(i, i + read.used).join(" ")
    const known = list.entries.length > entriesBefore || everything !== undefined
    const aside = read.used === 1 && !source.includes("/") && known
    if (aside && (route || ASIDE_WORD.test(tokens[i - 1] ?? ""))) {
      list.asides++
    } else if ("reason" in read) {
      list.problems.push({ line, text: source, reason: read.reason })
    } else {
      list.entries.push({ line, text: source, range: read.range })
      if (read.hostBits) list.hostBits++
    }
    i += read.used - 1
  }

  const found = list.entries.length > entriesBefore || list.problems.length > problemsBefore
  if (everything && /^any/i.test(everything) && found) list.anyLines++
  if (!found) {
    list.problems.push({
      line,
      text: trimmed.length > 80 ? `${trimmed.slice(0, 79)}\u2026` : trimmed,
      reason: everything
        ? `${everything.toLowerCase()} covers every address, so it was left out. Write 0.0.0.0/0 or ::/0 to include it.`
        : "No address on this line.",
    })
  }
}

// "ip route 10.0.0.0 255.0.0.0 192.0.2.1", or a line of ip route and show ip route output
const isRoute = (tokens: readonly string[]): boolean =>
  tokens.slice(0, 3).some((token) => /^route$/i.test(token)) ||
  tokens.some((token) => /^(?:via|next-hop)$/i.test(token)) ||
  (tokens.includes("dev") && tokens.includes("proto"))

function tokenize(raw: string): string[] {
  return (
    raw
      .replace(DEFANGED, (_, a?: string, b?: string) => ((a ?? b) === ":" ? ":" : "."))
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/([^/\s]+)\S*/gi, " $1 ")
      .replace(TRAILING_COMMENT, "")
      // spf terms, "10.0.0.1..10.0.0.9" and "10.0.0.0 / 24"
      .replace(/(^|[\s"])[+~?-]?ip[46]:/gi, "$1 ")
      .replace(/(\d)\s*(?:\.{2,3}|\u2026)\s*(?=\d)/g, "$1-")
      .replace(/([\da-f:])\s+\/\s*(?=\d{1,3}(?![\d.:]))/gi, "$1/")
      .split(SEPARATORS)
      .flatMap((token) => {
        // "10.0.0.1 -10.0.0.9" and "10.0.0.1- 10.0.0.9"
        if (/^[-\u2013\u2014][0-9a-f]*[.:]/i.test(token)) return ["-", token.slice(1)]
        if (/[.:][0-9a-f]*[-\u2013\u2014]$/i.test(token)) return [token.slice(0, -1), "-"]
        return token ? [token] : []
      })
  )
}

type Read =
  | { used: number; range: AddressRange; hostBits?: boolean }
  | { used: number; reason: string }
  | null

function readToken(tokens: readonly string[], at: number): Read {
  const token = tokens[at]
  const [before, previous]: Array<string | undefined> = [tokens[at - 2], tokens[at - 1]]
  const [next, afterNext]: Array<string | undefined> = [tokens[at + 1], tokens[at + 2]]
  const joined = /^([^-\u2013\u2014]+)[-\u2013\u2014]([^-\u2013\u2014]+)$/.exec(token)
  if (joined && looksLikeAddress(joined[1])) {
    if (joined[1].includes(":") && /^[0-9a-f]{1,4}$/i.test(joined[2])) {
      return { used: 1, reason: "Write both ends of an IPv6 range in full." }
    }
    // 10.0.0.1-web is an address with a name on it
    const range = /^[\d.]+$/.test(joined[2]) || looksLikeAddress(joined[2])
    return { used: 1, ...(range ? readRange(joined[1], joined[2]) : readSingle(joined[1])) }
  }
  const shorthand = tokens.length === 1 && /^\d{1,3}\/\d{1,2}$/.test(token)
  if (!looksLikeAddress(token) && !shorthand) return null
  // the mask of a range or pool that was already read whole
  if (MASK_WORD.test(previous ?? "")) return null

  // in a firewall rule "from a to b" is a source and a destination
  const rule = /^from$/i.test(previous ?? "") && tokens.some((word) => RULE_WORD.test(word))
  if (next !== undefined && RANGE_WORD.test(next) && afterNext !== undefined && !rule) {
    // "deny 10.0.0.1 - office" is an address and a remark, not half a range
    if (looksLikeAddress(afterNext) || (DASH.test(next) && /^\d{1,3}$/.test(afterNext))) {
      return { used: 3, ...readRange(token, afterNext) }
    }
  }
  if (!isValidIPv4(token) || next === undefined) return { used: 1, ...readSingle(token) }

  if (MASK_WORD.test(next) && afterNext !== undefined) {
    const masked = readMasked(token, dottedMask(afterNext))
    if (masked) return { used: 3, ...masked }
  }
  if (isValidIPv4(next)) {
    // asa objects, dhcp scopes and nat pools write a range as two addresses, sometimes with a mask
    if (/range$/i.test(previous ?? "") || /^pool$/i.test(before ?? "")) {
      const mask = afterNext !== undefined && /^255\./.test(afterNext)
      return { used: mask ? 3 : 2, ...readRange(token, next) }
    }
    const masked = readMasked(token, next)
    if (masked) return { used: 2, ...masked }
  }
  // a spreadsheet with the length in its own column: 10.0.0.0,24
  if (previous === undefined) {
    const length = parsePrefixText(next, 32)
    const read = length === null ? null : fromPrefix(token, length, 4)
    if (read && "range" in read && !read.hostBits) return { used: 2, ...read }
  }
  return { used: 1, ...readSingle(token) }
}

// ifconfig on macos and bsd prints the mask as 0xffffff00
const dottedMask = (text: string): string =>
  /^0x[0-9a-f]{8}$/i.test(text) ? intToIpv4(Number(text)) : text

function looksLikeAddress(token: string): boolean {
  if (token.includes(":") && !/^\d+(?:\.[\d*]+){3}:\d+$/.test(token)) {
    if (!/^[0-9a-f:.]*:[0-9a-f:.]*:[0-9a-f:.]*(?:%[^/]+)?(?:\/.*)?$/i.test(token)) return false
    // a clock time or a mac address, both common next to an address in a log
    return (
      !/^\d{1,2}:\d{2}:\d{2}(?:\.\d+)?$/.test(token) &&
      !/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(token)
    )
  }
  return /^\d+(?:\.[\d*]+){3,}(?:[/:].*)?$/.test(token) || /^\d+(?:\.\d+){1,2}\/\d+$/.test(token)
}

type Outcome = { range: AddressRange; hostBits?: boolean } | { reason: string }

function readRange(first: string, last: string): Outcome {
  const start = addressToBigInt(bare(first))
  if (!start) return { reason: describeBadAddress(first) }
  // 10.0.0.1-50 counts within the last octet
  const end = addressToBigInt(
    /^\d{1,3}$/.test(last) && start.version === 4 ? first.replace(/\d+$/, last) : bare(last)
  )
  if (!end) return { reason: describeBadAddress(last) }
  if (start.version !== end.version) {
    return { reason: "The range starts in one address family and ends in the other." }
  }
  if (start.value > end.value) {
    return { reason: "The range runs backwards: its first address is higher than its last." }
  }
  return { range: { version: start.version, start: start.value, end: end.value } }
}

// an address with a mask or a wildcard after it; null when the second is an address of its own
function readMasked(address: string, second: string): Outcome | null {
  if (!isValidIPv4(second)) return null
  const length = maskLength(second, ipv4ToInt(address) === 0)
  if (length !== null) return fromPrefix(address, length, 4)
  if (!/^(?:0|255)\./.test(second)) return null
  return {
    reason: `${second} has gaps between its 1 bits, so it does not describe one prefix.`,
  }
}

function maskLength(text: string, wholeSpace: boolean): number | null {
  const value = ipv4ToInt(text)
  // the two patterns that are both a mask and a wildcard: with a real address, one host is meant
  if (value === 0 || value === 0xffffffff) return wholeSpace ? 0 : 32
  const ones = value >= 0x80000000 ? value : ~value >>> 0
  const zeros = ~ones >>> 0
  return (zeros & (zeros + 1)) === 0 ? 32 - Math.log2(zeros + 1) : null
}

function readSingle(token: string): Outcome {
  if (token.includes("*")) return readStars(token)
  const [address, length, ...rest] = token.split("/")
  if (rest.length > 0) return { reason: `${token} has more than one slash.` }

  const padded =
    length !== undefined && /^\d+(?:\.\d+){0,2}$/.test(address)
      ? [...address.split("."), "0", "0", "0"].slice(0, 4).join(".")
      : bare(address)
  const parsed = addressToBigInt(padded)
  if (!parsed) return { reason: describeBadAddress(address) }
  if (length === undefined) {
    return { range: { version: parsed.version, start: parsed.value, end: parsed.value } }
  }
  const width = widthOf(parsed.version)
  const prefix = parsePrefixText(length, width)
  if (prefix !== null) return fromPrefix(padded, prefix, parsed.version)
  if (parsed.version === 4 && isValidIPv4(length)) {
    return readMasked(padded, length) ?? { reason: `${length} is not a mask or a wildcard.` }
  }
  return {
    reason: `/${length} is not a prefix length. IPv${parsed.version} runs from /0 to /${width}.`,
  }
}

function readStars(token: string): Outcome {
  const match = /^(\d+(?:\.\d+){0,2})((?:\.\*)+)$/.exec(token)
  const octets = match ? match[1].split(".") : []
  const stars = match ? match[2].length / 2 : 0
  if (octets.length + stars !== 4) {
    return { reason: "A star can only stand for the last octets, as in 10.0.*.*" }
  }
  const address = [...octets, "0", "0", "0"].slice(0, 4).join(".")
  if (!isValidIPv4(address)) return { reason: describeBadAddress(address) }
  return fromPrefix(address, octets.length * 8, 4)
}

function fromPrefix(address: string, prefix: number, version: IpVersion): Outcome {
  const { value } = addressToBigInt(address)!
  const block = blockAt(value, prefix, version)
  return { range: rangeOf(block), hostBits: block.base !== value }
}

// 192.0.2.1:443 and fe80::1%eth0 name an address plus something this tool has no use for
const bare = (text: string): string =>
  text.replace(/^(\d+(?:\.\d+){3}):\d+$/, "$1").replace(/%.*$/, "")

function describeBadAddress(text: string): string {
  if (text.includes("/"))
    return "A range needs a plain address on each side, with no prefix length."
  if (text.includes(":")) return `${text} is not a valid IPv6 address.`
  const octets = text.split(".")
  if (octets.length !== 4) return `${text} does not have four numbers.`
  const high = octets.find((octet) => Number(octet) > 255)
  if (high) return `${high} is above 255, the most one octet can hold.`
  return `${text}: write each number without a leading zero.`
}
