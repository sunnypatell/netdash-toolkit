// validation and config generation for the routing tools. syntax follows the
// Cisco IOS command references for router ospf, router eigrp and ip route.

import {
  calculateIPv4Subnet,
  intToIpv4,
  ipv4ToInt,
  isValidIPv4,
  netmaskToPrefix,
  parsePrefixText,
  prefixToMaskInt,
  prefixToNetmask,
} from "@/lib/network-utils"

export interface OSPFArea {
  id: string
  type: "standard" | "stub" | "nssa" | "totally-stub"
  authentication: boolean
  // optional so routing configs saved to a project before these existed still load
  authMode?: "simple" | "message-digest"
  authKey?: string
  authKeyId?: string
  // comma separated, as typed; the interfaces in this area that carry the key
  authInterfaces?: string
}

export interface OSPFConfig {
  processId: string
  routerId: string
  networks: Array<{ address: string; wildcardMask: string; area: string }>
  areas: OSPFArea[]
  redistributeStatic: boolean
  redistributeConnected: boolean
  defaultOriginate: boolean
  passiveInterfaces: string[]
}

export interface EIGRPConfig {
  asNumber: string
  routerId: string
  networks: Array<{ address: string; wildcardMask: string }>
  redistributeStatic: boolean
  redistributeConnected: boolean
  autoSummary: boolean
  variance: string
  maximumPaths: string
  passiveInterfaces: string[]
}

export interface StaticRoute {
  destination: string
  mask: string
  nextHop: string
  interface: string
  adminDistance: string
  description: string
  permanent: boolean
  track: string
}

export interface NetworkStatementEvaluation {
  isValid: boolean
  network?: string
  wildcard?: string
  warnings: string[]
  error?: string
}

export interface StaticRouteEvaluation {
  isValid: boolean
  destination?: string
  mask?: string
  prefix?: number
  nextHop?: string
  exitInterface?: string
  warnings: string[]
  error?: string
}

export const defaultOspfConfig: OSPFConfig = {
  processId: "1",
  routerId: "",
  networks: [{ address: "", wildcardMask: "", area: "0" }],
  areas: [{ id: "0", type: "standard", authentication: false }],
  redistributeStatic: false,
  redistributeConnected: false,
  defaultOriginate: false,
  passiveInterfaces: [],
}

export const defaultEigrpConfig: EIGRPConfig = {
  asNumber: "",
  routerId: "",
  networks: [{ address: "", wildcardMask: "" }],
  redistributeStatic: false,
  redistributeConnected: false,
  autoSummary: false,
  variance: "1",
  maximumPaths: "4",
  passiveInterfaces: [],
}

export const emptyStaticRoute: StaticRoute = {
  destination: "",
  mask: "",
  nextHop: "",
  interface: "",
  adminDistance: "1",
  description: "",
  permanent: false,
  track: "",
}

export function evaluateNetworkStatement(
  address: string,
  wildcardMask?: string
): NetworkStatementEvaluation {
  const warnings: string[] = []
  const trimmedAddress = address.trim()

  if (!trimmedAddress) {
    return { isValid: false, warnings, error: "Network address is required" }
  }

  if (trimmedAddress.includes("/")) {
    const [ip, prefixStr] = trimmedAddress.split("/")
    const prefix = parsePrefixText(prefixStr, 32)

    if (!isValidIPv4(ip) || prefix === null) {
      return { isValid: false, warnings, error: "Invalid CIDR notation" }
    }

    const subnet = calculateIPv4Subnet(ip, prefix)
    if (subnet.network !== ip) {
      warnings.push(`Normalized network to ${subnet.network}/${prefix}`)
    }

    return { isValid: true, network: subnet.network, wildcard: subnet.wildcardMask, warnings }
  }

  if (!isValidIPv4(trimmedAddress)) {
    return { isValid: false, warnings, error: "Invalid IPv4 address" }
  }

  let wildcard = (wildcardMask ?? "").trim()
  if (!wildcard) {
    wildcard = "0.0.0.0"
    warnings.push("Wildcard mask missing; assuming host-specific statement")
  }

  if (!isValidIPv4(wildcard)) {
    return { isValid: false, warnings, error: "Invalid wildcard mask" }
  }

  const wildcardInt = ipv4ToInt(wildcard)
  const netmaskInt = ~wildcardInt >>> 0
  const netmask = intToIpv4(netmaskInt)
  let prefix: number
  try {
    prefix = netmaskToPrefix(netmask)
  } catch (error) {
    return {
      isValid: false,
      warnings,
      error:
        error instanceof Error ? error.message : "Wildcard must translate to a valid subnet mask",
    }
  }

  if (prefixToMaskInt(prefix) !== netmaskInt) {
    return { isValid: false, warnings, error: "Wildcard must map to a contiguous subnet" }
  }

  const subnet = calculateIPv4Subnet(trimmedAddress, prefix)
  if (subnet.network !== trimmedAddress) {
    warnings.push(`Normalized network to ${subnet.network}/${prefix}`)
  }

  return { isValid: true, network: subnet.network, wildcard: subnet.wildcardMask, warnings }
}

