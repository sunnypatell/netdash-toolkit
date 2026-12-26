import { cached } from "@/lib/net/cache"
import { NetError, getJson } from "@/lib/net/request"

const INTERNETDB_ENDPOINT = "https://internetdb.shodan.io"
const EPSS_ENDPOINT = "https://api.first.org/data/v1/epss"
// cisa.gov serves the same file without a cors header
const KEV_ENDPOINT =
  "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"

const HOURS = 3_600_000

export interface Exposure {
  ports: number[]
  hostnames: string[]
  // cve ids shodan inferred from version banners, so candidates rather than findings
  vulns: string[]
  // software names, "cpe:/a:apache:http_server:2.4.7"
  software: string[]
  tags: string[]
}

interface InternetDb {
  ports: number[]
  hostnames: string[]
  vulns: string[]
  cpes: string[]
  tags: string[]
}

// null means shodan holds nothing, not "no open ports"; it also makes up reserved addresses
export function shodanExposure(ip: string, signal?: AbortSignal): Promise<Exposure | null> {
  const url = `${INTERNETDB_ENDPOINT}/${ip}`
  return cached<Exposure | null>(
    url,
    { ttlMs: HOURS },
    async (inner) => {
      try {
        const data = await getJson<InternetDb>(url, { signal: inner, timeoutMs: 10_000 })
        return {
          ports: [...data.ports].sort((a, b) => a - b),
          hostnames: data.hostnames,
          vulns: data.vulns,
          software: data.cpes,
          tags: data.tags,
        }
      } catch (error) {
        if (error instanceof NetError && error.kind === "not-found") return null
        throw error
      }
    },
    signal
  )
}

// "cpe:/a:apache:http_server:2.4.7" and the 2.3 form, as people would say it
export function softwareName(cpe: string): string {
  const parts = cpe.replace(/^cpe:2\.3:[aho]:|^cpe:\/[aho]:/, "").split(":")
  const [vendor = "", product = "", version = ""] = parts.map((part) => part.replace(/_/g, " "))
  const known = version && version !== "*" && version !== "-" ? ` ${version}` : ""
  const name = product.includes(vendor) || !product ? product || vendor : `${vendor} ${product}`
  return `${name}${known}`
}

export interface RankedVuln {
  id: string
  // null when the catalogue could not be read
  exploited: boolean | null
  // epss: the chance of exploitation in the next 30 days, 0 to 1; null when it could not be read
  likelihood: number | "none" | null
}

const EPSS_BATCH = 100

async function epssScores(
  ids: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, number>> {
  const scores = new Map<string, number>()
  const batches = Array.from({ length: Math.ceil(ids.length / EPSS_BATCH) }, (_, index) =>
    ids.slice(index * EPSS_BATCH, (index + 1) * EPSS_BATCH)
  )
  await Promise.all(
    batches.map(async (batch) => {
      const url = `${EPSS_ENDPOINT}?cve=${batch.join(",")}`
      const body = await cached(
        url,
        { ttlMs: 6 * HOURS },
        (inner) => getJson<{ data: { cve: string; epss: string }[] }>(url, { signal: inner }),
        signal
      )
      for (const row of body.data) scores.set(row.cve, Number(row.epss))
    })
  )
  return scores
}

// cisa's list of vulnerabilities seen exploited in the wild
function exploitedIds(signal?: AbortSignal): Promise<Set<string>> {
  return cached(
    "kev-ids",
    { ttlMs: 6 * HOURS },
    async (inner) => {
      const body = await getJson<{ vulnerabilities: { cveID: string }[] }>(KEV_ENDPOINT, {
        signal: inner,
        timeoutMs: 20_000,
      })
      return new Set(body.vulnerabilities.map((entry) => entry.cveID))
    },
    signal
  )
}

const newestFirst = (a: string, b: string) => {
  const [, yearA, numberA] = a.split("-").map(Number)
  const [, yearB, numberB] = b.split("-").map(Number)
  return yearB - yearA || numberB - numberA
}

const chance = ({ likelihood }: RankedVuln) => (typeof likelihood === "number" ? likelihood : -1)

export function sortVulns(vulns: readonly RankedVuln[]): RankedVuln[] {
  return [...vulns].sort(
    (a, b) =>
      Number(b.exploited ?? false) - Number(a.exploited ?? false) ||
      chance(b) - chance(a) ||
      newestFirst(a.id, b.id)
  )
}

// known-exploited first, then by likelihood; either source may be missing and says so with null
export async function rankVulns(
  ids: readonly string[],
  signal?: AbortSignal
): Promise<RankedVuln[]> {
  const [scores, exploited] = await Promise.allSettled([
    epssScores(ids, signal),
    exploitedIds(signal),
  ])
  signal?.throwIfAborted()
  return sortVulns(
    ids.map((id) => ({
      id,
      exploited: exploited.status === "fulfilled" ? exploited.value.has(id) : null,
      likelihood: scores.status === "fulfilled" ? (scores.value.get(id) ?? "none") : null,
    }))
  )
}
