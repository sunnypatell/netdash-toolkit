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
  [/^(?:[ei]?bgp|bgp-\d+)$/i, "BGP"],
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
    .replace(/[*>+%=&]/g, " ")
    .trim()
    .split(/\s+/)
  const [first = "", second = ""] = parts
  if (first === "o") return "ODR"
  if (first === "i") return "IS-IS"
  if (first === "D" && second === "EX") return "EIGRP external"
  if (first === "A" && second === "B") return "BGP aggregate"
  if (first === "A" && second === "O") return "OSPF summary"
  if (first === "O" && /^[EN]\d$/.test(second)) return "OSPF external"
  if (first === "O" && second === "IA") return "OSPF inter-area"
  return LETTERS[first] ?? inWords(first) ?? ""
}

const MAIN_TABLE = /^(?:default|global|main|inet6?\.0|vrf=0|0)$/i

function tableHeading(line: string): string | null {
  const match =
    /^routing table: (\S+)/i.exec(line) ??
    /^ip(?:v6)? route table for vrf "([^"]+)"/i.exec(line) ??
    /^(?:ipv6 )?routing table for (vrf=\d+)/i.exec(line) ??
    /^vrf:? ([\w.-]+):?$/i.exec(line) ??
    /^virtual router: (\S+)/i.exec(line) ??
    /^((?:[\w-]+\.)?(?:inet6?|inetflow|mpls|bgp|iso)\S*\.\d+): \d+ destinations/i.exec(line)
  if (!match) return null
  return MAIN_TABLE.test(match[1]) ? "" : match[1]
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

const ADDRESS_LIKE = /\d+\.\d+\.\d+\.\d+|[0-9a-f]*:[0-9a-f:]*:|\bdefault\b/i
const BRACKETS = /\[(\d+)\/(\d+)\]/
const DISCARDS = /\b(?:null0?|blackhole|discard|reject|unreachable|prohibit)\b/i

// what the lines after a route can say about it
const CONTINUES =
  /^(?:[>*]\s*)*(?:\[\d+\/\d+\],?\s*)?(?:(?:nexthop|local)\s+)?(?:via|to|directly connected|discard|reject|receive)\b/i

const clean = (token: string) => token.replace(/^>+(?=\S)/, "").replace(/[,;]+$/, "")

// the address and interface in "via 192.0.2.1, 00:00:12, GigabitEthernet0/0"
function readHop(text: string): Hop | null {
  // junos terse writes ">192.0.2.1" and puts the as path after it
  const terse = /(?:^|\s)>(\S+)/.exec(text)?.[1]
  if (terse)
    return isAddress(terse) ? { address: terse, iface: null } : { address: null, iface: terse }
  const tokens = joinInterfaceNames(text.split(/\s+/).map(clean).filter(Boolean))
  const from = tokens.findIndex((token) => /^(?:via|to|nexthop)$/i.test(token))
  const rest = tokens.slice(from + 1)
  const address = rest.map((token) => token.split("%")[0]).find(isAddress) ?? null
  const dev = rest.findIndex((token) => /^(?:dev|via)$/i.test(token))
  const named = dev === -1 ? undefined : rest[dev + 1]
  const iface =
    named !== undefined && !isAddress(named)
      ? named
      : (rest.find((token) => !isAddress(token) && isPort(token)) ?? zoneAtEnd(rest))
  return address === null && iface === null ? null : { address, iface }
}

// the asa names an interface after its zone: "via 10.1.1.2, 00:12:13, inside"
function zoneAtEnd(tokens: readonly string[]): string | null {
  const last = tokens.at(-1)
  if (tokens.length < 2 || !last || !/^[A-Za-z][\w-]*$/.test(last)) return null
  const said = /^(?:intra|inter|external|internal|recursive|onlink|inactive|type-\d|nssa.*)$/i
  return said.test(last) || inWords(last) !== null ? null : last
}

// 1d02h, 5w6d and ospf-1 also have digits in them
const isPort = (token: string): boolean =>
  looksLikeInterface(token) &&
  !/^(?:ospf|eigrp|bgp|isis|static|rip|as|metric|localpref|weight|tag|segid|asn|nhid)\b/i.test(
    token
  )

