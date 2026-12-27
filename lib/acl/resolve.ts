import {
  addressToBigInt,
  bigIntToAddress,
  blockAt,
  formatBlock,
  mergeRanges,
  rangeToBlocks,
  widthOf,
  type IpVersion,
} from "@/lib/net/cidr"
import { intToIpv4, ipv4ToInt, isValidIPv4, parsePrefixText } from "@/lib/network-utils"
import {
  ICMP,
  ICMP_MESSAGES,
  PORT_MAX,
  SERVICE_PORTS,
  TCP,
  UDP,
  protocolId,
  protocolNumbers,
  type AclRule,
  type Endpoint,
  type FieldIssue,
  type IcmpType,
  type PortRange,
  type ResolvedRule,
} from "./model"

interface Problem {
  error: string
  fix?: string
}

export interface ReadEndpoints {
  endpoints: Endpoint[]
  version: IpVersion | null
  notes: string[]
}

const EXAMPLE = "Try any, 10.0.0.0/24 or 10.0.0.0 0.0.0.255."

const netmaskLength = (mask: number): number | null => {
  const zeros = ~mask >>> 0
  return (zeros & (zeros + 1)) === 0 ? 32 - Math.log2(zeros + 1) : null
}

const hostOrBlock = (value: bigint, prefix: number, version: IpVersion): Endpoint =>
  prefix === 0 ? { kind: "any" } : { kind: "block", block: blockAt(value, prefix, version) }

// ios reads the second address as a wildcard, so a subnet mask there matches the wrong hosts
function readWildcard(address: string, wildcard: string): Endpoint | Problem {
  const value = ipv4ToInt(address)
  const wild = ipv4ToInt(wildcard)
  if ((wild & (wild + 1)) === 0 && wild !== 0xffffffff) {
    return hostOrBlock(BigInt(value), 32 - Math.log2(wild + 1), 4)
  }
  if (wild === 0xffffffff) {
    if (value === 0) return { kind: "any" }
    return {
      error: "255.255.255.255 is a wildcard for every address, not for one host.",
      fix: `${address}/32`,
    }
  }
  const length = netmaskLength(wild)
  if (length !== null) {
    const block = formatBlock(blockAt(BigInt(value), length, 4))
    return {
      error: `${wildcard} is a subnet mask. An ACL reads it as a wildcard; the wildcard for /${length} is ${intToIpv4(~wild >>> 0)}.`,
      fix: block,
    }
  }
  return { kind: "wildcard", address: (value & ~wild) >>> 0, wildcard: wild }
}

function readOne(text: string): (ReadEndpoints & { error?: undefined }) | Problem {
  const lower = text.toLowerCase()
  if (lower === "any" || lower === "all" || lower === "*") {
    return { endpoints: [{ kind: "any" }], version: null, notes: [] }
  }
  if (lower === "any4" || lower === "any6") {
    return { endpoints: [{ kind: "any" }], version: lower === "any4" ? 4 : 6, notes: [] }
  }
  const tokens = text.replace(/^host\s+/i, "").split(/\s+/)
  const first = tokens[0]

  const range = /^([0-9a-f.:]+)\s*[-\u2013]\s*([0-9a-f.:]+)$/i.exec(tokens.join(" "))
  if (range) {
    const start = addressToBigInt(range[1])
    const end = addressToBigInt(range[2])
    if (!start || !end || start.version !== end.version) {
      return { error: "A range needs a full address at both ends, such as 10.0.0.5-10.0.0.9." }
    }
    if (start.value > end.value) {
      return { error: "The range runs backwards: its first address is higher than its last." }
    }
    const blocks = rangeToBlocks({ version: start.version, start: start.value, end: end.value })
    return {
      endpoints: blocks.map((block) => ({ kind: "block", block })),
      version: start.version,
      notes: [],
    }
  }

  const [address, length, extra] = first.split("/")
  const parsed = addressToBigInt(address)
  if (!parsed || extra !== undefined || tokens.length > 2) {
    return { error: `"${text}" is not an address. ${EXAMPLE}` }
  }

  if (tokens.length === 2) {
    if (length !== undefined || !isValidIPv4(address) || !isValidIPv4(tokens[1])) {
      return { error: `"${tokens[1]}" is not a wildcard mask. ${EXAMPLE}` }
    }
    const read = readWildcard(address, tokens[1])
    if ("error" in read) return read
    return { endpoints: [read], version: 4, notes: moved(address, read) }
  }

  const width = widthOf(parsed.version)
  let prefix: number | null = length === undefined ? width : parsePrefixText(length, width)
  if (prefix === null && parsed.version === 4 && length && isValidIPv4(length)) {
    prefix = netmaskLength(ipv4ToInt(length))
  }
  if (prefix === null) {
    return { error: `/${length} is not a prefix length. Use a number from 0 to ${width}.` }
  }
  const endpoint = hostOrBlock(parsed.value, prefix, parsed.version)
  return { endpoints: [endpoint], version: parsed.version, notes: moved(address, endpoint) }
}

