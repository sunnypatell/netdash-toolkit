import { formatBlock, type IpVersion } from "@/lib/net/cidr"
import { intToIpv4, prefixToNetmask } from "@/lib/network-utils"
import { ICMP, TCP, UDP, type AclSpec, type Endpoint, type ResolvedRule } from "../model"
import { EXTENDED_NUMBERS, STANDARD_NUMBERS, isExtendedNumber, isStandardNumber } from "../parse"
import {
  DISCOVERY,
  ciscoIcmp,
  ciscoPorts,
  discoveryNote,
  dropsDiscovery,
  familiesOf,
  familyNote,
  firstAddress,
  hasPorts,
  isAnyProtocol,
  isHost,
  isIcmp,
  join,
  lettersFirst,
  lines,
  oneLine,
  plainName,
  rulesFor,
  splitStateful,
  stateful,
  type AclPlatform,
  type PlatformOutput,
  type RuleProblem,
} from "./shared"

const REMARK_MAX = 100

// ios, nx-os, eos and asa share a grammar and differ in how an address and a protocol are spelled
interface Dialect {
  address: (endpoint: Endpoint, rule: ResolvedRule, family: IpVersion) => string
  protocol: (protocol: number, family: IpVersion) => string
}

const wildcardOf = (prefix: number) =>
  prefixToNetmask(prefix)
    .split(".")
    .map((octet) => 255 - Number(octet))
    .join(".")

function gapped(endpoint: Extract<Endpoint, { kind: "wildcard" }>): string {
  return `${intToIpv4(endpoint.address)} ${intToIpv4(endpoint.wildcard)}`
}

type Names = Readonly<Record<number, string>>

const names =
  (four: Names, six: Names) =>
  (protocol: number, family: IpVersion): string =>
    (family === 4 ? four : six)[protocol] ?? String(protocol)

const COMMON = { 1: "icmp", 2: "igmp", 6: "tcp", 17: "udp", 89: "ospf", 103: "pim" }
// an ipv6 list knows fewer words, and takes a number for every other protocol
const CISCO_V6 = { 1: "icmp", 6: "tcp", 17: "udp", 50: "esp", 51: "ahp" }

const IOS: Dialect = {
  protocol: names(
    { ...COMMON, 4: "ipinip", 47: "gre", 50: "esp", 51: "ahp", 88: "eigrp" },
    CISCO_V6
  ),
  address: (endpoint) => {
    if (endpoint.kind === "any") return "any"
    if (endpoint.kind === "wildcard") return gapped(endpoint)
    if (isHost(endpoint)) return `host ${firstAddress(endpoint)}`
    return endpoint.block.version === 4
      ? `${firstAddress(endpoint)} ${wildcardOf(endpoint.block.prefix)}`
      : formatBlock(endpoint.block)
  },
}

const NXOS: Dialect = {
  protocol: names({ ...COMMON, 47: "gre", 50: "esp", 51: "ahp", 88: "eigrp" }, CISCO_V6),
  address: (endpoint) =>
    endpoint.kind === "any"
      ? "any"
      : endpoint.kind === "wildcard"
        ? gapped(endpoint)
        : formatBlock(endpoint.block),
}

const EOS: Dialect = {
  protocol: names({ ...COMMON, 112: "vrrp" }, { 1: "icmpv6", 6: "tcp", 17: "udp", 89: "ospf" }),
  address: (endpoint) => {
    if (endpoint.kind === "any") return "any"
    if (endpoint.kind === "wildcard") return gapped(endpoint)
    return isHost(endpoint) ? `host ${firstAddress(endpoint)}` : formatBlock(endpoint.block)
  },
}

const ASA_NAMES = { ...COMMON, 4: "ipinip", 47: "gre", 50: "esp", 51: "ah", 88: "eigrp" }

const ASA: Dialect = {
  protocol: names(ASA_NAMES, { ...ASA_NAMES, 1: "icmp6" }),
  address: (endpoint, rule) => {
    // a bare any covers ipv6 too since 9.0
    if (endpoint.kind === "any") return rule.family === null ? "any" : `any${rule.family}`
    if (endpoint.kind === "wildcard") return gapped(endpoint)
    if (isHost(endpoint)) return `host ${firstAddress(endpoint)}`
    return endpoint.block.version === 4
      ? `${firstAddress(endpoint)} ${prefixToNetmask(endpoint.block.prefix)}`
      : formatBlock(endpoint.block)
  },
}

