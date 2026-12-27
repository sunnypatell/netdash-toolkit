import {
  addressToBigInt,
  blockAt,
  rangeOf,
  rangeSize,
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
  // written as two ends, so nothing says it is a network
  span?: boolean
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

// cisco starts a comment with "!", and bind, suricata, pf and iptables leave out what follows it
const NEGATED = String.raw`\[?(?:\$|\d+[./]|[\da-f]*:[\da-f:])`
// routeros heads its table with "#  DST-ADDRESS"
export const COMMENT_LINE = new RegExp(
  String.raw`^\s*(?:#(?!\s+dst-address)|!(?!${NEGATED})|;|//|(?:access-list\s+\S+\s+|\d+\s+)?(?:remark|description)\b)`,
  "i"
)
export const TRAILING_COMMENT = new RegExp(
  String.raw`#.*$|(?:[,;[{(]\s+!(?!\s*${NEGATED})|(?<![\s,;[{(])\s+!(?!${NEGATED}|\s+--?[a-z])|\s//).*$`,
  "i"
)
const DEFANGED = /\[(\.|dot|:)\]|\((\.|dot)\)/gi
// a copy from a web page or a chat brings zero-width characters along
const SEPARATORS = /[\s\u200b-\u200d\u2060\u2190-\u21ff,;"'`()[\]{}<>=|]+/
// "a -> b" is a source and a destination, not the ends of a range
const ARROW = /<?[-\u2013\u2014]{1,9}>|<[-\u2013\u2014]+/g
const DASH = /^[-\u2013\u2014]$/
const RANGE_WORD = /^(?:[-\u2013\u2014]|to|through|thru)$/i
// a tilde, a minus sign and the rarer dashes, where they stand between two addresses
const RANGE_MARK =
  /(\.\d{1,3}|:[\da-f]{0,4})(?:\s*(?:[~\uff5e\u301c\u2010-\u2012\u2015\u2212]|-{2,3})\s*(?=\d{1,3}\.\d|[\da-f]{0,4}:)|[~\uff5e\u301c\u2010-\u2012\u2015\u2212](?=\d))/gi
export const plainDashes = (text: string): string => text.replace(RANGE_MARK, "$1 - ")
const PLAIN = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?$/
const MASK_WORD = /^(?:(?:net|subnet-?)?mask|wildcard|(?:prefix|mask)-?len(?:gth)?):?$/i
const ASIDE_WORD = /^(?:gateway|gw|brd|broadcast|area):?$/i
const RULE_WORD = /^(?:pass|block|allow|deny|permit|proto|port)$/i
// cisco, isc, dnsmasq, huawei and h3c write a first and a last address after these
const RANGE_BEFORE =
  /(?:range6?:?(?: (?:set|tag):\S+)*|dynamic-bootp|excluded-(?:ip-)?address(?: vrf \S+)?|server forbidden-ip|\bpool (?!\d+\.\d)\S+)$/i
// "ip route-static 10.1.0.0 16 192.0.2.1" and "ip address 10.0.0.1 24" on huawei and h3c
const LENGTH_BEFORE = /(?:\broute-static(?: vpn-instance \S+)?|^ip(?:v6)? address)$/

export function parseCidrList(text: string): ParsedList {
  const list: ParsedList = { entries: [], problems: [], hostBits: 0, anyLines: 0, asides: 0 }
  const lines = text.split(/\r\n|\r|\n/)
  let ranges: boolean | undefined
  let named: Map<number, boolean> | undefined
  const table: Table = {
    rows: null,
    length: null,
    columns: 0,
    hops: [],
    sources: false,
    ...NO_COLUMNS,
    opened: null,
    ranges: () => (ranges ??= startsWithRanges(lines)),
    named: (at) => (named ??= namedRanges(lines)).get(at) === true,
  }
  lines.forEach((raw, index) => readLine(raw, index + 1, list, table))
  return list
}

const NO_COLUMNS = { first: -1, last: -1, net: -1, masks: [], beside: [] }

// what a routing table says once, for all the lines under it
interface Table {
  // how many lines followed a heading such as "Destination  Gateway", or null outside of one
  rows: number | null
  // "172.16.0.0/24 is subnetted" leaves the length out of the routes below it
  length: string | null
  // how many columns the heading has, and which of them hold a next hop
  columns: number
  hops: number[]
  // "Source  Destination  Next hop": the second address of a row is not a next hop
  sources: boolean
  // the columns with a first and a last address, the network, its masks, and its gateway or broadcast
  first: number
  last: number
  net: number
  masks: number[]
  beside: number[]
  // the entry after a word such as start-ip, while its other end may still follow
  opened: ListEntry | null
  // every row starts with a first and a last address
  ranges: () => boolean
  // every row has them from this column on, after a name
  named: (at: number) => boolean
}

function readLine(raw: string, line: number, list: ParsedList, table: Table): void {
  const pasted = raw.trim()
  if (!pasted && table.rows) table.rows = null
  // an empty row of a sheet still has its tabs
  if (!pasted && !raw.includes("\t")) Object.assign(table, NO_COLUMNS)
  if (!pasted || COMMENT_LINE.test(raw)) return
  const shown = pasted.length > 80 ? `${pasted.slice(0, 79)}\u2026` : pasted
  const heading = readHeading(pasted, table)
  if (heading) {
    list.problems.push({ line, text: shown, reason: heading })
    return
  }
  const row = joinEnds(withEndCells(raw), table)
  const trimmed = row.trim()
  if (table.rows !== null) table.rows++
  const plain = PLAIN.test(trimmed)
  const written = plain ? trimmed : asRoute(trimmed, table)
  const inColumns = plain ? null : hopsLast(written === trimmed ? row : written, table)
  const tokens = plain ? [trimmed] : tokenize(inColumns ?? written)
  if (tokens.length === 0) return

  const entriesBefore = list.entries.length
  const problemsBefore = list.problems.length
  const asidesBefore = list.asides
  const hopOnly =
    entriesBefore > 0 &&
    (isNextHopLine(written) ||
      (table.rows !== null && SECOND_PATH.test(written) && !hasDestination(written, inColumns)))
  const underHeading = table.rows !== null && !inColumns && !table.sources
  const route = hopOnly || underHeading || JUNOS_PATH.test(trimmed) || isRoute(tokens)
  const everything = tokens.find((token) =>
    (route ? /^(?:any[46]?|default)$/i : /^any[46]?$/i).test(token)
  )

  let closed = false
  for (let i = 0; i < tokens.length; i++) {
    const read = readToken(tokens, i, table)
    if (!read) continue
    const source = tokens.slice(i, i + read.used).join(" ")
    const latest = list.entries.length > entriesBefore ? list.entries.at(-1) : undefined
    // the mask of a range, or of a prefix whose length was read already
    if (latest && read.mask && (latest.span || rangeSize(latest.range) === read.mask)) continue
    const known = hopOnly || latest !== undefined || everything !== undefined
    const aside = read.used === 1 && !source.includes("/") && !("span" in read) && known
    // the broadcast column of a csv
    const broadcast = inColumns && "range" in read && read.range.start === latest?.range.end
    // "area 0.0.0.1 range 10.1.0.0 255.255.0.0" on ios, "area 0.0.0.0 interface" on junos
    const area =
      /^area$/i.test(tokens[i - 1] ?? "") &&
      (/^0\.[\d.]+$/.test(source) || /range$/i.test(tokens[i + 1] ?? ""))
    if (area || (aside && (route || broadcast || ASIDE_WORD.test(tokens[i - 1] ?? "")))) {
      list.asides++
    } else if ("reason" in read) {
      list.problems.push({ line, text: source, reason: read.reason })
    } else {
      const { range, span } = read
      const label = columnName(tokens.slice(Math.max(0, i - 4), i).join(" "))
      const opened = LAST_LABEL.test(label) ? table.opened : null
      const whole = opened && opened === list.entries.at(-1) && readRange(opened.text, source)
      table.opened = null
      if (whole) {
        closed = true
        list.entries.pop()
      }
      if (whole && "reason" in whole) {
        list.problems.push({ line, text: source, reason: whole.reason })
      } else if (whole) {
        list.entries.push({ ...whole, line: opened.line, text: `${opened.text} - ${source}` })
      } else {
        const entry = { line, text: source, range, ...(span && { span }) }
        list.entries.push(entry)
        if (range.start === range.end && FIRST_LABEL.test(label)) table.opened = entry
      }
      if (read.hostBits) list.hostBits++
    }
    i += read.used - 1
  }

  const found =
    closed || list.entries.length > entriesBefore || list.problems.length > problemsBefore
  if (everything && /^any/i.test(everything) && found) list.anyLines++
  if (!found && !(hopOnly && list.asides > asidesBefore)) {
    list.problems.push({
      line,
      text: shown,
      reason: everything
        ? `${everything.toLowerCase()} covers every address, so it was left out. Write 0.0.0.0/0 or ::/0 to include it.`
        : NOTHING_HERE,
    })
  }
}

// "ip route 10.0.0.0 255.0.0.0 192.0.2.1", or a line of ip route and show ip route output
const isRoute = (tokens: readonly string[]): boolean =>
  tokens.slice(0, 3).some((token) => /^route(?:-static)?$/i.test(token)) ||
  tokens.some((token) => /^(?:via|next-hop)$/i.test(token)) ||
  (tokens.includes("dev") && tokens.includes("proto"))

const NOTHING_HERE = "No address on this line."
const TABLE_HEADING =
  /\bis (?:variably )?subnetted\b|^gateway of last resort\b|^bgp (?:table version|router identifier)\b/i
const COLUMN_END = / *[\t,;|] *| {2,}/
const NETWORK_COLUMN = /\b(?:destination(?:prefix)?|dst-address|network)\b/i
const HOP_COLUMN = /^(?:\w+ )?(?:gateway|next-? ?hop)(?: \S+)?$/i
const HOP_NAME = /\b(?:gateway|next-? ?hop)\b/i
// "Network gateway IPs" is a title: with one space between the names, it takes a third one
const THIRD_COLUMN = /\b(?:flags?|genmask|netmask|locprf|metric|distance|cost)\b/i

function readHeading(line: string, table: Table): string | null {
  if (TABLE_HEADING.test(line)) {
    table.length = /\/(\d+) is subnetted/i.exec(line)?.[1] ?? null
    return "Part of a routing table, but not a route."
  }
  if (/\d\.\d|:\w*:/.test(line)) return null
  const columns = cellsOf(line)
  const names = columns.map(columnName)
  const at = (pattern: RegExp) => names.findIndex((name) => pattern.test(name))
  const all = (pattern: RegExp) =>
    names.flatMap((name, index) => (pattern.test(name) ? [index] : []))
  const [masks, beside] = [all(MASK_COLUMN), all(BESIDE_COLUMN)]
  const [first, last, named] = [at(FIRST_COLUMN), at(LAST_COLUMN), at(NET_COLUMN)]
  if (columns.length > 1 && (masks.length > 0 || (first >= 0 && last >= 0))) {
    const before = [last, ...beside].includes(masks[0] - 1) ? -1 : masks[0] - 1
    Object.assign(table, { first, last, net: named >= 0 ? named : before, masks, beside })
  }
  const hops = columns.flatMap((name, at) => (HOP_COLUMN.test(name) ? [at] : []))
  const apart = columns.some((name, at) => NETWORK_COLUMN.test(name) && !hops.includes(at))
  const packed = NETWORK_COLUMN.test(line) && HOP_NAME.test(line) && THIRD_COLUMN.test(line)
  if (!packed && (hops.length === 0 || !apart)) return null
  table.rows = 0
  table.columns = columns.length
  table.hops = hops
  table.sources = /\b(?:source|src)\b/i.test(line)
  return NOTHING_HERE
}

// "Start IP", "start_ip_address" and "StartIpAddress" are the same name
const columnName = (text: string): string =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[\s_-]+/g, " ")
    .replace(/ ?:$/, "")
    .trim()
    .toLowerCase()
const NOUN = "(?:ip|ipv4|ipv6|address|addr|host|usable|range|of|the)"
const edgeColumn = (words: string) => new RegExp(`^(?:${NOUN} ?)*(?:${words})(?: ?${NOUN})*$`)
// no "from" and "to": those also head the two sides of a connection
const FIRST_COLUMN = edgeColumn("start(?:ing)?|begin(?:ning)?|first|low(?:est)?")
const LAST_COLUMN = edgeColumn("end(?:ing)?|last|high(?:est)?")
// "set start-ip 10.0.0.5" and "set end-ip 10.0.0.9", on one line or on two
const FIRST_LABEL = new RegExp(FIRST_COLUMN.source.replace("^", "(?:^| )"))
const LAST_LABEL = new RegExp(LAST_COLUMN.source.replace("^", "(?:^| )"))
const MASK_COLUMN = /^(?:ip )?(?:(?:sub ?)?net ?mask|mask|(?:wildcard|inverse)(?: ?mask)?)$/
const BESIDE_COLUMN =
  /^(?:default )?(?:gateway|gw|router|next ?hop|broadcast)(?: (?:ip|address|addr))?$/
const NET_COLUMN = /^(?:ip )?(?:network|subnet|net)(?: (?:ip|id|address|addr))?$/

// a quoted cell may hold a comma: "Paris, FR",10.0.0.0/24
const cellsOf = (row: string): string[] =>
  row
    .replace(/"([^"]*)"/g, (_, cell: string) => cell.replace(/[\s,;|]+/g, " ").trim())
    .split(COLUMN_END)

