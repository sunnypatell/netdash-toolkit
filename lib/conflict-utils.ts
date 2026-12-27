import { writeMac } from "@/lib/mac-format"
import type { Finding } from "@/lib/findings"
import type { Listing, ListingEntry } from "@/lib/oui/listing"
import { isGroup } from "@/lib/oui/describe"
import { knownUse } from "@/lib/oui/special"

// one device's claim on an address, with everywhere it was seen
export interface Holder {
  hex: string
  sightings: ListingEntry[]
}

export type Conflict =
  // several devices answer for one address
  | { kind: "address"; ip: string; holders: Holder[] }
  // the dhcp server gave the address to someone else
  | { kind: "lease"; ip: string; users: Holder[]; leased: Holder }
  | { kind: "leases"; ip: string; holders: Holder[] }
  | { kind: "refused"; ip: string; line: number }
  // one device answers for several ipv4 addresses
  | { kind: "many"; hex: string; ips: string[]; gateway: string | null }
  // one address learned on several ports of one switch
  | { kind: "ports"; hex: string; ports: string[]; from?: string }
  | { kind: "self-assigned"; ips: string[] }

export interface ConflictReport {
  conflicts: Conflict[]
  // device entries, without broadcast and multicast rows
  entries: ListingEntry[]
  addresses: number
  devices: number
  // addresses listed more than once, which is what a duplicate can be found in
  compared: number
  // broadcast and multicast rows left out
  skipped: number
}

const isIPv4 = (ip: string) => ip.includes(".") && !ip.includes(":")
const isGroupIp = (ip: string) =>
  isIPv4(ip) ? Number(ip.split(".")[0]) >= 224 || ip === "0.0.0.0" : /^ff/i.test(ip)
const isLinkLocal6 = (ip: string) => /^fe[89ab]/i.test(ip)

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string | undefined): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    if (key === undefined) continue
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

const holdersOf = (entries: readonly ListingEntry[]): Holder[] =>
  [...groupBy(entries, ({ hex }) => hex)].map(([hex, sightings]) => ({ hex, sightings }))

// link-local ipv6 only has to be unique per link, so each interface is a separate question
const scopeOf = ({ ip, where, from }: ListingEntry) =>
  ip && isLinkLocal6(ip) ? `${ip} ${from ?? ""} ${where ?? ""}` : ip

const network24 = (ip: string) => ip.replace(/\.\d+$/, "")

// .1 and .254 are where most people put the router
function gatewayAmong(ips: readonly string[]): string | null {
  return (
    ips.find(
      (ip) =>
        /\.(?:1|254)$/.test(ip) &&
        ips.some((other) => other !== ip && network24(other) === network24(ip))
    ) ?? null
  )
}

export function findConflicts(listing: Listing): ConflictReport {
  const entries = listing.entries.filter(({ hex, ip }) => !isGroup(hex) && !(ip && isGroupIp(ip)))
  const conflicts: Conflict[] = []
  const byAddress = groupBy(entries, scopeOf)

  for (const group of byAddress.values()) {
    const ip = group[0].ip ?? ""
    const live = holdersOf(group.filter(({ source }) => source !== "lease"))
    const leased = holdersOf(group.filter(({ source }) => source === "lease"))
    if (live.length > 1) conflicts.push({ kind: "address", ip, holders: live })
    if (leased.length > 1) conflicts.push({ kind: "leases", ip, holders: leased })
    // a clash already names everyone involved, so the lease would only repeat it
    else if (live.length === 1 && leased.length === 1 && live[0].hex !== leased[0].hex) {
      conflicts.push({ kind: "lease", ip, users: live, leased: leased[0] })
    }
  }

  for (const { ip, line } of listing.refused) conflicts.push({ kind: "refused", ip, line })

  for (const [hex, group] of groupBy(entries, ({ hex }) => hex)) {
    // several ipv6 addresses per device is how ipv6 works, so only ipv4 is counted
    const ips = [
      ...new Set(
        group.flatMap(({ ip, source }) => (ip && isIPv4(ip) && source !== "lease" ? [ip] : []))
      ),
    ]
    if (ips.length > 1) conflicts.push({ kind: "many", hex, ips, gateway: gatewayAmong(ips) })

    const learned = group.filter(({ source }) => source === "port")
    for (const seen of groupBy(
      learned,
      ({ from, vlan }) => `${from ?? ""}|${vlan ?? ""}`
    ).values()) {
      const ports = [...new Set(seen.flatMap(({ where }) => (where ? [where] : [])))]
      if (ports.length > 1) conflicts.push({ kind: "ports", hex, ports, from: seen[0].from })
    }
  }

  const selfAssigned = [
    ...new Set(entries.flatMap(({ ip }) => (ip?.startsWith("169.254.") ? [ip] : []))),
  ]
  if (selfAssigned.length > 0) conflicts.push({ kind: "self-assigned", ips: selfAssigned })

  return {
    conflicts,
    entries,
    addresses: new Set(entries.flatMap(({ ip }) => (ip ? [ip] : []))).size,
    devices: new Set(entries.map(({ hex }) => hex)).size,
    compared: [...byAddress.values()].filter((group) => group.length > 1).length,
    skipped: listing.entries.length - entries.length,
  }
}