function bodies(rule: ResolvedRule, family: IpVersion, dialect: Dialect, ip: string): string[] {
  const protocols = isAnyProtocol(rule)
    ? [ip]
    : rule.protocols.map((protocol) => dialect.protocol(protocol, family))
  const sourcePorts = hasPorts(rule) ? ciscoPorts(rule.sourcePorts) : [""]
  const tails = isIcmp(rule)
    ? ciscoIcmp(rule.icmp[family])
    : hasPorts(rule)
      ? ciscoPorts(rule.ports)
      : [""]
  return protocols.flatMap((protocol) =>
    rule.sources.flatMap((source) =>
      rule.destinations.flatMap((destination) =>
        sourcePorts.flatMap((sourcePort) =>
          tails.map((tail) =>
            join(
              rule.action,
              protocol,
              dialect.address(source, rule, family),
              sourcePort,
              dialect.address(destination, rule, family),
              tail,
              rule.established && "established",
              rule.log && "log"
            )
          )
        )
      )
    )
  )
}

const rest = (spec: AclSpec, ip: string) =>
  join(spec.rest === "permit" ? "permit" : "deny", ip, "any any", spec.rest === "deny-log" && "log")

const describeNumbers = (ranges: readonly [number, number][]) =>
  ranges.map(([low, high]) => `${low}-${high}`).join(" or ")

// 64 less the suffix an ipv6 list may get
const named = lettersFirst(61)

const iosName: AclPlatform["nameError"] = (name, kind) => {
  if (!/^\d+$/.test(name)) return named(name)
  const own = kind === "standard" ? isStandardNumber(name) : isExtendedNumber(name)
  if (own) return null
  const other = kind === "standard" ? isExtendedNumber(name) : isStandardNumber(name)
  if (other) {
    return `${name} is ${kind === "standard" ? "an extended" : "a standard"} ACL number. Change the type, or use ${describeNumbers(kind === "standard" ? STANDARD_NUMBERS : EXTENDED_NUMBERS)}.`
  }
  return `A numbered ${kind} ACL is ${describeNumbers(kind === "standard" ? STANDARD_NUMBERS : EXTENDED_NUMBERS)}.`
}

// one name cannot hold a list for each family, and an ipv6 list cannot be a number
const v6Name = (name: string) => (/^\d/.test(name) ? `ACL-${name}-V6` : `${name}-V6`)

const nameFor = (spec: AclSpec, family: IpVersion) =>
  family === 6 && (/^\d/.test(spec.name) || familiesOf(spec).length > 1)
    ? v6Name(spec.name)
    : spec.name

function standardProblems(spec: AclSpec): RuleProblem[] {
  return spec.rules.flatMap((rule) => {
    if (rule.family === 6) {
      return [{ number: rule.number, message: "A standard ACL is IPv4 only. Use an extended one." }]
    }
    const sourceOnly =
      isAnyProtocol(rule) && rule.destinations.every((endpoint) => endpoint.kind === "any")
    return sourceOnly
      ? []
      : [
          {
            number: rule.number,
            message:
              "A standard ACL matches the source address only. Use an extended one, or set the protocol to any, the destination to any and clear the ports.",
          },
        ]
  })
}

