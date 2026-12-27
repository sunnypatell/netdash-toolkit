import { formatBlock, type IpVersion } from "@/lib/net/cidr"
import { intToIpv4 } from "@/lib/network-utils"
import type { AclSpec, Endpoint, PortRange, ResolvedRule } from "../model"
import { exceptPort, formatIcmp, formatRange } from "../resolve"
import {
  DISCOVERY,
  LOCKOUT,
  bothAny,
  chunkPorts,
  discoveryNote,
  doubleQuoted,
  dropsDiscovery,
  familiesOf,
  familyNote,
  gapIn,
  hasPorts,
  isAnyProtocol,
  isIcmp,
  join,
  lettersFirst,
  lines,
  plainName,
  portList,
  prefixesOf,
  rulesFor,
  shellQuoted,
  shellWord,
  skipsLoopback,
  splitStateful,
  stateful,
  type AclPlatform,
  type PlatformOutput,
} from "./shared"

const locks = (spec: AclSpec, families: readonly IpVersion[] = [4, 6]): string[] => {
  if (spec.direction !== "in" || spec.rest === "permit") return []
  return families.length > 1
    ? [LOCKOUT]
    : [
        `All other IPv${families[0]} traffic is blocked, your own remote session over IPv${families[0]} included, unless a rule allows it.`,
      ]
}

const HOOK = { in: "INPUT", out: "OUTPUT", forward: "FORWARD" } as const

// netfilter masks may have gaps, so a cisco wildcard survives as its inverse
const maskedAddress = (endpoint: Endpoint): string =>
  endpoint.kind === "wildcard"
    ? `${intToIpv4(endpoint.address)}/${intToIpv4(~endpoint.wildcard >>> 0)}`
    : endpoint.kind === "block"
      ? formatBlock(endpoint.block)
      : ""

const addressFlag = (flag: string, endpoints: readonly Endpoint[]): string =>
  endpoints.some((endpoint) => endpoint.kind === "any")
    ? ""
    : `${flag} ${endpoints.map(maskedAddress).join(",")}`

function portFlags(side: "s" | "d", ranges: readonly PortRange[]): string[] {
  if (ranges.length === 0) return [""]
  const except = exceptPort(ranges)
  if (except !== null) return [`! --${side}port ${except}`]
  if (ranges.length === 1) return [`--${side}port ${formatRange(ranges[0], ":")}`]
  return chunkPorts(ranges).map((chunk) =>
    chunk.length === 1
      ? `--${side}port ${formatRange(chunk[0], ":")}`
      : `-m multiport --${side}ports ${portList(chunk, ":").join(",")}`
  )
}

const AH = 51

const IPTABLES_NAMES: Readonly<Record<number, string>> = {
  6: "tcp",
  17: "udp",
  50: "esp",
  [AH]: "ah",
  132: "sctp",
}

function iptablesMatches(rule: ResolvedRule, family: IpVersion): string[] {
  const from = addressFlag("-s", rule.sources)
  const to = addressFlag("-d", rule.destinations)
  if (isAnyProtocol(rule)) return [join(from, to)]
  if (isIcmp(rule)) {
    const protocol = family === 4 ? "-p icmp" : "-p ipv6-icmp"
    const flag = family === 4 ? "--icmp-type" : "--icmpv6-type"
    const types = rule.icmp[family] ?? []
    return (types.length > 0 ? types.map((type) => `${flag} ${formatIcmp(type)}`) : [""]).map(
      (type) => join(protocol, from, to, type)
    )
  }
  return rule.protocols.flatMap((protocol) => {
    // -p never sees an ipv6 extension header, and ah is one
    const match =
      family === 6 && protocol === AH ? "-m ah" : `-p ${IPTABLES_NAMES[protocol] ?? protocol}`
    return portFlags("s", hasPorts(rule) ? rule.sourcePorts : []).flatMap((source) =>
      portFlags("d", hasPorts(rule) ? rule.ports : []).map((port) =>
        join(match, from, to, source, port)
      )
    )
  })
}