// host bits are dropped by every device, so say what will be written
function moved(address: string, endpoint: Endpoint): string[] {
  if (endpoint.kind !== "block") return []
  const parsed = addressToBigInt(address)
  return parsed && parsed.value !== endpoint.block.base
    ? [`${address}/${endpoint.block.prefix} is written as ${formatBlock(endpoint.block)}.`]
    : []
}

export function readEndpoints(text: string): (ReadEndpoints & { error?: undefined }) | Problem {
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return { error: `Enter an address, or any.` }
  const result: ReadEndpoints = { endpoints: [], version: null, notes: [] }
  for (const part of parts) {
    const read = readOne(part)
    if (read.error !== undefined) {
      return parts.length === 1 ? read : { error: read.error }
    }
    if (read.version !== null) {
      if (result.version !== null && result.version !== read.version) {
        return { error: "One list cannot mix IPv4 and IPv6. Use a rule for each." }
      }
      result.version = read.version
    }
    result.endpoints.push(...read.endpoints)
    result.notes.push(...read.notes)
  }
  if (result.endpoints.some((endpoint) => endpoint.kind === "any")) {
    result.endpoints = [{ kind: "any" }]
  }
  return result
}

function portNumber(text: string): number | null {
  if (/^\d{1,5}$/.test(text)) {
    const value = Number(text)
    return value <= PORT_MAX ? value : null
  }
  return Object.hasOwn(SERVICE_PORTS, text) ? SERVICE_PORTS[text] : null
}

const badPort = (text: string): Problem => ({
  error: `"${text}" is not a port. Try 443, 80,443, 8000-8100 or >1023.`,
})

// touching ranges join, so 80,81,82 becomes one
function joinPorts(ranges: PortRange[]): PortRange[] {
  const merged = mergeRanges(
    ranges.map((range) => ({ version: 4, start: BigInt(range.from), end: BigInt(range.to) }))
  )
  const joined = merged.map((range) => ({ from: Number(range.start), to: Number(range.end) }))
  return joined.length === 1 && joined[0].from === 0 && joined[0].to === PORT_MAX ? [] : joined
}

