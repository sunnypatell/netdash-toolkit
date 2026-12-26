import { areaNumber } from "./igp"

export const ROUTING_TABS = [
  "lpm",
  "summarize",
  "static",
  "ospf",
  "eigrp",
  "admin-distance",
] as const
export type RoutingTab = (typeof ROUTING_TABS)[number]

export const isRoutingTab = (value: unknown): value is RoutingTab =>
  ROUTING_TABS.some((tab) => tab === value)

// what each tab keeps in the link and in a saved project
export const TAB_FIELDS = {
  lpm: ["table", "to", "vrf"],
  summarize: ["prefixes", "announce"],
  static: ["routes", "platform"],
  ospf: ["links", "ref", "ospf", "os", "process", "rid", "areas", "send"],
  eigrp: ["path", "k", "load", "rel", "eigrp", "mode", "name", "as", "erid", "var", "max", "esend"],
  "admin-distance": [],
} as const satisfies Record<RoutingTab, readonly string[]>

export type RoutingField = (typeof TAB_FIELDS)[RoutingTab][number]
export type RoutingValues = Partial<Record<RoutingField, string>>

export interface SavedRouting {
  tab: RoutingTab
  values: RoutingValues
}

type Row = Record<string, unknown>

const row = (value: unknown): Row =>
  typeof value === "object" && value !== null ? (value as Row) : {}
const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : [])
const oneWord = (value: unknown): string => text(value).replace(/\s+/g, "")
const joined = (...parts: Array<string | false>): string => parts.filter(Boolean).join(" ")

// items saved by this page, and by the three forms it had before
export function readSavedRouting(data: Row): SavedRouting | null {
  if (isRoutingTab(data.tab) && typeof data.inputs === "object") {
    const inputs = row(data.inputs)
    const values: RoutingValues = {}
    for (const field of TAB_FIELDS[data.tab]) {
      if (typeof inputs[field] === "string") values[field] = inputs[field]
    }
    return { tab: data.tab, values }
  }
  if (data.protocol === "static") return { tab: "static", values: { routes: staticLines(data) } }
  if (data.protocol === "ospf") return { tab: "ospf", values: ospfValues(row(data.config)) }
  if (data.protocol === "eigrp") return { tab: "eigrp", values: eigrpValues(row(data.config)) }
  return null
}

function staticLines(data: Row): string {
  return rows(data.routes)
    .filter((route) => text(route.destination))
    .map((route) => {
      const mask = text(route.mask).replace(/^\//, "")
      const target = text(route.destination)
      const distance = text(route.adminDistance)
      return joined(
        target.includes("/") || !mask
          ? target
          : mask.includes(".")
            ? `${target} ${mask}`
            : `${target}/${mask}`,
        !!text(route.nextHop) && `via ${text(route.nextHop)}`,
        !!oneWord(route.interface) && `dev ${oneWord(route.interface)}`,
        distance !== "" && distance !== "1" && `distance ${distance}`,
        !!text(route.track) && `track ${text(route.track)}`,
        route.permanent === true && "permanent",
        !!text(route.description) && `# ${text(route.description)}`
      )
    })
    .join("\n")
}

const networkLine = (network: Row, area: string): string =>
  joined(
    text(network.address),
    !text(network.address).includes("/") && text(network.wildcardMask),
    area
  )

const passiveLines = (config: Row): string[] =>
  (Array.isArray(config.passiveInterfaces) ? config.passiveInterfaces : [])
    .flatMap((entry: unknown) => text(entry).split(","))
    .map((name) => name.replace(/\s+/g, ""))
    .filter(Boolean)
    .map((name) => `${/^default$/i.test(name) ? "default" : name} passive`)

const sends = (config: Row): string =>
  [
    config.defaultOriginate === true && "default",
    config.redistributeStatic === true && "static",
    config.redistributeConnected === true && "connected",
  ]
    .filter(Boolean)
    .join(",")

const AREA_TYPE: Readonly<Record<string, string>> = {
  stub: "stub",
  nssa: "nssa",
  "totally-stub": "totally-stub",
}

function ospfValues(config: Row): RoutingValues {
  const areas = rows(config.areas)
  const keyed = areas.flatMap((area) => {
    const key = text(area.authKey)
    if (area.authentication !== true) return []
    const names = text(area.authInterfaces)
      .split(",")
      .map((name) => name.replace(/\s+/g, ""))
      .filter(Boolean)
    if (!key || names.length === 0) {
      return [`# area ${text(area.id)} used authentication: add md5 1 key to its interfaces`]
    }
    const option =
      area.authMode === "message-digest"
        ? `md5 ${text(area.authKeyId) || "1"} ${key}`
        : `password ${key}`
    return names.map((name) => `${name} area ${text(area.id)} ${option}`)
  })
  return {
    ospf: [
      ...rows(config.networks)
        .filter((network) => text(network.address))
        .map((network) => networkLine(network, `area ${text(network.area) || "0"}`)),
      ...keyed,
      ...passiveLines(config),
    ].join("\n"),
    process: text(config.processId) || "1",
    rid: text(config.routerId),
    areas: areas
      .filter((area) => AREA_TYPE[text(area.type)] && areaNumber(text(area.id)) !== null)
      .map((area) => `${areaNumber(text(area.id))}:${AREA_TYPE[text(area.type)]}`)
      .join(","),
    send: sends(config),
  }
}

function eigrpValues(config: Row): RoutingValues {
  return {
    eigrp: [
      ...rows(config.networks)
        .filter((network) => text(network.address))
        .map((network) => networkLine(network, "")),
      ...passiveLines(config),
    ].join("\n"),
    as: text(config.asNumber),
    erid: text(config.routerId),
    var: text(config.variance) || "1",
    max: text(config.maximumPaths) || "4",
    esend: sends(config),
  }
}