function buildIptables(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  const chain = spec.name
  const hook = HOOK[spec.direction]
  const out: string[] = []
  const apply: string[] = []
  const side = spec.direction === "out" ? "-o" : "-i"
  const where = spec.iface
    ? `${side} ${shellWord(spec.iface)}`
    : spec.direction === "forward"
      ? ""
      : `! ${side} lo`
  // the kernel cuts a prefix at 29 characters
  const prefix = (label: string) => `'${`${chain}-${label}`.slice(0, 27)}: '`
  const drops = dropsDiscovery(spec)

  for (const family of familiesOf(spec)) {
    const command = family === 4 ? "iptables" : "ip6tables"
    const add = (...parts: Array<string | false>) => out.push(join(command, "-A", chain, ...parts))
    out.push(`${command} -N ${chain}`)
    add("-m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT")
    const discovery = () => {
      for (const type of DISCOVERY) add(`-p ipv6-icmp --icmpv6-type ${type} -j ACCEPT`)
    }
    for (const rule of rulesFor({ ...spec, rules: written }, family)) {
      if (family === 6 && rule === drops) discovery()
      const comment = rule.comment && `-m comment --comment ${shellQuoted(rule.comment)}`
      for (const match of iptablesMatches(rule, family)) {
        if (rule.log) add(match, `-j LOG --log-prefix ${prefix(String(rule.number))}`)
        add(match, comment, `-j ${rule.action === "permit" ? "ACCEPT" : "DROP"}`)
      }
    }
    if (family === 6 && !drops && spec.rest !== "permit" && spec.direction !== "forward") {
      discovery()
    }
    if (spec.rest === "deny-log") add(`-j LOG --log-prefix ${prefix("last")}`)
    add(`-j ${spec.rest === "permit" ? "ACCEPT" : "DROP"}`)
    apply.push(join(`${command} -I ${hook} 1`, where, `-j ${chain}`))
  }
  return {
    text: lines(out),
    apply: lines(apply),
    problems,
    notes: [
      ...stateful("the chain", replies),
      ...locks(spec, familiesOf(spec)),
      ...familyNote(spec),
      ...discoveryNote(drops),
      `The rules sit in a new chain, so nothing changes until ${hook} jumps to it. If ${chain} already exists, the first command fails and the next ones add to that chain, so choose another name.`,
      "Rules are gone after a reboot unless you save them with iptables-save.",
    ],
  }
}

// -N refuses these: the chains of the filter table, and every target
const IPTABLES_TAKEN = new Set(
  (
    "INPUT OUTPUT FORWARD ACCEPT DROP RETURN QUEUE standard AUDIT CHECKSUM CLASSIFY CLUSTERIP " +
    "CONNMARK CONNSECMARK CT DNAT DNPT DSCP ECN HL HMARK IDLETIMER LED LOG MARK MASQUERADE NETMAP " +
    "NFLOG NFQUEUE NOTRACK RATEEST REDIRECT REJECT SECMARK SET SNAT SNPT SYNPROXY TCPMSS " +
    "TCPOPTSTRIP TEE TOS TPROXY TRACE TTL ULOG"
  ).split(" ")
)

export const IPTABLES_PLATFORM: AclPlatform = {
  id: "iptables",
  label: "Linux iptables",
  directions: ["in", "out", "forward"],
  iface: "",
  ifaceLabel: "Interface",
  stateful: "the chain",
  sendsOut: true,
  cannotFilter: skipsLoopback,
  otherFamily: "passes",
  discovery: DISCOVERY,
  extension: "sh",
  mime: "text/plain",
  nameError: (name) =>
    IPTABLES_TAKEN.has(name)
      ? `iptables has its own ${name}. Choose another name, such as WEB-IN.`
      : lettersFirst(28)(name),
  build: buildIptables,
}

const braced = (items: readonly string[]) =>
  items.length === 1 ? items[0] : `{ ${items.join(", ")} }`

// nft refuses the whole file over a comment that is longer, and it counts bytes
const NFT_COMMENT = new Uint8Array(128)
const nftComment = (text: string): string =>
  doubleQuoted(text.slice(0, new TextEncoder().encodeInto(text, NFT_COMMENT).read))

// one expression per way of writing the address: a set of prefixes, then each gapped mask
function nftAddress(side: "saddr" | "daddr", endpoints: readonly Endpoint[]): string[] {
  if (endpoints.some((endpoint) => endpoint.kind === "any")) return [""]
  const blocks = endpoints.filter((endpoint) => endpoint.kind === "block")
  const { list } = prefixesOf(blocks)
  const ip = blocks[0]?.block.version === 6 ? "ip6" : "ip"
  return [
    ...(list && list.length > 0 ? [`${ip} ${side} ${braced(list)}`] : []),
    ...endpoints.flatMap((endpoint) =>
      endpoint.kind === "wildcard"
        ? [`ip ${side} & ${intToIpv4(~endpoint.wildcard >>> 0)} == ${intToIpv4(endpoint.address)}`]
        : []
    ),
  ]
}

