import type { Finding } from "@/lib/findings"
import {
  addressToBigInt,
  contains,
  formatBlock,
  lastAddress,
  overlapPairs,
  rangeOf,
  widthOf,
} from "@/lib/net/cidr"
import { formatVlanIds } from "@/lib/vlan-utils"
import type { PortLine, Vlan, VlanSubnet } from "./model"
import { safeVlanName, type VlanPlatform } from "./platforms"
import { portNames, runNames } from "./ports"

// 1002 to 1005 are the fddi and token ring vlans every catalyst still carries
const LEGACY = [1002, 1003, 1004, 1005]

export const NAME_MAX = 32

const absent = (ids: readonly number[]) =>
  `VLAN${ids.length === 1 ? "" : "s"} ${formatVlanIds([...ids]).replaceAll(",", ", ")}, which ${ids.length === 1 ? "is" : "are"} not in the list`

const some = (items: readonly (string | number)[], limit = 4): string =>
  items.length <= limit
    ? items.join(", ")
    : `${items.slice(0, limit).join(", ")} and ${items.length - limit} more`

const named = (ids: readonly (string | number)[]): string =>
  `VLAN${ids.length === 1 ? "" : "s"} ${some(ids)}`

function gatewayProblem({ block, gateway }: VlanSubnet): string | null {
  const parsed = addressToBigInt(gateway)
  if (!parsed) return "is not an address"
  const point = { version: parsed.version, start: parsed.value, end: parsed.value }
  if (parsed.version !== block.version || !contains(rangeOf(block), point)) {
    return `is outside ${formatBlock(block)}`
  }
  if (block.version === 6 || widthOf(4) - block.prefix < 2) return null
  if (parsed.value === block.base) return "is the network address"
  return parsed.value === lastAddress(block) ? "is the broadcast address" : null
}

// Gi1/0/1 and GigabitEthernet1/0/1 are one port typed two ways
const sameName = (a: string, b: string): boolean => {
  const tail = (name: string) => name.replace(/^[a-z-]*/, "")
  return tail(a) === tail(b) && a[0] === b[0]
}

