import { addressToBigInt, bigIntToAddress, type Block, type IpVersion } from "@/lib/net/cidr"
import { isValidIPv4, parsePrefixText } from "@/lib/network-utils"
import {
  defaultRoute,
  isAddress,
  joinInterfaceNames,
  looksLikeInterface,
  maskLength,
  readCidr,
  toPrefix,
  type LineProblem,
} from "./lines"
import { readStaticRoute } from "./static"

export interface Hop {
  address: string | null
  iface: string | null
  // the table or vrf to look it up in, when that is not the route's own
  table?: string
  // while reading: only the lowest carries traffic, the rest are held in reserve
  rank?: number
}

export interface RouteEntry {
  line: number
  block: Block
  // as the table prints it: "O IA", "B", "ospf-1"
  code: string
  protocol: string
  // administrative distance or preference; null where the table does not say
  distance: number | null
  metric: number | null
  hops: Hop[]
  // junos: listed, and used only where a load-balance policy says so
  spare?: Hop[]
  // false for a route the table lists and does not use
  active: boolean
  // null0, blackhole, reject
  drops: boolean
  // the vrf or routing table it belongs to, empty for the main one
  table: string
}

export interface RouteTable {
  routes: RouteEntry[]
  problems: LineProblem[]
}

const LETTERS: Readonly<Record<string, string>> = {
  C: "Connected",
  L: "Local",
  S: "Static",
  U: "Static",
  NG: "Static",
  DH: "DHCP",
  R: "RIP",
  D: "EIGRP",
  EX: "EIGRP external",
  O: "OSPF",
  B: "BGP",
  I: "IS-IS",
  H: "NHRP",
  K: "Kernel",
  P: "Static",
  T: "Table",
  // the asa, for routes from another vrf
  SI: "Static",
  BI: "BGP",
}

const WORDS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:direct|connected|attached|c)$/i, "Connected"],
  [/^(?:local|l)$/i, "Local"],
  [/^kernel$/i, "Kernel"],
  [/^dhcp$/i, "DHCP"],
  [/^ra$/i, "Router advertisement"],
  [/^(?:static|unr|wan)$/i, "Static"],
  [/^(?:ospf|ospf3|ospfv3|o_intra|ospf_intra)\b/i, "OSPF"],
  [/^(?:o_inter)$/i, "OSPF inter-area"],
  [/^(?:o_ase\d?|o_nssa\d?)$/i, "OSPF external"],
  [/^(?:[ei]?bgp|bgp-[\d.]+)$/i, "BGP"],
  [/^eigrp/i, "EIGRP"],
  [/^(?:is-?is|isis-l[12])/i, "IS-IS"],
  [/^rip/i, "RIP"],
  [/^aggregate$/i, "Aggregate"],
  [/^hsrp/i, "HSRP"],
]

const inWords = (text: string): string | null =>
  WORDS.find(([match]) => match.test(text))?.[1] ?? null

// "O IA", "D EX", "i L1", "B E", "O>*"
function protocolOf(code: string): string {
  const parts = code
    .replace(/[*>+%=&]|\[\d+\]/g, " ")
    .trim()
    .split(/\s+/)
  const [first = "", second = ""] = parts
  if (first === "o") return "ODR"
  // ios xe on sd-wan: n Nd, n Ni and n No
  if (first === "n") return second === "Nd" ? "NAT DIA" : "NAT"
  if (first === "i") return "IS-IS"
  if (first === "D" && second === "EX") return "EIGRP external"
  if (first === "A" && second === "B") return "BGP aggregate"
  if (first === "A" && second === "O") return "OSPF summary"
  if (first === "O" && /^[EN]\d$/.test(second)) return "OSPF external"
  if (first === "O" && second === "IA") return "OSPF inter-area"
  return LETTERS[first] ?? inWords(first) ?? ""
}

const MAIN_TABLE = /^(?:default|global|main|public|_public_|inet6?\.0|vrf=0|0|table 254)$/i

export const tableName = (name: string): string => (MAIN_TABLE.test(name) ? "" : name)

function tableHeading(line: string): string | null {
  const match =
    /^routing tables? ?: (\S+)/i.exec(line) ??
    /^ip(?:v6)? rout(?:e|ing) table for (?:vrf|context) "([^"]+)"/i.exec(line) ??
    /^(?:ipv6 )?routing table for (vrf=\d+)/i.exec(line) ??
    // frr 10.3 puts the family in front, and names a table outside the vrfs by its number
    /^(?:ipv[46] [\w-]+ )?(?:vrf default )?(table \d+):$/i.exec(line) ??
    /^(?:ipv[46] [\w-]+ )?vrf(?: name)?:? ([\w.-]+)(?: table \d+)?:?$/i.exec(line) ??
    /^virtual router: (\S+)/i.exec(line) ??
    /^((?:\S+\.)?(?:inet6?|inetflow|mpls|bgp|iso)\S*\.\d+): \d+ destinations/i.exec(line)
  return match && tableName(match[1])
}