// a row with a first and a last address holds one range, and next to a prefix both only repeat it
function joinEnds(row: string, table: Table): string {
  // a routing table has a mask as well, and its own readers
  const headed = table.first >= 0 || (table.masks.length > 0 && table.rows === null)
  if (!headed && (table.rows !== null || !NAMED_PAIR.test(row))) return row
  const cells = cellsOf(row)
  const { net, masks, beside } = table
  const pairAt = headed ? -1 : namedPairAt(cells)
  if (!headed && (pairAt < 1 || !table.named(pairAt))) return row
  const [first, last] = headed ? [table.first, table.last] : [pairAt, pairAt + 1]

  if (readMasked(cells[net] ?? "", cells[masks[0]] ?? "")) cells[net] += `/${cells[masks[0]]}`
  const prefix = cells.find((cell) => cell.includes("/") && looksLikeAddress(cell))
  const read = prefix === undefined ? null : readSingle(prefix)
  const whole = read && "range" in read ? read.range : null
  const pair = readPair(cells[first] ?? "", cells[last] ?? "")
  if (!whole && !pair) return row
  if (pair) {
    cells[first] = whole && isEdges(whole, pair) ? "" : `${cells[first]}-${cells[last]}`
    cells[last] = ""
  }
  const asides = beside.flatMap((at) => (cells[at] ? [`gw ${cells[at]}`] : []))
  for (const at of [...masks, ...beside]) cells[at] = ""
  return [...cells, ...asides].join("\t")
}