interface Reader {
  table: string
  // the length "172.16.0.0/24 is subnetted" leaves out of the lines under it
  inherited: number | null
  current: RouteEntry | null
  // the last next hop of that route has to be looked up, and the line after it says the answer
  recursive: boolean
  format: "bgp" | "routeros" | "netstat" | "panos" | null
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
    format: null,
    skipping: false,
    family: /^\s*(?:[0-9a-f]*:){2,}\S*\/\d+\s+(?:dev|via|proto)/im.test(text) ? 6 : 4,
  }

  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = raw.trim()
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

    if (reader.current && continueRoute(line, reader.current, reader.recursive)) {
      reader.recursive = RECURSIVE.test(line)
      return
    }
    const found = readLine(line, index + 1, reader)
    if (found === "used") return
    if (!found) {
      if (ADDRESS_LIKE.test(line)) {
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
    routes.push(reader.current)
  })

  settle(routes)
  return { routes, problems }
}

// a table that marks the routes in use says the unmarked ones are not
function settle(routes: readonly RouteEntry[]): void {
  const marked = new Set(
    routes.filter((route) => route.code.includes(">")).map((route) => route.table)
  )
  for (const route of routes) {
    if (marked.has(route.table) && !route.code.includes(">")) route.active = false
    route.code = route.code.replace(/[>*]/g, " ").replace(/\s+/g, " ").trim()
    ownAddress(route)
    for (const hop of route.hops) {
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
  if (/^network\s+next hop\b/i.test(line)) reader.format = "bgp"
  else if (/^destination\s+nexthop\s+metric\s+flags/i.test(line)) reader.format = "panos"
  else if (/dst-address\s.*gateway/i.test(line)) reader.format = "routeros"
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

const RECURSIVE = /\(recursive/i

function continueRoute(line: string, route: RouteEntry, answers: boolean): boolean {
  if (!CONTINUES.test(line)) return false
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
  const hop = readHop(line.replace(BRACKETS, " "))
  if (hop) {
    if (answers) route.hops.pop()
    route.hops.push(hop)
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

const JUNOS_PATH = /([*+-]?)\[([A-Za-z][\w-]*)\/(\d+)(?:\/\d+)?\]/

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
    active: path[1] === "*" || path[1] === "+",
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
  const other = /^\?\s+([A-Z])\s+(\d+)\s+(.*)$/.exec(line)
  if (other && reader.current) {
    const hop = readHop(other[3])
    return {
      block: reader.current.block,
      code: TERSE[other[1]] ?? other[1],
      distance: Number(other[2]),
      hops: hop ? [hop] : [],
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
    const distance = after.findLast(isNumber)
    const gateway = after.filter((token) => !isNumber(token)).at(-1)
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
    ...(/\bconnected by VPN\b/i.test(text) ? { protocol: "VPN" } : {}),
  }

  // "Static 60 0 RD 192.0.2.1 Vlanif10", or junos terse with ">" on the next hop
  if (!numbers && /^[A-Za-z][\w-]*$/.test(after[0] ?? "") && isNumber(after[1])) {
    fields.code = TERSE[after[0]] ?? after[0]
    fields.distance = Number(after[1])
    if (isNumber(after[2])) fields.metric = Number(after[2])
    fields.active = !tokens.slice(0, at).includes("-")
  }
  if (/\bubest\/mbest\b/i.test(text)) return fields

  if (/is directly connected|^directly connected/i.test(text)) {
    // ios xr puts the age of the route in between
    const iface =
      /directly connected,?\s+(?:(?:[\d:]+|(?:\d+[ywdhm])+),?\s+)?([A-Za-z][^\s,]*)/i.exec(
        text
      )?.[1] ?? null
    return { ...fields, hops: iface && !fields.drops ? [{ address: null, iface }] : [] }
  }
  const hop = readHop(text.replace(BRACKETS, " "))
  return { ...fields, hops: hop && !fields.drops ? [hop] : [] }
}