const QUIET = [
  /^codes:/i,
  /\bcandidate default\b/i,
  /^gateway of last resort/i,
  /routing table/i,
  /route table/i,
  /^%/,
  // a prompt with the command that made this output
  /^[\w.@:~()[\]/\\ -]*[#>$]\s*(?:do|sh|show|ip|route|netstat|get|display|run|ping|exit|terminal)\b/i,
  /^(?:show|display|get)\s/i,
  /^total number of prefixes/i,
  /^bgp table version/i,
  /^(?:active|persistent) routes:/i,
]

const ADDRESS_LIKE = /\d+\.\d+\.\d+\.\d+|[0-9a-f]*:[0-9a-f:]*:|^(?:[^\s-]\S*\s+){0,2}default\s+\S/i
const CLOCK = /(?<![\w:])\d{1,2}:\d\d:\d\d(?![\w:])/g
const BRACKETS = /\[(\d+)\/(\d+)\]/
const ALL_BRACKETS = /\[\d+\/\d+\]/g
const CONNECTED_BY_VPN = /\bconnected by vpn\b/i
const DISCARDS = /\b(?:null0?|blackhole|discard|reject|unreachable|prohibit)\b/i

// what the lines after a route can say about it
const CONTINUES =
  /^(?:[bdoqrt][*doqrt]?\s+)?(?:[>*]\s*)*(?:\[\d+\/\d+\],?\s*)?(?:(?:nexthop|local|is)\s+)?(?:via|to|directly connected|connected by vpn|nexthop dev|discard|reject|receive)\b/i

const AGE = String.raw`(?:[\d:]+|(?:\d+[ywdhm])+)`
// ios xr breaks a connected ipv6 route before the age and the interface
const WRAPPED = new RegExp(`^${AGE},\\s+([A-Za-z]\\S*)$`)
// comware leaves the rest of the row out for an equal next hop
const BARE_HOP = /^(\S+)\s+([A-Za-z][\w./-]*)$/

const clean = (token: string) => token.replace(/^>+(?=\S)/, "").replace(/[,;)]+$/, "")

// the address and interface in "via 192.0.2.1, 00:00:12, GigabitEthernet0/0"
function readHop(text: string): Hop | null {
  // junos terse writes ">192.0.2.1" and puts the as path after it
  const terse = /(?:^|\s)>(\S+)/.exec(text)?.[1]
  if (terse)
    return isAddress(terse) ? { address: terse, iface: null } : { address: null, iface: terse }
  // junos hands the lookup to another table
  const next = /\bto table (\S+)/i.exec(text)?.[1]
  if (next) return { address: null, iface: null, table: next }
  const linux = /^nexthop (?:via (?:inet6 )?(\S+) )?dev (\S+)/i.exec(text)
  if (linux) return { address: linux[1] ?? null, iface: linux[2] }
  // fortios names the tunnel, then the gateway at its other end
  const tunnel = /\bvia (\S+) tunnel ([^\s,]+)/i.exec(text)
  if (tunnel) return { address: isAddress(tunnel[2]) ? tunnel[2] : null, iface: tunnel[1] }
  const tokens = joinInterfaceNames(text.split(/\s+/).map(clean).filter(Boolean))
  const from = tokens.findIndex((token) => /^(?:via|to|nexthop)$/i.test(token))
  const rest = tokens.slice(from + 1)
  const [address = null, vrf] =
    rest.map((token) => token.split("%")).find(([head]) => isAddress(head)) ?? []
  const dev = rest.findIndex((token) => /^(?:dev|via)$/i.test(token))
  const named = dev === -1 ? undefined : rest[dev + 1]
  const iface =
    named !== undefined && !isAddress(named)
      ? named
      : (rest.find((token) => !isAddress(token) && isPort(token)) ??
        zoneBeside(text) ??
        zoneAtEnd(rest))
  if (address === null && iface === null) return null
  // nx-os puts the vrf behind the address, ios xr in brackets
  const table = /\(nexthop in vrf ([^\s)]+)/i.exec(text)?.[1] ?? (address?.includes(".") && vrf)
  return { address, iface, ...(table ? { table } : {}) }
}

// nx-os, ios xr and frr mark a path they hold back
const RESERVED = /\((?:backup|!)\)$|\binactive\b|^b\S?\s+via\b/i
// fortios ends a route with [priority/weight], and leaves it out when both are zero
const PRIORITY = /\[\d+\/\d+\].*[\s,]\[(\d+)\/\d+\]$/

function withRank(hop: Hop, line: string): Hop {
  const rank = RESERVED.test(line) ? Infinity : Number(PRIORITY.exec(line)?.[1] ?? 0)
  return rank > 0 ? { ...hop, rank } : hop
}

const HOP_STATE = /^(?:recursive|onlink|inactive|weight)$/i
const BESIDE = new RegExp(
  String.raw`\bvia ([^\s,]+),? ([A-Za-z][\w.-]*)(?=,|\s*$|\s+(?:${AGE}|weight \d+)\b)`
)

