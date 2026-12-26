import type { Finding } from "@/lib/findings"
import { counted } from "@/lib/cidr-workbench"
import { addressToBigInt, formatBlock, type Block } from "@/lib/net/cidr"
import { refang } from "@/lib/net/target"
import { buildEigrp } from "./eigrp"
import { parseIgpLines, routerIdError, type IgpLine } from "./igp"
import type { LineProblem } from "./lines"
import { explain, lookupRoute, resolveHop, tablesFor, type Lookup, type Step } from "./lookup"
import {
  DEFAULT_K,
  OSPF_DEFAULT_REFERENCE,
  OSPF_REFERENCE_MAX,
  readKValues,
  readPaths,
  readSpeeds,
  type EigrpConditions,
  type EigrpMode,
  type LinkList,
  type PathList,
} from "./metrics"
import { areasOf, ospfPlatform, readAreaTypes, type AreaType, type OspfPlatform } from "./ospf"
import { TAB_FIELDS, type RoutingField, type RoutingValues } from "./saved"
import {
  destinationKey,
  distanceOf,
  parseStaticRoutes,
  reviewStatic,
  type StaticRoute,
} from "./static"
import {
  foreignNames,
  staticPlatform,
  type StaticOutput,
  type StaticPlatform,
} from "./static-platforms"
import { ANNOUNCE, summarise, type Announce, type Summary } from "./summary"
import { parseRouteTable, type RouteEntry } from "./table"

// everything a tab shows, worked out from what is in its fields

// a panel and the export menu ask for the same plan in one render, and a long table is slow to read
function keepLast<K, T>(keyOf: (input: K) => string, work: (input: K) => T): (input: K) => T {
  let last: { key: string; result: T } | null = null
  return (input) => {
    const key = keyOf(input)
    if (last?.key !== key) last = { key, result: work(input) }
    return last.result
  }
}

const planner = <T>(fields: readonly RoutingField[], work: (values: RoutingValues) => T) =>
  keepLast((values: RoutingValues) => JSON.stringify(fields.map((f) => values[f] ?? null)), work)

const readTable = keepLast((text: string) => text, parseRouteTable)

const wholeNumber = (text: string, max: number): number | null =>
  /^\d{1,10}$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= max ? Number(text) : null

const flags = (text: string) => new Set(text.split(",").filter(Boolean))

export const SAMPLE_TABLE = `S*    0.0.0.0/0 [1/0] via 192.0.2.1
      10.0.0.0/8 is variably subnetted, 4 subnets, 3 masks
S        10.0.0.0/8 [250/0] via 192.0.2.1
O IA     10.1.0.0/16 [110/20] via 192.0.2.5, 1d02h, GigabitEthernet0/1
B        10.1.100.0/24 [20/0] via 192.0.2.13, 3d01h
C        10.0.0.0/24 is directly connected, Vlan10
C     192.0.2.0/30 is directly connected, GigabitEthernet0/0
C     192.0.2.12/30 is directly connected, GigabitEthernet0/3
`
const SAMPLE_DESTINATION = "10.1.100.20"

export interface LookupPlan {
  text: string
  to: string
  routes: RouteEntry[]
  problems: LineProblem[]
  // the routing tables or vrfs that hold this address family
  tables: string[]
  table: string
  toError: string | null
  lookup: Lookup | null
  words: ReturnType<typeof explain> | null
  steps: Step[]
}

export const planLookup = planner(TAB_FIELDS.lpm, (values): LookupPlan => {
  const sample = values.table === undefined && values.to === undefined
  const text = values.table ?? (sample ? SAMPLE_TABLE : "")
  const to = values.to ?? (sample ? SAMPLE_DESTINATION : "")
  const { routes, problems } = readTable(text)

  const typed = refang(to.trim())
  const [address, length] = typed.split("/")
  const parsed = addressToBigInt(address)
  const single = length === undefined || length === (parsed?.version === 4 ? "32" : "128")
  const toError =
    !typed || (parsed && single)
      ? null
      : parsed
        ? `That is a prefix. Look up one address in it, such as ${address.replace(/\.0$/, ".1")}.`
        : `"${typed.slice(0, 60)}" is not an address. Try 10.1.100.20 or 2001:db8::1.`

  const base = { text, to, routes, problems, toError, tables: [], table: "" }
  if (!parsed || toError || routes.length === 0) {
    return { ...base, lookup: null, words: null, steps: [] }
  }
  const tables = tablesFor(routes, parsed.version)
  const table = tables.find((name) => name === values.vrf) ?? tables[0] ?? ""
  const lookup = lookupRoute(routes, address, table)
  return {
    ...base,
    tables,
    table,
    lookup,
    words: lookup && explain(lookup, problems.length),
    steps: lookup?.chosen[0] ? resolveHop(routes, lookup.chosen[0]) : [],
  }
})

