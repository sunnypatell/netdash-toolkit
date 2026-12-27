import { cached } from "@/lib/net/cache"
import { cymruAs, cymruOrigin, isNamed, lengthOf } from "@/lib/net/providers/cymru"
import { hedge, limiter } from "@/lib/net/providers/shared"
import { NetError, getJson } from "@/lib/net/request"

const RIPESTAT_ENDPOINT = "https://stat.ripe.net/data"
const MINUTES = 60_000

// ripe allows 8 connections per address; half of that leaves room for a second tab
const slot = limiter(4)

interface Envelope<T> {
  status: "ok" | "warning" | "error" | "maintenance"
  messages?: [level: string, text: string][]
  data: T
}

export function ripestat<T>(
  call: string,
  params: Record<string, string>,
  signal?: AbortSignal
): Promise<T> {
  // without the last one a browser gets a warning instead of the data for a busy block or network
  const query = new URLSearchParams({ ...params, data_overload_limit: "ignore" })
  const url = `${RIPESTAT_ENDPOINT}/${call}/data.json?${query}`
  return cached(
    url,
    { ttlMs: 5 * MINUTES },
    (inner) =>
      slot(async () => {
        const body = await getJson<Envelope<T>>(url, { signal: inner, timeoutMs: 20_000 })
        if (body.status === "ok") return body.data
        const reason = body.messages?.find(([level]) => level === "error")?.[1]
        throw new NetError(
          "bad-response",
          "stat.ripe.net",
          reason ?? `RIPEstat answered "${body.status}"`
        )
      }, inner),
    signal
  )
}

export interface Holder {
  // the registry's short name, "CLOUDFLARENET"
  handle: string
  // the organisation, "Cloudflare, Inc."; the handle again when there is no other name
  name: string
}

const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

const HANDLE = /^(?:[A-Z\d]+(?:[-_][A-Z\d]+)+|[a-z\d]+(?:[-_][a-z\d]+)+|[A-Z]{2,}\d{2,}|\S+-ASN?)$/

// "CLOUDFLARENET - Cloudflare, Inc."; ripe writes "HETZNER-AS Hetzner Online GmbH", or no handle
export function splitHolder(holder: string | null | undefined): Holder | null {
  if (!holder || !isNamed(holder)) return null
  const text = holder.trim()
  const dashed = /^(.+?) - (.+)$/.exec(text)
  if (dashed) return { handle: dashed[1], name: dashed[2] }
  const [, first = "", rest = ""] = /^(\S+)\s+(.+)$/.exec(text) ?? []
  // "BT British Telecommunications" keeps both, since the first word could belong to the name
  return rest && (HANDLE.test(first) || letters(rest).startsWith(letters(first)))
    ? { handle: first, name: rest }
    : { handle: text, name: text }
}

export interface RouteOrigin {
  asn: number
  holder: Holder | null
}

export interface Route {
  // the announced prefix that carries the address; null when nothing covers it
  prefix: string | null
  // more than one means several networks announce it at once
  origins: RouteOrigin[]
  // announced prefixes around it, wider or narrower
  related: string[]
  source: "RIPEstat" | "Team Cymru"
}

interface PrefixOverview {
  resource: string
  announced: boolean
  asns: { asn: number; holder: string }[]
  related_prefixes: string[]
}

async function ripestatRoute(resource: string, signal?: AbortSignal): Promise<Route> {
  const data = await ripestat<PrefixOverview>("prefix-overview", { resource }, signal)
  return {
    prefix: data.announced ? data.resource : null,
    origins: data.asns.map(({ asn, holder }) => ({
      asn,
      holder: splitHolder(holder),
    })),
    related: data.related_prefixes ?? [],
    source: "RIPEstat",
  }
}

async function cymruRoute(resource: string, signal?: AbortSignal): Promise<Route> {
  const [address, asked] = resource.split("/")
  const origin = await cymruOrigin(address, signal)
  // it knows addresses, not blocks: a narrower route says nothing about the whole block
  if (origin && asked && lengthOf(origin.prefix) > Number(asked)) {
    throw new NetError("unsupported", "Team Cymru", "Team Cymru only answers for one address")
  }
  const origins = await Promise.all(
    (origin?.asns ?? []).map(async (asn) => {
      const known = await cymruAs(asn, signal).catch(() => null)
      return { asn, holder: splitHolder(known?.holder) }
    })
  )
  return { prefix: origin?.prefix ?? null, origins, related: [], source: "Team Cymru" }
}

// which route carries an address or prefix, and who announces it
export function routeOf(resource: string, signal?: AbortSignal): Promise<Route> {
  return hedge(
    () => ripestatRoute(resource, signal),
    () => cymruRoute(resource, signal),
    signal
  )
}

export interface AsOverview {
  asn: number
  // null when the number is not assigned to anyone, or was only days ago
  holder: Holder | null
  // null when the source does not say
  announced: boolean | null
}

