import { cite, headerLink, toolLink, type ReferenceEntry, type TableId } from "../entry"
import { ICMP_CODE_SETS, ICMP_TYPES, type ICMPCodeSet, type ICMPTypeEntry } from "../icmp"
import { ICMPV6_CODE_SETS, ICMPV6_TYPES } from "../icmpv6"

const PING = toolLink("ping-traceroute", "Ping and Traceroute")
const TRACE = toolLink("ping-traceroute", "Run a traceroute", { tab: "traceroute" })
const MTU = toolLink("mtu-calculator", "MTU Calculator")

const TOOLS: Readonly<Record<string, ReferenceEntry["tool"]>> = {
  "icmp 0": PING,
  "icmp 8": PING,
  "icmp 11": TRACE,
  "icmp 3/4": MTU,
  "icmpv6 128": PING,
  "icmpv6 129": PING,
  "icmpv6 3": TRACE,
  "icmpv6 2": MTU,
}

const ALIASES: Readonly<Record<string, readonly string[]>> = {
  "icmp 8": ["ping"],
  "icmp 11": ["traceroute"],
  "icmp 3/4": ["path mtu", "pmtud"],
  "icmpv6 128": ["ping"],
  "icmpv6 3": ["traceroute"],
  "icmpv6 2": ["path mtu", "pmtud"],
  "icmpv6 135": ["ndp", "neighbor discovery"],
  "icmpv6 136": ["ndp", "neighbor discovery"],
}

function build(
  table: Extract<TableId, "icmp" | "icmpv6">,
  types: readonly ICMPTypeEntry[],
  sets: readonly ICMPCodeSet[]
): ReferenceEntry[] {
  const label = table === "icmp" ? "ICMP" : "ICMPv6"
  const header = table === "icmp" ? headerLink("icmp", "ICMP header, field by field") : undefined
  return [
    ...types.map((row) => ({
      table,
      key: String(row.type),
      name: row.name,
      ...(row.commonName && { note: `also ${row.commonName}` }),
      text: `${row.description}.`,
      ...(row.check && { check: row.check }),
      source: cite(row.rfc),
      aliases: [
        ...(row.commonName ? [row.commonName] : []),
        ...(ALIASES[`${table} ${row.type}`] ?? []),
      ],
      group: "Types",
      ...((row.deprecated || /experiment/i.test(row.name)) && { rare: true }),
      tool: TOOLS[`${table} ${row.type}`] ?? header,
    })),
    ...sets.flatMap((set) =>
      set.codes.map((row) => ({
        table,
        key: `${set.type}/${row.code}`,
        subject: `${label} type ${set.type} code ${row.code}`,
        name: row.name,
        ...(row.mark && { note: `${row.mark} in traceroute` }),
        text: row.meaning,
        source: cite(row.rfc),
        aliases: [
          `type ${set.type} code ${row.code}`,
          ...(row.mark ? [row.mark] : []),
          ...(ALIASES[`${table} ${set.type}/${row.code}`] ?? []),
        ],
        group: `Type ${set.type} codes: ${set.name}`,
        ...(/\bRare\b|^Obsolete/.test(row.meaning) && { rare: true }),
        tool: TOOLS[`${table} ${set.type}/${row.code}`] ?? header,
      }))
    ),
  ]
}

export const icmpEntries: readonly ReferenceEntry[] = build("icmp", ICMP_TYPES, ICMP_CODE_SETS)
export const icmpv6Entries: readonly ReferenceEntry[] = build(
  "icmpv6",
  ICMPV6_TYPES,
  ICMPV6_CODE_SETS
)
