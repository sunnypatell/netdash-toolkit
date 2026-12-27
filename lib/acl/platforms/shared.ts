import type { DownloadMime } from "@/lib/download"
import {
  bigIntToAddress,
  blockAt,
  contains,
  formatBlock,
  overlaps,
  rangeOf,
  widthOf,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { covers, isAny, touches, type Packet } from "../analyse"
import {
  ICMP,
  PORT_MAX,
  TCP,
  UDP,
  type AclKind,
  type AclSpec,
  type Direction,
  type Endpoint,
  type IcmpType,
  type PortRange,
  type ResolvedRule,
  type Rest,
} from "../model"
import { exceptPort, formatEndpoint, formatRange } from "../resolve"

export interface RuleProblem {
  number: number
  message: string
}

export interface PlatformOutput {
  text: string
  // a second step on some systems: binding the list to an interface
  apply?: string
  // rules the platform has no exact match for; they are left out rather than widened
  problems: RuleProblem[]
  notes: string[]
  // what the config comes to, where that is not the list without the rules left out
  applied?: { rules: readonly ResolvedRule[]; rest: Rest }
}

export interface AclPlatform {
  id: string
  label: string
  directions: readonly Direction[]
  // what stands in for a blank interface; empty when blank means all of them
  iface: string
  ifaceLabel: string
  // cisco-style lists that match on source only
  standard?: boolean
  // it has no way to write a deny
  allowOnly?: boolean
  // where rules from elsewhere still let traffic through, so a list of denies is no dead end
  allowsOthers?: readonly Direction[]
  // its out direction is what the machine itself sends
  sendsOut?: boolean
  // why it cannot filter this packet at all, null when it can
  cannotFilter?: (packet: Packet, spec: AclSpec) => string | null
  // what to call it when it lets replies through by itself
  stateful?: string
  // why this reply still needs a rule, null when it does not
  replyNeedsRule?: (packet: Packet) => string | null
  // it writes a list per family, and this happens to a family without one
  otherFamily?: "passes" | "denied"
  // the neighbour discovery messages its config permits without being asked
  discovery?: readonly number[]
  extension: string
  mime: DownloadMime
  nameError: (name: string, kind: AclKind) => string | null
  build: (spec: AclSpec) => PlatformOutput
}

// a comment from a pasted rule must never be able to start a line of config
export const oneLine = (text: string, max = 200): string =>
  text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max)
    .trim()

export const doubleQuoted = (text: string, max = 200): string =>
  `"${oneLine(text, max).replace(/["\\]/g, "'")}"`

export const shellQuoted = (text: string, max = 200): string =>
  `'${oneLine(text, max).replaceAll("'", "'\\''")}'`

export const shellWord = (text: string): string =>
  /^[\w./:@+-]+$/.test(text) ? text : shellQuoted(text)

export const lettersFirst =
  (max: number, example = "WEB-IN") =>
  (name: string): string | null => {
    if (!name.trim()) return `Give the list a name, such as ${example}.`
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) {
      return `Start with a letter, then letters, digits, - and _ only, such as ${example}.`
    }
    return name.length > max ? `Keep the name to ${max} characters.` : null
  }

export const plainName =
  (max: number) =>
  (name: string): string | null => {
    if (!name.trim()) return "Give the rules a name, such as WEB-IN."
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) return "Use letters, digits, - and _ only."
    return name.length > max ? `Keep the name to ${max} characters.` : null
  }

export const rulesFor = (spec: AclSpec, family: IpVersion): ResolvedRule[] =>
  spec.rules.filter(
    (rule) =>
      (rule.family === null || rule.family === family) &&
      (rule.protocols[0] !== ICMP || rule.icmp[family] !== null)
  )

const only = (rule: ResolvedRule, family: IpVersion): boolean =>
  rule.family === family ||
  (rule.family === null && rule.protocols[0] === ICMP && rule.icmp[family === 4 ? 6 : 4] === null)

// "any to any" belongs to both families, but it does not ask for an ipv6 list by itself
export function familiesOf(spec: AclSpec): IpVersion[] {
  if (spec.kind === "standard") return [4]
  const six = spec.rules.some((rule) => only(rule, 6))
  const four = !six || spec.rules.some((rule) => !only(rule, 6))
  return [...(four ? ([4] as const) : []), ...(six ? ([6] as const) : [])]
}