export function readPorts(text: string): { ranges: PortRange[]; error?: undefined } | Problem {
  const tokens = text
    .toLowerCase()
    .replace(/(!=|[<>!])\s*/g, " $1 ")
    .replace(/\s*[-\u2013]\s*(?=\d)/g, "-")
    .split(/[\s,]+/)
    .filter((token) => token && token !== "eq" && token !== "port")
  if (tokens.length === 0 || (tokens.length === 1 && /^(any|\*|all)$/.test(tokens[0]))) {
    return { ranges: [] }
  }
  const ranges: PortRange[] = []
  const excluded: number[] = []
  let comparisons = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    const operand = tokens[i + 1]
    const above = token === "gt" || token === ">"
    const below = token === "lt" || token === "<"
    if (above || below || ["neq", "not", "!=", "!"].includes(token)) {
      const value = operand === undefined ? null : portNumber(operand)
      if (value === null) return badPort(operand ?? token)
      i++
      if ((above && value === PORT_MAX) || (below && value === 0)) {
        return { error: `No port is ${above ? "above" : "below"} ${value}.` }
      }
      if (above) ranges.push({ from: value + 1, to: PORT_MAX })
      else if (below) ranges.push({ from: 0, to: value - 1 })
      else excluded.push(value)
      if (above || below) comparisons++
      continue
    }
    if (token === "range") {
      const from = portNumber(operand ?? "")
      const to = portNumber(tokens[i + 2] ?? "")
      if (from === null || to === null) return badPort(tokens.slice(i).join(" "))
      if (from > to) return { error: `The range ${from}-${to} runs backwards.` }
      ranges.push({ from, to })
      i += 2
      continue
    }
    const span = /^(\d+)[-:](\d+)$/.exec(token)
    const from = portNumber(span ? span[1] : token)
    const to = span ? portNumber(span[2]) : from
    if (from === null || to === null) return badPort(token)
    if (from > to) return { error: `The range ${from}-${to} runs backwards.` }
    ranges.push({ from, to })
  }
  if (comparisons > 1) return { error: "Write one range instead, such as 1024-2000." }
  if (excluded.length > 0) {
    if (ranges.length > 0)
      return { error: "List the ports to match or the ports to skip, not both." }
    return { ranges: allBut(excluded) }
  }
  return { ranges: joinPorts(ranges) }
}

function allBut(ports: readonly number[]): PortRange[] {
  const ranges: PortRange[] = []
  let from = 0
  for (const port of [...new Set(ports)].sort((a, b) => a - b)) {
    if (port > from) ranges.push({ from, to: port - 1 })
    from = port + 1
  }
  if (from <= PORT_MAX) ranges.push({ from, to: PORT_MAX })
  return ranges
}

type IcmpByFamily = ResolvedRule["icmp"]

export function readIcmp(
  text: string,
  family: IpVersion | null
): { types: IcmpByFamily; error?: undefined } | Problem {
  const items = text
    .trim()
    .toLowerCase()
    .split(/\s*,\s*/)
    .filter(Boolean)
  if (items.length === 0 || (items.length === 1 && /^(any|\*|all)$/.test(items[0]))) {
    return { types: { 4: [], 6: [] } }
  }
  const four: IcmpType[] = []
  const six: IcmpType[] = []
  for (const item of items) {
    const numeric = /^(\d{1,3})(?:\s*[/:\s]\s*(\d{1,3}))?$/.exec(item)
    if (numeric) {
      const type = Number(numeric[1])
      const code = numeric[2] === undefined ? null : Number(numeric[2])
      if (type > 255 || (code ?? 0) > 255) {
        return { error: "ICMP types and codes run from 0 to 255." }
      }
      // a bare number only means the same thing in one family
      ;(family === 6 ? six : four).push({ type, code })
      continue
    }
    const names = Object.hasOwn(ICMP_MESSAGES, item) ? ICMP_MESSAGES[item] : null
    if (!names) {
      return {
        error: `"${item}" is not an ICMP message. Try echo, echo-reply, 3/4 or leave blank.`,
      }
    }
    if (family !== null && !names[family]) {
      return { error: `${item} does not exist in ICMP for IPv${family}.` }
    }
    if (names[4]) four.push({ type: names[4][0], code: names[4][1] ?? null })
    if (names[6]) six.push({ type: names[6][0], code: names[6][1] ?? null })
  }
  return { types: { 4: four.length > 0 ? four : null, 6: six.length > 0 ? six : null } }
}

export interface CheckedRule {
  rule: AclRule
  number: number
  issues: FieldIssue[]
  notes: string[]
  resolved: ResolvedRule | null
}

// rules are replaced, never changed in place, so an untouched row keeps its answer
const checks = new WeakMap<AclRule, CheckedRule>()

export function checkRule(rule: AclRule, number: number): CheckedRule {
  const known = checks.get(rule)
  if (known?.number === number) return known
  const checked = check(rule, number)
  checks.set(rule, checked)
  return checked
}

