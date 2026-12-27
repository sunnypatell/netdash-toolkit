import { addressToBigInt, bigIntToAddress, type IpVersion } from "@/lib/net/cidr"
import { covers, deniesAll, hasPort, touches, type Packet } from "../analyse"
import { ICMP, PORT_MAX, TCP, UDP, type AclSpec, type PortRange, type ResolvedRule } from "../model"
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
  needsDiscovery,
  oneLine,
  plainName,
  portList,
  prefixesOf,
  reachesLink,
  shellQuoted,
  shellWord,
  splitStateful,
  stateful,
  type AclPlatform,
  type PlatformOutput,
} from "./shared"

// what an allow-only list does with a deny: nothing, unless a later rule would let the packet in
function laterPermit(rule: ResolvedRule, rules: readonly ResolvedRule[], restLetsIn: boolean) {
  const later = rules.find(
    (other) => other.number > rule.number && other.action === "permit" && touches(rule, other)
  )
  return later ? `rule ${later.number}` : restLetsIn ? "the last line" : null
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

// the ports a dhcp client hears from and at, and the ones it asks from and to
const DHCP = {
  Inbound: { 4: [67, 68], 6: [547, 546] },
  Outbound: { 4: [68, 67], 6: [546, 547] },
} as const

// the cloud's own dhcp server, which a machine asks and hears from as a client
function isCloudDhcp({ version, protocol, sourcePort, port }: Packet, { direction }: AclSpec) {
  const [from, to] = DHCP[direction === "in" ? "Inbound" : "Outbound"][4]
  return version === 4 && protocol === UDP && port === to && (sourcePort ?? from) === from
}

const AWS_RULES = 60

// what a security group never filters, where the service has a fixed address
const AWS_SERVICES: Readonly<Record<string, string>> = {
  "169.254.169.123": "the Amazon Time Sync Service",
  "169.254.169.250": "Windows activation",
  "169.254.169.251": "Windows activation",
  "169.254.169.253": "Amazon DNS",
  "169.254.169.254": "the instance metadata service",
  "169.254.170.2": "the ECS task metadata endpoint",
  "fd00:ec2::123": "the Amazon Time Sync Service",
  "fd00:ec2::253": "Amazon DNS",
  "fd00:ec2::254": "the instance metadata service",
}

const shortest = (address: string): string => {
  const { value, version } = addressToBigInt(address)!
  return bigIntToAddress(value, version)
}

function buildAws(spec: AclSpec): PlatformOutput {
  const inbound = spec.direction === "in"
  const { written: all, replies, problems } = splitStateful(spec.rules)
  // a rule that an earlier one overrules decides nothing, and the review of the list says so
  const written = all.filter(
    (rule) =>
      !all.some(
        (other) => other.number < rule.number && other.action !== rule.action && covers(other, rule)
      )
  )
  // the last line is out of reach for a family that a rule denies whole
  const open = ([4, 6] as const).filter(
    (family) =>
      spec.rest === "permit" &&
      !written.some((rule) => deniesAll(rule) && (rule.family ?? family) === family)
  )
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
      const restLetsIn = familiesIn(rule).some((family) => open.includes(family))
      const permit = laterPermit(rule, written, restLetsIn)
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
  add({
    IpProtocol: "-1",
    IpRanges: open.includes(4) ? [{ CidrIp: anyPrefix(4) }] : [],
    Ipv6Ranges: open.includes(6) ? [{ CidrIpv6: anyPrefix(6) }] : [],
  })

  const counts = {
    4: permissions.reduce((sum, { IpRanges = [] }) => sum + IpRanges.length, 0),
    6: permissions.reduce((sum, { Ipv6Ranges = [] }) => sum + Ipv6Ranges.length, 0),
  }
  // the rule a new group starts with
  const allOut =
    permissions.some(
      ({ IpProtocol, IpRanges }) =>
        IpProtocol === "-1" && IpRanges?.some(({ CidrIp }) => CidrIp === anyPrefix(4))
    ) &&
    permissions.some(
      ({ IpProtocol, Ipv6Ranges }) =>
        IpProtocol === "-1" && Ipv6Ranges?.some(({ CidrIpv6 }) => CidrIpv6 === anyPrefix(6))
    )
  const group = shellWord(spec.iface || "sg-0123456789abcdef0")
  return {
    text: permissions.length > 0 ? `${JSON.stringify(permissions, null, 2)}\n` : "",
    apply: `aws ec2 authorize-security-group-${inbound ? "ingress" : "egress"} --group-id ${group} --ip-permissions file://${spec.name}.json\n`,
    problems,
    applied: {
      rules: [
        ...written.filter(
          (rule) =>
            rule.action === "permit" && !problems.some((problem) => problem.number === rule.number)
        ),
        // one left out has no line, and only the last line can still show its effect
        ...written.filter(
          (rule) =>
            deniesAll(rule) &&
            (spec.rest === "permit" || !problems.some((problem) => problem.number === rule.number))
        ),
      ],
      rest: spec.rest,
    },
    notes: [
      ...(permissions.length > 0
        ? [`Save the rules as ${spec.name}.json first; the command reads that file.`]
        : []),
      ...stateful("a security group", replies),
      ...noNeed(covered),
      ...(scoped.length > 0
        ? [
            `${listNumbers(scoped.map((rule) => rule.number))} ${scoped.length === 1 ? "names" : "name"} ${formatEndpoints(inbound ? scoped[0].destinations : scoped[0].sources)}${scoped.length > 1 ? " and others" : ""}. A security group covers whatever it is attached to, so attach this one to nothing else.`,
          ]
        : []),
      ...(logged ? ["Security groups do not log. VPC Flow Logs record what they reject."] : []),
      ...(!inbound
        ? [
            allOut
              ? "A new group already allows all outbound traffic, so these rules add nothing to it."
              : "A new group allows all outbound traffic. Revoke that rule, or nothing is blocked.",
            ...(allOut
              ? []
              : [
                  "Whatever the rules say, a security group does not filter Amazon DNS, DHCP, instance metadata or time sync.",
                ]),
          ]
        : []),
      ...([4, 6] as const)
        .filter((family) => counts[family] > AWS_RULES)
        .map(
          (family) =>
            `This is ${counts[family]} IPv${family} rules, and a security group holds ${AWS_RULES} for each family each way by default.`
        ),
    ],
  }
}

export const AWS_PLATFORM: AclPlatform = {
  id: "aws-sg",
  label: "AWS security group",
  directions: ["in", "out"],
  iface: "sg-0123456789abcdef0",
  ifaceLabel: "Security group ID",
  stateful: "a security group",
  sendsOut: true,
  cannotFilter: (packet, spec) => {
    const service = isCloudDhcp(packet, spec)
      ? "Amazon DHCP"
      : (AWS_SERVICES[shortest(packet.destination)] ?? AWS_SERVICES[shortest(packet.source)])
    return service ? `a security group does not filter traffic to or from ${service}.` : null
  },
  allowOnly: true,
  extension: "json",
  mime: "application/json",
  nameError: plainName(63),
  build: buildAws,
}

// only what a machine sends there: a health probe from 168.63.129.16 does meet the rules
const AZURE_SERVICES: Readonly<Record<string, string>> = {
  "168.63.129.16": "168.63.129.16, which serves Azure DNS and the VM agent",
  "169.254.169.254": "169.254.169.254, the instance metadata service",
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
  const both = usable.filter((rule) => isIcmp(rule) && rule.family === null)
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
      ...(both.length > 0
        ? [
            `${listNumbers(both.map((rule) => rule.number))} ${both.length === 1 ? "covers" : "cover"} ICMP for IPv4 only, because an NSG cannot filter ICMP for IPv6.`,
          ]
        : []),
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
  stateful: "an NSG",
  sendsOut: true,
  cannotFilter: (packet, spec) => {
    if (packet.version === 6 && packet.protocol === ICMP) {
      return "an NSG cannot filter ICMP for IPv6."
    }
    if (isCloudDhcp(packet, spec)) return "by default an NSG does not filter Azure DHCP."
    const service = AZURE_SERVICES[packet.destination]
    return service ? `by default an NSG does not filter traffic to ${service}.` : null
  },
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

// 67-68 names dhcp, while 1-1023 only happens to hold it
const dhcpIn = (rule: ResolvedRule, direction: keyof typeof DHCP): number[] =>
  familiesIn(rule).flatMap((family) => {
    const [from, to] = DHCP[direction][family]
    return hasPort(rule.sourcePorts, from) &&
      (rule.ports.length === 0 ||
        rule.ports.some((range) => range.to - range.from > 1 && hasPort([range], to)))
      ? [to]
      : []
  })

const without = (ranges: readonly PortRange[], port: number): PortRange[] =>
  ranges.flatMap(({ from, to }) =>
    port < from || port > to
      ? [{ from, to }]
      : [
          { from, to: port - 1 },
          { from: port + 1, to },
        ].filter((part) => part.from <= part.to)
  )

function buildWindows(given: AclSpec): PlatformOutput {
  const inbound = given.direction === "in"
  const direction = inbound ? "Inbound" : "Outbound"
  const { written: all, replies, problems } = splitStateful(given.rules)
  const told = new Map<string, number[]>()
  const tell = (rule: ResolvedRule, note: string) =>
    told.set(note, [...(told.get(note) ?? []), rule.number])
  // the default covers every interface, so it cannot stand in for a deny on one
  const onlyHere = given.iface !== "" && given.rest === "permit"
  const stopped =
    "The default block stops this traffic, unless an allow rule already on this computer lets it through."
  const byDefault = `no line is needed. ${stopped}`

  // a deny for everything is the default block itself, and nothing below it is reached
  const last = all.find((rule) => rule.family === null && deniesAll(rule) && !onlyHere)
  const written = last ? all.slice(0, all.indexOf(last)) : all
  const logged = last?.log || given.rest === "deny-log"
  const spec: AclSpec = last ? { ...given, rest: logged ? "deny-log" : "deny" } : given
  problems.push(...written.flatMap((rule) => gapIn(rule, "Windows")))
  const out: string[] = []
  const applied: ResolvedRule[] = []
  let blocked = false
  const permitsAbove = (rule: ResolvedRule) =>
    written.filter((other) => other.number < rule.number && other.action === "permit")

  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    const list = (endpoints: ResolvedRule["sources"]) => prefixesOf(endpoints).list?.join(",")
    const [here, there] = inbound
      ? [rule.destinations, rule.sources]
      : [rule.sources, rule.destinations]
    const [local, remote] = [list(here), list(there)]
    const blocks = rule.action === "deny"
    // a wide block leaves out what the computer needs, as it would beat the rules that allow it
    const nearby = blocks && reachesLink(there)
    const pingOnly =
      blocks &&
      isIcmp(rule) &&
      rule.family !== 4 &&
      rule.icmp[6]?.length === 0 &&
      needsDiscovery(rule, given)
    const icmp = pingOnly ? { ...rule.icmp, 6: [{ type: 128, code: null }] } : rule.icmp
    const dhcp = nearby && rule.protocols.includes(UDP) ? dhcpIn(rule, direction) : []
    const udpPorts =
      dhcp.length > 0
        ? dhcp.reduce(without, rule.ports.length > 0 ? rule.ports : [{ from: 0, to: PORT_MAX }])
        : rule.ports
    if (blocks) {
      const above = permitsAbove(rule)
      // it never matches, and the review of the list says so
      if (above.some((other) => covers(other, rule))) continue
      const needless = laterPermit(rule, written, spec.rest === "permit") === null
      if (needless && deniesAll(rule)) {
        tell(rule, byDefault)
        continue
      }
      const parts = isAnyProtocol(rule)
        ? [rule]
        : rule.protocols.map((protocol) => ({
            ...rule,
            icmp,
            protocols: [protocol],
            ports: protocol === UDP ? udpPorts : rule.ports,
          }))
      const stops = above.find((other) => parts.some((part) => touches(part, other)))
      if (stops && needless) {
        tell(
          rule,
          `not written, because Windows puts every block before any allow, so it would also stop what you allow above. ${stopped}`
        )
        continue
      }
      if (stops) {
        problems.push({
          number: rule.number,
          message: `Windows applies every block before any allow, so this would also stop what rule ${stops.number} permits. Make the two rules apart.`,
        })
        continue
      }
      // needless or not, a block is worth a line: it beats the allow rules already on the machine
      blocked = true
      applied.push({ ...rule, icmp, ports: udpPorts })
      if (dhcp.length > 0 && rule.protocols.includes(TCP)) {
        applied.push({ ...rule, protocols: [TCP] })
      }
    } else applied.push(rule)

    const add = (label: string, protocol: string, ...extra: Array<string | false>) =>
      out.push(
        join(
          `New-NetFirewallRule -Group ${psQuoted(spec.name)} -DisplayName ${psQuoted(`${spec.name} ${label}`)}`,
          `-Direction ${direction} -Action ${blocks ? "Block" : "Allow"}`,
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
    if (isAnyProtocol(rule)) {
      add(label, "Any")
      for (const family of nearby ? familiesIn(rule) : []) {
        tell(
          rule,
          family === 6
            ? "this also stops IPv6 from finding neighbours and the router, so IPv6 can fail in both directions."
            : "this also stops DHCP, so the computer can lose its IPv4 address."
        )
      }
    } else if (isIcmp(rule)) {
      const families = familiesIn(rule).filter((family) => icmp[family] !== null)
      if (pingOnly) {
        tell(
          rule,
          "on IPv6 this stops only ping. The other messages find neighbours and the router, and IPv6 fails without them."
        )
      }
      if (inbound && nearby && families.includes(4) && icmp[4]?.length === 0) {
        tell(
          rule,
          "on IPv4 this also stops the message that says a packet is too big, so large transfers can hang. Set the type to echo to stop only ping."
        )
      }
      for (const family of families) {
        const types = icmp[family] ?? []
        add(
          families.length > 1 ? `${label} IPv${family}` : label,
          `ICMPv${family}`,
          types.length > 0 &&
            `-IcmpType ${types.map(({ type, code }) => (code === null ? type : `'${type}:${code}'`)).join(",")}`
        )
      }
    } else {
      if (dhcp.length > 0) {
        tell(
          rule,
          `DHCP is left alone (UDP ${dhcp.join(" and ")}), because it gives this computer its address.`
        )
      }
      for (const protocol of rule.protocols) {
        const name = protocol === TCP ? "TCP" : protocol === UDP ? "UDP" : String(protocol)
        const ports = protocol === UDP ? udpPorts : rule.ports
        const [localPorts, remotePorts] = inbound
          ? [ports, rule.sourcePorts]
          : [rule.sourcePorts, ports]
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
  const profile = join(
    `Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True -Default${direction}Action ${verdict}`,
    spec.rest === "deny-log" && "-LogBlocked True"
  )
  const logs = join(
    written.some((rule) => rule.log && rule.action === "permit") && "-LogAllowed True",
    spec.rest !== "deny-log" &&
      written.some((rule) => rule.log && rule.action === "deny") &&
      "-LogBlocked True"
  )
  if (last && !permitsAbove(last).some((other) => covers(other, last))) tell(last, byDefault)
  // without the rule that was left out, the rest would only open the computer or only shut it
  const opens = spec.rest === "permit"
  const missing = given.rules.some(
    (rule) =>
      (rule.action === "deny") === opens &&
      problems.some((problem) => problem.number === rule.number)
  )
  if (missing && (opens ? !blocked : out.length === 0)) return { text: "", problems, notes: [] }
  return {
    // with no rule to write, setting the default is the whole config
    text: lines(out.length > 0 ? out : [profile]),
    apply: out.length > 0 ? lines([profile]) : undefined,
    problems,
    applied: { rules: applied, rest: spec.rest },
    notes: [
      ...stateful("Windows", replies),
      ...[...told].map(([note, numbers]) => `${listNumbers(numbers)}: ${note}`),
      ...(inbound
        ? [
            spec.rest === "permit"
              ? "The last command turns off the block Windows keeps on all other inbound traffic, on public networks too."
              : LOCKOUT,
          ]
        : []),
      ...(!inbound && spec.rest !== "permit"
        ? ["Blocking outbound by default stops every program no rule allows, updates included."]
        : []),
      ...(spec.iface
        ? [`Set-NetFirewallProfile sets the default for every interface, not only ${spec.iface}.`]
        : []),
      ...(spec.rest !== "permit"
        ? [
            `The allow rules Windows and other programs added stay in force beside these, and the default block does not stop what they allow. List them with Get-NetFirewallRule -Enabled True -Direction ${direction} -Action Allow, and turn off what you do not want with Disable-NetFirewallRule.`,
          ]
        : []),
      ...(logs ? [`Windows logs per profile, not per rule: Set-NetFirewallProfile ${logs}.`] : []),
      join(
        "Undo with",
        out.length > 0 && `Remove-NetFirewallRule -Group ${psQuoted(spec.name)};`,
        `Set-NetFirewallProfile -Profile Domain,Private,Public -Default${direction}Action ${inbound ? "Block" : "Allow"}`,
        spec.rest === "deny-log" && "-LogBlocked False"
      ),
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
  stateful: "Windows",
  sendsOut: true,
  build: buildWindows,
}
