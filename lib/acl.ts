// ACL rule modelling, validation, and vendor config generation.

import {
  calculateIPv4Subnet,
  intToIpv4,
  ipv4ToInt,
  isValidIPv4,
  netmaskToPrefix,
  parsePrefixText,
} from "@/lib/network-utils"

export type ACLType = "standard" | "extended"
export type ACLPlatform = "cisco-ios" | "juniper-junos" | "paloalto-panos"
export type ACLAction = "permit" | "deny"
export type ACLProtocol = "any" | "tcp" | "udp" | "icmp" | "ip"
export type PortOperator = "eq" | "gt" | "lt" | "neq" | "range"

export const MIN_PORT = 1
export const MAX_PORT = 65535
export const PORT_RANGE_LABEL = `${MIN_PORT}-${MAX_PORT}`

// ios gt/lt/neq compare the whole 16-bit port field, so port 0 is inside their ranges
const PORT_FLOOR = 0

// cisco ios numbered acl ranges, per the "ip access-list" command reference
export const STANDARD_ACL_RANGES: readonly [number, number][] = [
  [1, 99],
  [1300, 1999],
]
export const EXTENDED_ACL_RANGES: readonly [number, number][] = [
  [100, 199],
  [2000, 2699],
]

export interface StandardACLRule {
  id: string
  action: ACLAction
  sourceNetwork: string
  sourceWildcard?: string
  description?: string
  log?: boolean
}

export interface ExtendedACLRule {
  id: string
  action: ACLAction
  protocol: ACLProtocol
  sourceNetwork: string
  sourceWildcard?: string
  destNetwork: string
  destWildcard?: string
  sourcePort?: string
  sourcePortOperator?: PortOperator
  destPort?: string
  destPortOperator?: PortOperator
  destPortRange?: string
  sourcePortRange?: string
  tcpFlags?: string[]
  icmpType?: string
  icmpCode?: string
  established?: boolean
  log?: boolean
  description?: string
}

export type ACLRule = StandardACLRule | ExtendedACLRule

export interface ValidationResult {
  isValid: boolean
  errors: string[]
  warnings: string[]
}

export interface ACLSpec {
  aclType: ACLType
  aclName: string
  platform: ACLPlatform
  standardRules: StandardACLRule[]
  extendedRules: ExtendedACLRule[]
  // injectable so generated output is deterministic in tests
  timestamp?: string
}

export const isValidPort = (value: number): boolean =>
  Number.isInteger(value) && value >= MIN_PORT && value <= MAX_PORT

// parseInt read "80abc" as 80, so a mistyped port passed validation and was
// written into the generated config verbatim
const decimalInt = (text: string): number => (/^\d{1,5}$/.test(text.trim()) ? Number(text) : NaN)

// a wildcard is the bitwise inverse of a netmask; going through netmaskToPrefix
// also rejects the non-contiguous masks a raw popcount would silently accept
export const wildcardToPrefix = (wildcard: string): number =>
  netmaskToPrefix(intToIpv4(~ipv4ToInt(wildcard) >>> 0))

export type ParsedACLNetwork = {
  kind: "any" | "host" | "network"
  network: string
  wildcard: string
  host?: string
  // undefined for a non-contiguous wildcard, which no prefix length can express
  prefix?: number
  warnings: string[]
}

function fromWildcard(address: string, wildcard: string): ParsedACLNetwork {
  if (!isValidIPv4(wildcard)) {
    throw new Error("Invalid wildcard mask")
  }
  const mask = ipv4ToInt(wildcard)
  // ios ignores the address bits the wildcard marks as don't-care, so normalize them away
  const network = intToIpv4((ipv4ToInt(address) & ~mask) >>> 0)
  const warnings = network === address ? [] : [`Normalized network to ${network} ${wildcard}`]

  if (mask === 0) {
    return { kind: "host", network, wildcard, host: network, prefix: 32, warnings }
  }

  // a contiguous wildcard is a run of trailing 1 bits, so adding 1 clears every one of them
  const contiguous = (mask & (mask + 1)) === 0
  return {
    kind: "network",
    network,
    wildcard,
    prefix: contiguous ? wildcardToPrefix(wildcard) : undefined,
    warnings,
  }
}