export function asOverview(asn: number, signal?: AbortSignal): Promise<AsOverview> {
  return hedge<AsOverview>(
    async () => {
      const data = await ripestat<{ holder: string; announced: boolean }>(
        "as-overview",
        { resource: `AS${asn}` },
        signal
      )
      return {
        asn,
        holder: splitHolder(data.holder),
        announced: data.announced,
      }
    },
    async () => {
      const known = await cymruAs(asn, signal)
      return { asn, holder: splitHolder(known?.holder), announced: null }
    },
    signal
  )
}

export async function asNames(
  asns: readonly number[],
  signal?: AbortSignal
): Promise<Map<number, Holder>> {
  const names = new Map<number, Holder>()
  const wanted = [...new Set(asns)].sort((a, b) => a - b)
  const chunks = Array.from({ length: Math.ceil(wanted.length / 100) }, (_, index) =>
    wanted.slice(index * 100, (index + 1) * 100)
  )
  await Promise.all(
    chunks.map(async (chunk) => {
      const data = await ripestat<{ names: Record<string, string> }>(
        "as-names",
        { resource: chunk.map((asn) => `AS${asn}`).join(",") },
        signal
      )
      for (const [asn, text] of Object.entries(data.names)) {
        const holder = splitHolder(text)
        if (holder) names.set(Number(asn), holder)
      }
    })
  )
  return names
}

export interface AnnouncedPrefixes {
  current: string[]
  // seen in the last two weeks and withdrawn since
  withdrawn: string[]
}

interface AnnouncedPayload {
  prefixes: { prefix: string; timelines: { starttime: string; endtime: string }[] }[]
  query_endtime: string
}

export function readAnnounced(data: AnnouncedPayload): AnnouncedPrefixes {
  const current: string[] = []
  const withdrawn: string[] = []
  for (const { prefix, timelines } of data.prefixes) {
    const live = timelines.some((span) => span.endtime >= data.query_endtime)
    ;(live ? current : withdrawn).push(prefix)
  }
  return { current, withdrawn }
}

export async function announcedPrefixes(
  asn: number,
  signal?: AbortSignal
): Promise<AnnouncedPrefixes> {
  return readAnnounced(
    await ripestat<AnnouncedPayload>("announced-prefixes", { resource: `AS${asn}` }, signal)
  )
}

export interface RoutingStatus {
  // ripe's own route collectors, a sample of the internet rather than all of it
  seenBy: number
  peers: number
  firstSeen: { origin: string; time: string } | null
  lastSeen: { origin: string; time: string } | null
  origins: { asn: number; irrSources: string[] }[]
  lessSpecific: { prefix: string; origin: number }[]
  // ripestat stops at 50
  moreSpecific: { prefix: string; origin: number }[]
}

interface RoutingStatusPayload {
  first_seen?: { origin?: string; time?: string }
  last_seen?: { origin?: string; time?: string }
  visibility: Record<"v4" | "v6", { ris_peers_seeing: number; total_ris_peers: number }>
  origins: { origin: number; route_objects: string[] }[]
  less_specifics: { prefix: string; origin: number }[]
  more_specifics: { prefix: string; origin: number }[]
}

const sighting = (seen?: { origin?: string; time?: string }) =>
  seen?.time ? { origin: seen.origin ?? "", time: seen.time } : null

export async function routingStatus(prefix: string, signal?: AbortSignal): Promise<RoutingStatus> {
  const data = await ripestat<RoutingStatusPayload>("routing-status", { resource: prefix }, signal)
  const seen = data.visibility[prefix.includes(":") ? "v6" : "v4"]
  return {
    seenBy: seen.ris_peers_seeing,
    peers: seen.total_ris_peers,
    firstSeen: sighting(data.first_seen),
    lastSeen: sighting(data.last_seen),
    origins: data.origins.map(({ origin, route_objects }) => ({
      asn: origin,
      irrSources: route_objects,
    })),
    lessSpecific: data.less_specifics,
    moreSpecific: data.more_specifics,
  }
}

export interface IrrRoute {
  prefix: string
  origin: number
  source: string
  description: string | null
}

type WhoisRecord = { key: string; value: string }[]

export function readIrr(records: readonly WhoisRecord[]): IrrRoute[] {
  return records.flatMap((record) => {
    const get = (name: string) => record.find(({ key }) => key.toLowerCase() === name)?.value
    const prefix = get("route") ?? get("route6")
    const origin = Number(get("origin")?.replace(/^AS/i, ""))
    if (!prefix || !origin) return []
    return [{ prefix, origin, source: get("source") ?? "", description: get("descr") ?? null }]
  })
}

// route objects in the public routing registries: what operators say they announce
export async function irrRoutes(prefix: string, signal?: AbortSignal): Promise<IrrRoute[]> {
  const data = await ripestat<{ irr_records: WhoisRecord[] }>("whois", { resource: prefix }, signal)
  return readIrr(data.irr_records)
}