// the ends of a network, or its first and last usable address. a dhcp pool inside it is narrower
const isEdges = (whole: AddressRange, { version, start, end }: AddressRange): boolean =>
  version === whole.version &&
  [0n, 1n].includes(start - whole.start) &&
  [0n, 1n].includes(whole.end - end)

// a row pasted from a sheet can start or end with empty cells
function withEndCells(raw: string): string {
  const text = raw.trim()
  const at = raw.indexOf(text)
  const tabs = (space: string) => space.replace(/[^\t]/g, "")
  return tabs(raw.slice(0, at)) + text + tabs(raw.slice(at + text.length))
}

// the next hop moved to the end and named, when a row has as many columns as the heading
function hopsLast(row: string, { rows, columns, hops }: Table): string | null {
  if (rows === null || hops.length === 0) return null
  const cells = cellsOf(row)
  if (cells.length !== columns) return null
  const rest = cells.filter((_, at) => !hops.includes(at))
  return [...rest, ...hops.map((at) => `gw ${cells[at]}`)].join("\t")
}

// "[OSPF/10] 3d 01:02:03", which junos prints before what it knows about a path
const JUNOS_PATH = /\[[a-z-]+\d?\/\d+\]\s+\d+(?:[ywd]|:\d)/i
const HOP_LINE =
  /^[\s*>+-]*(?:\[[a-z-]+\d?\/\d+\]\s+\d+(?:[ywd]|:\d)|(?:nexthop\s+|\[\d+\/\d+\]\s+)?via\s|to\s+\S+\s+via\s)/i