export function parseACLNetwork(input: string, wildcardField?: string): ParsedACLNetwork {
  const trimmed = input.trim()
  const separateWildcard = wildcardField?.trim()

  if (!trimmed) {
    throw new Error("Network value is required")
  }

  const tokens = trimmed.split(/\s+/)
  const lower = trimmed.toLowerCase()

  if (separateWildcard) {
    if (tokens.length !== 1 || trimmed.includes("/") || lower === "any" || lower === "host") {
      throw new Error("A separate wildcard needs a bare network address beside it")
    }
    if (!isValidIPv4(trimmed)) {
      throw new Error("Invalid IPv4 address")
    }
    return fromWildcard(trimmed, separateWildcard)
  }

  if (lower === "any") {
    return { kind: "any", network: "any", wildcard: "", warnings: [] }
  }

  if (tokens[0].toLowerCase() === "host") {
    const hostIp = tokens[1] ?? ""
    if (tokens.length !== 2 || !isValidIPv4(hostIp)) {
      throw new Error("Invalid host address")
    }
    return {
      kind: "host",
      network: hostIp,
      wildcard: "0.0.0.0",
      host: hostIp,
      prefix: 32,
      warnings: [],
    }
  }

  if (trimmed.includes("/")) {
    const parts = trimmed.split("/")
    const normalizedAddress = parts[0].trim()

    if (!isValidIPv4(normalizedAddress)) {
      throw new Error("Invalid IPv4 address")
    }

    const prefix = parts.length === 2 ? parsePrefixText(parts[1], 32) : null
    if (prefix === null) {
      throw new Error("Invalid prefix length (must be 0-32)")
    }

    const subnet = calculateIPv4Subnet(normalizedAddress, prefix)
    const warnings: string[] = []

    if (subnet.network !== normalizedAddress) {
      warnings.push(`Normalized network to ${subnet.network}/${prefix}`)
    }

    return {
      kind: prefix === 32 ? "host" : "network",
      network: subnet.network,
      wildcard: subnet.wildcardMask,
      host: prefix === 32 ? subnet.network : undefined,
      prefix,
      warnings,
    }
  }

  if (!isValidIPv4(tokens[0])) {
    throw new Error("Invalid IPv4 address")
  }

  if (tokens.length === 2) {
    return fromWildcard(tokens[0], tokens[1])
  }

  if (tokens.length > 2) {
    throw new Error("Use any, host x.x.x.x, x.x.x.x/nn, or x.x.x.x y.y.y.y")
  }

  // no prefix provided, treat as host with implicit wildcard
  return {
    kind: "host",
    network: trimmed,
    wildcard: "0.0.0.0",
    host: trimmed,
    prefix: 32,
    warnings: ["No prefix provided; treating value as a host entry"],
  }
}

const sourceOf = (rule: ACLRule): ParsedACLNetwork =>
  parseACLNetwork(rule.sourceNetwork, rule.sourceWildcard)

const destOf = (rule: ExtendedACLRule): ParsedACLNetwork =>
  parseACLNetwork(rule.destNetwork, rule.destWildcard)

export interface ACLNameCheck {
  kind: "numbered" | "named"
  number?: number
  errors: string[]
  warnings: string[]
}

const inAnyRange = (n: number, ranges: readonly [number, number][]): boolean =>
  ranges.some(([lo, hi]) => n >= lo && n <= hi)

const describeRanges = (ranges: readonly [number, number][]): string =>
  ranges.map(([lo, hi]) => `${lo}-${hi}`).join(", ")

// a number outside its type's range silently produces a config the device
// rejects, so the name is validated as its own concern
export function checkACLName(name: string, aclType: ACLType): ACLNameCheck {
  const trimmed = name.trim()
  const errors: string[] = []
  const warnings: string[] = []

  if (!trimmed) {
    return { kind: "named", errors: ["ACL name or number is required"], warnings }
  }

  if (/^\d+$/.test(trimmed)) {
    const number = Number.parseInt(trimmed, 10)
    const own = aclType === "standard" ? STANDARD_ACL_RANGES : EXTENDED_ACL_RANGES
    const other = aclType === "standard" ? EXTENDED_ACL_RANGES : STANDARD_ACL_RANGES

    if (!inAnyRange(number, own)) {
      const otherType = aclType === "standard" ? "extended" : "standard"
      errors.push(
        inAnyRange(number, other)
          ? `${number} is an ${otherType} ACL number; ${aclType} ACLs use ${describeRanges(own)}`
          : `${number} is not a valid ${aclType} ACL number (${describeRanges(own)})`
      )
    }

    return { kind: "numbered", number, errors, warnings }
  }

  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(trimmed)) {
    errors.push("Named ACLs must start with a letter and contain only letters, digits, - and _")
  }

  return { kind: "named", errors, warnings }
}

