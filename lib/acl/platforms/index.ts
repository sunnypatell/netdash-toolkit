import type { Finding } from "@/lib/findings"
import { reviewRules, testPacket, type Packet, type PacketVerdict } from "../analyse"
import { ICMP, type AclSpec, type ResolvedRule, type Rest } from "../model"
import { ASA_PLATFORM, EOS_PLATFORM, IOS_PLATFORM, NXOS_PLATFORM } from "./cisco"
import { FORTIOS_PLATFORM, PANOS_PLATFORM } from "./firewalls"
import { AWS_PLATFORM, AZURE_PLATFORM, WINDOWS_PLATFORM } from "./hosts"
import { JUNOS_PLATFORM } from "./junos"
import { IPTABLES_PLATFORM, NFTABLES_PLATFORM, PF_PLATFORM, ROUTEROS_PLATFORM } from "./linux"
import {
  familiesOf,
  listNumbers,
  savesDiscovery,
  type AclPlatform,
  type PlatformOutput,
} from "./shared"

export type { AclPlatform, PlatformOutput, RuleProblem } from "./shared"

export const ACL_PLATFORMS: readonly AclPlatform[] = [
  IOS_PLATFORM,
  NXOS_PLATFORM,
  ASA_PLATFORM,
  EOS_PLATFORM,
  JUNOS_PLATFORM,
  PANOS_PLATFORM,
  FORTIOS_PLATFORM,
  ROUTEROS_PLATFORM,
  IPTABLES_PLATFORM,
  NFTABLES_PLATFORM,
  PF_PLATFORM,
  AWS_PLATFORM,
  AZURE_PLATFORM,
  WINDOWS_PLATFORM,
]

export const platformById = (id: string): AclPlatform | null =>
  ACL_PLATFORMS.find((platform) => platform.id === id) ?? null

// it lands in a command, so a link must not be able to add words of its own
export const ifaceError = (iface: string): string | null =>
  /^[\w./:@+-]*(?: [\w./:@+-]+)*$/.test(iface) && iface.length <= 80
    ? null
    : "Use letters, digits and . / : - _ only."

export function buildAcl(platform: AclPlatform, spec: AclSpec): PlatformOutput | null {
  const iface = spec.iface.trim()
  if (platform.nameError(spec.name, spec.kind) !== null || ifaceError(iface) !== null) return null
  return platform.build({
    ...spec,
    iface,
    kind: platform.standard ? spec.kind : "extended",
    direction: platform.directions.includes(spec.direction)
      ? spec.direction
      : platform.directions[0],
  })
}

interface Held {
  rules: readonly ResolvedRule[]
  rest: Rest
  leftOut: ReadonlySet<number>
}

// what a config comes to, null when nothing could be written
function heldBy(spec: AclSpec, output: PlatformOutput | null): Held | null {
  if (output?.text === "" && output.problems.length > 0) return null
  const leftOut = new Set(output?.problems.map(({ number }) => number))
  const { rules, rest } = output?.applied ?? {
    rules: spec.rules.filter(({ number }) => !leftOut.has(number)),
    rest: spec.rest,
  }
  return { rules, rest, leftOut }
}

// the family a config covers and what happens to the other, where it is for one alone
function oneFamily({ otherFamily }: AclPlatform, spec: AclSpec) {
  const [family, ...more] = familiesOf(spec)
  return otherFamily && more.length === 0 ? { family, other: otherFamily } : undefined
}

// the review of the list, as far as the config holds it
export function reviewOnPlatform(
  platform: AclPlatform,
  spec: AclSpec,
  output = buildAcl(platform, spec),
  partial = false
): Finding[] {
  return reviewRules(spec.rules, spec.rest, {
    partial,
    allowOnly: platform.allowOnly,
    allowsOthers: platform.allowsOthers?.includes(spec.direction),
    outgoing: platform.sendsOut && spec.direction === "out",
    config: heldBy(spec, output) ?? undefined,
    // a rule that is not finished could still name the other family
    only: partial ? undefined : oneFamily(platform, spec),
  })
}

