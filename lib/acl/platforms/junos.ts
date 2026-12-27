import type { IpVersion } from "@/lib/net/cidr"
import type { AclSpec, IcmpType, ResolvedRule } from "../model"
import { exceptPort } from "../resolve"
import {
  DISCOVERY,
  discoveryNote,
  doubleQuoted,
  dropsDiscovery,
  familiesOf,
  familyNote,
  gapIn,
  hasPorts,
  isIcmp,
  lettersFirst,
  lines,
  portList,
  prefixesOf,
  rulesFor,
  type AclPlatform,
  type PlatformOutput,
} from "./shared"

const NAMES: Readonly<Record<number, string>> = {
  1: "icmp",
  2: "igmp",
  4: "ipip",
  6: "tcp",
  17: "udp",
  47: "gre",
  50: "esp",
  51: "ah",
  89: "ospf",
  103: "pim",
  112: "vrrp",
}

// a term joins its types and its codes with "or", so a type with a code needs a term of its own
function icmpGroups(types: readonly IcmpType[]): IcmpType[][] {
  const plain = types.filter(({ code }) => code === null)
  const coded = types.filter(({ code }) => code !== null).map((type) => [type])
  return plain.length > 0 || types.length === 0 ? [plain, ...coded] : coded
}

function matches(rule: ResolvedRule, family: IpVersion, types: readonly IcmpType[]): string[] {
  const ports = (field: string, ranges: ResolvedRule["ports"]) => {
    const except = exceptPort(ranges)
    return except !== null
      ? [`${field}-except ${except}`]
      : portList(ranges).map((port) => `${field} ${port}`)
  }
  return [
    ...(prefixesOf(rule.sources).list ?? []).map((prefix) => `source-address ${prefix}`),
    ...(prefixesOf(rule.destinations).list ?? []).map((prefix) => `destination-address ${prefix}`),
    ...rule.protocols.map((protocol) =>
      family === 4
        ? `protocol ${NAMES[protocol] ?? protocol}`
        : `next-header ${protocol === 1 ? "icmp6" : (NAMES[protocol] ?? protocol)}`
    ),
    ...(hasPorts(rule)
      ? [...ports("source-port", rule.sourcePorts), ...ports("destination-port", rule.ports)]
      : []),
    ...types.flatMap(({ type, code }) => [
      `icmp-type ${type}`,
      ...(code === null ? [] : [`icmp-code ${code}`]),
    ]),
    ...(rule.established ? ["tcp-established"] : []),
  ]
}

function build(spec: AclSpec): PlatformOutput {
  const [port, unit = "0"] = (spec.iface || "ge-0/0/0").split(".")
  const out: string[] = []
  const apply: string[] = []
  const problems = spec.rules.flatMap((rule) => gapIn(rule, "Junos"))
  const skipped = new Set(problems.map((problem) => problem.number))
  const drops = dropsDiscovery(spec)

  for (const family of familiesOf(spec)) {
    const inet = family === 4 ? "inet" : "inet6"
    const filter = `set firewall family ${inet} filter ${spec.name}`
    const remarks: string[] = []
    const discovery = () => {
      const term = `${filter} term neighbor-discovery`
      out.push(`${term} from next-header icmp6`)
      out.push(...DISCOVERY.map((type) => `${term} from icmp-type ${type}`))
      out.push(`${term} then accept`)
    }
    for (const rule of rulesFor(spec, family)) {
      if (family === 6 && rule === drops) discovery()
      if (skipped.has(rule.number)) continue
      const groups = isIcmp(rule) ? icmpGroups(rule.icmp[family] ?? []) : [[]]
      groups.forEach((types, index) => {
        const name = `rule-${rule.number}${groups.length > 1 ? `-${index + 1}` : ""}`
        const term = `${filter} term ${name}`
        out.push(...matches(rule, family, types).map((match) => `${term} from ${match}`))
        if (rule.log) out.push(`${term} then log`)
        out.push(`${term} then ${rule.action === "permit" ? "accept" : "discard"}`)
        if (rule.comment && index === 0) {
          remarks.push(`annotate term ${name} ${doubleQuoted(rule.comment)}`)
        }
      })
    }
    if (family === 6 && !drops && spec.rest !== "permit") discovery()
    if (spec.rest === "deny-log") out.push(`${filter} term last then log`)
    out.push(`${filter} term last then ${spec.rest === "permit" ? "accept" : "discard"}`)
    if (remarks.length > 0) {
      out.push(`edit firewall family ${inet} filter ${spec.name}`, ...remarks, "top")
    }
    apply.push(
      `set interfaces ${port} unit ${unit} family ${inet} filter ${spec.direction === "out" ? "output" : "input"} ${spec.name}`
    )
  }
  return {
    text: lines(out),
    apply: lines([...apply, "commit check", "commit confirmed 5"]),
    problems,
    notes: [
      "A firewall filter keeps no state. Traffic going back the other way needs its own term.",
      ...familyNote(spec),
      ...discoveryNote(drops),
      "commit confirmed 5 rolls back after five minutes unless you commit again.",
      "Terms are added after the ones a filter of this name already has.",
    ],
  }
}

export const JUNOS_PLATFORM: AclPlatform = {
  id: "juniper-junos",
  label: "Juniper Junos",
  directions: ["in", "out"],
  iface: "ge-0/0/0.0",
  ifaceLabel: "Interface",
  otherFamily: "passes",
  discovery: DISCOVERY,
  extension: "txt",
  mime: "text/plain",
  nameError: lettersFirst(64),
  build,
}