export function parsePortRange(range: string | undefined): [number, number] | null {
  if (!range) return null
  const parts = range
    .split(/[-\s]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length !== 2) return null
  const start = decimalInt(parts[0])
  const end = decimalInt(parts[1])
  if (!isValidPort(start) || !isValidPort(end)) return null
  return [start, end]
}

type PortRange = [number, number]

// the exact port set an ios operator matches; null when the rule places no limit on the port.
// only called on validated rules, so an unreadable value throws rather than widening to null
function portRanges(
  operator: PortOperator | undefined,
  port: string | undefined,
  range: string | undefined
): PortRange[] | null {
  const op = operator ?? "eq"
  if (op === "range") {
    const bounds = parsePortRange(range)
    if (!bounds) throw new Error(`Invalid port range (${PORT_RANGE_LABEL})`)
    return [bounds]
  }
  const raw = port?.trim()
  if (!raw) return null
  const value = decimalInt(raw)
  if (!isValidPort(value)) throw new Error(`Invalid port (${PORT_RANGE_LABEL})`)
  switch (op) {
    case "gt":
      return [[value + 1, MAX_PORT]]
    case "lt":
      return [[PORT_FLOOR, value - 1]]
    case "neq":
      return (
        [
          [PORT_FLOOR, value - 1],
          [value + 1, MAX_PORT],
        ] as PortRange[]
      ).filter(([lo, hi]) => lo <= hi)
    default:
      return [[value, value]]
  }
}

const formatRange = ([lo, hi]: PortRange): string => (lo === hi ? `${lo}` : `${lo}-${hi}`)

// "ip" is the ios keyword for any ip protocol; "any" is not a protocol keyword
const ciscoProtocol = (protocol: ACLProtocol): string => (protocol === "any" ? "ip" : protocol)

const hasPorts = (protocol: ACLProtocol): boolean => protocol === "tcp" || protocol === "udp"