const mac = (hex: string) => writeMac(hex, "colon")
const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

function listOf(items: readonly string[], most = 6): string {
  const shown = items.slice(0, most)
  const rest = items.length - shown.length
  if (rest > 0) return `${shown.join(", ")} and ${rest} more`
  return shown.length > 1
    ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
    : (shown[0] ?? "")
}

export interface Names {
  // who made the device behind an address, when that is known
  vendorOf: (hex: string) => string | undefined
}

// the switch port is what turns an address into a cable somebody can follow
function portOf(hex: string, entries: readonly ListingEntry[]): string | undefined {
  const learned = entries.find(
    (entry) => entry.hex === hex && entry.source === "port" && entry.where
  )
  if (!learned) return undefined
  const vlan = learned.vlan ? `, VLAN ${learned.vlan}` : ""
  return `${learned.where}${learned.from ? ` on ${learned.from}` : ""}${vlan}`
}

function describeHolder({ hex, sightings }: Holder, report: ConflictReport, names: Names): string {
  const vendor = names.vendorOf(hex)
  const host = sightings.find((entry) => entry.host)?.host
  const port = portOf(hex, report.entries)
  const seen = sightings.map(({ line, from }) => (from ? `${line} (${from})` : String(line)))
  return [
    `${mac(hex)}${vendor ? ` ${vendor}` : ""}`,
    host && `name ${host}`,
    port && `port ${port}`,
    `${seen.length === 1 ? "line" : "lines"} ${listOf(seen, 3)}`,
  ]
    .filter(Boolean)
    .join(", ")
}

// asks the switch only about devices whose port the paste does not already show
function findPortCommands(holders: readonly Holder[], report: ConflictReport): string | undefined {
  const unknown = holders.filter(({ hex }) => !portOf(hex, report.entries))
  if (unknown.length === 0) return undefined
  return unknown
    .map(({ hex }) => `show mac address-table address ${writeMac(hex, "cisco")}`)
    .join("\n")
}

function explainClash(ip: string, holders: readonly Holder[], report: ConflictReport): string {
  const parts = [
    "Traffic for this address goes to whichever device answered last, so connections drop at random.",
  ]
  const virtual = holders.map(({ hex }) => knownUse(hex)).find((use) => use?.kind === "protocol")
  if (virtual) {
    parts.push(
      `One of them is ${virtual.what}, so look for a host that took the shared gateway address, or a router that answers with its own address.`
    )
  }
  const others = holders.flatMap(({ hex }) => {
    const more = report.conflicts.find((item) => item.kind === "many" && item.hex === hex)
    return more?.kind === "many" ? [{ hex, ips: more.ips.filter((other) => other !== ip) }] : []
  })
  if (others.length > 0) {
    parts.push(
      `${mac(others[0].hex)} also answers for ${listOf(others[0].ips, 3)}. A router may do that, but so does a machine that intercepts traffic by ARP spoofing.`
    )
  }
  // two interfaces of one device can sit on networks that reuse a range
  const seen = holders.flatMap(({ sightings }) => sightings).filter(({ where }) => where)
  if (seen.some((a) => seen.some((b) => a.from === b.from && a.where !== b.where))) {
    parts.push(
      "If the interfaces are separate networks that reuse the same range, nothing is wrong."
    )
  }
  parts.push(
    "If the readings were taken far apart, the address may have moved to a new device. Otherwise find both, give one another address, and clear the ARP cache."
  )
  return parts.join(" ")
}

