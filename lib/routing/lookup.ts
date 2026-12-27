import {
  addressToBigInt,
  bigIntToAddress,
  contains,
  formatBlock,
  rangeOf,
  type IpVersion,
} from "@/lib/net/cidr"
import { tableName, type Hop, type RouteEntry } from "./table"

export interface Candidate {
  route: RouteEntry
  used: boolean
  // why it won or lost, in a few words
  verdict: string
}

export interface Lookup {
  address: string
  version: IpVersion
  // every route that contains the address, the one in use first
  candidates: Candidate[]
  chosen: RouteEntry[]
  // same length, and the table does not say which source it prefers
  undecided: boolean
}

export const tablesFor = (routes: readonly RouteEntry[], version: IpVersion): string[] => [
  ...new Set(routes.filter((route) => route.block.version === version).map((route) => route.table)),
]

// the lowest value wins, but only when every entry states one
function lowest(
  routes: readonly RouteEntry[],
  value: (route: RouteEntry) => number | null
): RouteEntry[] {
  const values = routes.map(value)
  if (values.some((item) => item === null)) return [...routes]
  const best = Math.min(...(values as number[]))
  return routes.filter((route) => value(route) === best)
}

export function lookupRoute(
  routes: readonly RouteEntry[],
  input: string,
  table = ""
): Lookup | null {
  const parsed = addressToBigInt(input.trim())
  if (!parsed) return null
  const point = { version: parsed.version, start: parsed.value, end: parsed.value }
  const holding = routes
    .filter((route) => route.table === table && contains(rangeOf(route.block), point))
    .sort((a, b) => b.block.prefix - a.block.prefix || a.line - b.line)

  const live = holding.filter((route) => route.active)
  const longest = live[0]?.block.prefix ?? 0
  const same = live.filter((route) => route.block.prefix === longest)
  const nearest = lowest(same, (route) => route.distance)
  const chosen = lowest(nearest, (route) => route.metric)
  const undecided =
    chosen.length > 1 && chosen.some((route) => route.protocol !== chosen[0].protocol)

  const candidates = holding.map((route): Candidate => {
    if (chosen.includes(route)) {
      return {
        route,
        used: true,
        verdict: undecided
          ? "Equally long, distance not given"
          : chosen.length > 1
            ? "Used, shares the traffic"
            : "Used",
      }
    }
    const verdict = !route.active
      ? "Not in use in this table"
      : route.block.prefix < longest
        ? `Shorter, /${route.block.prefix} against /${longest}`
        : !nearest.includes(route)
          ? `Higher distance, ${route.distance} against ${chosen[0].distance}`
          : `Higher metric, ${route.metric} against ${chosen[0].metric}`
    return { route, used: false, verdict }
  })
  return {
    address: bigIntToAddress(parsed.value, parsed.version),
    version: parsed.version,
    candidates: [
      ...candidates.filter((item) => item.used),
      ...candidates.filter((item) => !item.used),
    ],
    chosen,
    undecided,
  }
}

export const hopText = ({ address, iface, table }: Hop): string =>
  address === null
    ? (iface ?? (table ? `table ${table}` : ""))
    : iface === null
      ? address
      : `${address} on ${iface}`

export interface Step {
  hop: string
  route: RouteEntry
}

// a next hop with no interface has to be looked up too, mostly in the same table
export function resolveHop(routes: readonly RouteEntry[], first: RouteEntry): Step[] {
  const steps: Step[] = []
  const seen = new Set([first])
  let current = first
  for (let i = 0; i < 6; i++) {
    const hop = current.hops[0]
    if (!hop || hop.iface !== null || hop.address === null || current.drops) break
    const table = hop.table === undefined ? current.table : tableName(hop.table)
    // a paste without its connected networks would send every next hop to the default route
    if (!routes.some((r) => r.table === table && r.protocol === "Connected")) break
    const next = lookupRoute(routes, hop.address, table)?.chosen[0]
    if (!next || seen.has(next) || next.block.prefix === 0) break
    steps.push({ hop: hop.address, route: next })
    seen.add(next)
    current = next
  }
  return steps
}

const bits = (count: number) => (count === 1 ? "1 bit" : `${count} bits`)

