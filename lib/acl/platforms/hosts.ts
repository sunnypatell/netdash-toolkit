import type { IpVersion } from "@/lib/net/cidr"
import { deniesAll, touches } from "../analyse"
import { TCP, UDP, type AclSpec, type PortRange, type ResolvedRule } from "../model"
import { formatEndpoints } from "../resolve"
import {
  LOCKOUT,
  anyPrefix,
  bothAny,
  gapIn,
  hasPorts,
  isAnyProtocol,
  isIcmp,
  join,
  lines,
  listNumbers,
  oneLine,
  plainName,
  portList,
  prefixesOf,
  shellQuoted,
  shellWord,
  splitStateful,
  stateful,
  type AclPlatform,
  type PlatformOutput,
  type RuleProblem,
} from "./shared"

// what an allow-only list does with a deny: nothing, unless a later rule would let the packet in
function laterPermit(rule: ResolvedRule, rules: readonly ResolvedRule[], spec: AclSpec) {
  const later = rules.find(
    (other) => other.number > rule.number && other.action === "permit" && touches(rule, other)
  )
  return later ? `rule ${later.number}` : spec.rest === "permit" ? "the last line" : null
}

const noNeed = (numbers: readonly number[]): string[] =>
  numbers.length === 0
    ? []
    : [
        `${listNumbers(numbers)} ${numbers.length === 1 ? "needs" : "need"} no line: nothing later permits that traffic, so it is already denied.`,
      ]

const familiesIn = (rule: ResolvedRule): IpVersion[] => (rule.family ? [rule.family] : [4, 6])

interface Permission {
  IpProtocol: string
  FromPort?: number
  ToPort?: number
  IpRanges?: Array<{ CidrIp: string; Description?: string }>
  Ipv6Ranges?: Array<{ CidrIpv6: string; Description?: string }>
}

const AWS_RULES = 60