export const SAMPLE_PREFIXES = `10.20.0.0/24
10.20.1.0/24
10.20.2.0/24
10.20.4.0/23
`

export interface SummaryPlan extends Summary {
  text: string
  announce: Announce
}

export const planSummary = planner(TAB_FIELDS.summarize, (values): SummaryPlan => {
  const text = values.prefixes ?? SAMPLE_PREFIXES
  return {
    text,
    ...summarise(text),
    announce: ANNOUNCE.find((kind) => kind === values.announce) ?? "bgp",
  }
})

export interface StaticPlan {
  text: string
  platform: StaticPlatform
  routes: StaticRoute[]
  problems: LineProblem[]
  findings: Finding[]
  output: StaticOutput
  sentence: string
}

const staticSample = (platform: StaticPlatform): string => {
  const port = platform.needsPort ? ` dev ${platform.example}` : ""
  return `0.0.0.0/0 via 192.0.2.1${port} # main uplink
0.0.0.0/0 via 198.51.100.1${port} distance 200 # backup uplink
10.20.0.0/16 via 10.0.0.2${port} # branch
`
}

export const planStatic = planner(TAB_FIELDS.static, (values): StaticPlan => {
  const platform = staticPlatform(values.platform ?? "")
  const text = values.routes ?? staticSample(platform)
  const { routes, problems } = parseStaticRoutes(text)
  const output = platform.build(routes)
  const foreign = foreignNames(
    routes.map((route) => route.iface),
    platform
  )
  return {
    text,
    platform,
    routes,
    problems,
    findings: reviewStatic(routes),
    output: { ...output, notes: [...(foreign ? [foreign] : []), ...output.notes] },
    sentence: describeRoutes(routes),
  }
})

function describeRoutes(routes: readonly StaticRoute[]): string {
  const best = new Map<string, number>()
  for (const route of routes) {
    const key = destinationKey(route)
    best.set(key, Math.min(best.get(key) ?? Infinity, distanceOf(route)))
  }
  const backups = routes.filter(
    (route) => distanceOf(route) > best.get(destinationKey(route))!
  ).length
  const discards = routes.filter((route) => route.drop).length
  const parts = [
    ...(backups > 0 ? [`${backups} of them ${backups === 1 ? "a backup" : "backups"}`] : []),
    ...(discards > 0
      ? [`${discards} that ${discards === 1 ? "discards" : "discard"} traffic`]
      : []),
  ]
  return `${[counted(routes.length, "route"), ...parts].join(", ")}.`
}

export interface ConfigPlan {
  // what has to be fixed before there is a config
  blocked: string | null
  config: string
  problems: LineProblem[]
  notes: string[]
}

export interface OspfTab extends ConfigPlan {
  linksText: string
  links: LinkList
  reference: number
  referenceText: string
  referenceError: string | null
  linesText: string
  lines: IgpLine[]
  unread: LineProblem[]
  platform: OspfPlatform
  processText: string
  processError: string | null
  routerId: string
  routerIdError: string | null
  areas: number[]
  areaTypes: Map<number, AreaType>
  sends: Set<string>
}

export const planOspf = planner(TAB_FIELDS.ospf, (values): OspfTab => {
  const platform = ospfPlatform(values.os ?? "")
  const linksText = values.links ?? "10G 1G 1G"
  const referenceText = values.ref ?? String(OSPF_DEFAULT_REFERENCE)
  const reference = wholeNumber(referenceText, OSPF_REFERENCE_MAX)
  const linesText = values.ospf ?? platform.sample
  const { lines, problems: unread } = parseIgpLines(linesText, "ospf")
  const processText = values.process ?? "1"
  const process = wholeNumber(processText, 65535)
  const routerId = values.rid ?? ""
  const routerIdProblem = routerIdError(routerId)
  const areaTypes = readAreaTypes(values.areas ?? "")
  const sends = flags(values.send ?? "")

  const processError = process === null ? `Use a whole number from 1 to 65535, such as 1.` : null
  const referenceError =
    reference === null
      ? "Use a whole number of Mbps from 1 to 4,294,967, such as 100000 for 100 Gbps."
      : null
  const blocked =
    lines.length === 0
      ? "Add a network or an interface, such as 10.0.10.0/24 area 0, and the config appears here."
      : processError || routerIdProblem || referenceError
        ? "Fix the field marked above to see the config."
        : null
  const output =
    blocked === null
      ? platform.build({
          process: process!,
          routerId: routerId.trim(),
          referenceMbps: reference!,
          lines,
          areas: areaTypes,
          originate: sends.has("default"),
          redistributeStatic: sends.has("static"),
          redistributeConnected: sends.has("connected"),
        })
      : { text: "", problems: [], notes: [] }
  const foreign = foreignNames(
    lines.map((line) => (line.kind === "interface" && line.name !== "default" ? line.name : null)),
    platform
  )
  return {
    linksText,
    links: readSpeeds(linksText),
    reference: reference ?? OSPF_DEFAULT_REFERENCE,
    referenceText,
    referenceError,
    linesText,
    lines,
    unread,
    platform,
    processText,
    processError,
    routerId,
    routerIdError: routerIdProblem,
    areas: areasOf(lines),
    areaTypes,
    sends,
    blocked,
    config: output.text,
    problems: output.problems,
    notes: [...(foreign ? [foreign] : []), ...output.notes],
  }
})