// a second path in a table of columns: "OSPF  10  3  D  192.0.2.9  Vlanif10"
const SECOND_PATH = /^(?:\?|[a-z]\w*\s+\d+\s+\d+)\s/i
// "0 100 0 65001 i": the numbers, the path and the origin that close every row of show ip bgp
const BGP_PATH = String.raw`(?:\s+(?:-|[({]?\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)*[)}]?))+\s+[ie?]$`
const BGP_ROW = new RegExp(String.raw`^\S+\s+[\da-f.:]+${BGP_PATH}`, "i")
const BGP_HOP_ROW = new RegExp(String.raw`^[\da-f.:]+${BGP_PATH}`, "i")

// a next hop on a line of its own belongs to the route above it
const isNextHopLine = (line: string): boolean => HOP_LINE.test(line) || BGP_HOP_ROW.test(line)

// "ssh  22  10  10.0.0.5  10.0.0.1" starts like a second path, but it is a row of its own
const hasDestination = (line: string, inColumns: string | null): boolean =>
  /\d\.\d|:\w*:/.test(inColumns?.split("\tgw ")[0] ?? "") ||
  line.split(/\s+/).filter(looksLikeAddress).length > 1

// the status in front of "*>i10.2.0.0/16" and "* i2001:db8::/32"
const BGP_STATUS =
  /^[a-z]{0,2} ?[*>][*>=|\s]*(?:(?!to\s)[a-z]{1,2}\s*(?=\d+\.)|b?[ilrx]\s*(?=[\da-f]+:))?(?=[\da-f:])/i