function nftProtocols(rule: ResolvedRule): string[] {
  if (isAnyProtocol(rule)) return [""]
  if (isIcmp(rule)) {
    const families = ([4, 6] as const).filter(
      (family) => (rule.family === null || rule.family === family) && rule.icmp[family] !== null
    )
    if (families.every((family) => rule.icmp[family]?.length === 0)) {
      return [
        `meta l4proto ${braced(families.map((family) => (family === 4 ? "icmp" : "ipv6-icmp")))}`,
      ]
    }
    return families.flatMap((family) => {
      const name = family === 4 ? "icmp" : "icmpv6"
      return (rule.icmp[family] ?? []).map(({ type, code }) =>
        join(`${name} type ${type}`, code !== null && `${name} code ${code}`)
      )
    })
  }
  const names = rule.protocols.map((protocol) => IPTABLES_NAMES[protocol] ?? String(protocol))
  if (!hasPorts(rule) || (rule.ports.length === 0 && rule.sourcePorts.length === 0)) {
    return [`meta l4proto ${braced(names)}`]
  }
  const header = names.length === 1 ? names[0] : "th"
  const port = (field: string, ranges: readonly PortRange[]) => {
    if (ranges.length === 0) return ""
    const except = exceptPort(ranges)
    return `${header} ${field} ${except !== null ? `!= ${except}` : braced(portList(ranges))}`
  }
  return [
    join(
      names.length > 1 && `meta l4proto ${braced(names)}`,
      port("sport", rule.sourcePorts),
      port("dport", rule.ports)
    ),
  ]
}

const NFT_HOOK = { in: "input", out: "output", forward: "forward" } as const

function buildNftables(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  // the prefix keeps the name clear of nft keywords and of a table already in use
  const table = `acl_${spec.name.toLowerCase().replaceAll("-", "_").replace(/^acl_/, "")}`
  const body = ["ct state established,related accept"]
  const drops = dropsDiscovery(spec, true)
  const discovery =
    "icmpv6 type { nd-router-solicit, nd-router-advert, nd-neighbor-solicit, nd-neighbor-advert } accept"
  for (const rule of written) {
    if (rule === drops) body.push(discovery)
    const nfproto =
      rule.family !== null && bothAny(rule) && !isIcmp(rule) ? `meta nfproto ipv${rule.family}` : ""
    const log = rule.log && `log prefix "${spec.name}-${rule.number}: "`
    for (const source of nftAddress("saddr", rule.sources)) {
      for (const destination of nftAddress("daddr", rule.destinations)) {
        for (const protocol of nftProtocols(rule)) {
          body.push(
            join(
              nfproto,
              source,
              destination,
              protocol,
              log,
              rule.action === "permit" ? "accept" : "drop",
              rule.comment && `comment ${nftComment(rule.comment)}`
            )
          )
        }
      }
    }
  }
  if (!drops && spec.rest !== "permit" && spec.direction !== "forward") body.push(discovery)
  body.push(
    join(
      spec.rest === "deny-log" && `log prefix "${spec.name}-last: "`,
      spec.rest === "permit" ? "accept" : "drop"
    )
  )
  const hook = NFT_HOOK[spec.direction]
  const side = spec.direction === "out" ? "oifname" : "iifname"
  const where = spec.iface
    ? `${side} ${doubleQuoted(spec.iface)}`
    : spec.direction === "forward"
      ? ""
      : `${side} != "lo"`
  return {
    text: lines([
      `table inet ${table}`,
      `delete table inet ${table}`,
      `table inet ${table} {`,
      "    chain acl {",
      ...body.map((line) => `        ${line}`),
      "    }",
      "",
      `    chain ${hook} {`,
      `        type filter hook ${hook} priority 0; policy accept;`,
      `        ${join(where, "jump acl")}`,
      "    }",
      "}",
    ]),
    apply: lines([`nft -c -f ${spec.name}.nft`, `nft -f ${spec.name}.nft`]),
    problems,
    notes: [
      `Save the config as ${spec.name}.nft first; the commands read that file.`,
      ...stateful("the chain", replies),
      ...locks(spec),
      ...discoveryNote(drops),
      "Loading the file again replaces the table in one step. The first two lines make that work.",
    ],
  }
}