export const SAMPLE_PATHS = `1G 10
1G 10

100M 100
1G 10
`
const SAMPLE_EIGRP = `10.0.0.0/8
default passive
Gi0/1
Gi0/2
`

export interface EigrpTab extends Omit<ConfigPlan, "problems" | "notes"> {
  pathText: string
  mode: EigrpMode
  conditions: EigrpConditions
  kText: string
  kError: string | null
  // reliability and load only count once k2, k4 or k5 is set
  usesQuality: boolean
  loadText: string
  loadError: string | null
  reliabilityText: string
  reliabilityError: string | null
  result: PathList
  linesText: string
  unread: LineProblem[]
  asText: string
  asError: string | null
  name: string
  routerId: string
  routerIdError: string | null
  varianceText: string
  varianceError: string | null
  maximumText: string
  maximumError: string | null
  sends: Set<string>
}

export const planEigrp = planner(TAB_FIELDS.eigrp, (values): EigrpTab => {
  const mode: EigrpMode = values.mode === "named" ? "named" : "classic"
  const kText = values.k ?? "1 0 1 0 0"
  const k = readKValues(kText)
  const usesQuality = k !== null && (k.k2 > 0 || k.k4 > 0 || k.k5 > 0)
  const loadText = values.load ?? "1"
  const reliabilityText = values.rel ?? "255"
  const load = wholeNumber(loadText, 255)
  const reliability = wholeNumber(reliabilityText, 255)
  const conditions = { k: k ?? DEFAULT_K, load: load ?? 1, reliability: reliability ?? 255 }
  const pathText = values.path ?? SAMPLE_PATHS

  const linesText = values.eigrp ?? SAMPLE_EIGRP
  const { lines, problems: unread } = parseIgpLines(linesText, "eigrp")
  const asText = values.as ?? "100"
  const as = wholeNumber(asText, 65535)
  const routerId = values.erid ?? ""
  const routerIdProblem = routerIdError(routerId)
  const varianceText = values.var ?? "1"
  const variance = wholeNumber(varianceText, 128)
  const maximumText = values.max ?? "4"
  const maximum = wholeNumber(maximumText, 32)
  const name = values.name ?? "EIGRP"
  const sends = flags(values.esend ?? "")

  const blocked =
    lines.length === 0
      ? "Add a network, such as 10.0.0.0/8, and the config appears here."
      : as === null || routerIdProblem || variance === null || maximum === null
        ? "Fix the field marked above to see the config."
        : null
  return {
    pathText,
    mode,
    conditions,
    kText,
    kError:
      k === null ? "Write five numbers from 0 to 255: K1 K2 K3 K4 K5, such as 1 0 1 0 0." : null,
    usesQuality,
    loadText,
    loadError: load === null ? "Load runs from 1, idle, to 255, full." : null,
    reliabilityText,
    reliabilityError: reliability === null ? "Reliability runs from 1 to 255, no errors." : null,
    result: readPaths(pathText, conditions, mode),
    linesText,
    unread,
    asText,
    asError: as === null ? "Use a whole number from 1 to 65535, such as 100." : null,
    name,
    routerId,
    routerIdError: routerIdProblem,
    varianceText,
    varianceError: variance === null ? "Use a whole number from 1 to 128." : null,
    maximumText,
    maximumError: maximum === null ? "Use a whole number from 1 to 32." : null,
    sends,
    blocked,
    config:
      blocked === null
        ? buildEigrp({
            mode,
            name,
            as: as!,
            routerId: routerId.trim(),
            lines,
            variance: variance!,
            maximumPaths: maximum!,
            redistributeStatic: sends.has("static"),
            redistributeConnected: sends.has("connected"),
          })
        : "",
  }
})

export const prefixList = (blocks: readonly Block[]): string => blocks.map(formatBlock).join("\n")