function buildAws(spec: AclSpec): PlatformOutput {
  const inbound = spec.direction === "in"
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "AWS")))
  const permissions: Permission[] = []
  // one call may not name a permission twice, not even with another description
  const seen = new Set<string>()
  const add = ({ IpRanges = [], Ipv6Ranges = [], ...match }: Permission) => {
    const fresh = (cidr: string) => {
      const key = [match.IpProtocol, match.FromPort, match.ToPort, cidr].join(" ")
      return !seen.has(key) && seen.add(key)
    }
    const four = IpRanges.filter((range) => fresh(range.CidrIp))
    const six = Ipv6Ranges.filter((range) => fresh(range.CidrIpv6))
    if (four.length + six.length === 0) return
    permissions.push({
      ...match,
      ...(four.length > 0 && { IpRanges: four }),
      ...(six.length > 0 && { Ipv6Ranges: six }),
    })
  }
  const covered: number[] = []
  const scoped: ResolvedRule[] = []
  const logged = spec.rest === "deny-log" || spec.rules.some((rule) => rule.log)

  const peers = (prefixes: readonly string[], family: IpVersion, comment: string) => {
    // the api refuses any other character in a description
    const text = oneLine(comment.replace(/[^\w .:/()#,@[\]+=&;{}!$*-]/g, " "), 255)
    const note = text ? { Description: text } : {}
    return family === 4
      ? { IpRanges: prefixes.map((CidrIp) => ({ CidrIp, ...note })) }
      : { Ipv6Ranges: prefixes.map((CidrIpv6) => ({ CidrIpv6, ...note })) }
  }

  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    if (rule.action === "deny") {
      const permit = laterPermit(rule, written, spec)
      if (permit === null) covered.push(rule.number)
      else {
        problems.push({
          number: rule.number,
          message: `A security group can only allow, and ${permit} would let this traffic in. Narrow that rule, or use a network ACL.`,
        })
      }
      continue
    }
    if (rule.sourcePorts.length > 0) {
      problems.push({
        number: rule.number,
        message: "A security group cannot match the source port. Clear it to write this rule.",
      })
      continue
    }
    const [remote, local] = inbound
      ? [rule.sources, rule.destinations]
      : [rule.destinations, rule.sources]
    if (!local.some((endpoint) => endpoint.kind === "any")) scoped.push(rule)
    const ends = familiesIn(rule).map((family) => ({
      family,
      ranges: peers(prefixesOf(remote).list ?? [anyPrefix(family)], family, rule.comment),
    }))
    const both = Object.assign({}, ...ends.map(({ ranges }) => ranges)) as Partial<Permission>
    if (isAnyProtocol(rule)) add({ IpProtocol: "-1", ...both })
    else if (isIcmp(rule)) {
      for (const { family, ranges } of ends) {
        const types = rule.icmp[family]
        if (types === null) continue
        const list = types.length > 0 ? types : [{ type: -1, code: null }]
        for (const { type, code } of list) {
          add({
            IpProtocol: family === 4 ? "icmp" : "icmpv6",
            FromPort: type,
            ToPort: code ?? -1,
            ...ranges,
          })
        }
      }
    } else if (hasPorts(rule)) {
      const ports = rule.ports.length > 0 ? rule.ports : [{ from: 0, to: 65535 }]
      for (const protocol of rule.protocols) {
        for (const { from, to } of ports) {
          add({
            IpProtocol: protocol === TCP ? "tcp" : "udp",
            FromPort: from,
            ToPort: to,
            ...both,
          })
        }
      }
    } else {
      for (const protocol of rule.protocols) {
        add({ IpProtocol: String(protocol), ...both })
      }
    }
  }
  if (spec.rest === "permit") {
    add({
      IpProtocol: "-1",
      IpRanges: [{ CidrIp: anyPrefix(4) }],
      Ipv6Ranges: [{ CidrIpv6: anyPrefix(6) }],
    })
  }

  const count = permissions.reduce(
    (sum, { IpRanges = [], Ipv6Ranges = [] }) => sum + Math.max(IpRanges.length, Ipv6Ranges.length),
    0
  )
  const group = shellWord(spec.iface || "sg-0123456789abcdef0")
  return {
    text: permissions.length > 0 ? `${JSON.stringify(permissions, null, 2)}\n` : "",
    apply: `aws ec2 authorize-security-group-${inbound ? "ingress" : "egress"} --group-id ${group} --ip-permissions file://${spec.name}.json\n`,
    problems,
    notes: [
      `Save the rules as ${spec.name}.json first; the command reads that file.`,
      ...stateful("a security group", replies),
      ...noNeed(covered),
      ...(scoped.length > 0
        ? [
            `${listNumbers(scoped.map((rule) => rule.number))} ${scoped.length === 1 ? "names" : "name"} ${formatEndpoints(inbound ? scoped[0].destinations : scoped[0].sources)}${scoped.length > 1 ? " and others" : ""}. A security group covers whatever it is attached to, so attach this one to nothing else.`,
          ]
        : []),
      ...(logged ? ["Security groups do not log. VPC Flow Logs record what they reject."] : []),
      ...(!inbound
        ? ["A new group allows all outbound traffic. Revoke that rule, or these add nothing."]
        : []),
      ...(count > AWS_RULES
        ? [`This is ${count} rules, and a security group holds ${AWS_RULES} each way by default.`]
        : []),
    ],
  }
}

export const AWS_PLATFORM: AclPlatform = {
  id: "aws-sg",
  label: "AWS security group",
  directions: ["in", "out"],
  iface: "sg-0123456789abcdef0",
  ifaceLabel: "Security group ID",
  allowOnly: true,
  extension: "json",
  mime: "application/json",
  nameError: plainName(63),
  build: buildAws,
}

const AZURE_PROTOCOLS: Readonly<Record<number, string>> = {
  1: "Icmp",
  6: "Tcp",
  17: "Udp",
  50: "Esp",
  51: "Ah",
}

function buildAzure(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "Azure")))
  for (const rule of written) {
    if (isIcmp(rule)) {
      if (rule.family === 6) {
        problems.push({ number: rule.number, message: "An NSG cannot filter ICMP for IPv6." })
      } else if (rule.icmp[4]?.length !== 0) {
        problems.push({
          number: rule.number,
          message:
            "An NSG cannot match an ICMP message type. Leave the type blank for all of ICMP.",
        })
      }
    } else if (rule.protocols.some((protocol) => !AZURE_PROTOCOLS[protocol])) {
      problems.push({
        number: rule.number,
        message: "An NSG rule names tcp, udp, icmp, esp, ah or any, and nothing else.",
      })
    }
  }
  const group = shellWord(spec.iface || "my-resource-group")
  const usable = written.filter(
    (rule) => !problems.some((problem) => problem.number === rule.number)
  )
  const total = usable.reduce((sum, rule) => sum + Math.max(1, rule.protocols.length), 0)
  // priorities run from 100 to 4096, and the last one is taken by the final rule
  const step = Math.max(1, Math.min(10, Math.floor(3990 / Math.max(1, total))))
  let priority = 100

  const create = (
    name: string,
    order: number,
    action: ResolvedRule["action"],
    protocol: string,
    ends: { from: string; fromPorts: string; to: string; toPorts: string },
    comment = ""
  ) =>
    join(
      `az network nsg rule create --resource-group ${group} --nsg-name ${spec.name} --name ${name}`,
      `--priority ${order} --direction ${spec.direction === "in" ? "Inbound" : "Outbound"}`,
      `--access ${action === "permit" ? "Allow" : "Deny"} --protocol ${protocol}`,
      `--source-address-prefixes ${ends.from} --source-port-ranges ${ends.fromPorts}`,
      `--destination-address-prefixes ${ends.to} --destination-port-ranges ${ends.toPorts}`,
      comment && `--description ${shellQuoted(comment, 140)}`
    )
  const every = "'*'"
  const ports = (ranges: readonly PortRange[]) => portList(ranges).join(" ") || every

  const out = usable.flatMap((rule) => {
    const any = rule.family !== null && bothAny(rule) ? anyPrefix(rule.family) : every
    const ends = {
      from: prefixesOf(rule.sources).list?.join(" ") ?? any,
      fromPorts: ports(rule.sourcePorts),
      to: prefixesOf(rule.destinations).list?.join(" ") ?? any,
      toPorts: ports(rule.ports),
    }
    const protocols = isAnyProtocol(rule)
      ? [every]
      : rule.protocols.map((protocol) => AZURE_PROTOCOLS[protocol])
    return protocols.map((protocol) => {
      const suffix = protocols.length > 1 ? `-${protocol.toLowerCase()}` : ""
      const line = create(
        `${spec.name}-${rule.number}${suffix}`,
        priority,
        rule.action,
        protocol,
        ends,
        rule.comment
      )
      priority += step
      return line
    })
  })
  const all = { from: every, fromPorts: every, to: every, toPorts: every }
  out.push(
    create(`${spec.name}-last`, 4096, spec.rest === "permit" ? "permit" : "deny", every, all)
  )

  return {
    text: lines(out),
    apply: lines([
      `az network vnet subnet update --resource-group ${group} --vnet-name my-vnet --name my-subnet --network-security-group ${spec.name}`,
    ]),
    problems,
    notes: [
      ...stateful("an NSG", replies),
      ...(spec.rest !== "permit" && spec.direction === "in"
        ? [
            "The rule at 4096 also overrides the defaults that admit your virtual network and the load balancer. Permit AzureLoadBalancer above it if you use health probes.",
          ]
        : []),
      ...(spec.rest === "deny-log" || spec.rules.some((rule) => rule.log)
        ? ["NSG rules do not log. Turn on virtual network flow logs instead."]
        : []),
      `The NSG must exist first: az network nsg create --resource-group ${group} --name ${spec.name}`,
    ],
  }
}