export const NFTABLES_PLATFORM: AclPlatform = {
  id: "nftables",
  label: "Linux nftables",
  directions: ["in", "out", "forward"],
  iface: "",
  ifaceLabel: "Interface",
  stateful: "the chain",
  sendsOut: true,
  cannotFilter: skipsLoopback,
  discovery: DISCOVERY,
  extension: "nft",
  mime: "text/plain",
  nameError: lettersFirst(40),
  build: buildNftables,
}

const PF_NAMES: Readonly<Record<number, string>> = {
  ...IPTABLES_NAMES,
  2: "igmp",
  47: "gre",
  89: "ospf",
  103: "pim",
}

const pfPorts = (ranges: readonly PortRange[]): string => {
  if (ranges.length === 0) return ""
  const except = exceptPort(ranges)
  return `port ${except !== null ? `!= ${except}` : braced(portList(ranges, ":"))}`
}

function buildPf(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "pf")))
  const on = `on ${spec.iface || "! lo0"}`
  const verdict = (action: ResolvedRule["action"], log: boolean) =>
    join(action === "permit" ? "pass" : "block", spec.direction, log && "log", "quick", on)
  // pf keeps no state for what only its default passes, and the replies would then meet the block
  const back = `pass ${spec.direction === "in" ? "out" : "in"} ${on} all`
  const out = [back]
  const drops = dropsDiscovery(spec, true)
  const discovery = `${verdict("permit", false)} inet6 proto icmp6 from any to any icmp6-type { ${DISCOVERY.join(", ")} }`
  for (const rule of written) {
    if (problems.some((problem) => problem.number === rule.number)) continue
    if (rule === drops) out.push(discovery)
    if (rule.comment) out.push(`# ${doubleQuoted(rule.comment).slice(1, -1)}`)
    const start = verdict(rule.action, rule.log)
    const from = braced(prefixesOf(rule.sources).list ?? ["any"])
    const to = braced(prefixesOf(rule.destinations).list ?? ["any"])
    if (isIcmp(rule)) {
      for (const family of [4, 6] as const) {
        const types = rule.icmp[family]
        if (types === null || (rule.family !== null && rule.family !== family)) continue
        const proto = family === 4 ? "inet proto icmp" : "inet6 proto icmp6"
        const keyword = family === 4 ? "icmp-type" : "icmp6-type"
        const tails = types.length
          ? types.map(({ type, code }) =>
              join(`${keyword} ${type}`, code !== null && `code ${code}`)
            )
          : [""]
        out.push(...tails.map((tail) => join(start, proto, `from ${from} to ${to}`, tail)))
      }
      continue
    }
    const names = rule.protocols.map((protocol) => PF_NAMES[protocol] ?? String(protocol))
    out.push(
      join(
        start,
        rule.family !== null && (rule.family === 4 ? "inet" : "inet6"),
        names.length > 0 && `proto ${braced(names)}`,
        `from ${from}`,
        pfPorts(rule.sourcePorts),
        `to ${to}`,
        pfPorts(rule.ports)
      )
    )
  }
  if (!drops && spec.rest !== "permit") out.push(discovery)
  out.push(`${verdict(spec.rest === "permit" ? "permit" : "deny", spec.rest === "deny-log")} all`)
  return {
    text: lines(out),
    apply: lines(["pfctl -nf /etc/pf.conf", "pfctl -f /etc/pf.conf"]),
    problems,
    notes: [
      ...stateful("pf", replies),
      ...locks(spec),
      ...discoveryNote(drops),
      `The first line, ${back}, is what pf does by default. Written out, it also remembers those connections and lets their replies through.`,
      "Put these lines in /etc/pf.conf after its set, nat and rdr lines, and above the pass and block lines you already have.",
    ],
  }
}

export const PF_PLATFORM: AclPlatform = {
  id: "pf",
  label: "BSD pf",
  directions: ["in", "out"],
  iface: "",
  ifaceLabel: "Interface",
  stateful: "pf",
  cannotFilter: skipsLoopback,
  discovery: DISCOVERY,
  extension: "conf",
  mime: "text/plain",
  nameError: plainName(63),
  build: buildPf,
}

// $ expands inside a routeros string, and ? opens help on older consoles
const rosQuoted = (text: string): string =>
  doubleQuoted(text).replaceAll("$", "\\$").replaceAll("?", ".")

const CHAIN = { in: "input", out: "output", forward: "forward" } as const

const ROS_NAMES: Readonly<Record<number, string>> = {
  2: "igmp",
  6: "tcp",
  17: "udp",
  47: "gre",
  50: "ipsec-esp",
  51: "ipsec-ah",
  89: "ospf",
  103: "pim",
  112: "vrrp",
}

