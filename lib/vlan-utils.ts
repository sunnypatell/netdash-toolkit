// VLAN management utilities and switch configuration generators

import { cidrToRange, expandIPv6, isValidCIDR, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"

export interface VLAN {
  id: number
  name: string
  purpose?: string
  subnets: string[]
  description?: string
}

export interface SwitchPort {
  name: string
  description?: string
  mode: "access" | "trunk"
  accessVlan?: number
  allowedVlans?: string
  nativeVlan?: number
}

export interface VLANValidationResult {
  isValid: boolean
  errors: string[]
  warnings: string[]
}

export interface ConfigTemplate {
  vendor: "cisco-ios" | "aruba-cx"
  type: "access" | "trunk"
  config: string
}

// ieee 802.1q: the VID is 12 bits, but VID 0 means "priority tag, no VLAN" and
// VID 4095 is reserved for implementation use, leaving 1-4094 assignable
export const VLAN_ID_MIN = 1
export const VLAN_ID_MAX = 4094
export const STANDARD_RESERVED_VLAN_IDS: readonly number[] = [0, 4095]

// tag sizes in bytes: a C-TAG is TPID + TCI, and 802.1ad stacks an S-TAG on top
export const VLAN_TAG_BYTES = { "802.1Q": 4, "802.1ad": 8 } as const

export function isStandardReservedVLAN(id: number): boolean {
  return STANDARD_RESERVED_VLAN_IDS.includes(id)
}

// VLAN ID validation
export function isValidVLANId(id: number): boolean {
  return Number.isInteger(id) && id >= VLAN_ID_MIN && id <= VLAN_ID_MAX
}

export function isReservedVLAN(
  id: number,
  reservedList: number[] = [1, 1002, 1003, 1004, 1005]
): boolean {
  return reservedList.includes(id)
}

export function validateVLAN(vlan: VLAN, existingVLANs: VLAN[] = []): VLANValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  if (!isValidVLANId(vlan.id)) {
    errors.push(
      isStandardReservedVLAN(vlan.id)
        ? `VLAN ID ${vlan.id} is reserved by IEEE 802.1Q (0 is the priority tag, 4095 is reserved for implementation use)`
        : `VLAN ID ${vlan.id} is invalid (must be ${VLAN_ID_MIN}-${VLAN_ID_MAX})`
    )
  }

  if (isReservedVLAN(vlan.id)) {
    warnings.push(`VLAN ${vlan.id} is reserved (default or legacy VLAN)`)
  }

  const duplicate = existingVLANs.find((v) => v.id === vlan.id)
  if (duplicate) {
    errors.push(`VLAN ID ${vlan.id} already exists (${duplicate.name})`)
  }

  if (!vlan.name || vlan.name.trim().length === 0) {
    errors.push("VLAN name is required")
  } else if (/\s/.test(vlan.name)) {
    // ios "name" takes a single token; spaces generate an invalid config
    errors.push(`VLAN name "${vlan.name}" must not contain spaces`)
  } else if (vlan.name.length > 32) {
    warnings.push("VLAN name should be 32 characters or less")
  }

  for (const subnet of vlan.subnets) {
    if (!isValidCIDR(subnet)) {
      errors.push(`Invalid subnet format: ${subnet}`)
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  }
}

const MAX_IPV6 = (1n << 128n) - 1n

const ipv6ToBigInt = (ip: string): bigint => {
  const expanded = expandIPv6(ip)
  return expanded.split(":").reduce<bigint>((acc, part) => {
    const value = BigInt(`0x${part}`)
    return (acc << 16n) + value
  }, 0n)
}

const ipv6CidrRange = (cidr: string): { start: bigint; end: bigint } => {
  const [ip, prefixStr] = cidr.split("/")
  const prefix = Number.parseInt(prefixStr ?? "", 10)
  if (isNaN(prefix) || prefix < 0 || prefix > 128) {
    throw new Error("Invalid IPv6 prefix length")
  }

  const base = ipv6ToBigInt(ip)
  const hostBits = BigInt(128 - prefix)
  const hostMask = hostBits === 0n ? 0n : (1n << hostBits) - 1n
  const network = base & (MAX_IPV6 ^ hostMask)
  const end = network + hostMask

  return { start: network, end }
}

const rangesOverlap = <T extends number | bigint>(
  aStart: T,
  aEnd: T,
  bStart: T,
  bEnd: T
): boolean => {
  return aStart <= bEnd && bStart <= aEnd
}

export function checkSubnetOverlaps(
  vlans: VLAN[]
): Array<{ vlan1: VLAN; vlan2: VLAN; subnet: string }> {
  const overlaps: Array<{ vlan1: VLAN; vlan2: VLAN; subnet: string }> = []

  for (let i = 0; i < vlans.length; i++) {
    for (let j = i + 1; j < vlans.length; j++) {
      const vlan1 = vlans[i]
      const vlan2 = vlans[j]

      for (const subnet1 of vlan1.subnets) {
        for (const subnet2 of vlan2.subnets) {
          if (!subnet1 || !subnet2) continue

          if (subnet1 === subnet2) {
            overlaps.push({ vlan1, vlan2, subnet: subnet1 })
            continue
          }

          if (isValidCIDR(subnet1) && isValidCIDR(subnet2)) {
            const [ip1] = subnet1.split("/")
            const [ip2] = subnet2.split("/")

            try {
              if (isValidIPv4(ip1) && isValidIPv4(ip2)) {
                const range1 = cidrToRange(subnet1)
                const range2 = cidrToRange(subnet2)

                if (rangesOverlap(range1.start, range1.end, range2.start, range2.end)) {
                  overlaps.push({ vlan1, vlan2, subnet: `${subnet1} ↔ ${subnet2}` })
                }
              } else if (isValidIPv6(ip1) && isValidIPv6(ip2)) {
                const range1 = ipv6CidrRange(subnet1)
                const range2 = ipv6CidrRange(subnet2)

                if (rangesOverlap(range1.start, range1.end, range2.start, range2.end)) {
                  overlaps.push({ vlan1, vlan2, subnet: `${subnet1} ↔ ${subnet2}` })
                }
              }
            } catch {
              // unparseable cidr falls back to string comparison
            }
          }
        }
      }
    }
  }

  return overlaps
}

// accepts "10,20,30-35,100"
export function parseVLANList(vlanString: string): number[] {
  const vlans: number[] = []
  const parts = vlanString.split(",").map((s) => s.trim())

  for (const part of parts) {
    if (part.includes("-")) {
      const [start, end] = part.split("-").map((s) => Number.parseInt(s.trim()))
      // check the endpoints before expanding: walking 1-1000000000 to filter it froze the tab
      if (isValidVLANId(start) && isValidVLANId(end) && start <= end) {
        for (let i = start; i <= end; i++) {
          vlans.push(i)
        }
      }
    } else {
      const vlanId = Number.parseInt(part)
      if (!isNaN(vlanId) && isValidVLANId(vlanId)) {
        vlans.push(vlanId)
      }
    }
  }

  return [...new Set(vlans)].sort((a, b) => a - b)
}

// re-emit a parsed vlan list as a compact, cli-safe string (e.g. "10,20,30-35")
function normalizeVLANList(vlanString: string): string {
  const ids = parseVLANList(vlanString)
  if (ids.length === 0) {
    throw new Error(`Invalid allowed VLAN list: ${vlanString}`)
  }

  const ranges: string[] = []
  let start = ids[0]
  let prev = ids[0]
  for (const id of ids.slice(1)) {
    if (id === prev + 1) {
      prev = id
      continue
    }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = id
    prev = id
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`)

  return ranges.join(",")
}

export function generateCiscoAccessConfig(port: SwitchPort): string {
  if (port.mode !== "access" || !port.accessVlan) {
    throw new Error("Access port must have access VLAN specified")
  }

  let config = `interface ${port.name}\n`
  if (port.description) {
    config += ` description ${port.description}\n`
  }
  config += ` switchport mode access\n`
  config += ` switchport access vlan ${port.accessVlan}\n`
  config += ` spanning-tree portfast\n`
  config += ` no shutdown\n`

  return config
}

export function generateCiscoTrunkConfig(port: SwitchPort): string {
  if (port.mode !== "trunk") {
    throw new Error("Port must be configured as trunk")
  }

  let config = `interface ${port.name}\n`
  if (port.description) {
    config += ` description ${port.description}\n`
  }
  // no "encapsulation dot1q" line: dot1q-only platforms (3650/3850/cat9k, nexus)
  // reject it, while platforms that still need it default to dot1q anyway
  config += ` switchport mode trunk\n`

  if (port.nativeVlan) {
    config += ` switchport trunk native vlan ${port.nativeVlan}\n`
  }

  if (port.allowedVlans) {
    // validate/normalize instead of interpolating user input raw into the config
    config += ` switchport trunk allowed vlan ${normalizeVLANList(port.allowedVlans)}\n`
  }

  config += ` no shutdown\n`

  return config
}

export function generateArubaAccessConfig(port: SwitchPort): string {
  if (port.mode !== "access" || !port.accessVlan) {
    throw new Error("Access port must have access VLAN specified")
  }

  let config = `interface ${port.name}\n`
  if (port.description) {
    config += ` description ${port.description}\n`
  }
  config += ` no shutdown\n`
  // aos-cx ports default to routed; vlan commands are rejected without this
  config += ` no routing\n`
  config += ` vlan access ${port.accessVlan}\n`

  return config
}

export function generateArubaTrunkConfig(port: SwitchPort): string {
  if (port.mode !== "trunk") {
    throw new Error("Port must be configured as trunk")
  }

  let config = `interface ${port.name}\n`
  if (port.description) {
    config += ` description ${port.description}\n`
  }
  config += ` no shutdown\n`
  // aos-cx ports default to routed; vlan commands are rejected without this
  config += ` no routing\n`

  if (port.nativeVlan) {
    config += ` vlan trunk native ${port.nativeVlan}\n`
  }

  if (port.allowedVlans) {
    // validate/normalize instead of interpolating user input raw into the config
    config += ` vlan trunk allowed ${normalizeVLANList(port.allowedVlans)}\n`
  }

  return config
}

export function generateSwitchConfig(
  ports: SwitchPort[],
  vendor: "cisco-ios" | "aruba-cx",
  includeGlobalVlans = true,
  vlans: VLAN[] = []
): string {
  let config = ""

  if (includeGlobalVlans && vlans.length > 0) {
    if (vendor === "cisco-ios") {
      config += "! VLAN Configuration\n"
      for (const vlan of vlans) {
        // "description" is not a valid ios vlan sub-command; emit as comment
        if (vlan.description) {
          config += `! ${vlan.description}\n`
        }
        config += `vlan ${vlan.id}\n`
        config += ` name ${vlan.name}\n`
        config += "!\n"
      }
      config += "\n"
    } else {
      config += "! VLAN Configuration\n"
      for (const vlan of vlans) {
        config += `vlan ${vlan.id}\n`
        config += ` name ${vlan.name}\n`
        if (vlan.description) {
          config += ` description ${vlan.description}\n`
        }
      }
      config += "\n"
    }
  }

  config += "! Interface Configuration\n"
  for (const port of ports) {
    try {
      if (vendor === "cisco-ios") {
        if (port.mode === "access") {
          config += generateCiscoAccessConfig(port)
        } else {
          config += generateCiscoTrunkConfig(port)
        }
      } else {
        if (port.mode === "access") {
          config += generateArubaAccessConfig(port)
        } else {
          config += generateArubaTrunkConfig(port)
        }
      }
      config += "!\n"
    } catch (error) {
      config += `! Error configuring ${port.name}: ${error instanceof Error ? error.message : "Unknown error"}\n!\n`
    }
  }

  return config
}

export function validateTrunkConfig(port: SwitchPort, vlans: VLAN[]): VLANValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  if (port.mode !== "trunk") {
    return { isValid: true, errors, warnings }
  }

  // vlan 1 is the default vlan on every switch, listed here or not
  const vlanExists = (id: number) => id === 1 || vlans.some((v) => v.id === id)

  if (port.nativeVlan) {
    if (!vlanExists(port.nativeVlan)) {
      errors.push(`Native VLAN ${port.nativeVlan} does not exist`)
    }

    // vlan-hopping hygiene: native vlan 1 carries untagged traffic on every trunk
    if (port.nativeVlan === 1) {
      warnings.push("Native VLAN 1 is a VLAN-hopping risk; use a dedicated native VLAN")
    }

    // a native vlan pruned from the allowed list drops all untagged traffic
    if (port.allowedVlans) {
      const allowed = parseVLANList(port.allowedVlans)
      if (allowed.length > 0 && !allowed.includes(port.nativeVlan)) {
        errors.push(`Native VLAN ${port.nativeVlan} is not in the allowed VLAN list`)
      }
    }
  }

  if (port.allowedVlans) {
    try {
      const allowedVlanIds = parseVLANList(port.allowedVlans)
      for (const vlanId of allowedVlanIds) {
        if (!vlanExists(vlanId)) {
          warnings.push(`Allowed VLAN ${vlanId} does not exist in VLAN database`)
        }
      }
    } catch (error) {
      errors.push(`Invalid allowed VLANs format: ${port.allowedVlans}`)
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  }
}

export function exportVLANsToCSV(vlans: VLAN[]): string {
  const headers = ["VLAN ID", "Name", "Purpose", "Subnets", "Description"]
  const rows = vlans.map((vlan) => [
    vlan.id.toString(),
    vlan.name,
    vlan.purpose || "",
    vlan.subnets.join("; "),
    vlan.description || "",
  ])

  return [headers.join(","), ...rows.map((row) => row.map((cell) => `"${cell}"`).join(","))].join(
    "\n"
  )
}