export const AZURE_PLATFORM: AclPlatform = {
  id: "azure-nsg",
  label: "Azure NSG",
  directions: ["in", "out"],
  iface: "my-resource-group",
  ifaceLabel: "Resource group",
  extension: "sh",
  mime: "text/plain",
  nameError: plainName(60),
  build: buildAzure,
}

// powershell closes a string on a curly quote as well as a straight one
const psQuoted = (text: string, max = 200): string =>
  `'${oneLine(text, max).replace(/['\u2018\u2019\u201a\u201b]/g, "''")}'`

// the firewall refuses a /0, so all of one family is written as its two halves
const HALVES: Record<IpVersion, string> = { 4: "0.0.0.0/1,128.0.0.0/1", 6: "::/1,8000::/1" }

function buildWindows(spec: AclSpec): PlatformOutput {
  const inbound = spec.direction === "in"
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "Windows")))
  const covered: number[] = []
  const out: string[] = []
  const direction = inbound ? "Inbound" : "Outbound"

  const reasonToSkip = (rule: ResolvedRule): RuleProblem | "covered" | null => {
    if (rule.action === "permit") return null
    const earlier = written.find(
      (other) => other.number < rule.number && other.action === "permit" && touches(rule, other)
    )
    const needless = laterPermit(rule, written, spec) === null
    // a block is still worth writing: it beats the allow rules already on the machine
    if (!earlier) return needless && deniesAll(rule) ? "covered" : null
    if (needless) return "covered"
    return {
      number: rule.number,
      message: `Windows applies every block before any allow, so this would also stop what rule ${earlier.number} permits. Make the two rules apart.`,
    }
  }

  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    const skip = reasonToSkip(rule)
    if (skip === "covered") covered.push(rule.number)
    else if (skip) problems.push(skip)
    if (skip) continue

    const list = (endpoints: ResolvedRule["sources"]) => prefixesOf(endpoints).list?.join(",")
    const [local, remote] = inbound
      ? [list(rule.destinations), list(rule.sources)]
      : [list(rule.sources), list(rule.destinations)]
    const [localPorts, remotePorts] = inbound
      ? [rule.ports, rule.sourcePorts]
      : [rule.sourcePorts, rule.ports]
    const add = (label: string, protocol: string, ...extra: Array<string | false>) =>
      out.push(
        join(
          `New-NetFirewallRule -Group ${psQuoted(spec.name)} -DisplayName ${psQuoted(`${spec.name} ${label}`)}`,
          `-Direction ${direction} -Action ${rule.action === "permit" ? "Allow" : "Block"}`,
          `-Protocol ${protocol}`,
          local && `-LocalAddress ${local}`,
          (remote || (rule.family !== null && bothAny(rule) && !isIcmp(rule))) &&
            `-RemoteAddress ${remote || HALVES[rule.family ?? 4]}`,
          ...extra,
          spec.iface && `-InterfaceAlias ${psQuoted(spec.iface)}`,
          rule.comment && `-Description ${psQuoted(rule.comment)}`
        )
      )
    const label = String(rule.number)
    if (isAnyProtocol(rule)) add(label, "Any")
    else if (isIcmp(rule)) {
      const families = familiesIn(rule).filter((family) => rule.icmp[family] !== null)
      for (const family of families) {
        const types = rule.icmp[family] ?? []
        add(
          families.length > 1 ? `${label} IPv${family}` : label,
          `ICMPv${family}`,
          types.length > 0 &&
            `-IcmpType ${types.map(({ type, code }) => (code === null ? type : `'${type}:${code}'`)).join(",")}`
        )
      }
    } else {
      for (const protocol of rule.protocols) {
        const name = protocol === TCP ? "TCP" : protocol === UDP ? "UDP" : String(protocol)
        add(
          rule.protocols.length > 1 ? `${label} ${name}` : label,
          name,
          hasPorts(rule) && localPorts.length > 0 && `-LocalPort ${portList(localPorts).join(",")}`,
          hasPorts(rule) &&
            remotePorts.length > 0 &&
            `-RemotePort ${portList(remotePorts).join(",")}`
        )
      }
    }
  }
  const verdict = spec.rest === "permit" ? "Allow" : "Block"
  return {
    text: lines(out),
    apply: lines([
      join(
        `Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True -Default${direction}Action ${verdict}`,
        spec.rest === "deny-log" && "-LogBlocked True"
      ),
    ]),
    problems,
    notes: [
      ...stateful("Windows", replies),
      ...noNeed(covered),
      ...(inbound
        ? [
            spec.rest === "permit"
              ? "The last command turns off the block Windows keeps on all other inbound traffic, on public networks too."
              : LOCKOUT,
          ]
        : []),
      ...(!inbound && spec.rest !== "permit"
        ? [
            "Blocking outbound by default stops every program no rule allows, DNS and updates included.",
          ]
        : []),
      "The allow rules Windows and other programs added stay in force beside these.",
      ...(spec.rules.some((rule) => rule.log)
        ? ["Windows logs per profile, not per rule: Set-NetFirewallProfile -LogAllowed True."]
        : []),
      `Undo with Remove-NetFirewallRule -Group ${psQuoted(spec.name)}; Set-NetFirewallProfile -Profile Domain,Private,Public -Default${direction}Action ${inbound ? "Block" : "Allow"}`,
    ],
  }
}

export const WINDOWS_PLATFORM: AclPlatform = {
  id: "windows-firewall",
  label: "Windows Firewall",
  directions: ["in", "out"],
  iface: "",
  ifaceLabel: "Interface",
  extension: "ps1",
  mime: "text/plain",
  nameError: plainName(63),
  allowsOthers: ["in"],
  build: buildWindows,
}