export const isAnyProtocol = (rule: ResolvedRule) => rule.protocols.length === 0
export const isIcmp = (rule: ResolvedRule) => rule.protocols[0] === ICMP
export const hasPorts = (rule: ResolvedRule) =>
  rule.protocols.length > 0 && rule.protocols.every((p) => p === TCP || p === UDP)

export const firstAddress = (endpoint: Extract<Endpoint, { kind: "block" }>): string =>
  bigIntToAddress(endpoint.block.base, endpoint.block.version)

export const isHost = (endpoint: Extract<Endpoint, { kind: "block" }>): boolean =>
  endpoint.block.prefix === widthOf(endpoint.block.version)

export const anyPrefix = (family: IpVersion) => (family === 4 ? "0.0.0.0/0" : "::/0")

const inside = (inner: Block, outer: Block): boolean =>
  outer.prefix < inner.prefix && contains(rangeOf(outer), rangeOf(inner))

// what a list of addresses comes to; one inside another is dropped, because nftables rejects both
export function prefixesOf(endpoints: readonly Endpoint[]): {
  list: string[] | null
  gap: string | null
} {
  const blocks: Block[] = []
  for (const endpoint of endpoints) {
    if (endpoint.kind === "any") return { list: null, gap: null }
    if (endpoint.kind === "wildcard") return { list: [], gap: formatEndpoint(endpoint) }
    blocks.push(endpoint.block)
  }
  const list = blocks.filter((block) => !blocks.some((other) => inside(block, other)))
  return { list: [...new Set(list.map(formatBlock))], gap: null }
}

// any only names a family when the other end does not
export const bothAny = (rule: ResolvedRule): boolean =>
  [rule.sources, rule.destinations].every((ends) => ends.some((end) => end.kind === "any"))

export function gapIn(rule: ResolvedRule, platform: string): RuleProblem[] {
  const gap = prefixesOf(rule.sources).gap ?? prefixesOf(rule.destinations).gap
  return gap === null
    ? []
    : [
        {
          number: rule.number,
          message: `${gap} has gaps in its wildcard, so it cannot be written as prefixes for ${platform}.`,
        },
      ]
}

export const listNumbers = (numbers: readonly number[]): string => {
  const unique = [...new Set(numbers)]
  return `${unique.length === 1 ? "Rule" : "Rules"} ${unique.join(", ")}`
}

// the reply to an allowed session needs no rule of its own on a stateful firewall
export const stateful = (platform: string, numbers: readonly number[]): string[] =>
  numbers.length === 0
    ? []
    : [
        `${listNumbers(numbers)} ${numbers.length === 1 ? "is" : "are"} not written: ${platform} already lets replies through for every connection it allowed.`,
      ]

export interface Split {
  written: ResolvedRule[]
  replies: number[]
  problems: RuleProblem[]
}

// takes out what a stateful firewall does by itself
export function splitStateful(rules: readonly ResolvedRule[]): Split {
  const split: Split = { written: [], replies: [], problems: [] }
  for (const rule of rules) {
    if (!rule.established) split.written.push(rule)
    else if (rule.action === "permit") split.replies.push(rule.number)
    else {
      split.problems.push({
        number: rule.number,
        message:
          "A stateful firewall cannot deny only the replies of a connection. Deny the connection itself.",
      })
    }
  }
  return split
}

// lt, gt and neq where a range touches the edge, otherwise eq and range
export function ciscoPorts(ranges: readonly PortRange[]): string[] {
  if (ranges.length === 0) return [""]
  const except = exceptPort(ranges)
  if (except !== null) return [`neq ${except}`]
  return ranges.map(({ from, to }) => {
    if (from === to) return `eq ${from}`
    if (to === PORT_MAX) return `gt ${from - 1}`
    if (from === 0) return `lt ${to + 1}`
    return `range ${from} ${to}`
  })
}

export const ciscoIcmp = (types: readonly IcmpType[] | null): string[] =>
  types === null
    ? []
    : types.length === 0
      ? [""]
      : types.map(({ type, code }) => (code === null ? `${type}` : `${type} ${code}`))

export const join = (...parts: Array<string | false | null | undefined>): string =>
  parts.filter(Boolean).join(" ")

export const lines = (rows: readonly string[]): string =>
  rows.length > 0 ? `${rows.join("\n")}\n` : ""

export const portList = (ranges: readonly PortRange[], dash = "-"): string[] =>
  ranges.map((range) => formatRange(range, dash))