// the first match in the list, passing over the rules whose lines do not hold this packet
function testConfig(spec: AclSpec, packet: Packet, { rules, rest, leftOut }: Held) {
  const written = new Set(rules.map(({ number }) => number))
  const config = testPacket(rules, packet, rest)
  const passed: number[] = []
  let verdict: PacketVerdict = testPacket(spec.rules, packet, spec.rest)
  while (verdict.rule && verdict.rule.number !== config.rule?.number) {
    const { number } = verdict.rule
    // the default can do what a deny asks, so that rule needs no line
    const byDefault = !config.rule && verdict.action === "deny" && config.action === "deny"
    if (byDefault && !leftOut.has(number) && !written.has(number)) break
    passed.push(number)
    verdict = testPacket(
      spec.rules.filter((rule) => !passed.includes(rule.number)),
      packet,
      spec.rest
    )
  }
  const around = passed.filter((number) => written.has(number) && !leftOut.has(number))
  const without = passed.filter((number) => !around.includes(number))
  // no line of its own, but the last line was written around it
  const shaping = config.rule && leftOut.has(config.rule.number) ? config.rule : null
  const match = ({ length }: number[]) => (length === 1 ? "matches" : "match")
  const asides = [
    without.length > 0 &&
      `${listNumbers(without)} ${match(without)} this packet, but ${without.length === 1 ? "is" : "are"} not in this config.`,
    around.length > 0 &&
      `${listNumbers(around)} ${match(around)} this packet, but this config lets it past ${around.length === 1 ? "that rule" : "those rules"}. The notes under the config say why.`,
    shaping !== null &&
      `Rule ${shaping.number} has no line of its own, but because of it the last line leaves out IPv${shaping.family}.`,
  ].filter((aside) => aside !== false)
  return { verdict, asides, byDefault: config.rule === null }
}

// the list decides, except where the config does something of its own
export function testOnPlatform(
  platform: AclPlatform,
  spec: AclSpec,
  packet: Packet,
  output = buildAcl(platform, spec)
): PacketVerdict {
  const beside = (action: PacketVerdict["action"], because: string): PacketVerdict => ({
    action,
    rule: null,
    because,
    trace: [],
    assumedSourcePort: false,
  })
  const blind = platform.cannotFilter?.(packet, spec)
  if (blind) return beside(null, blind)
  const only = oneFamily(platform, spec)
  const left = only && only.family !== packet.version ? only.other : null
  const scope = `this config covers IPv${only?.family} only`
  if (left === "passes") {
    return beside("permit", `${scope} and IPv${packet.version} traffic passes it by.`)
  }
  const needsRule = packet.established ? platform.replyNeedsRule?.(packet) : null
  if (packet.established && platform.stateful && !needsRule) {
    return beside(
      "permit",
      `${platform.stateful} lets replies through for every connection it allowed.`
    )
  }
  if (left) {
    return beside(
      "deny",
      `${scope} and ${platform.stateful} denies IPv${packet.version} traffic that no policy allows.`
    )
  }
  // nothing was written, so all there is to test is the list
  const held = heldBy(spec, output)
  if (!held) {
    return {
      ...testPacket(spec.rules, packet, spec.rest),
      asides: ["This is what the rules say. There is no config yet that does it."],
    }
  }
  const { verdict, asides, byDefault } = testConfig(spec, packet, held)
  const discovery =
    packet.version === 6 &&
    packet.protocol === ICMP &&
    platform.discovery?.includes(packet.icmp?.type ?? -1)
  if (discovery && verdict.action === "deny" && savesDiscovery(spec, verdict.rule)) {
    return beside(
      "permit",
      "this config lets IPv6 neighbour discovery through, as IPv6 fails without it."
    )
  }
  if (verdict.action === "deny") {
    if (byDefault && platform.allowsOthers?.includes(spec.direction)) {
      asides.push("An allow rule that is already on this computer can still let it in.")
    }
    if (needsRule) asides.push(needsRule)
  }
  return { ...verdict, asides }
}