// rule text lands in comments, remarks and quoted strings, where a newline or a closing
// token would start config of its own
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, " ")
const junosComment = (text: string): string => oneLine(text).replace(/\*\//g, "* /")
const panQuoted = (text: string): string => oneLine(text).replace(/"/g, "'")

function networkClause(parsed: ParsedACLNetwork): string {
  if (parsed.kind === "any") return "any"
  if (parsed.kind === "host") return `host ${parsed.host ?? parsed.network}`
  return `${parsed.network} ${parsed.wildcard}`
}

// junos and pan-os take prefixes only; null means any, and a refusal lands in errors
function prefixOf(
  label: "Source" | "Destination",
  parsed: ParsedACLNetwork,
  platform: string,
  errors: string[]
): string | null {
  if (parsed.kind === "any") return null
  if (parsed.prefix === undefined) {
    errors.push(
      `${label} wildcard ${parsed.wildcard} is non-contiguous, and ${platform} takes prefixes only`
    )
    return null
  }
  return `${parsed.network}/${parsed.prefix}`
}

function checkNetwork(
  label: "Source" | "Destination",
  network: string,
  wildcard: string | undefined,
  errors: string[],
  warnings: string[]
) {
  try {
    warnings.push(...parseACLNetwork(network, wildcard).warnings)
  } catch (error) {
    errors.push(`${label} network: ${error instanceof Error ? error.message : "invalid format"}`)
  }
}

function checkPort(
  label: "Source" | "Destination",
  operator: PortOperator | undefined,
  port: string | undefined,
  range: string | undefined,
  errors: string[]
) {
  const op = operator ?? "eq"
  const side = label.toLowerCase()

  if (op === "range") {
    const bounds = parsePortRange(range)
    if (!bounds) {
      errors.push(`Invalid ${side} port range (${PORT_RANGE_LABEL})`)
    } else if (bounds[0] >= bounds[1]) {
      errors.push(`${label} port range start must be lower than its end`)
    }
    return
  }

  const raw = port?.trim()
  if (!raw) {
    // eq with no value is the "any port" default; any other operator needs its operand
    if (op !== "eq") errors.push(`${label} port ${op} needs a port number`)
    return
  }

  const value = decimalInt(raw)
  if (!isValidPort(value)) {
    errors.push(`Invalid ${side} port (${PORT_RANGE_LABEL})`)
  } else if (op === "gt" && value === MAX_PORT) {
    errors.push(`${label} port gt ${MAX_PORT} matches no port`)
  }
}

// what the platform cannot express exactly; the generator refuses those rules instead of widening them
function platformErrors(rule: ACLRule, aclType: ACLType, platform: ACLPlatform): string[] {
  try {
    if (platform === "juniper-junos") return junosMatches(rule, aclType).errors
    if (platform === "paloalto-panos") return panRuleBody(rule, aclType).errors
    return []
  } catch (error) {
    return [error instanceof Error ? error.message : "Rule cannot be translated"]
  }
}

export function validateStandardRule(
  rule: StandardACLRule,
  platform: ACLPlatform = "cisco-ios"
): ValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  checkNetwork("Source", rule.sourceNetwork, rule.sourceWildcard, errors, warnings)

  if (errors.length === 0) errors.push(...platformErrors(rule, "standard", platform))

  if (!rule.description) {
    warnings.push("Consider adding a description for documentation")
  }

  return { isValid: errors.length === 0, errors, warnings }
}

export function validateExtendedRule(
  rule: ExtendedACLRule,
  platform: ACLPlatform = "cisco-ios"
): ValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  checkNetwork("Source", rule.sourceNetwork, rule.sourceWildcard, errors, warnings)
  checkNetwork("Destination", rule.destNetwork, rule.destWildcard, errors, warnings)

  if (hasPorts(rule.protocol)) {
    checkPort("Source", rule.sourcePortOperator, rule.sourcePort, rule.sourcePortRange, errors)
    checkPort("Destination", rule.destPortOperator, rule.destPort, rule.destPortRange, errors)
  } else if (rule.sourcePort || rule.destPort || rule.sourcePortRange || rule.destPortRange) {
    warnings.push(`Ports do not apply to ${ciscoProtocol(rule.protocol)}; they will be omitted`)
  }

  if (rule.protocol === "icmp") {
    if (rule.icmpType) {
      const type = decimalInt(rule.icmpType)
      if (isNaN(type) || type < 0 || type > 255) {
        errors.push("Invalid ICMP type (0-255)")
      }
    }
    if (rule.icmpCode) {
      const code = decimalInt(rule.icmpCode)
      if (isNaN(code) || code < 0 || code > 255) {
        errors.push("Invalid ICMP code (0-255)")
      }
      // a code only means something within its type; dropping it would match every icmp message
      if (!rule.icmpType) {
        errors.push("ICMP code needs an ICMP type")
      }
    }
  } else if (rule.icmpType || rule.icmpCode) {
    warnings.push("ICMP type and code apply to ICMP only; they will be omitted")
  }

  if (rule.established && rule.protocol !== "tcp") {
    warnings.push("established applies to TCP only; it will be omitted")
  }

  if (errors.length === 0) errors.push(...platformErrors(rule, "extended", platform))

  if (rule.action === "permit" && rule.sourceNetwork === "any" && rule.destNetwork === "any") {
    warnings.push("Overly permissive rule - consider restricting source or destination")
  }

  if (rule.protocol === "tcp" && rule.destPort === "22" && rule.sourceNetwork === "any") {
    warnings.push("SSH access from any source may be a security risk")
  }

  if (!rule.description) {
    warnings.push("Consider adding a description for documentation")
  }

  return { isValid: errors.length === 0, errors, warnings }
}

const validateRule = (rule: ACLRule, aclType: ACLType, platform: ACLPlatform): ValidationResult =>
  aclType === "standard"
    ? validateStandardRule(rule as StandardACLRule, platform)
    : validateExtendedRule(rule as ExtendedACLRule, platform)

export function validateRules(
  spec: Pick<ACLSpec, "aclType" | "standardRules" | "extendedRules"> & { platform?: ACLPlatform }
) {
  const platform = spec.platform ?? "cisco-ios"
  return spec.aclType === "standard"
    ? spec.standardRules.map((rule) => validateStandardRule(rule, platform))
    : spec.extendedRules.map((rule) => validateExtendedRule(rule, platform))
}

// every error that makes the generated config unsafe to export, name errors included
export function aclErrors(spec: Omit<ACLSpec, "timestamp">): string[] {
  const rules: ACLRule[] = spec.aclType === "standard" ? spec.standardRules : spec.extendedRules
  return [
    ...checkACLName(spec.aclName, spec.aclType).errors,
    ...rules.flatMap((rule, index) =>
      validateRule(rule, spec.aclType, spec.platform).errors.map(
        (error) => `Rule ${index + 1}: ${error}`
      )
    ),
  ]
}