function buildIos(spec: AclSpec): PlatformOutput {
  const standard = spec.kind === "standard"
  const problems = standard ? standardProblems(spec) : []
  const numbered = /^\d+$/.test(spec.name)
  const iface = spec.iface || "GigabitEthernet0/1"
  const out: string[] = []
  const apply = [`interface ${iface}`]
  const drops = dropsDiscovery(spec)

  for (const family of familiesOf(spec)) {
    const rules = rulesFor(spec, family).filter(
      (rule) => !problems.some((problem) => problem.number === rule.number)
    )
    if (family === 6) {
      const name = nameFor(spec, 6)
      const discovery = [" permit icmp any any nd-na", " permit icmp any any nd-ns"]
      out.push(`ipv6 access-list ${name}`)
      for (const rule of rules) {
        if (rule === drops) out.push(...discovery)
        if (rule.comment) out.push(` remark ${oneLine(rule.comment, REMARK_MAX)}`)
        out.push(...bodies(rule, 6, IOS, "ipv6").map((body) => ` ${body}`))
      }
      // an explicit deny also stops the neighbour discovery ios permits by itself
      if (!drops && spec.rest !== "permit") out.push(...discovery)
      out.push(` ${rest(spec, "ipv6")}`, "exit")
      apply.push(` ipv6 traffic-filter ${name} ${spec.direction}`)
      continue
    }

    const body = (rule: ResolvedRule) =>
      standard
        ? rule.sources.map((source) =>
            join(rule.action, IOS.address(source, rule, 4), rule.log && "log")
          )
        : bodies(rule, 4, IOS, "ip")
    const last = standard
      ? join(spec.rest === "permit" ? "permit" : "deny", "any", spec.rest === "deny-log" && "log")
      : rest(spec, "ip")
    if (numbered) {
      const prefix = `access-list ${spec.name}`
      for (const rule of rules) {
        if (rule.comment) out.push(`${prefix} remark ${oneLine(rule.comment, REMARK_MAX)}`)
        out.push(...body(rule).map((text) => `${prefix} ${text}`))
      }
      out.push(`${prefix} ${last}`)
    } else {
      out.push(`ip access-list ${spec.kind} ${spec.name}`)
      let sequence = 0
      for (const rule of rules) {
        if (rule.comment) out.push(` remark ${oneLine(rule.comment, REMARK_MAX)}`)
        out.push(...body(rule).map((text) => ` ${(sequence += 10)} ${text}`))
      }
      out.push(` ${(sequence += 10)} ${last}`, "exit")
    }
    apply.push(` ip access-group ${spec.name} ${spec.direction}`)
  }

  return {
    text: lines(out),
    apply: lines(apply),
    problems,
    notes: [
      "Replies are not automatic. Traffic going back the other way needs its own rule, or a permit with established.",
      ...familyNote(spec),
      ...discoveryNote(drops),
      numbered
        ? "Numbered lines are added to the end of an ACL that already exists. Remove it first, or use a new number."
        : "If this name is already in use, the lines merge by sequence number. Build it under a new name and swap the access-group.",
      spec.rest !== "permit" &&
        "IOS denies the rest anyway. The last line makes those hits show in the counters.",
    ].filter((note) => note !== false),
  }
}

// every line numbered, remarks included, which is how nx-os and eos store them
function numbered(
  spec: AclSpec,
  dialect: Dialect,
  indent: string,
  heading: Record<IpVersion, string>,
  discovery: readonly string[]
): string[] {
  const out: string[] = []
  const drops = dropsDiscovery(spec)
  for (const family of familiesOf(spec)) {
    const ip = family === 4 ? "ip" : "ipv6"
    let sequence = 0
    const add = (body: string) => out.push(`${indent}${(sequence += 10)} ${body}`)
    out.push(`${heading[family]} ${nameFor(spec, family)}`)
    for (const rule of rulesFor(spec, family)) {
      if (family === 6 && rule === drops) discovery.forEach(add)
      if (rule.comment) add(`remark ${oneLine(rule.comment, REMARK_MAX)}`)
      bodies(rule, family, dialect, ip).forEach(add)
    }
    if (family === 6 && !drops && spec.rest !== "permit") discovery.forEach(add)
    add(rest(spec, ip))
    out.push("exit")
  }
  return out
}

function buildNxos(spec: AclSpec): PlatformOutput {
  const iface = spec.iface || "Ethernet1/1"
  return {
    text: lines(
      numbered(spec, NXOS, "  ", { 4: "ip access-list", 6: "ipv6 access-list" }, [
        "permit icmp any any nd-na",
        "permit icmp any any nd-ns",
        "permit icmp any any router-advertisement",
        "permit icmp any any router-solicitation",
      ])
    ),
    apply: lines([
      `interface ${iface}`,
      ...familiesOf(spec).map((family) =>
        family === 4
          ? `  ip access-group ${spec.name} ${spec.direction}`
          : `  ipv6 traffic-filter ${nameFor(spec, 6)} ${spec.direction}`
      ),
    ]),
    problems: [],
    notes: [
      "Replies are not automatic. Traffic going back the other way needs its own rule.",
      ...familyNote(spec),
      ...discoveryNote(dropsDiscovery(spec)),
      familiesOf(spec).includes(6)
        ? "On a switched port use ip port access-group and ipv6 port traffic-filter instead."
        : "On a switched port use ip port access-group instead of ip access-group.",
      "Add statistics per-entry inside the list to count hits per line.",
    ],
  }
}

