import { cached } from "@/lib/net/cache"
import { NetError, getJson } from "@/lib/net/request"

const PEERINGDB_ENDPOINT = "https://www.peeringdb.com/api"

// 20 calls a minute, and an identical large answer only once an hour, so answers outlive a reload
const CACHE = { ttlMs: 6 * 3_600_000, persist: true }

// an unknown filter is ignored and returns the whole table, so callers never pass their own
function table<T>(name: string, asn: number, columns: string, signal?: AbortSignal): Promise<T[]> {
  if (!Number.isInteger(asn) || asn <= 0) return Promise.resolve([])
  const url = `${PEERINGDB_ENDPOINT}/${name}?asn=${asn}&fields=${columns}`
  return cached(
    url,
    CACHE,
    async (inner) => {
      try {
        return (await getJson<{ data: T[] }>(url, { signal: inner })).data
      } catch (error) {
        // a network without an entry is a 404 here, not an empty list
        if (error instanceof NetError && error.kind === "not-found") return []
        throw error
      }
    },
    signal
  )
}

export interface PeeringNetwork {
  name: string
  website: string | null
  type: string | null
  scope: string | null
  policy: string | null
  traffic: string | null
  asSet: string | null
  exchanges: number
  facilities: number
  updated: string | null
}

interface NetRow {
  name: string
  website: string
  info_type: string
  info_scope: string
  policy_general: string
  info_traffic: string
  irr_as_set: string
  ix_count: number
  fac_count: number
  updated: string
}

// null when the network keeps no peeringdb entry
export async function peeringNetwork(
  asn: number,
  signal?: AbortSignal
): Promise<PeeringNetwork | null> {
  const [row] = await table<NetRow>(
    "net",
    asn,
    "name,website,info_type,info_scope,policy_general,info_traffic,irr_as_set,ix_count,fac_count,updated",
    signal
  )
  if (!row) return null
  return {
    name: row.name,
    website: row.website || null,
    type: row.info_type || null,
    scope: row.info_scope || null,
    policy: row.policy_general || null,
    traffic: row.info_traffic || null,
    asSet: row.irr_as_set || null,
    exchanges: row.ix_count,
    facilities: row.fac_count,
    updated: row.updated || null,
  }
}

export interface ExchangePort {
  exchange: string
  // total over all its ports there
  mbps: number
  ports: number
  addresses: string[]
  routeServer: boolean
}

interface IxRow {
  ix_id: number
  name: string
  speed: number
  ipaddr4: string | null
  ipaddr6: string | null
  is_rs_peer: boolean
}

export function groupPorts(rows: readonly IxRow[]): ExchangePort[] {
  const exchanges = new Map<string, ExchangePort>()
  for (const row of rows) {
    const entry = exchanges.get(row.name) ?? {
      exchange: row.name,
      mbps: 0,
      ports: 0,
      addresses: [],
      routeServer: false,
    }
    entry.mbps += row.speed
    entry.ports++
    entry.routeServer ||= row.is_rs_peer
    entry.addresses.push(...[row.ipaddr4, row.ipaddr6].filter((ip) => ip !== null))
    exchanges.set(row.name, entry)
  }
  return [...exchanges.values()].sort(
    (a, b) => b.mbps - a.mbps || a.exchange.localeCompare(b.exchange)
  )
}

export async function exchangePorts(asn: number, signal?: AbortSignal): Promise<ExchangePort[]> {
  return groupPorts(
    await table<IxRow>("netixlan", asn, "ix_id,name,speed,ipaddr4,ipaddr6,is_rs_peer", signal)
  )
}
