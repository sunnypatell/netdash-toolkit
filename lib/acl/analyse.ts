import type { Finding } from "@/lib/findings"
import {
  addressToBigInt,
  contains,
  mergeRanges,
  overlaps,
  rangeOf,
  type AddressRange,
  type IpVersion,
} from "@/lib/net/cidr"
import {
  ICMP,
  ICMP_MESSAGES,
  SERVICE_PORTS,
  TCP,
  UDP,
  protocolFamily,
  protocolId,
  protocolName,
  protocolNumbers,
  type Endpoint,
  type IcmpType,
  type PortRange,
  type ResolvedRule,
  type Rest,
} from "./model"
import { formatEndpoints, formatIcmp, formatPorts } from "./resolve"

function describeProtocol(rule: ResolvedRule): string {
  return rule.protocols.length === 0 ? "ip" : rule.protocols.map(protocolName).join("+")
}

export function describeRule(rule: ResolvedRule): string {
  const ported = rule.protocols.some((protocol) => protocol === TCP || protocol === UDP)
  const icmp = rule.icmp[rule.family ?? 4] ?? rule.icmp[6] ?? []
  // an address names the family by itself
  const oneFamily = rule.family !== null && isAny(rule.sources) && isAny(rule.destinations)
  const ends = (endpoints: readonly Endpoint[]) =>
    oneFamily ? `any${rule.family}` : formatEndpoints(endpoints)
  return [
    rule.action,
    describeProtocol(rule),
    ends(rule.sources),
    rule.sourcePorts.length > 0 && `port ${formatPorts(rule.sourcePorts)}`,
    "to",
    ends(rule.destinations),
    ported && rule.ports.length > 0 && `port ${formatPorts(rule.ports)}`,
    icmp.length > 0 && `type ${icmp.map((type) => formatIcmp(type)).join(", ")}`,
    rule.established && "established",
  ]
    .filter(Boolean)
    .join(" ")
}

export const isAny = (endpoints: readonly Endpoint[]) =>
  endpoints.some((endpoint) => endpoint.kind === "any")

interface Mask {
  address: number
  wildcard: number
}

// a prefix is a wildcard with no gaps, so ipv4 compares as address and don't-care bits
function asMask(endpoint: Endpoint): Mask | null {
  if (endpoint.kind === "wildcard") return endpoint
  if (endpoint.kind === "block" && endpoint.block.version === 4) {
    const range = rangeOf(endpoint.block)
    return { address: Number(range.start), wildcard: Number(range.end - range.start) }
  }
  return null
}

interface Reach {
  any: boolean
  // one entry per block, and the same blocks with neighbours joined
  ranges: AddressRange[]
  merged: AddressRange[]
  gapped: Mask[]
  masks: Mask[]
}

// every rule is compared with every other, so what a list spans is worked out once
const reaches = new WeakMap<readonly Endpoint[], Reach>()

function reachOf(endpoints: readonly Endpoint[]): Reach {
  const known = reaches.get(endpoints)
  if (known) return known
  const ranges = endpoints.flatMap((endpoint) =>
    endpoint.kind === "block" ? [rangeOf(endpoint.block)] : []
  )
  const reach = {
    any: isAny(endpoints),
    ranges,
    merged: mergeRanges(ranges),
    gapped: endpoints.flatMap((endpoint) => (endpoint.kind === "wildcard" ? [endpoint] : [])),
    masks: endpoints.flatMap((endpoint) => asMask(endpoint) ?? []),
  }
  reaches.set(endpoints, reach)
  return reach
}

const holds = (outer: Mask, inner: Mask) =>
  (inner.wildcard & ~outer.wildcard) === 0 &&
  ((outer.address ^ inner.address) & ~outer.wildcard) === 0

function coversEndpoints(outer: readonly Endpoint[], inner: readonly Endpoint[]): boolean {
  const a = reachOf(outer)
  if (a.any) return true
  const b = reachOf(inner)
  if (b.any) return false
  return (
    b.gapped.every((mask) => a.masks.some((other) => holds(other, mask))) &&
    b.ranges.every(
      (range) =>
        a.merged.some((other) => contains(other, range)) ||
        (a.gapped.length > 0 &&
          range.version === 4 &&
          a.gapped.some((other) =>
            holds(other, {
              address: Number(range.start),
              wildcard: Number(range.end - range.start),
            })
          ))
    )
  )
}