// iptables and routeros take 15 ports in one rule, and a range uses up two
export function chunkPorts(ranges: readonly PortRange[], limit = 15): PortRange[][] {
  const chunks: PortRange[][] = [[]]
  let used = 0
  for (const range of ranges) {
    const cost = range.from === range.to ? 1 : 2
    if (used + cost > limit) {
      chunks.push([])
      used = 0
    }
    chunks.at(-1)!.push(range)
    used += cost
  }
  return chunks
}

// neighbour discovery: without these four, ipv6 stops working on the link
export const DISCOVERY = [133, 134, 135, 136] as const

const ICMPV6: ResolvedRule = {
  number: 0,
  action: "permit",
  protocols: [ICMP],
  family: 6,
  sources: [{ kind: "any" }],
  destinations: [{ kind: "any" }],
  sourcePorts: [],
  ports: [],
  icmp: { 4: null, 6: [] },
  established: false,
  log: false,
  comment: "",
}

// routers advertise from the first, and questions to the whole link go to the second
const LINK = [blockAt(0xfe80n << 112n, 10, 6), blockAt(0xff02n << 112n, 16, 6)].map(rangeOf)

export const reachesLink = (ends: readonly Endpoint[]): boolean =>
  isAny(ends) ||
  ends.some(
    (end) => end.kind === "block" && LINK.some((range) => overlaps(range, rangeOf(end.block)))
  )

// a network that is denied whole loses nothing, but one the list still lets in may be on this link
export function needsDiscovery(rule: ResolvedRule, { rules, rest, direction }: AclSpec): boolean {
  const { family, sources, destinations } = rule
  if (reachesLink(direction === "in" ? sources : destinations)) return true
  const last = { ...ICMPV6, number: Infinity, protocols: [], icmp: { 4: [], 6: [] } }
  return (rest === "permit" ? [...rules, last] : rules).some(
    (other) =>
      other.action === "permit" &&
      touches(other, { ...rule, protocols: [] }) &&
      // below the deny it only counts for what still gets there
      (other.number < rule.number || !covers(rule, { ...other, family, sources, destinations }))
  )
}

// the deny that would drop neighbour discovery first, so its permit has to go above that rule
export function dropsDiscovery(
  spec: AclSpec,
  hasV6 = familiesOf(spec).includes(6)
): ResolvedRule | undefined {
  // discovery never leaves its own link
  if (!hasV6 || spec.direction === "forward") return undefined
  const first = spec.rules.find(
    (rule) =>
      // a type written out is meant
      !rule.icmp[6]?.length &&
      (rule.action === "permit"
        ? covers(rule, ICMPV6)
        : touches(rule, ICMPV6) && needsDiscovery(rule, spec))
  )
  return first?.action === "deny" ? first : undefined
}

// true when the lines written for discovery let through what this rule, or the last line, would drop
export function savesDiscovery(spec: AclSpec, stopped: ResolvedRule | null): boolean {
  const drops = dropsDiscovery(spec, true)
  if (drops) return stopped === null || stopped.number >= drops.number
  return stopped === null && spec.direction !== "forward"
}

export const discoveryNote = (rule: ResolvedRule | undefined): string[] =>
  rule
    ? [
        `IPv6 neighbour discovery is let through above rule ${rule.number}, because IPv6 fails without it.`,
      ]
    : []

export const LOCKOUT =
  "Everything else is blocked, your own remote session included, unless a rule allows it."

// the host configs match on every interface but the loopback, unless it is the one named
export const skipsLoopback: AclPlatform["cannotFilter"] = (
  { source, destination },
  { iface, direction }
) =>
  direction !== "forward" &&
  !/^lo\d*$/.test(iface) &&
  // with one end elsewhere the address is spoofed, and that packet does meet the rules
  [source, destination].every((address) => /^(?:127\.|(?:0*:)+0*1$)/.test(address))
    ? "this config does not touch what a computer sends to itself."
    : null

// a list for one family says nothing about the other, whatever its last line is
export function familyNote(spec: AclSpec, denies?: string): string[] {
  const [family, ...more] = familiesOf(spec)
  if (more.length > 0) return []
  if (spec.kind === "standard") return ["A standard ACL is IPv4 only. IPv6 traffic passes it by."]
  const other = family === 4 ? "IPv6" : "IPv4"
  const until = family === 4 ? "until a rule names an IPv6 address" : "until a rule covers IPv4 too"
  return [
    denies
      ? `These policies cover IPv${family} only, ${until}. ${denies} denies ${other} traffic that no policy allows.`
      : `This is an IPv${family} list. ${other} traffic passes it by ${until}.`,
  ]
}