const refusal = (index: number, errors: string[]): string =>
  `Error in rule ${index + 1}: ${errors.join("; ")}; rule not generated`

const incomplete = (refused: number, total: number): string =>
  `ERROR: ${refused} of ${total} rules could not be generated; this config is incomplete`

interface ClauseResult {
  text: string
  warnings: string[]
}

function ciscoPort(
  operator: PortOperator | undefined,
  port: string | undefined,
  range: string | undefined
): string | null {
  const op = operator ?? "eq"
  const ranges = portRanges(op, port, range)
  if (!ranges) return null
  if (op === "range") return `range ${ranges[0][0]} ${ranges[0][1]}`
  return `${op} ${decimalInt(port ?? "")}`
}

// everything after the permit/deny keyword, shared by numbered and named ios forms
function ciscoStandardBody(rule: StandardACLRule): ClauseResult {
  const parsed = sourceOf(rule)
  let text = networkClause(parsed)
  if (rule.log) text += " log"
  return { text, warnings: parsed.warnings }
}

function ciscoExtendedBody(rule: ExtendedACLRule): ClauseResult {
  const source = sourceOf(rule)
  const dest = destOf(rule)

  let text = `${ciscoProtocol(rule.protocol)} ${networkClause(source)}`

  if (hasPorts(rule.protocol)) {
    const sourcePort = ciscoPort(rule.sourcePortOperator, rule.sourcePort, rule.sourcePortRange)
    if (sourcePort) text += ` ${sourcePort}`
  }

  text += ` ${networkClause(dest)}`

  if (hasPorts(rule.protocol)) {
    const destPort = ciscoPort(rule.destPortOperator, rule.destPort, rule.destPortRange)
    if (destPort) text += ` ${destPort}`
  }

  if (rule.protocol === "icmp" && rule.icmpType) {
    text += ` ${decimalInt(rule.icmpType)}`
    if (rule.icmpCode) text += ` ${decimalInt(rule.icmpCode)}`
  }

  if (rule.protocol === "tcp" && rule.established) text += " established"
  if (rule.log) text += " log"

  return { text, warnings: [...source.warnings, ...dest.warnings] }
}

function ciscoBody(rule: ACLRule, aclType: ACLType): ClauseResult {
  return aclType === "standard"
    ? ciscoStandardBody(rule as StandardACLRule)
    : ciscoExtendedBody(rule as ExtendedACLRule)
}

const ciscoDenyAll = (aclType: ACLType): string =>
  aclType === "standard" ? "deny any" : "deny ip any any"

const rulesOf = (spec: ACLSpec): ACLRule[] =>
  spec.aclType === "standard" ? spec.standardRules : spec.extendedRules

