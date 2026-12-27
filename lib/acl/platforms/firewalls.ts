import type { IpVersion } from "@/lib/net/cidr"
import { prefixToNetmask } from "@/lib/network-utils"
import { TCP, UDP, type AclSpec, type IcmpType, type PortRange, type ResolvedRule } from "../model"
import {
  anyPrefix,
  bothAny,
  doubleQuoted,
  familiesOf,
  familyNote,
  gapIn,
  hasPorts,
  isAnyProtocol,
  isIcmp,
  join,
  lines,
  plainName,
  portList,
  prefixesOf,
  rulesFor,
  splitStateful,
  stateful,
  type AclPlatform,
  type PlatformOutput,
} from "./shared"

const APP_IDS: Readonly<Record<number, string>> = {
  2: "igmp",
  47: "gre",
  50: "ipsec-esp",
  51: "ipsec-ah",
  88: "eigrp",
  89: "ospfigp",
  103: "pim",
  112: "vrrp",
}

const bracketed = (items: readonly string[]) =>
  items.length === 1 ? items[0] : `[ ${items.join(" ")} ]`

const word = (text: string) => (/^[\w./:-]+$/.test(text) ? text : doubleQuoted(text))

function buildPanos(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "PAN-OS")))
  const objects = new Map<string, string>()
  const rules: string[] = []
  const zone = spec.iface ? word(spec.iface) : "any"
  const zones = spec.direction === "in" ? `from ${zone} to any` : `from any to ${zone}`

  const service = (protocol: "tcp" | "udp", rule: ResolvedRule): string => {
    const ports = portList(rule.ports).join(",") || "0-65535"
    const from = portList(rule.sourcePorts).join(",")
    const name = `${spec.name}-${rule.number}-${protocol}`
    objects.set(
      name,
      join(`set service ${name} protocol ${protocol} port ${ports}`, from && `source-port ${from}`)
    )
    return name
  }

  // app-id knows ping by name; every other message needs an application of its own
  const icmpApps = (rule: ResolvedRule): string[] =>
    ([4, 6] as const).flatMap((family) => {
      const types = rule.icmp[family]
      if ((rule.family !== null && rule.family !== family) || types === null) return []
      if (types.length === 0) return family === 4 ? ["icmp", "ping"] : ["ipv6-icmp", "ping6"]
      return types.map(({ type, code }) => {
        if (type === (family === 4 ? 8 : 128) && !code) return family === 4 ? "ping" : "ping6"
        const name = `icmp${family === 6 ? "6" : ""}-${type}${code === null ? "" : `-${code}`}`
        const ident = family === 4 ? "ident-by-icmp-type" : "ident-by-icmp6-type"
        objects.set(
          name,
          join(
            `set application ${name} category networking subcategory infrastructure technology network-protocol risk 1 default ${ident} type ${type}`,
            code !== null && `code ${code}`
          )
        )
        return name
      })
    })

  const protocolApp = (protocol: number): string => {
    if (APP_IDS[protocol]) return APP_IDS[protocol]
    const name = `ip-protocol-${protocol}`
    objects.set(
      name,
      `set application ${name} category networking subcategory infrastructure technology network-protocol risk 1 default ident-by-ip-protocol ${protocol}`
    )
    return name
  }

  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    const any = rule.family !== null && bothAny(rule) ? anyPrefix(rule.family) : "any"
    const applications = isIcmp(rule)
      ? icmpApps(rule)
      : isAnyProtocol(rule) || hasPorts(rule)
        ? ["any"]
        : rule.protocols.map(protocolApp)
    const services = hasPorts(rule)
      ? rule.protocols.map((protocol) => service(protocol === TCP ? "tcp" : "udp", rule))
      : ["any"]
    rules.push(
      join(
        `set rulebase security rules ${spec.name}-${rule.number} ${zones}`,
        `source ${bracketed(prefixesOf(rule.sources).list ?? [any])}`,
        `destination ${bracketed(prefixesOf(rule.destinations).list ?? [any])}`,
        `application ${bracketed(applications)}`,
        `service ${bracketed(services)}`,
        `action ${rule.action === "permit" ? "allow" : "deny"}`,
        `log-end ${rule.log ? "yes" : "no"}`,
        rule.comment && `description ${doubleQuoted(rule.comment)}`
      )
    )
  }
  rules.push(
    `set rulebase security rules ${spec.name}-last ${zones} source any destination any application any service any action ${spec.rest === "permit" ? "allow" : "deny"} log-end ${spec.rest === "deny-log" ? "yes" : "no"}`
  )
  return {
    text: lines([...objects.values(), ...rules]),
    apply: "commit\n",
    problems,
    notes: [
      ...stateful("PAN-OS", replies),
      "Paste it in configure mode. New rules go to the bottom, so move them above any broader rule before you commit.",
      spec.rest !== "permit" &&
        "The last rule also stops traffic inside a zone, which PAN-OS allows by default.",
    ].filter((note) => note !== false),
  }
}