// fortios can call a port anything, such as wan or internal: "via 192.0.2.1, wan, 00:12:13"
function zoneBeside(text: string): string | null {
  const [, address, name] = BESIDE.exec(text) ?? []
  return isAddress(address) && !HOP_STATE.test(name) ? name : null
}

// the asa names an interface after its zone: "via 10.1.1.2, 00:12:13, inside"
function zoneAtEnd(tokens: readonly string[]): string | null {
  const last = tokens.at(-1)
  if (tokens.length < 2 || !last || !/^[A-Za-z][\w-]*$/.test(last)) return null
  const before = tokens.at(-2)!
  // "encap: VXLAN" on nx-os
  if (before.endsWith(":") || HOP_STATE.test(last)) return null
  // nx-os says the kind of route behind its protocol: "ospf-1, intra"
  if (/^(?:intra|inter|external|internal|type-\d|nssa.*)$/i.test(last)) {
    return /^\w+-./.test(before) ? null : last
  }
  return inWords(last) !== null && !/^wan$/i.test(last) ? null : last
}

// 1d02h, 5w6d and ospf-1 also have digits in them
const isPort = (token: string): boolean =>
  looksLikeInterface(token) &&
  !/^(?:ospf|eigrp|bgp|isis|static|rip|as|metric|localpref|weight|tag|segid|asn|nhid|type)\b/i.test(
    token
  )

interface Reader {
  table: string
  // the length "172.16.0.0/24 is subnetted" leaves out of the lines under it
  inherited: number | null
  current: RouteEntry | null
  // the last next hop of that route has to be looked up, and the line after it says the answer
  recursive: boolean
  // nx-os: whether a next hop of that route had the star that marks the ones in use
  starred: boolean | null
  format: "bgp" | "routeros" | "netstat" | "panos" | "terse" | "netroute" | null
  // what routeros 7 prints after the prefix, in order
  columns: string[]
  // windows repeats its saved routes after the ones in use
  skipping: boolean
  // ip -6 route prints a bare default
  family: IpVersion
}

type Fields = Partial<Omit<RouteEntry, "line" | "block">> & { block: Block }