function generateCiscoACL(spec: ACLSpec, timestamp: string): string {
  const { aclType, aclName } = spec
  const rules = rulesOf(spec)
  const checks = rules.map((rule) => validateRule(rule, aclType, "cisco-ios"))
  const refused = checks.filter((check) => !check.isValid).length
  const nameCheck = checkACLName(aclName, aclType)
  const lines: string[] = []

  lines.push(`! ${aclType.toUpperCase()} ACL ${aclName} - Generated by Network Toolbox`)
  lines.push(`! Generated on: ${timestamp}`)
  lines.push(`! Total rules: ${rules.length}`)
  for (const error of nameCheck.errors) {
    lines.push(`! WARNING: ${error}`)
  }
  if (refused > 0) lines.push(`! ${incomplete(refused, rules.length)}`)
  lines.push("!")

  const named = nameCheck.kind === "named"
  if (named) {
    lines.push(`ip access-list ${aclType} ${aclName}`)
  }

  rules.forEach((rule, index) => {
    const comment = named ? " remark" : "!"
    try {
      if (!checks[index].isValid) throw new Error(checks[index].errors.join("; "))
      const { text, warnings } = ciscoBody(rule, aclType)
      const description = rule.description ? oneLine(rule.description) : ""
      if (named) {
        if (description) lines.push(` remark ${description}`)
        for (const warning of warnings) lines.push(` remark ${warning}`)
        lines.push(` ${rule.action} ${text}`)
      } else {
        if (description) lines.push(`! Rule ${index + 1}: ${description}`)
        for (const warning of warnings) lines.push(`! ${warning}`)
        lines.push(`access-list ${aclName} ${rule.action} ${text}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      lines.push(`${comment} ${oneLine(refusal(index, [message]))}`)
    }
  })

  // ios already denies implicitly; stated explicitly so the config documents it
  lines.push(
    named ? ` ${ciscoDenyAll(aclType)}` : `access-list ${aclName} ${ciscoDenyAll(aclType)}`
  )

  lines.push("!")
  lines.push("! Apply to interface:")
  lines.push("! interface GigabitEthernet0/1")
  lines.push(`!  ip access-group ${aclName} in`)
  lines.push(`!  ip access-group ${aclName} out`)

  return lines.join("\n") + "\n"
}

// junos matches ports by value or range, and neq through its -except form
function junosPort(
  keyword: "source-port" | "destination-port",
  operator: PortOperator | undefined,
  port: string | undefined,
  range: string | undefined
): string[] {
  const raw = port?.trim()
  if (operator === "neq" && raw) return [`${keyword}-except ${decimalInt(raw)};`]
  const ranges = portRanges(operator, port, range)
  if (!ranges) return []
  const value =
    ranges.length === 1 ? formatRange(ranges[0]) : `[ ${ranges.map(formatRange).join(" ")} ]`
  return [`${keyword} ${value};`]
}

function junosMatches(rule: ACLRule, aclType: ACLType): { errors: string[]; matches: string[] } {
  const errors: string[] = []
  const matches: string[] = []

  const address = (
    keyword: "source-address" | "destination-address",
    label: "Source" | "Destination",
    parsed: ParsedACLNetwork
  ) => {
    const cidr = prefixOf(label, parsed, "Junos", errors)
    if (cidr) matches.push(`${keyword} ${cidr};`)
  }

  address("source-address", "Source", sourceOf(rule))

  if (aclType === "extended") {
    const ext = rule as ExtendedACLRule
    address("destination-address", "Destination", destOf(ext))

    if (ext.protocol !== "ip" && ext.protocol !== "any") {
      matches.push(`protocol ${ext.protocol};`)
    }

    if (hasPorts(ext.protocol)) {
      matches.push(
        ...junosPort("source-port", ext.sourcePortOperator, ext.sourcePort, ext.sourcePortRange),
        ...junosPort("destination-port", ext.destPortOperator, ext.destPort, ext.destPortRange)
      )
    }

    if (ext.protocol === "icmp" && ext.icmpType) {
      matches.push(`icmp-type ${decimalInt(ext.icmpType)};`)
      if (ext.icmpCode) matches.push(`icmp-code ${decimalInt(ext.icmpCode)};`)
    }

    if (ext.protocol === "tcp" && ext.established) {
      matches.push("tcp-established;")
    }
  }

  return { errors, matches }
}

function generateJuniperFilter(spec: ACLSpec, timestamp: string): string {
  const { aclType, aclName } = spec
  const rules = rulesOf(spec)
  const checks = rules.map((rule) => validateRule(rule, aclType, "juniper-junos"))
  const refused = checks.filter((check) => !check.isValid).length
  const lines: string[] = []

  lines.push(
    `/* ${aclType.toUpperCase()} Firewall Filter ${aclName} - Generated by Network Toolbox */`
  )
  lines.push(`/* Generated on: ${timestamp} */`)
  lines.push(`/* Total terms: ${rules.length} */`)
  if (refused > 0) lines.push(`/* ${incomplete(refused, rules.length)} */`)
  lines.push("")
  lines.push("firewall {")
  lines.push("    family inet {")
  lines.push(`        filter ${aclName} {`)

  rules.forEach((rule, index) => {
    lines.push(`            /* ${junosComment(rule.description || `Rule ${index + 1}`)} */`)

    let matches: string[]
    try {
      if (!checks[index].isValid) throw new Error(checks[index].errors.join("; "))
      const translated = junosMatches(rule, aclType)
      if (translated.errors.length > 0) throw new Error(translated.errors.join("; "))
      matches = translated.matches
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      lines.push(`            /* ${junosComment(refusal(index, [message]))} */`)
      return
    }

    lines.push(`            term rule-${index + 1} {`)

    // an empty from block matches nothing useful; omit it so the term is a
    // deliberate match-all instead of invalid syntax
    if (matches.length > 0) {
      lines.push("                from {")
      for (const match of matches) lines.push(`                    ${match}`)
      lines.push("                }")
    }

    lines.push("                then {")
    lines.push(`                    ${rule.action === "permit" ? "accept" : "discard"};`)
    if (rule.log) lines.push("                    log;")
    lines.push("                }")
    lines.push("            }")
  })

  lines.push("            term deny-all {")
  lines.push("                then {")
  lines.push("                    discard;")
  lines.push("                }")
  lines.push("            }")
  lines.push("        }")
  lines.push("    }")
  lines.push("}")
  lines.push("")
  lines.push("/* Apply to interface: */")
  lines.push(`/* set interfaces ge-0/0/0 unit 0 family inet filter input ${aclName} */`)
  lines.push(`/* set interfaces ge-0/0/0 unit 0 family inet filter output ${aclName} */`)

  return lines.join("\n") + "\n"
}

interface PanServiceObject {
  name: string
  protocol: "tcp" | "udp"
  port: string
  sourcePort?: string
}

// a bare any also matches ipv6 on pan-os; the ios and junos output are ipv4-only
const PAN_IPV4_ANY = "0.0.0.0/0"

const PAN_ICMP_ONLY_PING = "only echo request (type 8) maps exactly, to the ping application"

// pan-os service objects carry an explicit protocol and comma-separated port ranges,
// so every ios operator has an exact equivalent
function panService(rule: ExtendedACLRule): PanServiceObject {
  const protocol = rule.protocol as "tcp" | "udp"
  const dest = portRanges(rule.destPortOperator, rule.destPort, rule.destPortRange) ?? [
    [PORT_FLOOR, MAX_PORT],
  ]
  const source = portRanges(rule.sourcePortOperator, rule.sourcePort, rule.sourcePortRange)
  const port = dest.map(formatRange).join(",")
  const sourcePort = source?.map(formatRange).join(",")
  // object names take letters, digits, _ - . and space, so no commas
  const name = `service-${protocol}-${port}${sourcePort ? `-src-${sourcePort}` : ""}`.replace(
    /,/g,
    "_"
  )
  return { name, protocol, port, sourcePort }
}

function panIcmpError(rule: ExtendedACLRule): string | null {
  const type = rule.icmpType?.trim()
  const code = rule.icmpCode?.trim()
  if (!type) {
    return `PAN-OS matches ICMP by App-ID, not by protocol, so it cannot match every ICMP type; ${PAN_ICMP_ONLY_PING}`
  }
  if (decimalInt(type) === 8 && (!code || decimalInt(code) === 0)) return null
  const what = `ICMP type ${decimalInt(type)}${code ? ` code ${decimalInt(code)}` : ""}`
  return `PAN-OS has no security rule match for ${what}; ${PAN_ICMP_ONLY_PING}`
}

function panRuleBody(
  rule: ACLRule,
  aclType: ACLType
): { errors: string[]; fragments: string[]; service?: PanServiceObject } {
  const errors: string[] = []
  const fragments: string[] = []

  const address = (
    keyword: "source" | "destination",
    label: "Source" | "Destination",
    parsed: ParsedACLNetwork
  ) => {
    const cidr = parsed.kind === "any" ? PAN_IPV4_ANY : prefixOf(label, parsed, "PAN-OS", errors)
    if (cidr) fragments.push(`${keyword} ${cidr}`)
  }

  address("source", "Source", sourceOf(rule))

  if (aclType === "standard") {
    fragments.push(`destination ${PAN_IPV4_ANY}`, "application any", "service any")
    return { errors, fragments }
  }

  const ext = rule as ExtendedACLRule
  address("destination", "Destination", destOf(ext))

  // pan-os requires an application on every security rule
  if (ext.protocol === "icmp") {
    const icmpError = panIcmpError(ext)
    if (icmpError) errors.push(icmpError)
    fragments.push("application [ ping ]", "service application-default")
    return { errors, fragments }
  }

  if (!hasPorts(ext.protocol)) {
    fragments.push("application any", "service any")
    return { errors, fragments }
  }

  if (ext.protocol === "tcp" && ext.established) {
    errors.push(
      "PAN-OS is stateful and has no established match, so this rule would admit new sessions; return traffic already follows the session that opened it, so clear Established or drop the rule"
    )
  }

  const service = panService(ext)
  fragments.push("application any", `service [ ${service.name} ]`)
  return { errors, fragments, service }
}

function generatePaloAltoRules(spec: ACLSpec, timestamp: string): string {
  const { aclType, aclName } = spec
  const rules = rulesOf(spec)
  const checks = rules.map((rule) => validateRule(rule, aclType, "paloalto-panos"))
  const refused = checks.filter((check) => !check.isValid).length
  const rulebase = "set rulebase security rules"
  const lines: string[] = []
  const services: PanServiceObject[] = []

  lines.push(`# ${aclType.toUpperCase()} Security Policy ${aclName} - Generated by Network Toolbox`)
  lines.push(`# Generated on: ${timestamp}`)
  lines.push(`# Total rules: ${rules.length}`)
  lines.push("# Format: PAN-OS CLI set commands")
  if (refused > 0) lines.push(`# ${incomplete(refused, rules.length)}`)
  lines.push("")

  const ruleLines: string[] = []

  rules.forEach((rule, index) => {
    const ruleName = `${aclName}-rule-${index + 1}`
    const description = panQuoted(rule.description || `Rule ${index + 1}`)
    const emit = (fragment: string) => ruleLines.push(`${rulebase} "${ruleName}" ${fragment}`)

    ruleLines.push(`# ${description}`)

    let body: ReturnType<typeof panRuleBody>
    try {
      if (!checks[index].isValid) throw new Error(checks[index].errors.join("; "))
      body = panRuleBody(rule, aclType)
      if (body.errors.length > 0) throw new Error(body.errors.join("; "))
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      ruleLines.push(`# ${oneLine(refusal(index, [message]))}`)
      ruleLines.push("")
      return
    }

    if (body.service) services.push(body.service)

    emit("from any")
    emit("to any")
    for (const fragment of body.fragments) emit(fragment)
    emit(`action ${rule.action === "permit" ? "allow" : "deny"}`)

    if (rule.log) {
      emit("log-start yes")
      emit("log-end yes")
    }

    emit(`description "${description}"`)
    ruleLines.push("")
  })

  if (services.length > 0) {
    lines.push("# Service objects referenced by the rules below")
    const seen = new Set<string>()
    for (const service of services) {
      if (seen.has(service.name)) continue
      seen.add(service.name)
      lines.push(
        `set service ${service.name} protocol ${service.protocol} port ${service.port}` +
          (service.sourcePort ? ` source-port ${service.sourcePort}` : "")
      )
    }
    lines.push("")
  }

  lines.push(...ruleLines)

  lines.push("# Implicit Deny Rule")
  const denyName = `${aclName}-deny-all`
  for (const fragment of [
    "from any",
    "to any",
    "source any",
    "destination any",
    "application any",
    "service any",
    "action deny",
    "log-end yes",
    'description "Implicit deny all"',
  ]) {
    lines.push(`${rulebase} "${denyName}" ${fragment}`)
  }
  lines.push("")
  lines.push("# Don't forget to commit: commit")

  return lines.join("\n") + "\n"
}

export function generateACL(spec: ACLSpec): string {
  const timestamp = spec.timestamp ?? new Date().toISOString()

  switch (spec.platform) {
    case "juniper-junos":
      return generateJuniperFilter(spec, timestamp)
    case "paloalto-panos":
      return generatePaloAltoRules(spec, timestamp)
    default:
      return generateCiscoACL(spec, timestamp)
  }
}

export const SAMPLE_STANDARD_RULES: StandardACLRule[] = [
  {
    id: "1",
    action: "permit",
    sourceNetwork: "192.168.1.0/24",
    description: "Allow internal network",
  },
  {
    id: "2",
    action: "permit",
    sourceNetwork: "host 10.0.0.100",
    description: "Allow specific admin host",
  },
  {
    id: "3",
    action: "deny",
    sourceNetwork: "10.0.0.0/8",
    description: "Block other private networks",
  },
]

export const SAMPLE_EXTENDED_RULES: ExtendedACLRule[] = [
  {
    id: "1",
    action: "permit",
    protocol: "tcp",
    sourceNetwork: "10.0.0.0/24",
    destNetwork: "any",
    destPort: "443",
    destPortOperator: "eq",
    description: "Allow HTTPS from internal network",
  },
  {
    id: "2",
    action: "permit",
    protocol: "tcp",
    sourceNetwork: "192.168.1.0/24",
    destNetwork: "10.0.10.0/24",
    destPort: "22",
    destPortOperator: "eq",
    established: true,
    description: "Allow established SSH from admin network",
  },
  {
    id: "3",
    action: "deny",
    protocol: "tcp",
    sourceNetwork: "any",
    destNetwork: "10.0.10.0/24",
    destPort: "22",
    destPortOperator: "eq",
    log: true,
    description: "Block and log SSH attempts to servers",
  },
]