export function evaluateStaticRoute(route: StaticRoute): StaticRouteEvaluation {
  const warnings: string[] = []
  const destinationInput = route.destination.trim()
  let maskInput = route.mask.trim()
  const nextHopInput = route.nextHop.trim()
  const interfaceInput = route.interface.trim()

  if (!destinationInput) {
    return { isValid: false, warnings, error: "Destination network is required" }
  }

  let destination = destinationInput
  let prefixFromDestination: number | null = null

  if (destination.includes("/")) {
    const [ip, prefixStr] = destination.split("/")
    const prefix = parsePrefixText(prefixStr, 32)

    if (!isValidIPv4(ip) || prefix === null) {
      return { isValid: false, warnings, error: "Invalid destination CIDR" }
    }

    const subnet = calculateIPv4Subnet(ip, prefix)
    if (subnet.network !== ip) {
      warnings.push(`Destination normalized to ${subnet.network}/${prefix}`)
    }

    destination = subnet.network
    maskInput = prefixToNetmask(prefix)
    prefixFromDestination = prefix
  } else if (!isValidIPv4(destination)) {
    return { isValid: false, warnings, error: "Invalid destination address" }
  }

  if (!maskInput) {
    if (prefixFromDestination !== null) {
      maskInput = prefixToNetmask(prefixFromDestination)
    } else {
      return { isValid: false, warnings, error: "Subnet mask or prefix is required" }
    }
  }

  let prefix: number
  if (maskInput.includes(".")) {
    if (!isValidIPv4(maskInput)) {
      return { isValid: false, warnings, error: "Invalid subnet mask" }
    }
    try {
      prefix = netmaskToPrefix(maskInput)
    } catch (error) {
      return {
        isValid: false,
        warnings,
        error: error instanceof Error ? error.message : "Subnet mask must have contiguous 1 bits",
      }
    }
  } else {
    const sanitized = maskInput.startsWith("/") ? maskInput.slice(1) : maskInput
    const parsed = parsePrefixText(sanitized, 32)
    if (parsed === null) {
      return { isValid: false, warnings, error: "Invalid prefix length" }
    }
    prefix = parsed
    maskInput = prefixToNetmask(prefix)
  }

  const subnet = calculateIPv4Subnet(destination, prefix)
  if (subnet.network !== destination) {
    warnings.push(`Destination adjusted to ${subnet.network}/${prefix}`)
    destination = subnet.network
  }

  if (nextHopInput && !isValidIPv4(nextHopInput)) {
    return { isValid: false, warnings, error: "Invalid next-hop address" }
  }

  if (!nextHopInput && !interfaceInput) {
    return { isValid: false, warnings, error: "Specify a next hop or exit interface" }
  }

  // a next hop inside the destination prefix can only be resolved by the route
  // being defined, so the recursive lookup never terminates
  if (nextHopInput && prefix > 0) {
    const maskInt = prefixToMaskInt(prefix)
    if ((ipv4ToInt(nextHopInput) & maskInt) === (ipv4ToInt(destination) & maskInt)) {
      warnings.push(
        `Next hop ${nextHopInput} is inside ${destination}/${prefix}; the route recurses through itself`
      )
    }
  }

  if (route.permanent && route.track.trim()) {
    warnings.push("permanent and track are mutually exclusive; track takes precedence")
  }

  return {
    isValid: true,
    destination,
    mask: subnet.netmask,
    prefix,
    nextHop: nextHopInput || undefined,
    exitInterface: interfaceInput || undefined,
    warnings,
  }
}

// ---- ospf identity, areas and interfaces ----
// cisco ios ip routing: ospf command reference (router ospf, router-id, area stub, area nssa,
// area authentication, ip ospf authentication-key, ip ospf message-digest-key) and the
// protocol-independent reference for passive-interface

// a value echoed into a "!" comment must stay on that comment's line
const quoted = (value: string) => JSON.stringify(value)
const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ")