function toFinding(conflict: Conflict, report: ConflictReport, names: Names): Finding {
  const vendor = (hex: string) => {
    const name = names.vendorOf(hex)
    return name ? ` (${name})` : ""
  }
  switch (conflict.kind) {
    case "address":
      return {
        id: `address-${conflict.ip}-${conflict.holders.map(({ hex }) => hex).join("-")}`,
        severity: "broken",
        title: `${conflict.ip} is used by ${count(conflict.holders.length, "device")}`,
        evidence: conflict.holders
          .map((holder) => describeHolder(holder, report, names))
          .join("; "),
        why: explainClash(conflict.ip, conflict.holders, report),
        fix: findPortCommands(conflict.holders, report),
      }
    case "refused":
      return {
        id: `refused-${conflict.ip}`,
        severity: "broken",
        title: `The DHCP server set ${conflict.ip} aside as already in use`,
        evidence: `line ${conflict.line}`,
        why: "The server, or the device it offered this address to, found something already using it, usually a device with an address set by hand. Find it in the ARP table, then reserve the address or take it out of the pool.",
      }
    case "leases":
      return {
        id: `leases-${conflict.ip}`,
        severity: "risk",
        title: `${conflict.ip} is leased to ${count(conflict.holders.length, "device")}`,
        evidence: conflict.holders
          .map((holder) => describeHolder(holder, report, names))
          .join("; "),
        why: "Two DHCP servers with overlapping pools do this. An export that includes old leases looks the same, and this one has no dates to tell them apart.",
      }
    case "lease":
      return {
        id: `lease-${conflict.ip}`,
        severity: "risk",
        title: `${conflict.ip} is in use by a device that does not hold its lease`,
        evidence: `in use: ${describeHolder(conflict.users[0], report, names)}; leased to: ${describeHolder(conflict.leased, report, names)}`,
        why: "Usually someone set this address by hand inside the DHCP range, and the leased device will clash with it when it returns. Reserve the address or take it out of the pool. A lease list older than the ARP table can also cause this.",
        fix: findPortCommands(conflict.users, report),
      }
    case "many": {
      const use = knownUse(conflict.hex)
      const shared = use?.kind === "protocol"
      return {
        id: `many-${conflict.hex}`,
        severity: conflict.gateway && !shared ? "risk" : "info",
        title: `${mac(conflict.hex)}${vendor(conflict.hex)} answers for ${conflict.ips.length} addresses`,
        evidence: listOf(conflict.ips, 12),
        why: shared
          ? `It is ${use.what}, which is meant to stand for several addresses.`
          : conflict.gateway
            ? `Normal if this is a router with several addresses or with proxy ARP on. ${conflict.gateway} looks like a gateway, so if the others are ordinary hosts, check for ARP spoofing.`
            : "Normal for a router, a firewall with proxy ARP, a server with several addresses, or a virtual machine host. Worth a look if it should be a single device.",
      }
    }
    case "ports":
      return {
        id: `ports-${conflict.hex}-${conflict.from ?? ""}-${conflict.ports.join("-")}`,
        severity: conflict.from ? "risk" : "info",
        title: `${mac(conflict.hex)}${vendor(conflict.hex)} is on ${conflict.ports.length} switch ports`,
        evidence: listOf(conflict.ports, 12),
        why: conflict.from
          ? `One switch should learn an address on one port. On ${conflict.from} this means a loop, a cloned address, or a device that moved between two readings.`
          : "Normal when the tables come from different switches, because each one sees it on its own uplink. On a single switch it means a loop or a cloned address.",
      }
    case "self-assigned":
      return {
        id: "self-assigned",
        severity: "info",
        title: `${count(conflict.ips.length, "device has", "devices have")} a self-assigned address`,
        evidence: listOf(conflict.ips, 12),
        why: "A device picks a 169.254 address when no DHCP server answers, and Windows also falls back to one after it detects a duplicate.",
      }
  }
}

export function conflictFindings(report: ConflictReport, names: Names): Finding[] {
  return report.conflicts.map((conflict) => toFinding(conflict, report, names))
}

export interface Verdict {
  sentence: string
  // what the pasted text cannot show, when it cannot
  caution?: string
}

export function conflictVerdict(report: ConflictReport): Verdict {
  const ipsOf = (...kinds: Conflict["kind"][]) => [
    ...new Set(
      report.conflicts.flatMap((item) =>
        kinds.includes(item.kind) && "ip" in item ? [item.ip] : []
      )
    ),
  ]
  const clashes = ipsOf("address")
  const refused = ipsOf("refused")
  const leases = ipsOf("lease", "leases")
  const read = count(report.entries.length, "entry", "entries")
  if (clashes.length > 0) {
    return {
      sentence: `${listOf(clashes, 3)} ${clashes.length === 1 ? "is" : "are"} used by more than one device.`,
    }
  }
  if (refused.length > 0) {
    return { sentence: `The DHCP server set ${listOf(refused, 3)} aside as already in use.` }
  }
  if (leases.length > 0) {
    return {
      sentence: `No address answers twice, but ${count(leases.length, "DHCP lease does", "DHCP leases do")} not match.`,
    }
  }
  if (report.addresses === 0) {
    return {
      sentence: `${count(report.devices, "hardware address", "hardware addresses")} read, but no IP addresses.`,
      caution: "Add an ARP table, which pairs the two, to check for duplicate IP addresses.",
    }
  }
  if (report.compared === 0) {
    return {
      sentence: `No duplicates in ${read}, but this list cannot rule them out.`,
      caution:
        "A device remembers only the last answer for each address, so one ARP table never shows two. Paste a second reading under the first: from another router or switch, the DHCP leases, or the same table a few minutes later.",
    }
  }
  return {
    sentence: `No duplicates in ${read}. ${count(report.compared, "address was", "addresses were")} listed more than once and matched every time.`,
  }
}

// the hardware addresses worth naming in the findings
export function involvedDevices(report: ConflictReport): string[] {
  return report.conflicts.flatMap((conflict) => {
    switch (conflict.kind) {
      case "address":
      case "leases":
        return conflict.holders.map(({ hex }) => hex)
      case "lease":
        return [...conflict.users.map(({ hex }) => hex), conflict.leased.hex]
      case "many":
      case "ports":
        return [conflict.hex]
      default:
        return []
    }
  })
}