// the whole answer in words, and the reason under it
export function explain(
  lookup: Lookup,
  skipped: number
): { answer: string; reason: string; drops: boolean } {
  const { address, chosen, candidates, version, undecided } = lookup
  const unread =
    skipped === 0
      ? ""
      : ` ${skipped === 1 ? "One line" : `${skipped} lines`} could not be read, so check ${skipped === 1 ? "that one" : "those"} first.`
  if (chosen.length === 0) {
    return {
      answer: `No route leads to ${address}, so the packet is dropped.`,
      reason: `${
        candidates.length > 0
          ? "The routes that contain it are not in use."
          : `Nothing in this table contains it, and there is no default route (${version === 4 ? "0.0.0.0/0" : "::/0"}).`
      }${unread}`,
      drops: true,
    }
  }
  const [route] = chosen
  const prefix = formatBlock(route.block)
  const named = route.protocol ? ` (${route.protocol})` : ""
  const out = chosen.flatMap((item) => item.hops)
  const hops = [...new Set(out.map(hopText))]
  const spare = [...new Set(chosen.flatMap((item) => item.spare ?? []).map(hopText))].filter(
    (hop) => !hops.includes(hop)
  )
  const others = candidates.filter((item) => !item.used && item.route.active)
  const shorter = others.filter((item) => item.route.block.prefix < route.block.prefix).length

  const own =
    route.protocol === "Local" && !route.drops && route.block.prefix === (version === 4 ? 32 : 128)
  const bare = out.every((hop) => hop.address === null)
  const linked =
    /^(?:Connected|Local|Router advertisement)$/.test(route.protocol) && route.block.prefix > 0
  const answer = own
    ? `${address} is this router's own address${hops[0] ? `, on ${hops[0]}` : ""}.`
    : route.drops
      ? `${address} matches ${prefix}${named}, which discards the packet.`
      : undecided
        ? `${address} matches ${prefix}, but ${chosen.length} sources offer it and the table does not say which one wins.`
        : hops.length === 0
          ? `${address} matches ${prefix}${named}. This table gives no next hop for it.`
          : !bare
            ? `${address} goes to ${hops.slice(0, 4).join(" and ")}, by ${prefix}${named}.`
            : out.every((hop) => hop.table && !hop.iface)
              ? `${address} is looked up again in the ${hops.join(" and ")}, by ${prefix}${named}.`
              : route.protocol.startsWith("NAT")
                ? `${address} is handed to NAT on this router${route.protocol === "NAT DIA" ? ", which sends it out to the internet" : ""}, by ${prefix}${named}.`
                : route.protocol === "VPN"
                  ? `${address} goes through the VPN on ${hops.join(" and ")}, by ${prefix}.`
                  : linked
                    ? `${address} is on a directly connected network, ${prefix} on ${hops.join(" and ")}.`
                    : `${address} goes out on ${hops.join(" and ")}, by ${prefix}${named}.`

  const only = candidates.length === 1
  const length = route.block.prefix
  const unused = candidates.find((item) => item.route.block.prefix > length)
  const why = unused
    ? `${formatBlock(unused.route.block)} is more specific, but it is not in use.`
    : length === 0
      ? "Only the default route contains this address."
      : only
        ? `It is the only route that contains this address: the first ${bits(length)} match.`
        : shorter > 0
          ? `It is the most specific of the ${candidates.length} routes that contain this address: the first ${bits(length)} match. Distance and metric only decide between routes of the same length.`
          : `The first ${bits(length)} match.`
  const tie = undecided
    ? " The lowest administrative distance would win."
    : others.some((item) => item.verdict.startsWith("Higher distance"))
      ? ` Its distance ${route.distance} is the lowest for this prefix.`
      : others.some((item) => item.verdict.startsWith("Higher metric"))
        ? ` Its metric ${route.metric} is the lowest for this prefix.`
        : ""
  const beside =
    spare.length === 0
      ? ""
      : ` Junos lists ${spare.join(" and ")} as well, which can share the traffic only where a load-balance policy is exported to the forwarding table.`
  return { answer, reason: `${why}${tie}${beside}${unread}`, drops: route.drops }
}
