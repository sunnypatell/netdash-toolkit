import type { AclSpec } from "../model"
import { ASA_PLATFORM, EOS_PLATFORM, IOS_PLATFORM, NXOS_PLATFORM } from "./cisco"
import { FORTIOS_PLATFORM, PANOS_PLATFORM } from "./firewalls"
import { AWS_PLATFORM, AZURE_PLATFORM, WINDOWS_PLATFORM } from "./hosts"
import { JUNOS_PLATFORM } from "./junos"
import { IPTABLES_PLATFORM, NFTABLES_PLATFORM, PF_PLATFORM, ROUTEROS_PLATFORM } from "./linux"
import type { AclPlatform, PlatformOutput } from "./shared"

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