export function reviewPlan(
  vlans: readonly Vlan[],
  ports: readonly PortLine[],
  platform: VlanPlatform
): Finding[] {
  const findings: Finding[] = []
  const add = (finding: Finding) => findings.push(finding)
  const byId = new Map(vlans.map((vlan) => [vlan.id, vlan]))
  // every switch has vlan 1 whether or not the list says so
  const defined = (id: number) => id === 1 || byId.has(id)

  const held = new Set(
    ports.flatMap((port) => [port.access, port.voice, port.native].filter((id) => id !== null))
  )
  const wanted = [...new Set([...byId.keys(), ...held])]
  const withPorts = (ids: readonly number[]) =>
    ids.some((id) => held.has(id)) ? ", with every port set to it" : ""
  const legacy = wanted.filter((id) => LEGACY.includes(id))
  if (legacy.length > 0) {
    add({
      id: "legacy",
      severity: platform.reserved(legacy[0]) ? "broken" : "improve",
      title: `${named(legacy)} ${legacy.length === 1 ? "is" : "are"} reserved on Cisco switches for FDDI and Token Ring.`,
      why: platform.reserved(legacy[0])
        ? `The switch refuses it, so it is left out of the config${withPorts(legacy)}. Pick another ID.`
        : "This platform takes it, but a Cisco switch on the same trunk cannot.",
    })
  }
  const blocked = wanted.filter((id) => !LEGACY.includes(id) && platform.reserved(id))
  if (blocked.length > 0) {
    add({
      id: "reserved",
      severity: "broken",
      title: `${platform.label} keeps ${named(blocked)} for itself.`,
      why: `It is left out of the config${withPorts(blocked)}. Pick another ID.`,
    })
  }

  const names = new Map<string, Vlan[]>()
  for (const vlan of vlans.filter((item) => item.name)) {
    const key = (safeVlanName(vlan) || vlan.name).toLowerCase()
    names.set(key, [...(names.get(key) ?? []), vlan])
  }
  for (const same of names.values()) {
    if (same.length < 2) continue
    const alike = same.every((vlan) => vlan.name.toLowerCase() === same[0].name.toLowerCase())
    add({
      id: `name-${same[0].id}`,
      severity: "broken",
      title: `VLANs ${some(same.map((vlan) => vlan.id))} ${alike ? `share the name ${same[0].name}` : `come out with the same name, ${safeVlanName(same[0])}`}.`,
      why: `${alike ? "Most" : `Names are cut to ${NAME_MAX} characters without spaces or signs, and most`} switches refuse a second VLAN with the same name.`,
    })
  }
  for (const vlan of vlans.filter((item) => item.name.length > NAME_MAX)) {
    add({
      id: `long-${vlan.id}`,
      severity: "improve",
      title: `The name of VLAN ${vlan.id} is ${vlan.name.length} characters.`,
      why: `Switches take ${NAME_MAX}, so the config cuts it there.`,
    })
  }

  const subnets = vlans.flatMap((vlan) => vlan.subnets.map((subnet) => ({ vlan, subnet })))
  const { pairs } = overlapPairs(
    subnets.map(({ subnet }) => rangeOf(subnet.block)),
    null,
    20
  )
  for (const [first, second] of pairs) {
    const [a, b] = [subnets[first], subnets[second]]
    add({
      id: `overlap-${first}-${second}`,
      severity: "broken",
      title:
        a.vlan.id === b.vlan.id
          ? `VLAN ${a.vlan.id} lists two subnets that overlap.`
          : `VLAN ${a.vlan.id} and VLAN ${b.vlan.id} overlap.`,
      evidence: `${formatBlock(a.subnet.block)}  ${formatBlock(b.subnet.block)}`,
      why: "A router refuses the second one, or sends some hosts to the wrong VLAN.",
    })
  }
  for (const { vlan, subnet } of subnets) {
    const problem = gatewayProblem(subnet)
    if (!problem) continue
    add({
      id: `gateway-${vlan.id}-${formatBlock(subnet.block)}`,
      severity: "broken",
      title: `The gateway of VLAN ${vlan.id}, ${subnet.gateway}, ${problem}.`,
      why: "No host in that subnet could use it.",
    })
  }

  // the device name, and the line and name it came from
  const used = new Map<string, { line: number; own: string }>()
  const twice = new Map<string, { lines: [number, number]; own: string; translated: boolean }>()
  const accessIds = new Set<number>()
  for (const port of ports) {
    for (const id of [port.access, port.voice]) if (id !== null) accessIds.add(id)
    const own = port.runs.flatMap((run) => runNames(run))
    portNames(port.runs, platform.style).forEach((name, index) => {
      const before = used.get(name)
      const here = { line: port.line, own: own[index] }
      if (before === undefined) used.set(name, here)
      else if (!twice.has(name)) {
        twice.set(name, {
          lines: [before.line, here.line],
          own: before.own,
          translated: !sameName(before.own.toLowerCase(), here.own.toLowerCase()),
        })
      }
    })
    const missing = [port.access, port.voice].filter(
      (id): id is number => id !== null && !defined(id)
    )
    if (missing.length > 0) {
      add({
        id: `undefined-${port.line}`,
        severity: "broken",
        title: `${port.text} uses ${absent(missing)}.`,
        why: `Add ${missing.length === 1 ? "it" : "them"} above, or the port goes nowhere.`,
      })
    }
    if (port.voice !== null && port.voice === port.access) {
      add({
        id: `voice-${port.line}`,
        severity: "broken",
        title: `${port.text} has VLAN ${port.voice} for both data and voice.`,
        why: "The two must be different VLANs.",
      })
    }
    if (port.mode === "access") continue
    if (port.native !== null && !defined(port.native)) {
      add({
        id: `native-missing-${port.line}`,
        severity: "broken",
        title: `${port.text} has native ${absent([port.native])}.`,
        why: "Add it above so both ends of the link know it.",
      })
    }
    if (port.allowed === "all") continue
    const unknown = port.allowed.filter((id) => !defined(id))
    if (unknown.length > 0) {
      add({
        id: `allowed-${port.line}`,
        severity: "improve",
        title: `${port.text} allows ${absent(unknown)}.`,
        why: `Add ${unknown.length === 1 ? "it" : "them"} above, or take ${unknown.length === 1 ? "it" : "them"} off the trunk.`,
      })
    }
    const native = port.native === null ? undefined : byId.get(port.native)
    // an empty native vlan that is not allowed is the usual way to drop untagged frames on purpose
    if (
      native &&
      !port.allowed.includes(native.id) &&
      (native.subnets.length > 0 || ports.some((other) => other.access === native.id))
    ) {
      add({
        id: `native-${port.line}`,
        severity: "risk",
        title: `${port.text} does not allow its own native VLAN ${native.id}.`,
        why: `Hosts use VLAN ${native.id}, and this trunk drops their untagged frames.`,
        fix: `${port.text} trunk ${formatVlanIds([...port.allowed, native.id])} native ${native.id}`,
      })
    }
  }

  if (twice.size > 0) {
    const translated = [...twice.values()].some((port) => port.translated)
    const repeated = [...twice].map(([name, { own }]) => (translated ? name : own))
    const lines = [...new Set([...twice.values()].flatMap((port) => port.lines))]
    const where = `line${lines.length === 1 ? "" : "s"} ${some(lines)}`
    add({
      id: "ports",
      severity: "broken",
      title: `${some(repeated, 3)} ${repeated.length === 1 ? "is" : "are"} set twice, on ${where}.`,
      why: translated
        ? `Two different ports of yours get the same ${platform.label} name. Type the name this switch uses for one of them.`
        : "The later line wins on the switch. Keep one.",
    })
  }

  const trunks = ports.filter((port) => port.mode === "trunk")
  const natives = [...new Set(trunks.map((port) => port.native ?? 1))]
  if (natives.length > 1) {
    add({
      id: "native-differs",
      severity: "risk",
      title: `Your trunks use different native VLANs: ${some(natives)}.`,
      evidence: trunks.map((port) => `${port.text} native ${port.native ?? 1}`).join("  "),
      why: "Both ends of a link must agree, or untagged frames change VLAN on the way.",
    })
  } else if (natives[0] === 1) {
    add({
      id: "native-1",
      severity: "improve",
      title: "Your trunks use VLAN 1 as the native VLAN.",
      why: "Every unused port is in VLAN 1 by default, so a host there can reach the trunk untagged. Use an empty VLAN instead.",
    })
  }
  if (trunks.length > 0 && trunks.every((port) => port.allowed !== "all")) {
    const carried = new Set(trunks.flatMap((port) => (port.allowed === "all" ? [] : port.allowed)))
    const stranded = [...accessIds].filter((id) => defined(id) && !carried.has(id))
    if (stranded.length > 0) {
      add({
        id: "stranded",
        severity: "risk",
        title: `No trunk carries ${named(stranded.sort((a, b) => a - b))}.`,
        why: "Its ports can only reach each other on this switch.",
      })
    }
  }
  return findings
}