function rosPorts(field: string, ranges: readonly PortRange[]): string[] {
  if (ranges.length === 0) return [""]
  const except = exceptPort(ranges)
  if (except !== null) return [`${field}=!${except}`]
  return chunkPorts(ranges).map((chunk) => `${field}=${portList(chunk).join(",")}`)
}

function buildRouteros(spec: AclSpec): PlatformOutput {
  const { written, replies, problems } = splitStateful(spec.rules)
  problems.push(...written.flatMap((rule) => gapIn(rule, "RouterOS")))
  const chain = `chain=${CHAIN[spec.direction]}`
  const iface = spec.iface
    ? `${spec.direction === "out" ? "out" : "in"}-interface=${/^[\w./-]+$/.test(spec.iface) ? spec.iface : doubleQuoted(spec.iface)}`
    : ""
  const out: string[] = []
  const drops = dropsDiscovery(spec)

  for (const family of familiesOf(spec)) {
    const menu = family === 4 ? "/ip" : "/ipv6"
    const lists: string[] = []
    const filters: string[] = []
    const add = (action: string, ...parts: Array<string | false>) =>
      filters.push(join("add", chain, `action=${action}`, iface, ...parts))

    const address = (side: "src" | "dst", endpoints: readonly Endpoint[], number: number) => {
      const { list } = prefixesOf(endpoints)
      if (list === null) return ""
      if (list.length === 1) return `${side}-address=${list[0]}`
      const name = `${spec.name}-${number}-${side}`
      lists.push(...list.map((prefix) => `add list=${name} address=${prefix}`))
      return `${side}-address-list=${name}`
    }

    const discovery = () => {
      for (const type of DISCOVERY) add("accept", `protocol=icmpv6 icmp-options=${type}:0-255`)
    }

    add("accept", "connection-state=established,related")
    for (const rule of rulesFor({ ...spec, rules: written }, family)) {
      if (family === 6 && rule === drops) discovery()
      if (problems.some((problem) => problem.number === rule.number)) continue
      const from = address("src", rule.sources, rule.number)
      const to = address("dst", rule.destinations, rule.number)
      const types = rule.icmp[family] ?? []
      const matches = isAnyProtocol(rule)
        ? [""]
        : isIcmp(rule)
          ? (types.length > 0
              ? types.map(({ type, code }) => `icmp-options=${type}:${code ?? "0-255"}`)
              : [""]
            ).map((type) => join(`protocol=${family === 4 ? "icmp" : "icmpv6"}`, type))
          : rule.protocols.flatMap((protocol) =>
              rosPorts("src-port", rule.sourcePorts).flatMap((source) =>
                rosPorts("dst-port", rule.ports).map((port) =>
                  join(`protocol=${ROS_NAMES[protocol] ?? protocol}`, source, port)
                )
              )
            )
      for (const match of matches) {
        add(
          rule.action === "permit" ? "accept" : "drop",
          from,
          to,
          match,
          rule.log && `log=yes log-prefix="${spec.name}-${rule.number}"`,
          rule.comment !== "" && `comment=${rosQuoted(rule.comment)}`
        )
      }
    }
    if (family === 6 && !drops && spec.rest !== "permit" && spec.direction !== "forward") {
      discovery()
    }
    add(
      spec.rest === "permit" ? "accept" : "drop",
      spec.rest === "deny-log" && `log=yes log-prefix="${spec.name}-last"`
    )
    if (lists.length > 0) out.push(`${menu} firewall address-list`, ...lists)
    out.push(`${menu} firewall filter`, ...filters)
  }
  return {
    text: lines(out),
    problems,
    notes: [
      ...stateful("the chain", replies),
      ...locks(spec, familiesOf(spec)),
      ...familyNote(spec),
      ...discoveryNote(drops),
      "Lines are added to the end of the chain. Move them above a drop rule that is already there.",
      "Press Ctrl+X for safe mode first: RouterOS then undoes the change if the session drops.",
    ],
  }
}

export const ROUTEROS_PLATFORM: AclPlatform = {
  id: "mikrotik-routeros",
  label: "MikroTik RouterOS",
  directions: ["forward", "in", "out"],
  iface: "",
  ifaceLabel: "Interface",
  stateful: "the chain",
  sendsOut: true,
  otherFamily: "passes",
  discovery: DISCOVERY,
  extension: "rsc",
  mime: "text/plain",
  nameError: plainName(40),
  build: buildRouteros,
}