export function validateOspfProcessId(value: string): string | null {
  const id = value.trim()
  if (!id) return `Process ID is required: "router ospf <1-65535>"`
  if (!/^\d{1,5}$/.test(id) || Number(id) < 1 || Number(id) > 65535) {
    return `Process ID must be a whole number from 1 to 65535, not ${quoted(id)}`
  }
  return null
}

// blank is allowed: ios then picks the highest loopback or interface address
export function validateRouterId(value: string): string | null {
  const id = value.trim()
  if (!id) return null
  if (!isValidIPv4(id)) {
    return `Router ID must be an IPv4-format value such as 192.0.2.1, not ${quoted(id)}`
  }
  if (ipv4ToInt(id) === 0) return "Router ID 0.0.0.0 is reserved; IOS rejects it"
  return null
}

// a decimal 32-bit value or the same value in dotted decimal
export function validateAreaId(value: string): string | null {
  const id = value.trim()
  if (!id) return "Area ID is required"
  if (/^\d+$/.test(id)) {
    return Number(id) <= 0xffffffff
      ? null
      : `Area ID ${id} is above 4294967295, the largest 32-bit area`
  }
  if (isValidIPv4(id)) return null
  return `Area ID must be decimal (0-4294967295) or dotted decimal such as 0.0.0.1, not ${quoted(id)}`
}

export function isBackboneArea(value: string): boolean {
  const id = value.trim()
  if (/^\d+$/.test(id)) return Number(id) === 0
  return isValidIPv4(id) && ipv4ToInt(id) === 0
}

// type then number, with an optional space ios accepts: GigabitEthernet0/0/1.100, Serial0/0/0:0
const INTERFACE_NAME = /^[A-Za-z][A-Za-z-]*\s?\d+(?:[/:.]\d+)*$/

export function isInterfaceName(value: string): boolean {
  return INTERFACE_NAME.test(value)
}

export const splitInterfaceList = (text: string) =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)

const splitList = splitInterfaceList

// printable ascii and no spaces: "any continuous string of characters that can be entered from the keyboard"
const KEY_CHARACTERS = /^[\x21-\x7e]+$/

export interface OspfAreaEvaluation {
  id: string
  idError: string | null
  // the area type that could not be applied, said in words
  typeError: string | null
  keyError: string | null
  keyIdError: string | null
  keyWarning: string | null
  interfaces: string[]
  invalidInterfaces: string[]
}

export function evaluateOspfArea(area: OSPFArea): OspfAreaEvaluation {
  const id = area.id.trim()
  const idError = validateAreaId(id)
  const typeError =
    !idError && area.type !== "standard" && isBackboneArea(id)
      ? `the backbone cannot be a stub or NSSA (RFC 2328 3.6), so area ${id} stays standard`
      : null

  const all = splitList(area.authInterfaces ?? "")
  const interfaces = all.filter(isInterfaceName)
  const invalidInterfaces = all.filter((name) => !isInterfaceName(name))

  let keyError: string | null = null
  let keyIdError: string | null = null
  let keyWarning: string | null = null
  if (area.authentication) {
    const md5 = area.authMode === "message-digest"
    const key = (area.authKey ?? "").trim()
    const keyId = (area.authKeyId ?? "").trim() || "1"
    if (md5 && (!/^\d{1,3}$/.test(keyId) || Number(keyId) < 1 || Number(keyId) > 255)) {
      keyIdError = "the MD5 key ID must be 1-255"
    }
    if (!key) {
      keyWarning = `authentication is on but no key is set; every interface in area ${id} needs ${
        md5
          ? `"ip ospf message-digest-key <1-255> md5 <key>"`
          : `"ip ospf authentication-key <key>"`
      }`
    } else if (md5 && (key.length > 16 || !KEY_CHARACTERS.test(key))) {
      keyError = "the MD5 key is up to 16 characters with no spaces (ip ospf message-digest-key)"
    } else if (!md5 && (key.length > 8 || !KEY_CHARACTERS.test(key))) {
      keyError =
        "the simple password is up to 8 characters with no spaces (ip ospf authentication-key)"
    }
  }

  return {
    id,
    idError,
    typeError,
    keyError,
    keyIdError,
    keyWarning,
    interfaces,
    invalidInterfaces,
  }
}

function interfaceKeyCommand(area: OSPFArea): string {
  const key = (area.authKey ?? "").trim()
  return area.authMode === "message-digest"
    ? `ip ospf message-digest-key ${(area.authKeyId ?? "").trim() || "1"} md5 ${key}`
    : `ip ospf authentication-key ${key}`
}