export function parseRouteTable(text: string): RouteTable {
  const routes: RouteEntry[] = []
  const problems: LineProblem[] = []
  const reader: Reader = {
    table: "",
    inherited: null,
    current: null,
    recursive: false,
    starred: null,
    format: null,
    columns: [],
    skipping: false,
    family: /^\s*(?:[0-9a-f]*:){2,}\S*\/\d+\s+(?:dev|via|proto)/im.test(text) ? 6 : 4,
  }

  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    // fortios puts the hop it resolved in brackets, and a second one alone on the next line
    const line = raw.trim().replace(/(?:^|\bvia \S+ )\(recursive via /i, "via ")
    if (!line || /^[!#]\s*$/.test(line)) return
    const heading = tableHeading(line)
    if (heading !== null) {
      Object.assign(reader, { table: heading, inherited: null, current: null, skipping: false })
      return
    }
    if (/^persistent routes:/i.test(line)) reader.skipping = true
    if (/^ipv\d route table|^active routes:/i.test(line)) reader.skipping = false
    if (reader.skipping) return
    if (readHeader(line, reader)) return
    if (QUIET.some((pattern) => pattern.test(line))) return

    if (reader.current && continueRoute(line, reader.current, reader)) {
      reader.recursive = RECURSIVE.test(line)
      return
    }
    const found = readLine(line, index + 1, reader)
    if (found === "used") return
    if (!found) {
      if (ADDRESS_LIKE.test(line.replace(CLOCK, ""))) {
        problems.push({ line: index + 1, text: line, reason: "No destination prefix found here." })
      }
      return
    }
    const { block, ...fields } = found
    const code = fields.code ?? ""
    reader.current = {
      line: index + 1,
      protocol: protocolOf(code),
      distance: null,
      metric: null,
      hops: [],
      active: true,
      drops: false,
      table: reader.table,
      ...fields,
      code,
      block,
    }
    reader.recursive = RECURSIVE.test(line)
    reader.starred = NEXUS.test(line) ? false : null
    routes.push(reader.current)
  })

  dropReserves(routes)
  settle(routes)
  return { routes, problems }
}

// compared per prefix and distance, since fortios can print each path as a route of its own
function dropReserves(routes: readonly RouteEntry[]): void {
  if (!routes.some((route) => route.hops.some((hop) => hop.rank))) return
  const keyOf = ({ table, block, distance }: RouteEntry) =>
    `${table} ${block.version} ${block.base}/${block.prefix} ${distance}`
  const best = new Map<string, number>()
  for (const route of routes) {
    if (!route.active) continue
    const ranks = route.hops.map((hop) => hop.rank ?? 0)
    best.set(keyOf(route), Math.min(best.get(keyOf(route)) ?? Infinity, ...ranks))
  }
  for (const route of routes) {
    const kept = route.hops.filter((hop) => (hop.rank ?? 0) <= (best.get(keyOf(route)) ?? Infinity))
    if (kept.length === 0 && route.hops.length > 0) route.active = false
    else route.hops = kept
    for (const hop of route.hops) delete hop.rank
  }
}

// a table that marks the routes in use says the unmarked ones are not
function settle(routes: readonly RouteEntry[]): void {
  const marked = new Set(
    routes.filter((route) => route.code.includes(">")).map((route) => route.table)
  )
  for (const route of routes) {
    if (marked.has(route.table) && !route.code.includes(">")) route.active = false
    // frr chose it, and the kernel refused it
    if (/>b?r$/.test(route.code)) route.active = false
    route.code = route.code.replace(/[>*]/g, " ").replace(/\s+/g, " ").trim()
    ownAddress(route)
    for (const hop of [...route.hops, ...(route.spare ?? [])]) {
      const parsed = hop.address === null ? null : addressToBigInt(hop.address)
      if (parsed) hop.address = bigIntToAddress(parsed.value, parsed.version)
    }
  }
}

// nx-os and huawei print the router's own address as the next hop of a network it is on
function ownAddress(route: RouteEntry): void {
  if (route.protocol !== "Connected" && route.protocol !== "Local") return
  for (const hop of route.hops) {
    if (hop.address === null || hop.iface === null) continue
    if (hop.address === "127.0.0.1" && route.block.prefix === 32) route.protocol = "Local"
    hop.address = null
  }
}

// column headings, which also say what the rows below mean
function readHeader(line: string, reader: Reader): boolean {
  const columns =
    /^columns:\s*dst-address,\s*(.+)$/i.exec(line) ??
    /^#?\s*dst-address\s+(.*\b(?:routing-table|afi)\b.*)$/i.exec(line)
  if (columns) {
    reader.format = "routeros"
    reader.columns = columns[1].toLowerCase().split(/[,\s]+/)
    return true
  }
  if (/^network\s+next hop\b/i.test(line)) reader.format = "bgp"
  else if (/^destination\s+nexthop\s+metric\s+flags/i.test(line)) reader.format = "panos"
  else if (/dst-address\s.*gateway/i.test(line)) reader.format = "routeros"
  else if (/^ifindex\s+destinationprefix\b/i.test(line)) reader.format = "netroute"
  else if (/^(?:kernel ip|destination\s+gateway)/i.test(line)) {
    reader.format = /\bmss\b/i.test(line) || /^kernel/i.test(line) ? "netstat" : reader.format
    if (/\bmetric\b/i.test(line)) reader.format = null
  } else if (
    !/^(?:flags:|columns:|network destination|if\s+metric|interface list|routing entry|destination\/mask|a v destination|destinations\s*:|status codes|origin codes|rpki)/i.test(
      line
    )
  ) {
    const subnetted = /^(\d+\.\d+\.\d+\.\d+)\/(\d+) is (variably )?subnetted/i.exec(line)
    if (!subnetted) return false
    reader.inherited = subnetted[3] ? null : parsePrefixText(subnetted[2], 32)
    reader.current = null
  }
  return true
}

// "(recursive is directly connected, port1)" already holds its answer
const RECURSIVE = /\(recursive\)/i

const NEXUS = /\bubest\/mbest\b|\b\d+ ucast next-hops\b/i

// junos marks the next hop it picked, and lists the others without the mark
function addHop(route: RouteEntry, hop: Hop, picked: boolean): void {
  if (picked) Object.assign(route, { spare: route.hops, hops: [hop] })
  else (route.spare ?? route.hops).push(hop)
}

function continueRoute(line: string, route: RouteEntry, reader: Reader): boolean {
  const wrapped = WRAPPED.exec(line)?.[1]
  if (wrapped && route.hops.length === 0 && !route.drops) {
    if (DISCARDS.test(wrapped)) route.drops = true
    else route.hops.push({ address: null, iface: wrapped })
    return true
  }
  const [, address, iface] = BARE_HOP.exec(line) ?? []
  if (isAddress(address) && route.hops.at(-1)?.address && route.hops.at(-1)?.iface) {
    route.hops.push({ address, iface })
    return true
  }
  if (!CONTINUES.test(line)) return false
  if (reader.starred !== null) {
    const star = /^\*(?!\*)/.test(line)
    if (reader.starred && !star) return true
    // whatever came before the first star is not in use
    if (star && !reader.starred) {
      const blank = { code: "", protocol: "", distance: null, metric: null, drops: false }
      Object.assign(route, { ...blank, hops: [] })
      reader.starred = true
    }
  }
  const numbers = BRACKETS.exec(line)
  if (numbers) {
    route.distance ??= Number(numbers[1])
    route.metric ??= Number(numbers[2])
  }
  // nx-os names the protocol at the end of the next hop
  if (!route.protocol) {
    const named = line
      .split(/[,\s]+/)
      .slice(1)
      .find((token) => inWords(token) !== null)
    if (named) {
      route.code = named
      route.protocol =
        inWords(named)! +
        (/\bexternal\b|type-[12]/i.test(line) && !/^bgp/i.test(named) ? " external" : "")
    }
  }
  if (DISCARDS.test(line)) route.drops = true
  if (CONNECTED_BY_VPN.test(line)) route.protocol = "VPN"
  const linux = /^nexthop\b/i.test(line)
  // linux still lists a next hop that is down, and does not use it
  if (linux && /\sdead\b/.test(line)) {
    if (route.hops.length === 0) route.active = false
    return true
  }
  const hop = readHop(line.replace(ALL_BRACKETS, " "))
  if (hop) {
    if (reader.recursive) route.hops.pop()
    addHop(route, withRank(hop, line), line.startsWith(">"))
  }
  if (linux && hop) {
    route.active = true
    // "default proto static" leaves the family to its next hops
    if (route.block.prefix === 0 && hop.address && !/\bvia inet6\b/.test(line)) {
      route.block = defaultRoute(hop.address.includes(":") ? 6 : 4)
    }
  }
  return true
}

function readLine(line: string, number: number, reader: Reader): Fields | "used" | null {
  return (
    readConfig(line, number) ??
    readJunosPath(line, reader) ??
    readBgp(line, reader) ??
    readColumns(line, reader) ??
    readLinux(line, reader) ??
    readBsd(line) ??
    readGeneric(line, reader)
  )
}

// a static route from a configuration, in any syntax the static tab reads
function readConfig(line: string, number: number): Fields | null {
  if (
    !/^(?:ip(?:v6)? route(?:-static)?|set (?:routing-|protocols static|network virtual|vrf)|route \S+ \d|\/ip)/i.test(
      line
    )
  ) {
    return null
  }
  const read = readStaticRoute(line, number)
  if ("reason" in read || (read.hop === null && read.iface === null && !read.drop)) return null
  return {
    block: read.block,
    code: "static",
    distance: read.distance ?? (/^set routing-/i.test(line) ? 5 : 1),
    hops: read.drop ? [] : [{ address: read.hop, iface: read.iface }],
    drops: read.drop || /^null0?$/i.test(read.iface ?? ""),
  }
}

const JUNOS_PATH = /([*+@#-]?)\[([A-Za-z][\w-]*)\/(\d+)(?:\/\d+)?\]/

// "*[OSPF/10]" after a prefix, or alone when a second protocol knows the same prefix
function readJunosPath(line: string, reader: Reader): Fields | null {
  const path = JUNOS_PATH.exec(line)
  if (!path) return null
  const before = line.slice(0, path.index).trim()
  const block = before ? readCidr(before.split(/\s+/).at(-1)!)?.block : reader.current?.block
  if (!block) return null
  const metric = /metric (\d+)/i.exec(line)
  return {
    block,
    code: path[2],
    distance: Number(path[3]),
    metric: metric ? Number(metric[1]) : null,
    // "@" is for routing only, and "#" is what the traffic follows
    active: /[*+#]/.test(path[1]),
    drops: DISCARDS.test(line.slice(path.index)),
  }
}

const BGP_ROW =
  /^((?:[a-z]\s?)?\*[>=\sa-zE]*?|[rsdh]>?\s?i?)\s*((?:\d+\.){3}\d+(?:\/\d+)?|[0-9a-fA-F:]*:[0-9a-fA-F:]*(?:\/\d+)?)(?=\s|$)(.*)$/

const classfulLength = (address: string): number => {
  const first = Number(address.split(".")[0])
  return first === 0 ? 0 : first < 128 ? 8 : first < 192 ? 16 : 24
}

function readBgp(line: string, reader: Reader): Fields | "used" | null {
  const row = BGP_ROW.exec(line)
  // "* 10.0.0.0/8 S 5 >192.0.2.1" is junos terse, and "* via" was read before this
  if (!row || /^\s*[A-Za-z]\s+\d|\[\d+\/|\bvia\b|\bconnected\b/.test(row[3])) {
    if (reader.format === "terse" && reader.current) return readTerseHop(line, reader.current)
    if (reader.format !== "bgp" || !reader.current) return null
    const alone = line.split(/\s+/)[0]
    if (!isAddress(alone) || reader.current.hops.length > 0) return null
    reader.current.hops.push({ address: alone, iface: null })
    return "used"
  }
  const [, status, destination, rest] = row
  const hop = rest.trim().split(/\s+/)[0]
  const active = status.includes(">")
  const fields = { code: "BGP", active }
  const known = /i$/.test(status.trim()) ? { ...fields, code: "BGP internal" } : fields
  const hops =
    isAddress(hop) && !/^(?:0\.0\.0\.0|::)$/.test(hop) ? [{ address: hop, iface: null }] : []
  if (destination.includes("/")) {
    const read = readCidr(destination)
    return read && { ...known, block: read.block, hops }
  }
  if (isAddress(hop) && isValidIPv4(destination)) {
    return { ...known, block: toPrefix(destination, classfulLength(destination))!.block, hops }
  }
  // no prefix of its own: another path to the one above
  if (!reader.current || !isAddress(destination)) return null
  return {
    ...known,
    block: reader.current.block,
    hops: [{ address: destination, iface: null }],
  }
}

// ">10.0.0.2" under its route, behind "valid" or "unverified" for a bgp one
function readTerseHop(line: string, route: RouteEntry): "used" | null {
  const [, mark, hop] =
    /^(?:(?:valid|invalid|unknown|unverified)\s+)?(>?)([\w.:/-]+)$/.exec(line) ?? []
  if (!hop || !(isAddress(hop) || mark)) return null
  addHop(
    route,
    isAddress(hop) ? { address: hop, iface: null } : { address: null, iface: hop },
    !!mark
  )
  return "used"
}

// an as path ends a terse row, and is not an interface
const readTerse = (row: string): Pick<RouteEntry, "hops" | "spare"> => {
  const hop = readHop(row.replace(/(?:\s+\d+)*\s+[IE?]$/, ""))
  return { hops: hop ? [hop] : [], ...(/\s>\S/.test(row) ? { spare: [] } : {}) }
}

const isNumber = (token: string | undefined): token is string =>
  token !== undefined && /^\d+$/.test(token)

// tables made of plain columns: route -n, route print, routeros and huawei
function readColumns(line: string, reader: Reader): Fields | null {
  const tokens = line.split(/\s+/)
  const [first, second, third, fourth, fifth] = tokens

  if (reader.format === "panos") return readPanos(tokens)
  // huawei leaves the prefix out of a second path to it
  const again = /^([A-Za-z]\w*)\s+(\d+)\s+(\d+)\s+(?:[A-Z]{1,3}\s+)?(\S+)\s+(\S+)$/.exec(line)
  if (again && reader.current && isAddress(again[4])) {
    return {
      block: reader.current.block,
      code: again[1],
      distance: Number(again[2]),
      metric: Number(again[3]),
      hops: [{ address: again[4], iface: again[5] }],
    }
  }
  // a rejected network has a dash for its gateway
  if (
    isValidIPv4(first) &&
    (isValidIPv4(second) || second === "-") &&
    /^U\w*|^!/.test(fourth ?? "")
  ) {
    const length = maskLength(third)
    if (length === null) return null
    return {
      block: toPrefix(first, length)!.block,
      code: fourth.startsWith("U") && !fourth.includes("G") ? "Connected" : "",
      metric: reader.format !== "netstat" && isNumber(fifth) ? Number(fifth) : null,
      hops: [
        {
          address: second === "0.0.0.0" || second === "-" ? null : second,
          iface: tokens.length > 5 && tokens.at(-1) !== "-" ? tokens.at(-1)! : null,
        },
      ],
      drops: fourth.startsWith("!"),
    }
  }
  if (isValidIPv4(first) && (isValidIPv4(third) || /^on-link$/i.test(third ?? ""))) {
    const length = maskLength(second)
    if (length !== null && isValidIPv4(fourth) && isNumber(fifth)) {
      const linked = !isValidIPv4(third)
      return {
        block: toPrefix(first, length)!.block,
        code: linked ? "Connected" : "",
        metric: Number(fifth),
        hops: [{ address: linked ? null : third, iface: fourth }],
      }
    }
  }
  // powershell ends a row with the store it was read from, which is not an interface
  const stored = reader.format === "netroute" || /\s(?:Active|Persistent)Store$/.test(line)
  const listed = stored && isNumber(first) && isAddress(third) ? readCidr(second) : null
  if (listed) {
    const linked = /^(?:0\.0\.0\.0|::)$/.test(third)
    return {
      block: listed.block,
      code: linked ? "Connected" : "",
      metric: isNumber(fourth) && isNumber(fifth) ? Number(fourth) + Number(fifth) : null,
      hops: [{ address: linked ? null : third, iface: `if ${first}` }],
    }
  }
  // windows prints the interface number and the metric before an ipv6 prefix
  if (isNumber(first) && isNumber(second) && third?.includes(":")) {
    const read = readCidr(third)
    if (read) {
      const linked = !isAddress(fourth)
      return {
        block: read.block,
        code: linked ? "Connected" : "",
        metric: Number(second),
        hops: [{ address: linked ? null : fourth, iface: `if ${first}` }],
      }
    }
  }
  // a second source for the prefix above, in junos terse
  const other = /^[?INV]\s+([A-Z])\s+(\d+)\s+(.*)$/.exec(line)
  if (other && reader.current) {
    return {
      block: reader.current.block,
      code: TERSE[other[1]] ?? other[1],
      distance: Number(other[2]),
      ...readTerse(` ${other[3]}`),
      active: false,
    }
  }
  if (reader.format === "routeros") {
    const at = tokens.findIndex((token) => readCidr(token) !== null)
    if (at === -1) return null
    const flags = tokens
      .slice(0, at)
      .filter((token) => !isNumber(token))
      .join("")
    const after = tokens.slice(at + 1)
    // a scope column puts more numbers after the distance
    const distance = reader.columns.includes("scope")
      ? after.find(isNumber)
      : after.findLast(isNumber)
    const { gateway, routing } = readRouterOsCells(after, reader.columns, flags.includes("B"))
    const [address, zone] = (gateway ?? "").split("%")
    return {
      block: readCidr(tokens[at])!.block,
      code: /c/i.test(flags)
        ? "Connected"
        : /o/.test(flags)
          ? "OSPF"
          : /b/.test(flags)
            ? "BGP"
            : /s/i.test(flags)
              ? "Static"
              : "",
      distance: distance === undefined ? null : Number(distance),
      active: flags.includes("A"),
      drops: /B/.test(flags),
      ...(routing && !MAIN_TABLE.test(routing) ? { table: routing } : {}),
      hops: !gateway
        ? []
        : [
            isAddress(address)
              ? { address, iface: zone ?? null }
              : { address: null, iface: gateway },
          ],
    }
  }
  return null
}

function readRouterOsCells(
  cells: readonly string[],
  columns: readonly string[],
  isBlackhole: boolean
): { gateway?: string; routing?: string } {
  const words = cells.filter((token) => !isNumber(token))
  const plain = (gateway?: string) => gateway?.replace(/@.*$/, "")
  if (cells.length === columns.length) {
    const cell = (name: string): string | undefined => cells[columns.indexOf(name)]
    return {
      gateway: plain(cell("immediate-gw") ?? cell("gateway")),
      routing: cell("routing-table"),
    }
  }
  if (!columns.includes("routing-table")) return { gateway: plain(words.at(-1)) }
  // a row with an empty cell. a blackhole has no gateway, so its table comes first
  return isBlackhole ? { routing: words[0] } : { gateway: plain(words[0]), routing: words[1] }
}

const PANOS_FLAG = /^(?:[A?CHS~ROBEM]|O[io12])$/
const PANOS_CODE: Readonly<Record<string, string>> = {
  C: "Connected",
  H: "Local",
  S: "Static",
  R: "RIP",
  O: "OSPF",
  Oi: "OSPF",
  Oo: "O IA",
  O1: "O E1",
  O2: "O E2",
  B: "BGP",
}

// "10.1.0.0/16  192.0.2.1  10  A S  ethernet1/1", with an age before the interface for ospf and bgp
function readPanos(tokens: readonly string[]): Fields | null {
  const [target, hop, metric, ...rest] = tokens
  const block = readCidr(target)?.block
  if (!block) return null
  const end = rest.findIndex((token) => !PANOS_FLAG.test(token))
  const flags = end === -1 ? rest : rest.slice(0, end)
  const iface = (end === -1 ? [] : rest.slice(end)).find(looksLikeInterface) ?? null
  const address = isAddress(hop) && !/^(?:0\.0\.0\.0|::)$/.test(hop) ? hop : null
  return {
    block,
    code: flags.map((flag) => PANOS_CODE[flag]).find((code) => code !== undefined) ?? "",
    metric: isNumber(metric) ? Number(metric) : null,
    hops: address === null && iface === null ? [] : [{ address, iface }],
    active: flags.includes("A"),
    drops: /^discard$/i.test(hop),
  }
}

// junos prints one letter where cisco means something else by it
const TERSE: Readonly<Record<string, string>> = { A: "Aggregate", D: "Direct", L: "Local" }

const LINUX_TYPE =
  /^(?:unicast|local|broadcast|anycast|multicast|blackhole|unreachable|prohibit|throw|nat)$/

function readLinux(line: string, reader: Reader): Fields | null {
  const tokens = line.split(/\s+/)
  const typed = LINUX_TYPE.test(tokens[0])
  const words = typed ? tokens.slice(1) : tokens
  const [target, ...rest] = words
  if (!target) return null
  const after = (key: string) => {
    const at = rest.indexOf(key)
    return at === -1 ? undefined : rest[at + 1]
  }
  if (!typed && !rest.some((word) => /^(?:dev|via|proto|scope|metric|nhid)$/.test(word)))
    return null
  if (/[,[]/.test(line)) return null
  const via = after("via") === "inet6" ? rest[rest.indexOf("via") + 2] : after("via")
  const block =
    target === "default"
      ? defaultRoute((via ? via.includes(":") : reader.family === 6) ? 6 : 4)
      : (readCidr(target)?.block ??
        (isAddress(target) ? toPrefix(target, target.includes(":") ? 128 : 32)!.block : null))
  if (!block) return null
  const proto = after("proto")
  const metric = after("metric")
  const table = after("table")
  const dev = after("dev")
  const hop = { address: via ?? null, iface: dev ?? null }
  return {
    block,
    code: typed && tokens[0] !== "unicast" ? tokens[0] : (proto ?? (via ? "" : "Connected")),
    ...(proto === "kernel" && !via && !typed ? { protocol: "Connected" } : {}),
    metric: isNumber(metric) ? Number(metric) : 0,
    hops: hop.address === null && hop.iface === null ? [] : [hop],
    active: !/\bdead\b/.test(line),
    drops: typed && DISCARDS.test(tokens[0]),
    // ip route show table all names the table on each line outside main
    ...(table && !/^(?:main|local|default|25[345])$/.test(table) ? { table } : {}),
  }
}

// netstat -rn on macos and bsd drops the zeros: 10, 192.168.1, 172.20.10/28
function readBsd(line: string): Fields | null {
  const [target, gateway, flags, ...rest] = line.split(/\s+/)
  if (!/^U[A-Za-z0-9]*$/.test(flags ?? "")) return null
  const iface = rest.find((token) => isPort(token)) ?? null
  const [head, length] = target.split("/")
  let block: Block | null = null
  if (target === "default") block = defaultRoute(gateway.includes(":") ? 6 : 4)
  else if (head.includes(":")) {
    const plainAddress = head.split("%")[0]
    block =
      (length
        ? readCidr(`${plainAddress}/${length}`)?.block
        : toPrefix(plainAddress, 128)?.block) ?? null
  } else if (/^\d{1,3}(?:\.\d{1,3}){0,3}$/.test(head)) {
    const octets = head.split(".")
    const prefix = length ? parsePrefixText(length, 32) : octets.length * 8
    const address = [...octets, "0", "0", "0"].slice(0, 4).join(".")
    block = prefix === null ? null : (toPrefix(address, prefix)?.block ?? null)
  }
  if (!block) return null
  const address = gateway.split("%")[0]
  return {
    block,
    code: isAddress(address) ? "" : "Connected",
    hops: [{ address: isAddress(address) ? address : null, iface }],
    // macos: a route that only a program asking for this interface gets
    active: !flags.includes("I"),
    drops: /[BR]/.test(flags),
  }
}

// a code, a prefix, then whatever that vendor prints about it
function readGeneric(line: string, reader: Reader): Fields | null {
  const tokens = joinInterfaceNames(line.split(/\s+/).map((token) => token.replace(/[,;]+$/, "")))
  let block: Block | null = null
  let at = -1
  let used = 1
  for (let i = 0; i < Math.min(tokens.length, 6) && !block; i++) {
    const token = tokens[i]
    if (i === 0 && /^default$/i.test(token) && isAddress(tokens[1])) {
      block = defaultRoute(tokens[1].includes(":") ? 6 : 4)
    } else if (token.includes("/")) block = readCidr(token)?.block ?? null
    else if (isValidIPv4(token)) {
      const masked = maskLength(tokens[i + 1])
      if (masked !== null) {
        block = toPrefix(token, masked)!.block
        used = 2
      } else if (reader.inherited !== null) block = toPrefix(token, reader.inherited)!.block
    } else if (/^\S*[A-Za-z]>?\*?$/.test(token) === false && !/^[*>?+=%&@-]+$/.test(token)) {
      if (!/^[A-Za-z0-9*>?+%-]{1,12}$/.test(token)) return null
    }
    if (block) at = i
  }
  if (!block) return null

  const code = tokens
    .slice(0, at)
    .filter((token) => !/^\d+$/.test(token) && token !== "?")
    .join(" ")
  const after = tokens.slice(at + used)
  const text = after.join(" ")
  const numbers = BRACKETS.exec(text)
  const fields: Fields = {
    block,
    code,
    distance: numbers ? Number(numbers[1]) : null,
    metric: numbers ? Number(numbers[2]) : null,
    drops: DISCARDS.test(text),
    ...(CONNECTED_BY_VPN.test(text) ? { protocol: "VPN" } : {}),
  }

  // "Static 60 0 RD 192.0.2.1 Vlanif10", or junos terse with ">" on the next hop
  if (!numbers && /^[A-Za-z][\w-]*$/.test(after[0] ?? "") && isNumber(after[1])) {
    fields.code = TERSE[after[0]] ?? after[0]
    fields.distance = Number(after[1])
    if (isNumber(after[2])) fields.metric = Number(after[2])
    fields.active = !tokens.slice(0, at).includes("-")
    if (after[0].length === 1) {
      reader.format = "terse"
      return { ...fields, ...(fields.drops ? {} : readTerse(text)) }
    }
  }
  if (NEXUS.test(text)) return fields
  // these point at null0 and are translated before they get there
  if (fields.drops && protocolOf(code).startsWith("NAT")) {
    return { ...fields, drops: false, hops: [{ address: null, iface: "NAT" }] }
  }

  if (/^(?:\[\S+ )?(?:is )?directly connected/i.test(text)) {
    // ios xr puts the age of the route in between, and ios the vrf it came from
    const iface =
      /directly connected,?\s+(?:\([^)]*\),?\s+)?(?:(?:[\d:]+|(?:\d+[ywdhm])+),?\s+)?([A-Za-z][^\s,]*)/i.exec(
        text
      )?.[1] ?? null
    return {
      ...fields,
      hops: iface && !fields.drops ? [withRank({ address: null, iface }, text)] : [],
    }
  }
  const hop = readHop(text.replace(ALL_BRACKETS, " "))
  return { ...fields, hops: hop && !fields.drops ? [withRank(hop, text)] : [] }
}