const meet = (x: Mask, y: Mask) => ((x.address ^ y.address) & ~(x.wildcard | y.wildcard)) === 0

function touchEndpoints(one: readonly Endpoint[], two: readonly Endpoint[]): boolean {
  const a = reachOf(one)
  const b = reachOf(two)
  return (
    a.any ||
    b.any ||
    a.ranges.some((range) => b.ranges.some((other) => overlaps(range, other))) ||
    a.gapped.some((mask) => b.masks.some((other) => meet(mask, other))) ||
    b.gapped.some((mask) => a.masks.some((other) => meet(mask, other)))
  )
}

const inRange = (range: PortRange, inner: PortRange) =>
  range.from <= inner.from && inner.to <= range.to

const coversPorts = (outer: readonly PortRange[], inner: readonly PortRange[]) =>
  outer.length === 0 ||
  (inner.length > 0 && inner.every((port) => outer.some((range) => inRange(range, port))))

const touchPorts = (a: readonly PortRange[], b: readonly PortRange[]) =>
  a.length === 0 ||
  b.length === 0 ||
  a.some((one) => b.some((two) => one.from <= two.to && two.from <= one.to))

const sameIcmp = (outer: IcmpType, inner: IcmpType) =>
  outer.type === inner.type && (outer.code === null || outer.code === inner.code)

const coversIcmp = (outer: readonly IcmpType[] | null, inner: readonly IcmpType[] | null) =>
  inner === null ||
  (outer !== null &&
    (outer.length === 0 ||
      (inner.length > 0 && inner.every((type) => outer.some((other) => sameIcmp(other, type))))))

// true when every packet the later rule matches is already matched by the earlier one
export function covers(outer: ResolvedRule, inner: ResolvedRule): boolean {
  if (outer.family !== null && outer.family !== inner.family) return false
  if (
    outer.protocols.length > 0 &&
    (inner.protocols.length === 0 ||
      !inner.protocols.every((protocol) => outer.protocols.includes(protocol)))
  ) {
    return false
  }
  const families: IpVersion[] = inner.family ? [inner.family] : [4, 6]
  return (
    (!outer.established || inner.established) &&
    coversPorts(outer.ports, inner.ports) &&
    coversPorts(outer.sourcePorts, inner.sourcePorts) &&
    coversEndpoints(outer.sources, inner.sources) &&
    coversEndpoints(outer.destinations, inner.destinations) &&
    (outer.protocols[0] !== ICMP ||
      families.every((family) => coversIcmp(outer.icmp[family], inner.icmp[family])))
  )
}

// true when at least one packet could match both
export function touches(a: ResolvedRule, b: ResolvedRule): boolean {
  if (a.family !== null && b.family !== null && a.family !== b.family) return false
  if (
    a.protocols.length > 0 &&
    b.protocols.length > 0 &&
    !a.protocols.some((protocol) => b.protocols.includes(protocol))
  ) {
    return false
  }
  if (!touchPorts(a.ports, b.ports) || !touchPorts(a.sourcePorts, b.sourcePorts)) return false
  if (!touchEndpoints(a.sources, b.sources) || !touchEndpoints(a.destinations, b.destinations)) {
    return false
  }
  if (a.protocols[0] !== ICMP || b.protocols[0] !== ICMP) return true
  return ([4, 6] as const).some((family) => {
    if ((a.family ?? family) !== family || (b.family ?? family) !== family) return false
    const one = a.icmp[family]
    const two = b.icmp[family]
    if (!one || !two) return false
    return (
      one.length === 0 ||
      two.length === 0 ||
      one.some((x) => two.some((y) => sameIcmp(x, y) || sameIcmp(y, x)))
    )
  })
}

