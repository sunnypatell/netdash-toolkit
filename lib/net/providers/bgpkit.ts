import { cached } from "@/lib/net/cache"
import type { Vrp } from "@/lib/net/providers/rpki"
import { limiter } from "@/lib/net/providers/shared"
import { getJson } from "@/lib/net/request"

const BGPKIT_ENDPOINT = "https://api.bgpkit.com"
const HOURS = 3_600_000

const slot = limiter(4)

function bgpkit<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const url = `${BGPKIT_ENDPOINT}/${path}?${new URLSearchParams(params)}`
  return cached(
    url,
    { ttlMs: 2 * HOURS },
    (inner) => slot(() => getJson<T>(url, { signal: inner, timeoutMs: 15_000 }), inner),
    signal
  )
}

export interface AsFacts {
  name: string | null
  organization: string | null
  countryCode: string | null
  registry: string | null
  // apnic's estimate of how many people reach the internet through it
  users: { count: number; percentOfCountry: number } | null
}

interface AsnsPayload {
  data: {
    asn: number
    name?: string | null
    country?: string | null
    allocation_registry?: string | null
    as2org?: { org_name?: string } | null
    population?: { user_count: number; percent_country: number } | null
  }[]
}

// null when bgpkit has never heard of the number
export async function asFacts(asn: number, signal?: AbortSignal): Promise<AsFacts | null> {
  const { data } = await bgpkit<AsnsPayload>("v4/routing/asns", { asn: String(asn) }, signal)
  const row = data.find((entry) => entry.asn === asn)
  if (!row) return null
  return {
    name: row.name || null,
    organization: row.as2org?.org_name || null,
    countryCode: row.country || null,
    registry: row.allocation_registry || null,
    users: row.population
      ? { count: row.population.user_count, percentOfCountry: row.population.percent_country }
      : null,
  }
}

export type NeighbourRole = "providers" | "customers" | "peers"

// bgpkit filters by the role of the network asked about: its providers are found where it is the customer
const ASKED_ROLE: Record<NeighbourRole, string> = {
  providers: "customer",
  customers: "provider",
  peers: "peer",
}

export interface Neighbours {
  total: number
  // the busiest first
  list: { asn: number; paths: number; v4: boolean; v6: boolean }[]
  // YYYY-MM-DD of the snapshot
  date: string | null
}

interface As2RelPayload {
  total: number
  data: { other_asn: number; families: { family: 4 | 6; adj_paths: number }[] }[]
  meta?: { snapshot_date?: string }
}

export const NEIGHBOUR_LIMIT = 100

export async function neighbours(
  asn: number,
  role: NeighbourRole,
  signal?: AbortSignal
): Promise<Neighbours> {
  const body = await bgpkit<As2RelPayload>(
    "v4/routing/as2rel",
    { asn: String(asn), role: ASKED_ROLE[role], page_size: String(NEIGHBOUR_LIMIT) },
    signal
  )
  return {
    total: body.total,
    date: body.meta?.snapshot_date ?? null,
    list: body.data
      .map((row) => ({
        asn: row.other_asn,
        paths: row.families.reduce((sum, family) => sum + family.adj_paths, 0),
        v4: row.families.some((family) => family.family === 4),
        v6: row.families.some((family) => family.family === 6),
      }))
      .sort((a, b) => b.paths - a.paths),
  }
}

export interface OriginRoas {
  roas: Vrp[]
  // false when some of the network's roas are missing from the list
  complete: boolean
}

interface RoaPage {
  total: number
  data: { prefix: string; asn: number; max_len: number }[]
}

const ROAS_PER_PAGE = 1000
// the largest networks hold tens of thousands, and one report is not worth that many requests
const ROA_PAGES = 8

// every current roa that names this network
export async function roasOf(asn: number, signal?: AbortSignal): Promise<OriginRoas> {
  const page = (index: number) =>
    bgpkit<RoaPage>(
      "v3/roas/search",
      {
        asn: String(asn),
        current: "true",
        page_size: String(ROAS_PER_PAGE),
        page: String(index),
      },
      signal
    )
  const first = await page(0)
  const pages = Math.ceil(first.total / ROAS_PER_PAGE)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, Math.min(pages, ROA_PAGES) - 1) }, (_, index) =>
      page(index + 1).catch(() => null)
    )
  )
  signal?.throwIfAborted()
  return {
    roas: [first, ...rest].flatMap((answer) =>
      (answer?.data ?? []).map((roa) => ({
        asn: roa.asn,
        prefix: roa.prefix,
        maxLength: roa.max_len,
      }))
    ),
    complete: pages <= ROA_PAGES && !rest.includes(null),
  }
}