// the gateway or "On-link", the interface address and the metric
const WINDOWS_END = /^(?:[\d.]+|\D+) (?:[\d.]+ )?(?:\d+|default)$/i
const UNIX_FLAGS = /^(?:U[A-DGHILMRSWXYbcgilmr\d]*|!H)$/
// what netstat prints first: "default", "10.8/16" or "fe80::%lo0/64"
const UNIX_TARGET =
  /^(?:default|\d+(?:\.\d+){0,3}(?:\/\d+)?|[\da-f:]*:[\da-f:.]*(?:%\w+)?(?:\/\d+)?)$/i
const UNIX_HOP = /^(?:[*-]|link#\d+|(?:[\da-f]{1,2}:){5}[\da-f]{1,2})$/i
// web01 is a server, so this takes the names that linux, macos and the bsds give an interface
const UNIX_INTERFACE =
  /^(?:lo|(?:lo|eth|en[ops]?|em|wl(?:an|[ops])?|u?tun|tap|wg|ppp|br-?|bridge|bond|vlan|lagg|veth|docker|awdl|llw|gif|igb|igc|ixl?|bge|re|rge|ena|vtnet|vmx|vio|hn|xn|e1000g)\d[\w.:@-]*|(?:br-|enx|wlx|veth)[\da-f]+)$/
const HAS_CODE = /^([a-z][\w*%+ ]{0,8}?\s+\d+(?:\.\d+){3})(?=\s+(?:\[\d+\/\d+\]|is\s))/i

// rows that keep the length somewhere else than after the network, put the way a config has them
function asRoute(line: string, table: Table): string {
  // linux writes "[::]/0", and "[::]" where there is no gateway
  const row = line.replace(BGP_STATUS, "").replace(/\[([\da-f:.]*:[\da-f:.]*)\](?=[\s/]|$)/gi, "$1")
  const cells = row.split(/\s+/)
  const [to, second = "", third = "", fourth = ""] = cells
  const hop = addressToBigInt(bare(second))
  const unset = hop?.value === 0n
  const via = unset || UNIX_HOP.test(second) ? "" : second
  // linux prints the gateway before the mask, and macos has no mask
  const linux = UNIX_TARGET.test(to) || (unset && table.rows !== null)
  if (linux && UNIX_FLAGS.test(fourth) && isMask(third)) {
    return ["route", to, to === "default" ? "" : third, via, ...cells.slice(3)].join(" ")
  }
  if (UNIX_TARGET.test(to) && UNIX_FLAGS.test(third) && isUnixRoute(cells, table)) {
    return ["route", zerosBack(to), via, ...cells.slice(2)].join(" ")
  }
  const network = isValidIPv4(to) ? withClass(to) : to
  if (network && hop && BGP_ROW.test(row)) {
    return ["route", network, ...cells.slice(1)].join(" ")
  }
  if (isMask(second) && WINDOWS_END.test(cells.slice(2).join(" "))) return `route ${row}`
  return table.length ? row.replace(HAS_CODE, `$1/${table.length}`) : row
}

// US is a country as well, so it takes a heading or an interface, and a lone number takes both
function isUnixRoute([to, hop, , ...rest]: string[], table: Table): boolean {
  const underHeading = table.rows !== null && !table.sources
  const named = rest.some((cell) => UNIX_INTERFACE.test(cell))
  if (/^\d+$/.test(to)) return underHeading && named
  return underHeading || (named && (UNIX_HOP.test(hop) || addressToBigInt(bare(hop)) !== null))
}

const isMask = (text: string): boolean =>
  /^(?:0\.0\.0\.0$|[12]\d\d\.)/.test(text) && isValidIPv4(text) && maskLength(text, true) !== null

// cisco leaves out the length that the class of a network implies
function withClass(address: string): string | null {
  const first = Number(address.split(".")[0])
  const length = first === 0 ? 0 : first < 128 ? 8 : first < 192 ? 16 : 24
  const read = fromPrefix(address, length, 4)
  return "range" in read && !read.hostBits ? `${address}/${length}` : null
}

// macos writes 172.16.0.0/16 as 172.16, and 10.8.0.0/14 as 10.8/14
function zerosBack(text: string): string {
  const [, digits, length] = /^(\d+(?:\.\d+){0,2})(\/\d+)?$/.exec(text) ?? []
  if (!digits) return text
  const octets = digits.split(".")
  return `${[...octets, "0", "0", "0"].slice(0, 4).join(".")}${length ?? `/${octets.length * 8}`}`
}

function tokenize(raw: string): string[] {
  return (
    plainDashes(raw)
      .replace(DEFANGED, (_, a?: string, b?: string) => ((a ?? b) === ":" ? ":" : "."))
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/([^/\s]+)\S*/gi, " $1 ")
      .replace(TRAILING_COMMENT, "")
      // "![10.0.0.5, 10.0.0.6]" leaves out both
      .replace(/!\s*\[([^\]]*)\]?/g, (_, group: string) => ` ${group.replace(/[^\s,;]+/g, "!$&")} `)
      .replace(
        /(^|[\s,;[{(])!\s+(?:--?(?:s|d|src|dst|source|destination)\s+)?(?=[\da-f]*[.:])/gi,
        "$1!"
      )
      .replace(ARROW, " ")
      .replace(/\b(?:(?:sub)?net|network|wildcard)[ -](?:mask|bits)\b/gi, "mask")
      // busybox ifconfig: "addr:10.0.0.5  Bcast:10.0.0.255  Mask:255.255.255.0"
      .replace(/\baddr:([\d.]+)(?:\s+[\w-]+:([\d.]+))?\s+Mask:([\d.]+)/i, "$1 mask $3 brd $2")
      .replace(/(^|[\s,;"'(])[a-z][\w-]*:(?=\d+(?:\.\d+){3})/gi, "$1")
      // spf terms, "10.0.0.1..10.0.0.9" and "10.0.0.0 / 24"
      .replace(/(^|[\s"])[+~?-]?ip[46]:/gi, "$1 ")
      .replace(/(\d)\s*(?:\.{2,3}|\u2026)\s*(?=\d)/g, "$1-")
      .replace(/([\da-f:])\s+\/\s*(?=\d{1,3}(?![\d.:]))/gi, "$1/")
      // the full stop of a sentence
      .replace(/([.:/][\da-f]+)\.(?=\s|$)/gi, "$1")
      .split(SEPARATORS)
      .flatMap((token) => {
        // "10.0.0.1 -10.0.0.9" and "10.0.0.1- 10.0.0.9"
        if (/^[-\u2013\u2014][0-9a-f]*[.:]/i.test(token)) return ["-", token.slice(1)]
        if (/[.:][0-9a-f]*[-\u2013\u2014]$/i.test(token)) return [token.slice(0, -1), "-"]
        return token ? [token] : []
      })
  )
}

type Read = ({ used: number; mask?: bigint } & Outcome) | null

const LEFT_OUT =
  "The ! leaves this one out, and that was not applied. To subtract it, put it in list B of CIDR Workbench and choose Exclude."

function readToken(tokens: readonly string[], at: number, table: Table): Read {
  const token = tokens[at]
  if (token.startsWith("!")) {
    const out = readToken([token.slice(1), ...tokens.slice(at + 1, at + 4)], 0, table)
    return out && { used: out.used, reason: LEFT_OUT }
  }
  const previous: string | undefined = tokens[at - 1]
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
  // "10/8, 172.16/12, 192.168/16" as rfc 1918 has them, but not the count in "[1/24] 10.0.0.5"
  const shorthand =
    /^\d{1,3}\/\d{1,2}$/.test(token) &&
    (tokens.length === 1 || (token === "10/8" && /^!?[\d.]+\/\d+$/.test(next ?? previous)))
  if (!looksLikeAddress(token) && !shorthand) return null
  const before = tokens.slice(Math.max(0, at - 8), at)
  const named =
    MASK_WORD.test(previous ?? "") ||
    (token === "255.255.255.255" && before.some((word) => word.endsWith("/32")))
  if (isValidIPv4(token) && (named || (isMask(token) && /^255\.(?!255\.255\.255$)/.test(token)))) {
    const length = maskLength(token, false)
    if (length !== null) {
      const reason = `${token} is a mask with no address in front of it.`
      return { used: 1, mask: 1n << BigInt(32 - length), reason }
    }
  }

  // in a firewall rule "from a to b" is a source and a destination
  const rule = /^from$/i.test(previous ?? "") && tokens.some((word) => RULE_WORD.test(word))
  if (next !== undefined && RANGE_WORD.test(next) && afterNext !== undefined && !rule) {
    // "deny 10.0.0.1 - office" is an address and a remark, not half a range
    const short = /^\d{1,3}$/.test(afterNext)
    if (looksLikeAddress(afterNext) || (DASH.test(next) && short)) {
      return { used: 3, ...readRange(token, afterNext) }
    }
    if (short && isShortEnd(tokens, at)) {
      const range = readRange(token, afterNext)
      const following = tokens[at + 3]
      if (following === undefined || looksLikeAddress(following)) return { used: 3, ...range }
      const whole = token.replace(/\d+$/, afterNext)
      if ("range" in range) {
        return { used: 3, reason: `If this is a range, write its last address in full: ${whole}.` }
      }
    }
  }
  if (next !== undefined && MASK_WORD.test(next) && afterNext !== undefined) {
    const masked = readLength(bare(token), afterNext) ?? readMasked(token, dottedMask(afterNext))
    if (masked) return { used: 3, ...masked }
  }
  if (next === undefined) return { used: 1, ...readSingle(token) }

  const words = tokens.slice(Math.max(0, at - 3), at).join(" ")
  const pair = readPair(token, next)
  if (pair && RANGE_BEFORE.test(words) && !endsInMask(words, token, next)) {
    // dhcp scopes and nat pools may add the mask of the network
    const mask = afterNext !== undefined && /^255\./.test(afterNext)
    return { used: mask ? 3 : 2, ...readRange(token, next) }
  }
  if (LENGTH_BEFORE.test(words) && /^\d+$/.test(next)) {
    const read = readLength(token, next)
    if (read) return { used: 2, ...read }
  }
  // the last row of a table that covers all of ipv4, where the end only looks like a mask
  const rest = at === 0 && /^2(?:24|40)(?:\.0){3} 255(?:\.255){3}$/.test(`${token} ${next}`)
  if (isValidIPv4(token) && isValidIPv4(next) && !rest) {
    const masked = readMasked(token, next)
    // "3.0.0.0 3.255.255.255" is a block and its last address, but an access list has a wildcard
    const usual = next.startsWith("0.") || ipv4ToInt(next) >= 0x80000000
    const wildcard = () => tokens.some((word) => /^(?:permit|deny)$/i.test(word))
    if (masked && (usual || ("range" in masked && (!masked.hostBits || wildcard())))) {
      return { used: 2, ...masked }
    }
  }
  if (pair && (isFirstAndLast(pair) || (at === 0 && table.ranges()))) {
    return { used: 2, ...readRange(token, next) }
  }
  if (!isValidIPv4(token)) return { used: 1, ...readSingle(token) }
  // a spreadsheet with the length in its own column: 10.0.0.0,24
  if (previous === undefined) {
    const length = parsePrefixText(next, 32)
    const read = length === null ? null : fromPrefix(token, length, 4)
    if (read && "range" in read && !read.hostBits) return { used: 2, ...read }
  }
  return { used: 1, ...readSingle(token) }
}

// "192.168.1.10 to 20", but not the port in "permit 192.168.1.10 to 22"
const isShortEnd = (tokens: readonly string[], at: number): boolean =>
  isValidIPv4(tokens[at]) &&
  Number(tokens[at + 2]) < 256 &&
  !tokens.slice(Math.max(0, at - 8), at + 4).some((word) => RULE_WORD.test(word))

function readPair(first: string, last: string): AddressRange | null {
  const [start, end] = [addressToBigInt(first), addressToBigInt(last)]
  if (!start || start.version !== end?.version) return null
  return { version: start.version, start: start.value, end: end.value }
}

// "area 1 range 10.1.0.0 255.255.0.0" holds a mask, "range 240.0.0.0 255.255.255.255" two addresses
function endsInMask(words: string, first: string, last: string): boolean {
  if (last === "0.0.0.0") return first === last
  if (last === "255.255.255.255") return /\barea \S+ range$/i.test(words) || !first.endsWith(".0")
  return isValidIPv4(last) && ipv4ToInt(last) >= 0x80000000 && readMasked(first, last) !== null
}

// two columns with a first and a last address: both sit on the edge of a /24, or of a /64
function isFirstAndLast({ version, start, end }: AddressRange): boolean {
  if (start >= end) return false
  const edges = (bits: bigint) => ((start | (end + 1n)) & ((1n << bits) - 1n)) === 0n
  if (version === 6) return edges(64n)
  // 10.0.0.0 and 192.168.0.255 are two addresses, 28.0.0.0 and 30.255.255.255 whole blocks
  return edges(24n) || (edges(8n) && start >> 24n === end >> 24n)
}

const ROW_START = /^\s*"?([\da-f:.]+)"?[\s,;|]+"?([\da-f:.]+)"?(?=[\s,;|]|$)/i

// "1.0.0.0,1.0.0.255,AU" says what "1.32.200.0,1.32.202.128,SG" is, if no row runs backwards
function startsWithRanges(lines: readonly string[]): boolean {
  let clear = false
  for (const line of lines) {
    const [, first, last] = ROW_START.exec(line) ?? []
    const pair = first ? readPair(first, last) : null
    if (!pair) continue
    if (pair.start > pair.end) return false
    clear ||= isFirstAndLast(pair)
  }
  return clear
}

const NAMED_PAIR =
  /(?:[\t,;|] *| {2})"?[\da-f]*[.:][\da-f.:]*"?(?: *[\t,;|] *| {2,})"?[\da-f]*[.:][\da-f.:]*"?(?: *[\t,;|]| {2}|\s*$)/i

// the only two addresses of a row, side by side, and not an address with its mask
function namedPairAt(cells: readonly string[]): number {
  const held = cells.flatMap((cell, at) => (addressToBigInt(cell) ? [at] : []))
  const [at, next] = held
  const pair = held.length === 2 && next === at + 1 && !readMasked(cells[at], cells[next])
  return pair && readPair(cells[at], cells[next]) ? at : -1
}

// "HQ,10.0.0.0,10.0.0.255" says what "Lab,10.0.1.10,10.0.1.50" is, if no row runs backwards
function namedRanges(lines: readonly string[]): Map<number, boolean> {
  const columns = new Map<number, boolean>()
  for (const line of lines) {
    if (!NAMED_PAIR.test(line)) continue
    const cells = cellsOf(withEndCells(line))
    const at = namedPairAt(cells)
    const pair = at < 1 ? null : readPair(cells[at], cells[at + 1])
    if (!pair || columns.get(at) === false) continue
    if (pair.start > pair.end) columns.set(at, false)
    else if (isFirstAndLast(pair)) columns.set(at, true)
  }
  return columns
}

// "prefixlen 64", "mask /24"
function readLength(address: string, text: string): Outcome | null {
  const parsed = addressToBigInt(address)
  const length = parsed && parsePrefixText(text.replace(/^\//, ""), widthOf(parsed.version))
  return length === null ? null : fromPrefix(address, length, parsed!.version)
}

// ifconfig prints the mask as 0xffffff00 on macos and bsd, and as ffffff00 on solaris
const dottedMask = (text: string): string =>
  /^(?:0x)?[0-9a-f]{8}$/i.test(text) ? intToIpv4(Number.parseInt(text, 16)) : text

function looksLikeAddress(token: string): boolean {
  if (token.includes(":") && !/^\d+(?:\.[\d*]+){3}:\d+$/.test(token)) {
    if (!/^[0-9a-f:.]*:[0-9a-f:.]*:[0-9a-f:.]*(?:%[^/]+)?(?:\/.*)?$/i.test(token)) return false
    // a clock time or a mac address, both common next to an address in a log
    return (
      !/^(?:\d+\.)?\d{1,2}:\d{2}:\d{2}(?:\.\d+)?$/.test(token) &&
      !/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(token)
    )
  }
  return /^\d+(?:\.[\d*]+){3,}(?:[/:].*)?$/.test(token) || /^\d+(?:\.\d+){1,2}\/\d+$/.test(token)
}

type Outcome = { range: AddressRange; hostBits?: boolean; span?: true } | { reason: string }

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
  return { range: { version: start.version, start: start.value, end: end.value }, span: true }
}

// an address with a mask or a wildcard after it; null when the second is an address of its own
function readMasked(address: string, second: string): Outcome | null {
  if (!isValidIPv4(address) || !isValidIPv4(second)) return null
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