const ADMIN_PORTS: ReadonlyArray<[port: number, name: string]> = [
  [22, "SSH"],
  [23, "Telnet"],
  [135, "Windows RPC"],
  [139, "NetBIOS"],
  [445, "SMB"],
  [1433, "SQL Server"],
  [3306, "MySQL"],
  [3389, "Remote Desktop"],
  [5432, "PostgreSQL"],
  [5900, "VNC"],
  [5985, "WinRM"],
  [6379, "Redis"],
  [9200, "Elasticsearch"],
  [27017, "MongoDB"],
]

const listed = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`

export const deniesAll = (rule: ResolvedRule) =>
  rule.action === "deny" &&
  rule.protocols.length === 0 &&
  !rule.established &&
  isAny(rule.sources) &&
  isAny(rule.destinations)

interface ReviewOptions {
  // some rules are still being written, so nothing can be said about all of them
  partial?: boolean
  allowOnly?: boolean
  allowsOthers?: boolean
  // the traffic starts on the machine itself, so a permit opens nothing to others
  outgoing?: boolean
  // the rules the config holds, in its order, and the numbers of those it leaves out
  config?: { rules: readonly ResolvedRule[]; leftOut: ReadonlySet<number> }
  // the one family the config is for, and what the platform does with the other
  only?: { family: IpVersion; other: "passes" | "denied" }
}

export function reviewRules(
  list: readonly ResolvedRule[],
  rest: Rest,
  {
    partial = false,
    allowOnly = false,
    allowsOthers = false,
    outgoing = false,
    config,
    only,
  }: ReviewOptions = {}
): Finding[] {
  const findings: Finding[] = []
  // in a config for one family, any is all of that family
  const inFamily = (from: readonly ResolvedRule[]) =>
    only ? from.map((rule) => ({ ...rule, family: rule.family ?? only.family })) : from
  const rules = inFamily(list)
  const held = config ? inFamily(config.rules) : rules
  const isOut = ({ number }: ResolvedRule) => config?.leftOut.has(number) === true
  rules.forEach((rule, index) => {
    const at = held.findIndex(({ number }) => number === rule.number)
    // the default still does what a deny with no line asks, so no rule left out hides that one
    const above =
      at >= 0
        ? held.slice(0, at)
        : rules
            .slice(0, index)
            .filter((other) => rule.action === "permit" || isOut(rule) || !isOut(other))
    const earlier = above.find((other) => covers(other, rule))
    if (earlier) {
      const twin = covers(rule, earlier)
      if (earlier.action === rule.action) {
        findings.push({
          id: `repeat-${rule.number}`,
          severity: "improve",
          title: twin
            ? `Rule ${rule.number} repeats rule ${earlier.number}.`
            : `Rule ${rule.number} is never reached, because rule ${earlier.number} already ${verb(earlier)} all of it.`,
          why: "Delete it and nothing changes.",
        })
      } else {
        findings.push({
          id: `shadow-${rule.number}`,
          severity: "broken",
          title: `Rule ${rule.number} never matches: rule ${earlier.number} ${verb(earlier)} all of it first.`,
          evidence: [earlier, rule]
            .map(({ number }) => describeRule(list.find((other) => other.number === number)!))
            .join("  >  "),
          why: `An ACL stops at the first match. Move rule ${rule.number} above rule ${earlier.number}, or delete one of them.`,
        })
      }
      return
    }
    // a rule the config does not hold opens nothing
    if (at < 0 || rule.action !== "permit" || !isAny(rule.sources) || rule.established) return
    const tcp = rule.protocols.length === 0 ? rule : { ...rule, protocols: [TCP] }
    const denies = above.filter((other) => other.action === "deny" && touches(other, tcp))
    const families: IpVersion[] = rule.family ? [rule.family] : [4, 6]
    const shut = (part: ResolvedRule) =>
      families.every((family) => denies.some((deny) => covers(deny, { ...part, family })))
    const except = (part: ResolvedRule) =>
      denies.some((deny) => touches(deny, part)) ? ", except what a rule above it denies" : ""
    if (shut(tcp)) return
    // an address names the family by itself, and what passes a list by is open as well
    const named = only?.other === "passes" ? list[index].family : rule.family
    const family = named && isAny(rule.destinations) ? `IPv${named} ` : ""
    if (rule.protocols.length === 0 && isAny(rule.destinations)) {
      findings.push({
        id: `open-${rule.number}`,
        severity: "risk",
        title: `Rule ${rule.number} permits ${family ? `all ${family}traffic` : "everything"} from anywhere to anywhere${except(rule)}.`,
        why: `Nothing below it can block ${family ? "an" : "a"} ${family}packet.`,
      })
      return
    }
    const reachable = rule.protocols.length === 0 || rule.protocols.includes(TCP)
    if (!reachable || outgoing) return
    const where = isAny(rule.destinations)
      ? `any ${family}address`
      : formatEndpoints(rule.destinations)
    if (rule.ports.length === 0) {
      findings.push({
        id: `ports-${rule.number}`,
        severity: "risk",
        title: `Rule ${rule.number} opens every ${rule.protocols.length === 0 ? "protocol and port" : "TCP port"} on ${where} to any ${family}source${except(tcp)}.`,
      })
      return
    }
    const onPorts = (ports: readonly number[]): ResolvedRule => ({
      ...tcp,
      ports: ports.map((port) => ({ from: port, to: port })),
    })
    const open = ADMIN_PORTS.filter(([port]) => hasPort(rule.ports, port) && !shut(onPorts([port])))
    if (open.length > 0) {
      findings.push({
        id: `admin-${rule.number}`,
        severity: "risk",
        title: `Rule ${rule.number} opens ${listed(open.slice(0, 4).map(([port, name]) => `${name} (${port})`))}${open.length > 4 ? ` and ${open.length - 4} more` : ""} to any ${family}source${except(onPorts(open.map(([port]) => port)))}.`,
        why: "Name the networks that need it.",
      })
    }
  })
  if (partial || rules.length === 0) return findings
  if (rest === "permit" && rules.every((rule) => rule.action === "permit")) {
    const nothing = only?.other === "denied" ? `No IPv${only.family} traffic` : "Nothing"
    findings.push({
      id: "no-deny",
      severity: "risk",
      title: `${nothing} is blocked: every rule permits, and so does the last line.`,
    })
  }
  // someone who wrote deny any any means it
  if (
    rest !== "permit" &&
    !allowsOthers &&
    rules.every((rule) => rule.action === "deny") &&
    !rules.some(deniesAll)
  ) {
    const nothing = only?.other === "passes" ? `no IPv${only.family} traffic` : "nothing"
    findings.push({
      id: "no-permit",
      severity: "risk",
      title: `This list allows ${nothing}: every rule denies, and so does the last line.`,
      why: allowOnly
        ? "A security group can only allow, so it cannot block just what you listed. Use a network ACL for that."
        : "To block only what you listed, permit everything else. That opens all the rest. If nothing should get through, leave it as it is.",
    })
  }
  return findings
}

const verb = (rule: ResolvedRule) => (rule.action === "permit" ? "permits" : "denies")

export interface Packet {
  protocol: number
  version: IpVersion
  source: string
  sourcePort: number | null
  destination: string
  port: number | null
  icmp: IcmpType | null
  established: boolean
}

const PACKET_HELP = "Write it like tcp 10.1.2.3 192.0.2.10 443."

const SPACED_MESSAGE = new RegExp(
  `\\b(?:${Object.keys(ICMP_MESSAGES)
    .filter((name) => name.includes("-"))
    .map((name) => name.replaceAll("-", "[\\s-]+"))
    .join("|")})\\b`,
  "g"
)

// echo reply and port unreachable are one name each, however they are spaced
const joinMessages = (text: string): string =>
  text
    .replace(/\bping(?=\s+reply\b)/g, "echo")
    .replace(SPACED_MESSAGE, (name) => name.replace(/\s+/g, "-"))

export function parsePacket(
  text: string
): { ok: true; packet: Packet } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error })
  const plain = text.toLowerCase().replace(/(?:->|=>|\u2192|>|,)/g, " ")
  const isIcmp = plain.split(/\s+/).some((token) => protocolId(token) === "icmp")
  const tokens = (isIcmp ? joinMessages(plain) : plain)
    .split(/\s+/)
    .filter((token) => token && !/^(from|to|port|src|dst|proto|via|type|code)$/.test(token))
  let protocol: number | null = null
  const addresses: Array<{ text: string; version: IpVersion; port: number | null }> = []
  let icmpText: string | null = null
  let named = ""
  let established = false

  const setPort = (value: number) => {
    const last = addresses.at(-1)
    if (last && last.port === null) last.port = value
    else if (last) return false
    return true
  }

  let early: number | null = null
  for (const token of tokens) {
    if (/^(established|reply|ack)$/.test(token)) {
      established = true
      continue
    }
    const pair = /^(tcp|udp)\/(\d+)$|^(\d+)\/(tcp|udp)$/.exec(token)
    if (pair) {
      protocol = (pair[1] ?? pair[4]) === "tcp" ? TCP : UDP
      const value = Number(pair[2] ?? pair[3])
      if (addresses.length === 2) setPort(value)
      else early = value
      continue
    }
    const address = readAddress(token)
    if (address) {
      if (addresses.length === 2) return fail(`One packet has two addresses. ${PACKET_HELP}`)
      addresses.push(address)
      continue
    }
    if (
      protocol === ICMP &&
      (/^\d+([/:]\d+)?$/.test(token) || Object.hasOwn(ICMP_MESSAGES, token))
    ) {
      // 3 4 is a type and its code, as in a rule
      if (icmpText !== null && (/[/:]/.test(icmpText) || !/^\d+$/.test(token))) {
        return fail(`"${token}" does not fit. An ICMP message is a type and a code, such as 3 4.`)
      }
      icmpText = icmpText === null ? token : `${icmpText}/${token}`
      continue
    }
    const number = /^\d+$/.test(token) ? Number(token) : null
    if (number !== null && addresses.length > 0) {
      if (number > 65535) return fail(`${token} is above 65535, the highest port.`)
      if (!setPort(number)) return fail(`"${token}" does not fit. ${PACKET_HELP}`)
      continue
    }
    const id = protocolId(token)
    if (id && id !== "ip" && id !== "tcp+udp" && protocol === null) {
      protocol = protocolNumbers(id)[0]
      named = token
      continue
    }
    if (Object.hasOwn(SERVICE_PORTS, token) && addresses.length > 0) {
      setPort(SERVICE_PORTS[token])
      continue
    }
    return fail(`"${token}" was not understood. ${PACKET_HELP}`)
  }

  const [source, destination] = addresses
  if (!source || !destination) return fail(`Give a source and a destination. ${PACKET_HELP}`)
  if (source.version !== destination.version) {
    return fail("The two addresses are from different families.")
  }
  const family = protocolFamily(named)
  if (family && family !== source.version) {
    return fail(`"${named}" is for IPv${family} only, and the addresses are IPv${source.version}.`)
  }
  if (early !== null) destination.port ??= early
  if (protocol === null && destination.port !== null) protocol = TCP
  if (protocol === null) return fail("Say which protocol: tcp, udp, icmp or another by name.")
  if ((protocol === TCP || protocol === UDP) && destination.port === null) {
    return fail("Add the destination port, such as 443.")
  }

  let icmp: IcmpType | null = null
  if (protocol === ICMP) {
    // a reply with no message named is the answer to a ping
    const [message, second] = (icmpText ?? (established ? "echo-reply" : "echo")).split(/[/:]/)
    const named = ICMP_MESSAGES[message]?.[source.version]
    const type = named ? named[0] : Number(message)
    const code = Number(second ?? named?.[1] ?? 0)
    if (!Number.isInteger(type)) return fail(`${message} is not a message for this family.`)
    if (type > 255 || code > 255) return fail("ICMP types and codes run from 0 to 255.")
    if (second !== undefined && named?.[1] !== undefined) {
      return fail(`${message} already says the code, so leave out ${second}.`)
    }
    icmp = { type, code }
    // an echo reply is only ever the answer to a ping, however it is written
    if (type === ICMP_MESSAGES["echo-reply"][source.version]?.[0]) established = true
  }
  return {
    ok: true,
    packet: {
      protocol,
      version: source.version,
      source: source.text,
      sourcePort: source.port,
      destination: destination.text,
      port: destination.port,
      icmp,
      established,
    },
  }
}

function readAddress(token: string) {
  const bracketed = /^\[([0-9a-f:.]+)\](?::(\d+))?$/.exec(token)
  const suffixed = bracketed ?? /^(\d+(?:\.\d+){3}):(\d+)$/.exec(token)
  const text = suffixed ? suffixed[1] : token
  const parsed = addressToBigInt(text)
  if (!parsed) return null
  const port = suffixed?.[2] === undefined ? null : Number(suffixed[2])
  return { text, version: parsed.version, port: port !== null && port <= 65535 ? port : null }
}

export interface TraceStep {
  number: number
  matched: boolean
  reason: string
}

export interface PacketVerdict {
  // null when the platform cannot filter such a packet
  action: "permit" | "deny" | null
  // null when the last line decided, or the platform did
  rule: ResolvedRule | null
  // why the platform decides without reading the list
  because?: string
  // what the config does otherwise than the list
  asides?: readonly string[]
  trace: TraceStep[]
  // a rule asked about the source port and the packet did not say
  assumedSourcePort: boolean
}

// where client ports start on current systems
const CLIENT_PORT = 49152

function inEndpoints(endpoints: readonly Endpoint[], address: string): boolean {
  const { value, version } = addressToBigInt(address)!
  return endpoints.some((endpoint) => {
    if (endpoint.kind === "any") return true
    if (endpoint.kind === "wildcard") {
      return version === 4 && ((Number(value) ^ endpoint.address) & ~endpoint.wildcard) === 0
    }
    return contains(rangeOf(endpoint.block), { version, start: value, end: value })
  })
}

export const hasPort = (ranges: readonly PortRange[], port: number) =>
  ranges.length === 0 || ranges.some((range) => range.from <= port && port <= range.to)

export function testPacket(
  rules: readonly ResolvedRule[],
  packet: Packet,
  rest: Rest
): PacketVerdict {
  const trace: TraceStep[] = []
  let assumedSourcePort = false
  const missed = (rule: ResolvedRule): string | null => {
    if (rule.protocols.length > 0 && !rule.protocols.includes(packet.protocol)) {
      return `It is for ${describeProtocol(rule)}, and the packet is ${protocolName(packet.protocol)}.`
    }
    if (rule.family !== null && rule.family !== packet.version) {
      return `It is for IPv${rule.family}.`
    }
    if (!inEndpoints(rule.sources, packet.source)) {
      return `${packet.source} is not in ${formatEndpoints(rule.sources)}.`
    }
    if (!inEndpoints(rule.destinations, packet.destination)) {
      return `${packet.destination} is not in ${formatEndpoints(rule.destinations)}.`
    }
    if (rule.sourcePorts.length > 0) {
      if (packet.sourcePort === null) assumedSourcePort = true
      const port = packet.sourcePort ?? CLIENT_PORT
      if (!hasPort(rule.sourcePorts, port)) {
        return `Source port ${port} is not ${formatPorts(rule.sourcePorts)}.`
      }
    }
    if (packet.port !== null && !hasPort(rule.ports, packet.port)) {
      return `Port ${packet.port} is not ${formatPorts(rule.ports)}.`
    }
    if (packet.icmp && rule.protocols.length > 0) {
      const types = rule.icmp[packet.version]
      const { icmp } = packet
      if (types === null || (types.length > 0 && !types.some((type) => sameIcmp(type, icmp)))) {
        return `Message ${formatIcmp(icmp)} is not ${types ? types.map((t) => formatIcmp(t)).join(", ") : "in this rule"}.`
      }
    }
    if (rule.established && !packet.established) {
      return "It is for open connections only, and this packet starts a new one."
    }
    return null
  }

  for (const rule of rules) {
    const reason = missed(rule)
    trace.push({ number: rule.number, matched: reason === null, reason: reason ?? "Match." })
    if (reason === null) return { action: rule.action, rule, trace, assumedSourcePort }
  }
  return { action: rest === "permit" ? "permit" : "deny", rule: null, trace, assumedSourcePort }
}