export function buildOspfConfig(
  config: OSPFConfig,
  evaluations: NetworkStatementEvaluation[]
): string {
  let out = `! OSPF Configuration\n`

  const processError = validateOspfProcessId(config.processId)
  if (processError) {
    out += `! ${processError}\n`
    return out
  }

  // interface stanzas first, the order the area authentication reference example uses
  const keyed = new Map<string, string>()
  let interfaceBlocks = ""
  let areaLines = ""

  for (const area of config.areas) {
    const evaluation = evaluateOspfArea(area)
    const { id } = evaluation
    if (evaluation.idError) {
      areaLines += `! Skipped area ${quoted(id)}: ${evaluation.idError}\n`
      continue
    }

    if (evaluation.typeError) {
      areaLines += `! Skipped the ${area.type} type on area ${id}: ${evaluation.typeError}\n`
    } else if (area.type === "stub") {
      areaLines += ` area ${id} stub\n`
    } else if (area.type === "nssa") {
      areaLines += ` area ${id} nssa\n`
    } else if (area.type === "totally-stub") {
      areaLines += ` area ${id} stub no-summary\n`
    }

    if (!area.authentication) continue
    const md5 = area.authMode === "message-digest"
    areaLines += ` area ${id} authentication${md5 ? " message-digest" : ""}\n`

    if (evaluation.keyWarning) {
      areaLines += `! Warning [area ${id}]: ${evaluation.keyWarning}\n`
      continue
    }
    const keyProblem = evaluation.keyError ?? evaluation.keyIdError
    if (keyProblem) {
      areaLines += `! Skipped the area ${id} key: ${keyProblem}\n`
      continue
    }

    const command = interfaceKeyCommand(area)
    for (const name of evaluation.invalidInterfaces) {
      interfaceBlocks += `! Skipped interface ${quoted(name)}: not an interface name such as GigabitEthernet0/1\n`
    }
    if (evaluation.interfaces.length === 0) {
      areaLines += `! area ${id}: put "${command}" under every interface in area ${id} (none listed here)\n`
      continue
    }
    for (const name of evaluation.interfaces) {
      const owner = keyed.get(name.toLowerCase())
      if (owner !== undefined) {
        interfaceBlocks += `! Skipped ${name} for area ${id}: already keyed for area ${owner}, and an interface sits in one area\n`
        continue
      }
      keyed.set(name.toLowerCase(), id)
      interfaceBlocks += `interface ${name}\n ${command}\n!\n`
    }
  }

  out += interfaceBlocks
  out += `router ospf ${config.processId.trim()}\n`

  const routerIdError = validateRouterId(config.routerId)
  if (routerIdError) {
    out += `! Skipped router-id ${quoted(config.routerId.trim())}: ${routerIdError}\n`
  } else if (config.routerId.trim()) {
    out += ` router-id ${config.routerId.trim()}\n`
  }

  if (config.defaultOriginate) {
    out += ` default-information originate\n`
  }

  config.networks.forEach((raw, index) => {
    if (!raw.address) return
    const evaluation = evaluations[index]
    const label = oneLine(raw.address || `entry ${index + 1}`)

    if (!evaluation?.isValid || !evaluation.network || !evaluation.wildcard) {
      out += `! Skipped network ${label}: ${evaluation?.error || "Invalid definition"}\n`
      return
    }

    const area = (raw.area || "0").trim()
    const areaError = validateAreaId(area)
    if (areaError) {
      out += `! Skipped network ${label}: area ${quoted(area)} is not an area ID. ${areaError}\n`
      return
    }

    evaluation.warnings.forEach((warning) => {
      out += `! Warning [${label}]: ${warning}\n`
    })

    out += ` network ${evaluation.network} ${evaluation.wildcard} area ${area}\n`
  })

  if (config.redistributeStatic) {
    out += ` redistribute static subnets\n`
  }

  if (config.redistributeConnected) {
    out += ` redistribute connected subnets\n`
  }

  for (const name of config.passiveInterfaces.flatMap(splitList)) {
    if (name.toLowerCase() === "default") {
      out += ` passive-interface default\n`
    } else if (isInterfaceName(name)) {
      out += ` passive-interface ${name}\n`
    } else {
      out += `! Skipped passive-interface ${quoted(name)}: not an interface name such as GigabitEthernet0/1\n`
    }
  }

  out += areaLines
  out += `!\n`

  return out
}