function check(rule: AclRule, number: number): CheckedRule {
  const issues: FieldIssue[] = []
  const notes: string[] = []
  const report = (field: FieldIssue["field"], problem: Problem) =>
    issues.push({ field, message: problem.error, fix: problem.fix })

  const id = protocolId(rule.protocol)
  if (!id) report("protocol", { error: `"${rule.protocol}" is not an IP protocol.` })
  // iptables reads 0 as all, and pf refuses it
  if (id === "0") {
    report("protocol", {
      error:
        "0 means every protocol on some systems, and others refuse it. Choose any (ip) for all.",
      fix: "ip",
    })
  }
  const protocols = id ? protocolNumbers(id) : []
  const ported = protocols.length > 0 && protocols.every((p) => p === TCP || p === UDP)
  const icmp = protocols[0] === ICMP

  const source = readEndpoints(rule.source)
  const destination = readEndpoints(rule.destination)
  if (source.error !== undefined) report("source", source)
  if (destination.error !== undefined) report("destination", destination)

  let family: IpVersion | null = null
  if (source.error === undefined && destination.error === undefined) {
    if (source.version && destination.version && source.version !== destination.version) {
      report("destination", {
        error: `The source is IPv${source.version} and this is IPv${destination.version}. One rule covers one family.`,
      })
    }
    family = source.version ?? destination.version
    notes.push(...source.notes, ...destination.notes)
  }

  let sourcePorts: PortRange[] = []
  let ports: PortRange[] = []
  let types: IcmpByFamily = { 4: [], 6: [] }
  const needsPorts = { error: "Ports need tcp or udp." }
  if (rule.sourcePort.trim()) {
    const read = ported ? readPorts(rule.sourcePort) : needsPorts
    if (read.error !== undefined) report("sourcePort", read)
    else sourcePorts = read.ranges
  }
  if (rule.port.trim() && id) {
    if (icmp) {
      const read = readIcmp(rule.port, family)
      if (read.error !== undefined) report("port", read)
      else types = read.types
    } else {
      const read = ported ? readPorts(rule.port) : needsPorts
      if (read.error !== undefined) report("port", read)
      else ports = read.ranges
    }
  }
  if (rule.established && id !== "tcp") {
    report("protocol", { error: "Established only exists for tcp." })
  }

  if (issues.length > 0 || source.error !== undefined || destination.error !== undefined) {
    return { rule, number, issues, notes: [], resolved: null }
  }
  return {
    rule,
    number,
    issues,
    notes,
    resolved: {
      number,
      action: rule.action,
      protocols,
      family,
      sources: source.endpoints,
      destinations: destination.endpoints,
      sourcePorts,
      ports,
      icmp: types,
      established: rule.established,
      log: rule.log,
      comment: rule.comment.trim(),
    },
  }
}

export const checkRules = (rules: readonly AclRule[]): CheckedRule[] =>
  rules.map((rule, index) => checkRule(rule, index + 1))

export const formatRange = ({ from, to }: PortRange, dash = "-"): string =>
  from === to ? String(from) : `${from}${dash}${to}`

// 24 and 26 upwards is every port but 25
export function exceptPort(ranges: readonly PortRange[]): number | null {
  const [low, high] = ranges
  return ranges.length === 2 && low.from === 0 && high.to === PORT_MAX && high.from - low.to === 2
    ? low.to + 1
    : null
}

export function formatPorts(ranges: readonly PortRange[]): string {
  if (ranges.length === 0) return "any"
  const except = exceptPort(ranges)
  if (except !== null) return `any but ${except}`
  return ranges.map((range) => formatRange(range)).join(", ")
}

export const formatIcmp = ({ type, code }: IcmpType, separator = "/"): string =>
  code === null ? String(type) : `${type}${separator}${code}`

export function formatEndpoint(endpoint: Endpoint): string {
  if (endpoint.kind === "any") return "any"
  if (endpoint.kind === "wildcard") {
    return `${intToIpv4(endpoint.address)} ${intToIpv4(endpoint.wildcard)}`
  }
  const { block } = endpoint
  return block.prefix === widthOf(block.version)
    ? bigIntToAddress(block.base, block.version)
    : formatBlock(block)
}

export const formatEndpoints = (endpoints: readonly Endpoint[]): string =>
  endpoints.map(formatEndpoint).join(", ")
