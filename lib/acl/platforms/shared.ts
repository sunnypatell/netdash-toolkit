import type { DownloadMime } from "@/lib/download"
import {
  bigIntToAddress,
  contains,
  formatBlock,
  rangeOf,
  widthOf,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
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

// "any to any" belongs to both families, so it does not ask for an ipv6 list by itself
export function familiesOf(spec: AclSpec): IpVersion[] {
  const six = spec.rules.some((rule) => only(rule, 6))
  const four = !six || spec.rules.some((rule) => only(rule, 4))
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

export const LOCKOUT =
  "Everything else is blocked, your own remote session included, unless a rule allows it."

export const V4_ONLY =
  "This is an IPv4 list. IPv6 traffic passes it by until a rule names an IPv6 address."