function buildEos(spec: AclSpec): PlatformOutput {
  const iface = spec.iface || "Ethernet1"
  const apply = lines([
    `interface ${iface}`,
    ...familiesOf(spec).map(
      (family) =>
        `   ${family === 4 ? "ip" : "ipv6"} access-group ${nameFor(spec, family)} ${spec.direction}`
    ),
  ])
  const notes = [
    "Replies are not automatic. Traffic going back the other way needs its own rule.",
    ...familyNote(spec),
  ]
  if (spec.kind === "standard") {
    const problems = standardProblems(spec)
    let sequence = 0
    const out = [`ip access-list standard ${spec.name}`]
    const add = (body: string) => out.push(`   ${(sequence += 10)} ${body}`)
    for (const rule of spec.rules) {
      if (problems.some((problem) => problem.number === rule.number)) continue
      if (rule.comment) add(`remark ${oneLine(rule.comment, REMARK_MAX)}`)
      for (const source of rule.sources) {
        add(join(rule.action, EOS.address(source, rule, 4), rule.log && "log"))
      }
    }
    add(join(spec.rest === "permit" ? "permit any" : "deny any", spec.rest === "deny-log" && "log"))
    return { text: lines([...out, "exit"]), apply, problems, notes }
  }
  return {
    text: lines(
      numbered(spec, EOS, "   ", { 4: "ip access-list", 6: "ipv6 access-list" }, [
        "permit icmpv6 any any neighbor-advertisement",
        "permit icmpv6 any any neighbor-solicitation",
        "permit icmpv6 any any router-advertisement",
        "permit icmpv6 any any router-solicitation",
      ])
    ),
    apply,
    problems: [],
    notes: [...notes, ...discoveryNote(dropsDiscovery(spec))],
  }
}

function buildAsa(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  const prefix = `access-list ${spec.name}`
  const out: string[] = []
  for (const rule of written) {
    if ([...rule.sources, ...rule.destinations].some((endpoint) => endpoint.kind === "wildcard")) {
      problems.push({
        number: rule.number,
        message: "ASA takes subnet masks, and this wildcard has gaps no mask can say.",
      })
      continue
    }
    // icmp6 is a protocol of its own here, and ip already covers both families
    const families: IpVersion[] = rule.family ? [rule.family] : isIcmp(rule) ? [4, 6] : [4]
    const rows = families.flatMap((family) => bodies(rule, family, ASA, "ip"))
    if (rule.comment) out.push(`${prefix} remark ${oneLine(rule.comment, REMARK_MAX)}`)
    out.push(...rows.map((row) => `${prefix} extended ${row}`))
  }
  out.push(`${prefix} extended ${rest(spec, "ip")}`)
  const iface = spec.iface || "outside"
  return {
    text: lines(out),
    apply: `access-group ${spec.name} ${spec.direction} interface ${iface}\n`,
    problems,
    notes: [
      ...stateful("ASA", replies),
      "The interface here is its nameif, such as outside or inside.",
      "any4 and any6 need ASA 9.0 or later. On that software a plain any covers both families.",
    ],
  }
}

const SCTP = 132

const cisco = {
  extension: "txt",
  mime: "text/plain",
  directions: ["in", "out"],
  ifaceLabel: "Interface",
} as const

export const IOS_PLATFORM: AclPlatform = {
  ...cisco,
  id: "cisco-ios",
  label: "Cisco IOS and IOS-XE",
  iface: "GigabitEthernet0/1",
  standard: true,
  otherFamily: "passes",
  discovery: [135, 136],
  nameError: iosName,
  build: buildIos,
}

export const NXOS_PLATFORM: AclPlatform = {
  ...cisco,
  id: "cisco-nxos",
  label: "Cisco NX-OS",
  iface: "Ethernet1/1",
  otherFamily: "passes",
  discovery: DISCOVERY,
  nameError: named,
  build: buildNxos,
}

export const ASA_PLATFORM: AclPlatform = {
  ...cisco,
  id: "cisco-asa",
  label: "Cisco ASA",
  iface: "outside",
  stateful: "ASA",
  replyNeedsRule: ({ protocol }) =>
    [TCP, UDP, SCTP].includes(protocol)
      ? null
      : protocol === ICMP
        ? "ASA lets a ping reply through without a rule only when ICMP inspection is turned on."
        : "ASA lets replies through without a rule for TCP, UDP and SCTP only.",
  nameError: plainName(241),
  build: buildAsa,
}

export const EOS_PLATFORM: AclPlatform = {
  ...cisco,
  id: "arista-eos",
  label: "Arista EOS",
  iface: "Ethernet1",
  standard: true,
  otherFamily: "passes",
  discovery: DISCOVERY,
  nameError: named,
  build: buildEos,
}