export const PANOS_PLATFORM: AclPlatform = {
  id: "paloalto-panos",
  label: "Palo Alto PAN-OS",
  directions: ["in", "out"],
  iface: "",
  ifaceLabel: "Zone",
  stateful: "PAN-OS",
  extension: "txt",
  mime: "text/plain",
  nameError: plainName(40),
  build: buildPanos,
}

const quoted = (items: readonly string[]) => items.map((item) => `"${item}"`).join(" ")

const dstAndSrc = (ports: readonly PortRange[], sources: readonly PortRange[]): string => {
  const usable = (ranges: readonly PortRange[]) =>
    ranges.length > 0
      ? portList(ranges.map(({ from, to }) => ({ from: Math.max(1, from), to })))
      : ["1-65535"]
  if (sources.length === 0) return usable(ports).join(" ")
  return usable(ports)
    .flatMap((port) => usable(sources).map((source) => `${port}:${source}`))
    .join(" ")
}

function buildFortios(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "FortiOS")))
  problems.push(
    ...written
      .filter((rule) => [...rule.ports, ...rule.sourcePorts].some(({ to }) => to === 0))
      .map((rule) => ({ number: rule.number, message: "FortiOS services start at port 1." }))
  )
  const v4 = new Map<string, string>()
  const v6 = new Map<string, string>()
  const services = new Map<string, string[]>()
  const policies: string[] = []
  const families = familiesOf(spec)
  const zone = doubleQuoted(spec.iface || "any")

  const addresses = (list: string[] | null, family: IpVersion): string[] =>
    list === null
      ? ["all"]
      : list.map((prefix) => {
          const [address, length] = prefix.split("/")
          const name = `net-${prefix.replace("/", "_")}`
          if (family === 4) v4.set(name, `set subnet ${address} ${prefixToNetmask(Number(length))}`)
          else v6.set(name, `set ip6 ${prefix}`)
          return name
        })

  const icmp = (family: IpVersion, types: readonly IcmpType[] | null): string[] => {
    if (types === null) return []
    if (types.length === 0) return [family === 4 ? "ALL_ICMP" : "ALL_ICMP6"]
    return types.map(({ type, code }) => {
      const kind = family === 4 ? "ICMP" : "ICMP6"
      const name = `${kind}-${type}${code === null ? "" : `-${code}`}`
      services.set(name, [
        `set protocol ${kind}`,
        `set icmptype ${type}`,
        ...(code === null ? [] : [`set icmpcode ${code}`]),
      ])
      return name
    })
  }

  const servicesOf = (rule: ResolvedRule): string[] => {
    if (isAnyProtocol(rule)) return ["ALL"]
    if (isIcmp(rule)) {
      return families
        .filter((family) => rule.family === null || rule.family === family)
        .flatMap((family) => icmp(family, rule.icmp[family]))
    }
    if (hasPorts(rule)) {
      if (rule.ports.length === 0 && rule.sourcePorts.length === 0) {
        return rule.protocols.map((protocol) => (protocol === TCP ? "ALL_TCP" : "ALL_UDP"))
      }
      const name = `${spec.name}-${rule.number}`
      const ranges = dstAndSrc(rule.ports, rule.sourcePorts)
      services.set(name, [
        ...(rule.protocols.includes(TCP) ? [`set tcp-portrange ${ranges}`] : []),
        ...(rule.protocols.includes(UDP) ? [`set udp-portrange ${ranges}`] : []),
      ])
      return [name]
    }
    return rule.protocols.map((protocol) => {
      const name = `IP-${protocol}`
      services.set(name, ["set protocol IP", `set protocol-number ${protocol}`])
      return name
    })
  }

  const policy = (
    name: string,
    action: ResolvedRule["action"],
    ends: string[],
    service: readonly string[],
    log: boolean,
    comment = ""
  ) =>
    policies.push(
      "    edit 0",
      `        set name "${name}"`,
      `        set srcintf ${spec.direction === "in" ? zone : '"any"'}`,
      `        set dstintf ${spec.direction === "in" ? '"any"' : zone}`,
      `        set action ${action === "permit" ? "accept" : "deny"}`,
      ...ends.map((end) => `        ${end}`),
      '        set schedule "always"',
      `        set service ${quoted(service)}`,
      `        set logtraffic ${log ? "all" : "disable"}`,
      ...(comment ? [`        set comments ${doubleQuoted(comment)}`] : []),
      "    next"
    )

  const everywhere = families.flatMap((family) =>
    family === 4
      ? ['set srcaddr "all"', 'set dstaddr "all"']
      : ['set srcaddr6 "all"', 'set dstaddr6 "all"']
  )

  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    const own = families.filter((family) => rulesFor(spec, family).includes(rule))
    const ends = own.flatMap((family) => {
      const suffix = family === 4 ? "" : "6"
      const from = addresses(prefixesOf(rule.sources).list, family)
      const to = addresses(prefixesOf(rule.destinations).list, family)
      return [`set srcaddr${suffix} ${quoted(from)}`, `set dstaddr${suffix} ${quoted(to)}`]
    })
    policy(
      `${spec.name}-${rule.number}`,
      rule.action,
      ends,
      servicesOf(rule),
      rule.log,
      rule.comment
    )
  }
  if (spec.rest !== "deny") {
    policy(
      `${spec.name}-last`,
      spec.rest === "permit" ? "permit" : "deny",
      everywhere,
      ["ALL"],
      spec.rest === "deny-log"
    )
  }

  const table = (heading: string, entries: ReadonlyArray<[string, string[]]>) =>
    entries.length === 0
      ? []
      : [
          heading,
          ...entries.flatMap(([name, body]) => [
            `    edit "${name}"`,
            ...body.map((line) => `        ${line}`),
            "    next",
          ]),
          "end",
        ]
  const single = (map: Map<string, string>): Array<[string, string[]]> =>
    [...map].map(([name, line]) => [name, [line]])

  return {
    text: lines([
      ...table("config firewall address", single(v4)),
      ...table("config firewall address6", single(v6)),
      ...table("config firewall service custom", [...services]),
      ...(policies.length > 0 ? ["config firewall policy", ...policies, "end"] : []),
    ]),
    problems,
    notes: [
      ...stateful("FortiOS", replies),
      ...familyNote(spec, "FortiOS"),
      "New policies go to the bottom. Move them above any broader policy.",
      spec.rest === "deny" &&
        "No last policy is written: FortiOS ends every list with an implicit deny, policy 0.",
      families.includes(6) && "IPv4 and IPv6 share one policy table from FortiOS 6.4.",
    ].filter((note) => note !== false),
  }
}

export const FORTIOS_PLATFORM: AclPlatform = {
  id: "fortinet-fortios",
  label: "Fortinet FortiGate",
  directions: ["in", "out"],
  iface: "",
  ifaceLabel: "Interface",
  stateful: "FortiOS",
  otherFamily: "denied",
  extension: "conf",
  mime: "text/plain",
  // a policy name stops at 35 characters, and the rule number needs some of them
  nameError: plainName(30),
  build: buildFortios,
}