export function buildEigrpConfig(
  config: EIGRPConfig,
  evaluations: NetworkStatementEvaluation[]
): string {
  let out = `! EIGRP Configuration\n`

  if (!config.asNumber.trim()) {
    out += `! Autonomous system number is required: "router eigrp <1-65535>"\n`
    return out
  }

  out += `router eigrp ${config.asNumber}\n`

  if (config.routerId) {
    out += ` eigrp router-id ${config.routerId}\n`
  }

  config.networks.forEach((raw, index) => {
    if (!raw.address) return
    const evaluation = evaluations[index]
    const label = raw.address || `entry ${index + 1}`

    if (!evaluation?.isValid || !evaluation.network || !evaluation.wildcard) {
      out += `! Skipped network ${label}: ${evaluation?.error || "Invalid definition"}\n`
      return
    }

    evaluation.warnings.forEach((warning) => {
      out += `! Warning [${label}]: ${warning}\n`
    })

    out += ` network ${evaluation.network} ${evaluation.wildcard}\n`
  })

  if (!config.autoSummary) {
    out += ` no auto-summary\n`
  }

  if (config.variance !== "1") {
    out += ` variance ${config.variance}\n`
  }

  if (config.maximumPaths !== "4") {
    out += ` maximum-paths ${config.maximumPaths}\n`
  }

  if (config.redistributeStatic) {
    out += ` redistribute static\n`
  }

  if (config.redistributeConnected) {
    out += ` redistribute connected\n`
  }

  config.passiveInterfaces.forEach((intf) => {
    if (intf) out += ` passive-interface ${intf}\n`
  })

  out += `!\n`
  return out
}

export function buildStaticRoutesConfig(
  routes: StaticRoute[],
  evaluations: StaticRouteEvaluation[]
): string {
  let out = `! Static Routes Configuration\n`

  routes.forEach((route, index) => {
    const evaluation = evaluations[index]
    if (!evaluation) return

    if (!evaluation.isValid || !evaluation.destination || !evaluation.mask) {
      if (route.destination || route.mask) {
        out += `! Skipped static route ${route.destination || `entry ${index + 1}`}: ${
          evaluation.error || "Invalid definition"
        }\n`
      }
      return
    }

    evaluation.warnings.forEach((warning) => {
      out += `! Warning [${route.destination || `entry ${index + 1}`}]: ${warning}\n`
    })

    // ip route prefix mask {ip-address | interface [ip-address]} [distance]
    // [permanent | track number]
    let routeCmd = `ip route ${evaluation.destination} ${evaluation.mask}`

    if (evaluation.exitInterface) {
      routeCmd += ` ${evaluation.exitInterface}`
    }

    if (evaluation.nextHop) {
      routeCmd += ` ${evaluation.nextHop}`
    }

    const distance = Number.parseInt(route.adminDistance || "1", 10)
    if (!isNaN(distance) && distance !== 1) {
      routeCmd += ` ${distance}`
    }

    const track = route.track.trim()
    if (track) {
      routeCmd += ` track ${track}`
    } else if (route.permanent) {
      routeCmd += " permanent"
    }

    out += `${routeCmd}\n`

    if (route.description) {
      out += `! ${route.description}\n`
    }
  })

  return out
}

export interface AdministrativeDistance {
  protocol: string
  distance: number
  description: string
}

// Cisco "Route Selection in Cisco Routers" (document ID 8651), default
// administrative distances
export const administrativeDistances: AdministrativeDistance[] = [
  { protocol: "Connected Interface", distance: 0, description: "Directly connected networks" },
  { protocol: "Static Route", distance: 1, description: "Manually configured routes" },
  { protocol: "EIGRP Summary", distance: 5, description: "EIGRP summary routes" },
  { protocol: "External BGP", distance: 20, description: "Routes from external BGP peers" },
  { protocol: "Internal EIGRP", distance: 90, description: "EIGRP internal routes" },
  { protocol: "IGRP", distance: 100, description: "Interior Gateway Routing Protocol (legacy)" },
  { protocol: "OSPF", distance: 110, description: "Open Shortest Path First" },
  { protocol: "IS-IS", distance: 115, description: "Intermediate System to Intermediate System" },
  { protocol: "RIP", distance: 120, description: "Routing Information Protocol" },
  { protocol: "EGP", distance: 140, description: "Exterior Gateway Protocol (legacy)" },
  { protocol: "ODR", distance: 160, description: "On-Demand Routing" },
  { protocol: "External EIGRP", distance: 170, description: "EIGRP external routes" },
  { protocol: "Internal BGP", distance: 200, description: "Routes from internal BGP peers" },
  { protocol: "Unknown", distance: 255, description: "Never installed in the routing table" },
]
