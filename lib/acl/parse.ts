import { isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import type { IpVersion } from "@/lib/net/cidr"
import { nextId } from "@/lib/id"
import { describeRule } from "./analyse"
import {
  ICMP_MESSAGES,
  SERVICE_PORTS,
  blankRule,
  protocolFamily,
  protocolId,
  type AclKind,
  type AclRule,
  type Action,
  type Direction,
  type Rest,
} from "./model"
import { checkRule } from "./resolve"

// reads the way people write rules: cisco lines, show output, and plain "allow tcp any 10.0.0.5 443"

const ACTIONS: Readonly<Record<string, Action>> = {
  permit: "permit",
  allow: "permit",
  accept: "permit",
  pass: "permit",
  deny: "deny",
  drop: "deny",
  block: "deny",
  reject: "deny",
}

// a match this tool cannot write, so dropping the word would widen the rule
const UNSUPPORTED = new Set([
  "object",
  "object-group",
  "addrgroup",
  "portgroup",
  "interface",
  "user",
  "security-group",
  "fragments",
  "time-range",
  "dscp",
  "precedence",
  "tos",
  "ttl",
  "option",
  "reflect",
  "evaluate",
  "match-any",
  "match-all",
  "syn",
  "ack",
  "fin",
  "psh",
  "rst",
  "urg",
  "flow-label",
  "routing",
  "hbh",
  "vlan",
])

const LOG_LEVEL =
  /^(?:[0-7]|emergencies|alerts|critical|errors|warnings|notifications|informational|debugging)$/i

// words asa reads as other numbers than the rest of the world does
const ASA_PORTS: Readonly<Record<string, number>> = {
  radius: 1645,
  "radius-acct": 1646,
  cifs: 3020,
  kerberos: 750,
}

// and the protocol words only asa has, where 0 is ip
const ASA_PROTOCOLS: Readonly<Record<string, string>> = {
  0: "ip",
  igrp: "9",
  ipsec: "esp",
  nos: "94",
  pcp: "108",
  pptp: "gre",
  snp: "109",
}

const asaPorts = (text: string): string =>
  text
    .split(/\s+/)
    .map((word) =>
      Object.hasOwn(ASA_PORTS, word.toLowerCase()) ? ASA_PORTS[word.toLowerCase()] : word
    )
    .join(" ")

const UDP_SERVICES = new Set([
  "bootpc",
  "bootps",
  "dhcp",
  "isakmp",
  "non500-isakmp",
  "ntp",
  "rip",
  "snmp",
  "snmptrap",
  "syslog",
  "tftp",
  "vxlan",
])

const NOISE = new Set(["from", "to", "source", "destination", "src", "dst", "proto", "protocol"])

type Reading = { ok: true; rule: AclRule } | { ok: false; reason: string }

const no = (reason: string): Reading => ({ ok: false, reason })

const isAddress = (token: string | undefined): boolean => {
  if (!token) return false
  const [address] = token.split(/[/,]/)
  return isValidIPv4(address) || isValidIPv6(address)
}

const isAny = (token: string): boolean => /^(any[46]?|all|\*)$/i.test(token)

const versionOf = (end: string): IpVersion | null =>
  isAny(end) ? (end.endsWith("6") ? 6 : end.endsWith("4") ? 4 : null) : end.includes(":") ? 6 : 4

// 0.0.0.255 or 255.255.255.0 after an address belongs to it; 192.0.2.7 is the next address
function isMask(token: string | undefined): boolean {
  if (!token || !isValidIPv4(token)) return false
  if (/^(0|255)\./.test(token)) return true
  const bits = token
    .split(".")
    .map((octet) => Number(octet).toString(2).padStart(8, "0"))
    .join("")
  return /^(0+1+|1+0+)$/.test(bits)
}

const isPortText = (token: string): boolean =>
  /^(?:[<>!]=?|!=)?\d{1,5}(?:[-:,]\d{1,5})*,?$/.test(token) ||
  token
    .toLowerCase()
    .split(",")
    .filter(Boolean)
    .every((part) => /^\d+(-\d+)?$/.test(part) || Object.hasOwn(SERVICE_PORTS, part))

const isIcmpText = (token: string): boolean =>
  /^\d{1,3}(?:[/:]\d{1,3})?(?:,\d{1,3}(?:[/:]\d{1,3})?)*$/.test(token) ||
  Object.hasOwn(ICMP_MESSAGES, token.toLowerCase())

class Words {
  private at = 0
  constructor(private readonly tokens: readonly string[]) {}
  get next(): string | undefined {
    return this.tokens[this.at]
  }
  get after(): string | undefined {
    return this.tokens[this.at + 1]
  }
  take(): string {
    return this.tokens[this.at++] ?? ""
  }
  is(...words: string[]): boolean {
    return this.next !== undefined && words.includes(this.next.toLowerCase())
  }
  skip(words: ReadonlySet<string>): void {
    while (this.next !== undefined && words.has(this.next.toLowerCase())) this.at++
  }
}

// a comma list may have been typed with spaces after the commas
function takeList(words: Words): string {
  let text = words.take()
  while (text.endsWith(",") && words.next) text += words.take()
  return text.replace(/,$/, "")
}

function takeAddress(words: Words, netmasks: boolean): string | { reason: string } {
  words.skip(NOISE)
  const token = words.next
  if (token === undefined) return ""
  if (UNSUPPORTED.has(token.toLowerCase())) {
    return { reason: `It uses ${token}, which has to be expanded first.` }
  }
  if (words.is("host")) {
    words.take()
    return words.take()
  }
  if (isAny(token)) return words.take().toLowerCase()
  if (!isAddress(token)) return { reason: `"${token}" is not an address.` }
  const address = takeList(words)
  if (!address.includes("/") && !address.includes(",") && isMask(words.next)) {
    const mask = words.take()
    if (!netmasks) return `${address} ${mask}`
    return mask === "0.0.0.0" && address === "0.0.0.0" ? "any" : `${address}/${mask}`
  }
  if (words.next === "-" && isAddress(words.after)) {
    words.take()
    return `${address}-${words.take()}`
  }
  return address
}

function takePorts(words: Words): string {
  words.skip(new Set(["port", "ports"]))
  if (words.is("eq", "neq")) {
    const except = words.take().toLowerCase() === "neq"
    const ports: string[] = []
    while (words.next && isPortText(words.next)) ports.push(takeList(words))
    return except ? `!=${ports.join(",!=")}` : ports.join(",")
  }
  if (words.is("gt", "lt"))
    return `${words.take().toLowerCase() === "gt" ? ">" : "<"}${words.take()}`
  if (words.is("range")) {
    words.take()
    return `range ${words.take()} ${words.take()}`
  }
  return words.next && isPortText(words.next) ? takeList(words) : ""
}

// config writers use many forms for one port; the table shows the shortest
export function tidyPorts(text: string): string {
  const range = /^range (\d+) (\d+)$/.exec(text)
  return range ? `${range[1]}-${range[2]}` : text
}

interface LineOptions {
  // asa and junos-style masks instead of wildcards
  netmasks?: boolean
  // the family of the list the line sits in
  list?: IpVersion
}

export function parseRuleLine(line: string, { netmasks = false, list }: LineOptions = {}): Reading {
  const commented = /(?:^|\s)#\s*(.*)$/.exec(line)
  const comment = commented ? commented[1].trim() : ""
  const written = commented ? line.slice(0, commented.index) : line
  if (/(?:\s|\()inactive\b/i.test(written))
    return no("It is marked inactive, so the device skips it.")
  const body = written
    .replace(/\((?:hitcnt=\d+|\d+ (?:hw )?match(?:es)?)\).*$/i, "")
    .replace(/\[match\b.*$/i, "")
    .replace(/,?\s+wildcard bits\s+/gi, " ")
    .replace(/^\s*sequence\s+\d+\s+/i, "")
    // 10.0.0.5:443 and [2001:db8::5]:443
    .replace(/(^|\s)(\d+(?:\.\d+){3}|\[[0-9a-f:.]+\]):(\d+|[a-z][\w-]*)(?=\s|$)/gi, "$1$2 $3")
    .replace(/(^|\s)\[([0-9a-f:.]+)\](?=\s|$)/gi, "$1$2")
    .replace(/\s(?:(?:eq|neq|gt|lt)\s+\S+|range\s+\S+\s+\S+)/gi, (text) =>
      netmasks ? asaPorts(text) : text
    )
    .trim()
  const words = new Words(body.split(/\s+/).filter(Boolean))
  if (/^\d+$/.test(words.next ?? "") && Object.hasOwn(ACTIONS, (words.after ?? "").toLowerCase())) {
    words.take()
  }

  const verb = (words.next ?? "").toLowerCase()
  if (!Object.hasOwn(ACTIONS, verb)) return no("Start a rule with allow or deny.")
  words.take()
  const rule: AclRule = {
    ...blankRule(nextId("acl")),
    action: ACTIONS[verb],
    protocol: "ip",
    comment,
  }

  // the family the protocol word names, which any would otherwise lose
  let family: IpVersion | null = null
  let named = ""
  words.skip(NOISE)
  const joined = splitProtocolPort(words.next)
  if (joined) {
    words.take()
    rule.protocol = joined.protocol
    rule.port = joined.port
  } else if (words.next && !isAny(words.next)) {
    const word = words.next.toLowerCase()
    const id = protocolId(
      netmasks && Object.hasOwn(ASA_PROTOCOLS, word) ? ASA_PROTOCOLS[word] : word
    )
    if (id && !isAddress(words.next)) {
      named = words.take()
      rule.protocol = id
      // asa has icmp6 for the other family
      family = protocolFamily(word) ?? (netmasks && id === "icmp" ? 4 : null)
    } else if (UNSUPPORTED.has(words.next.toLowerCase())) {
      return no(`It uses ${words.next}, which has to be expanded first.`)
    } else if (!netmasks && !isAddress(words.next) && Object.hasOwn(SERVICE_PORTS, word)) {
      words.take()
      rule.port = word
      rule.protocol = rule.port === "dns" ? "tcp+udp" : UDP_SERVICES.has(rule.port) ? "udp" : "tcp"
    }
  }

  const source = takeAddress(words, netmasks)
  if (typeof source !== "string") return no(source.reason)
  if (!source) return no("Add a source and a destination, such as any 10.0.0.5.")
  rule.source = source
  if (rule.protocol !== "icmp") rule.sourcePort = tidyPorts(takePorts(words))

  const destination = takeAddress(words, netmasks)
  if (typeof destination !== "string") {
    // a standard acl has a source and maybe the word log
    if (!words.is("log")) return no(destination.reason)
    rule.destination = "any"
  } else {
    rule.destination = destination || "any"
  }
  const ends = [rule.source, rule.destination]
  const clash = [...ends.map(versionOf), list].find((version) => version && version !== family)
  if (family && clash) {
    return no(`"${named}" is for IPv${family} only, and the rest of the line is for IPv${clash}.`)
  }
  if (list === 6) family = 6
  if (family && ends.every(isAny)) rule.source = rule.destination = `any${family}`

  if (rule.protocol === "icmp") {
    if (words.next && isIcmpText(words.next)) {
      rule.port = takeList(words)
      if (/^\d+$/.test(words.next ?? "")) {
        const version = [rule.source, rule.destination].some((end) => versionOf(end) === 6) ? 6 : 4
        const message = ICMP_MESSAGES[rule.port.toLowerCase()]?.[version]
        if (message?.length === 1) rule.port = String(message[0])
        if (/^\d+$/.test(rule.port)) rule.port += `/${words.take()}`
      }
    }
  } else {
    const trailing = splitProtocolPort(words.next)
    if (trailing) {
      words.take()
      rule.protocol = trailing.protocol
      rule.port = trailing.port
    } else {
      rule.port = tidyPorts(takePorts(words)) || rule.port
    }
  }

  while (words.next !== undefined) {
    const option = words.take().toLowerCase()
    if (option === "established") rule.established = true
    else if (option === "log" || option === "log-input" || option === "logging") {
      rule.log = !words.is("disable", "default")
      if (!rule.log || LOG_LEVEL.test(words.next ?? "")) words.take()
      if (words.is("interval")) {
        words.take()
        words.take()
      }
    } else if (/^0x[0-9a-f]+$/.test(option)) continue
    else if (UNSUPPORTED.has(option)) {
      return no(`It matches on ${option}, which this tool does not write.`)
    } else return no(`"${option}" was not understood.`)
  }

  // ports with no protocol named: tcp is what nearly everyone means
  if (rule.protocol === "ip" && (rule.port || rule.sourcePort)) rule.protocol = "tcp"
  return { ok: true, rule }
}

// tcp/443 and 443/tcp
function splitProtocolPort(token: string | undefined): { protocol: string; port: string } | null {
  const match = /^(?:(tcp|udp)\/([\w,-]+)|([\d,-]+)\/(tcp|udp))$/i.exec(token ?? "")
  if (!match) return null
  const port = match[2] ?? match[3]
  return isPortText(port) ? { protocol: (match[1] ?? match[4]).toLowerCase(), port } : null
}

export interface UnreadLine {
  line: number
  text: string
  reason: string
}

export interface ParsedAcl {
  name: string | null
  kind: AclKind | null
  direction: Direction | null
  // set when the list ended with its own catch-all line
  rest: Rest | null
  rules: AclRule[]
  unread: UnreadLine[]
  // names of further lists in the same paste, which were left alone
  others: string[]
  // the line numbers gave another order than the paste did
  reordered: boolean
}

const IGNORED =
  /^(?:!|exit\b|end\b|conf(?:igure)?\b|statistics\b|counters\b|building configuration|current configuration|version\b|no\s|description\b|switchport\b|(?:no )?shut|total rules configured|configured on\b|active on\b|access-list\s+(?:cached\b|alert-interval\b|deny-flow-max\b|\S+;))/i

const HEADERS = [
  /^ip(?:v4)? access-list (?:(standard|extended) )?(\S+)$/i,
  /^ipv6 access-list ()(\S+)$/i,
  /^(standard|extended) ip access list (\S+)$/i,
  /^ip(?:v6)? access list ()(\S+)(?: \[readonly\])?$/i,
]

// access-list 101 permit ..., and the asa spelling with extended and line numbers
const GLOBAL =
  /^access-list\s+(\S+)(?:\s+line\s+(\d+))?(?:\s+(extended|standard))?\s+(?=(?:permit|deny|remark)\b)/i

// a line taken out of a list, by its number or written out again
const REMOVAL =
  /^no\s+(?=(?:(?:sequence\s+)?\d+|permit|deny|access-list\s+\S+\s+(?:line|extended|standard))\b)/i

// a whole list taken away, which ios also does when only one line of a global one is named
const DROPPED =
  /^no\s+(?:(ip(?:v6)?)\s+access-list\s+(?:(?:standard|extended)\s+)?|access-list\s+)(\S+)(?:\s+(?:permit|deny)\b.*)?$/i

// what a line inside a list can start with
const RULE_LINE =
  /^(?:(?:sequence\s+)?\d+\s+)?(?:permit|allow|accept|pass|deny|drop|block|reject|remark|evaluate|dynamic|access-list)\b/i

const inRanges = (value: string, ranges: readonly [number, number][]) =>
  /^\d+$/.test(value) && ranges.some(([low, high]) => Number(value) >= low && Number(value) <= high)

export const STANDARD_NUMBERS: readonly [number, number][] = [
  [1, 99],
  [1300, 1999],
]
export const EXTENDED_NUMBERS: readonly [number, number][] = [
  [100, 199],
  [2000, 2699],
]

export const isStandardNumber = (name: string) => inRanges(name, STANDARD_NUMBERS)
export const isExtendedNumber = (name: string) => inRanges(name, EXTENDED_NUMBERS)

// the rules of one list, each at the number that gives its place
interface Numbered {
  last: number
  // the number and action of the line before, as an object group written out repeats them
  latest: string
  taken: Set<number>
  rules: Array<{ at: number; key: string | null; rule: AclRule }>
}

const numbered = (): Numbered => ({ last: 0, latest: "", taken: new Set(), rules: [] })

// where a device puts the next line: at its number, or below the last one
function putLine(list: Numbered, number: string | undefined, asa: boolean, shown: boolean): number {
  const at = number === undefined ? list.last + (asa ? 1 : 10) : Number(number)
  // asa moves the rest down for a line it inserts, and what it shows is in order already
  const inserts = asa && !shown
  if (inserts && number !== undefined) {
    for (const entry of list.rules) if (entry.at >= at) entry.at++
  }
  list.last = Math.max(list.last + (inserts ? 1 : 0), at)
  return at
}

// what a device compares to tell that it already has a line
const lineKey = (rule: AclRule): string | null => {
  const { resolved } = checkRule(rule, 1)
  return resolved && `${describeRule(resolved)} ${resolved.log}`
}

const findLine = ({ rules }: Numbered, key: string | null) =>
  key === null ? undefined : rules.find((entry) => entry.key === key)

function freePlace(list: Numbered, at: number, asa: boolean): void {
  list.rules = list.rules.filter((entry) => entry.at !== at)
  if (asa) {
    for (const entry of list.rules) if (entry.at > at) entry.at--
    list.last--
  } else {
    list.taken.delete(at)
    list.last = Math.max(0, ...list.taken)
  }
}

const isReordered = ({ rules }: Numbered) =>
  rules.some(({ at }, index) => index > 0 && at < rules[index - 1].at)

const inOrder = ({ rules }: Numbered): AclRule[] =>
  [...rules].sort((a, b) => a.at - b.at).map(({ rule }) => rule)

interface Draft {
  // null for rules that were typed without a list around them
  name: string | null
  kind: AclKind | null
  // the family of the lines being read, as one name can hold a list for each
  family: "ip" | "ipv6"
  // nx-os and eos leave standard and extended out, and number their lines by other rules
  ios: boolean
  ip: Numbered
  ipv6: Numbered
  unread: UnreadLine[]
}

const draft = (name: string | null, kind: AclKind | null): Draft => ({
  name,
  kind,
  family: "ip",
  ios: true,
  ip: numbered(),
  ipv6: numbered(),
  unread: [],
})

const holdsRules = (list: Draft) => list.ip.rules.length + list.ipv6.rules.length > 0

// one device cannot use a name for both families, so this tool adds -V6 to the second
const withoutSuffix = (name: string) => name.replace(/^ACL-(\d+)-V6$/i, "$1").replace(/-V6$/i, "")

const findList = (lists: readonly Draft[], name: string, six: boolean) =>
  lists.find((list) => list.name === name) ??
  (six ? lists.find((list) => list.name === withoutSuffix(name)) : undefined)

export function parseAcl(text: string): ParsedAcl {
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((raw) => raw.replace(/^\s*[\w./:@-]+(?:\([\w-]+\))?[#>]\s*/, "").trimEnd())
  const device = lines.some((line) => {
    const body = line.trim()
    return GLOBAL.test(body) || HEADERS.some((header) => header.test(body))
  })
  const asa = lines.some((line) => GLOBAL.exec(line.trim())?.[3] !== undefined)
  const loose = draft(null, null)
  const lists: Draft[] = []
  const applied: Array<{ name: string; six: boolean; direction: Direction }> = []
  let current: Draft | null = null
  let remark = ""

  const open = (name: string, kind: AclKind | null, six = false, ios = true) => {
    remark = ""
    current = findList(lists, name, six) ?? draft(name, kind)
    current.family = six ? "ipv6" : "ip"
    current.ios = ios
    if (!lists.includes(current)) lists.push(current)
  }

  // spelling is what asa puts on every line: extended or standard
  const readIn = (list: Draft, body: string, spelling: string | undefined): Reading => {
    const netmasks = spelling !== undefined
    const read = parseRuleLine(body, {
      netmasks,
      list: netmasks || list === loose ? undefined : list.family === "ipv6" ? 6 : 4,
    })
    // a standard list on asa names the destination, in ipv4
    if (read.ok && spelling?.toLowerCase() === "standard") {
      const { source } = read.rule
      read.rule.source = "any"
      read.rule.destination = isAny(source) ? "any4" : source
    }
    return read
  }

  // carries out a line that starts with no, false when what it names was not read
  const takeOut = (body: string): boolean => {
    const global = GLOBAL.exec(body)
    const list = global ? findList(lists, global[1], false) : (current ?? loose)
    if (!list) return false
    const order = list[list.family]
    const number = /^(?:sequence\s+)?(\d+)\b/i.exec(body)
    const read = number ? null : readIn(list, body.slice(global?.[0].length ?? 0), global?.[3])
    const at = number
      ? [Number(number[1])].find((place) => order.taken.has(place))
      : read?.ok && findLine(order, lineKey(read.rule))?.at
    if (typeof at !== "number") return false
    freePlace(order, at, asa)
    return true
  }

  lines.forEach((raw, index) => {
    let body = raw.trim()
    const skip = (reason: string, list = current ?? loose) =>
      list.unread.push({
        line: index + 1,
        text: body.length > 80 ? `${body.slice(0, 79)}\u2026` : body,
        reason,
      })
    const removal = REMOVAL.exec(body)
    if (removal) {
      if (!takeOut(body.slice(removal[0].length))) {
        skip("It takes out a line that was not read here. If this page has that rule, delete it.")
      }
      return
    }
    const dropped = asa ? null : DROPPED.exec(body)
    if (dropped) {
      const six = dropped[1]?.toLowerCase() === "ipv6"
      const list = findList(lists, dropped[2], six)
      if (list) {
        list[six ? "ipv6" : "ip"] = numbered()
        if (!holdsRules(list)) lists.splice(lists.indexOf(list), 1)
        current = null
      }
      return
    }
    if (!body || IGNORED.test(body) || /^(?:show|sh|ip access-lists?$)\b/i.test(body)) return
    if (/^#/.test(body)) {
      remark = body.replace(/^#+\s*/, "")
      return
    }

    for (const header of HEADERS) {
      const match = header.exec(body)
      if (!match) continue
      const named = match[1]?.toLowerCase()
      const standard = named === "standard" || (!named && isStandardNumber(match[2]))
      open(match[2], standard ? "standard" : "extended", /^ipv6/i.test(body), Boolean(named))
      return
    }

    if (/^interface\s/i.test(body)) {
      current = null
      return
    }
    const group =
      /^(?:ip access-group|ipv6 (?:traffic-filter|access-group))\s+(\S+)\s+(in|out)\b/i.exec(
        body
      ) ?? /^access-group\s+(\S+)\s+(in|out)\s+interface\b/i.exec(body)
    if (group) {
      applied.push({
        name: group[1],
        six: /^ipv6/i.test(body),
        direction: group[2].toLowerCase() === "in" ? "in" : "out",
      })
      return
    }

    const global = GLOBAL.exec(body)
    if (global) {
      // only asa names the kind on every line
      const standard = global[3] === undefined && isStandardNumber(global[1])
      if (current?.name !== global[1]) open(global[1], standard ? "standard" : "extended")
      // asa shows a rule with object groups first and then the same line number written out
      const next = global[2] && GLOBAL.exec(lines[index + 1]?.trim() ?? "")
      if (next && next[1] === global[1] && next[2] === global[2] && /object|group/i.test(body))
        return
      body = body.slice(global[0].length)
    } else if (device && !RULE_LINE.test(body) && !(current && /^\s/.test(raw))) {
      // the rest of a pasted running config
      current = null
      return
    }

    const list = current ?? loose
    const order = list[list.family]
    const own = /^(?:sequence\s+)?(\d+)\s|\ssequence\s+(\d+)$/i.exec(body)
    const number = global?.[2] ?? own?.[1] ?? own?.[2]
    const shown = /\(hitcnt=/i.test(body)
    const remarked = /^(?:(?:sequence\s+)?\d+\s+)?remark(?:\s+(.*))?$/i.exec(body)
    if (remarked) {
      // ios gives a remark no number of its own
      if (asa || number !== undefined) putLine(order, number, asa, shown)
      remark = [remark, remarked[1]?.trim()].filter(Boolean).join(" ")
      return
    }

    // show access-lists prints "sequence 10" after an ipv6 rule
    const read = /^access-list\b/i.test(body)
      ? no("Only extended and standard lists are read.")
      : readIn(list, body.replace(/\s+sequence\s+\d+\s*$/i, ""), global?.[3])
    if (read.ok && !read.rule.comment) read.rule.comment = remark
    remark = ""
    // the check of a rule is kept, so by now the rule has to be whole
    const key = read.ok ? lineKey(read.rule) : null
    const verb = /permit|deny/i.exec(body)?.[0].toLowerCase()
    // an object group written out repeats the number and can repeat a line, but ios shows its name
    const inGroup = shown || ((list === loose || !list.ios) && order.latest === `${number} ${verb}`)
    if (number !== undefined && list.ios && !inGroup && findLine(order, key)) {
      skip(
        `The list already has this line, and Cisco ${asa ? "ASA" : "IOS"} ignores a second one.`,
        list
      )
      return
    }
    const at = putLine(order, number, asa, shown)
    if (!asa && order.taken.has(at) && !inGroup) {
      skip(
        `Number ${at} is taken by a line above${list.ios ? ", and Cisco IOS refuses a second one" : ". Devices differ on what a second one does, so this one was left out"}.`,
        list
      )
      return
    }
    order.taken.add(at)
    order.latest = `${at} ${verb}`
    if (!read.ok) {
      skip(read.reason, list)
      return
    }
    order.rules.push({ at, key, rule: read.rule })
  })

  const chosen =
    applied.map(({ name, six }) => findList(lists, name, six)).find((list) => list !== undefined) ??
    [loose, ...lists].find(holdsRules) ??
    lists[0] ??
    loose
  const place = applied.find(({ name, six }) => findList(lists, name, six) === chosen)
  return {
    name: chosen.name,
    kind: chosen.kind,
    direction: place?.direction ?? null,
    ...closeList(inOrder(chosen.ip), inOrder(chosen.ipv6)),
    reordered: isReordered(chosen.ip) || isReordered(chosen.ipv6),
    unread: (chosen === loose ? loose.unread : [...loose.unread, ...chosen.unread]).sort(
      (a, b) => a.line - b.line
    ),
    others: lists.flatMap((list) => (list !== chosen && list.name !== null ? [list.name] : [])),
  }
}

// the last line of a list becomes the setting for everything else, when it speaks for every rule
function closeList(
  ip: readonly AclRule[],
  ipv6: readonly AclRule[]
): Pick<ParsedAcl, "rest" | "rules"> {
  const four = catchAll(ip, null)
  const six = catchAll(ipv6, 6)
  const both = ip.length > 0 && ipv6.length > 0
  // an any in an ipv4 list must not start to match ipv6 once the two lists are one
  const own = both ? ip.map(onlyIpv4) : ip
  if (both && (four?.rest ?? "deny") !== (six?.rest ?? "deny")) {
    return { rest: null, rules: [...own, ...ipv6] }
  }
  const rules = [...(four ? own.slice(0, -1) : own), ...(six ? ipv6.slice(0, -1) : ipv6)]
  return rules.length > 0
    ? { rest: (four ?? six)?.rest ?? null, rules }
    : { rest: null, rules: [...own, ...ipv6] }
}

const onlyIpv4 = (rule: AclRule): AclRule =>
  isAny(rule.source) && isAny(rule.destination)
    ? { ...rule, source: "any4", destination: "any4" }
    : rule

function catchAll(rules: readonly AclRule[], family: 6 | null): { rest: Rest } | null {
  const rule = rules.at(-1)
  const resolved = rule && checkRule(rule, 1).resolved
  if (
    !rule ||
    !resolved ||
    resolved.protocols.length > 0 ||
    resolved.family !== family ||
    resolved.sources[0].kind !== "any" ||
    resolved.destinations[0].kind !== "any"
  ) {
    return null
  }
  return { rest: rule.action === "permit" ? "permit" : rule.log ? "deny-log" : "deny" }
}

// semicolons keep a half-typed field in its place, which a plain rule line could not
export function encodeRules(rules: readonly AclRule[]): string {
  const clean = (text: string) => text.replace(/[;\r\n]+/g, " ").trim()
  return rules
    .map((rule) =>
      [
        rule.action,
        clean(rule.protocol),
        clean(rule.source),
        clean(rule.sourcePort),
        clean(rule.destination),
        clean(rule.port),
        `${rule.established ? "e" : ""}${rule.log ? "l" : ""}`,
        rule.comment.replace(/[\r\n]+/g, " ").trim(),
      ].join(";")
    )
    .join("\n")
}

export function decodeRules(text: string): AclRule[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      const [action, protocol, source, sourcePort, destination, port, flags, ...comment] =
        line.split(";")
      if (destination === undefined) {
        const read = parseRuleLine(line)
        return read.ok ? [read.rule] : []
      }
      return [
        {
          id: nextId("acl"),
          action: action === "deny" ? ("deny" as const) : ("permit" as const),
          protocol: protocol || "ip",
          source,
          sourcePort,
          destination,
          port: port ?? "",
          established: flags?.includes("e") ?? false,
          log: flags?.includes("l") ?? false,
          comment: comment.join(";"),
        },
      ]
    })
}

const text = (value: unknown): string => (typeof value === "string" ? value : "")

// a project item can come from someone else, so every field is read as data of unknown shape
export function readSavedRules(value: unknown): AclRule[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return []
    const saved = item as Record<string, unknown>
    const legacy = "sourceNetwork" in saved
    const address = (network: unknown, wildcard: unknown) =>
      [text(network), text(wildcard)].filter(Boolean).join(" ")
    return [
      {
        id: nextId("acl"),
        action: saved.action === "deny" ? ("deny" as const) : ("permit" as const),
        protocol: protocolId(text(saved.protocol)) ?? "ip",
        source: legacy ? address(saved.sourceNetwork, saved.sourceWildcard) : text(saved.source),
        sourcePort: legacy
          ? legacyPort(saved.sourcePortOperator, saved.sourcePort, saved.sourcePortRange)
          : text(saved.sourcePort),
        // a standard rule never had a destination
        destination: legacy
          ? address(saved.destNetwork, saved.destWildcard) || "any"
          : text(saved.destination),
        port: legacy
          ? saved.protocol === "icmp"
            ? [text(saved.icmpType), text(saved.icmpCode)].filter(Boolean).join("/")
            : legacyPort(saved.destPortOperator, saved.destPort, saved.destPortRange)
          : text(saved.port),
        established: saved.established === true && saved.protocol === "tcp",
        log: saved.log === true,
        comment: text(legacy ? saved.description : saved.comment),
      },
    ]
  })
}

function legacyPort(operator: unknown, port: unknown, range: unknown): string {
  if (operator === "range") return text(range).trim().replace(/\s+/g, "-")
  const value = text(port).trim()
  if (!value) return ""
  const sign = { gt: ">", lt: "<", neq: "!=" }[text(operator)] ?? ""
  return sign + value
}
