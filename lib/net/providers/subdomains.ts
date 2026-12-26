import { issuedCertificates } from "@/lib/cert-transparency"
import { cached } from "@/lib/net/cache"
import { NetError, describeNetError, getJson, getText } from "@/lib/net/request"

export type SubdomainSourceId = "thc" | "certspotter" | "crtsh" | "anubis" | "hackertarget"

export interface FoundName {
  name: string
  // yyyy-mm-dd: seen in dns, or the start date of a certificate that names it
  seen?: string
}

export interface SourceAnswer {
  found: FoundName[]
  // what is missing from the list, in words
  note?: string
  // an error ended the list early, so asking again may bring the rest
  cut?: boolean
}

export interface SubdomainSource {
  id: SubdomainSourceId
  label: string
  host: string
  home: string
  // what the list is made from
  basis: string
  // asked only on request: slow, unreliable, or on a small daily allowance
  extra?: boolean
  load: (domain: string, signal: AbortSignal) => Promise<SourceAnswer>
}

export interface Subdomain {
  name: string
  // a certificate or record covers *.name
  wildcard: boolean
  sources: SubdomainSourceId[]
  lastSeen?: string
}

const THC_ENDPOINT = "https://ip.thc.org/api/v1"
const CRTSH_ENDPOINT = "https://crt.sh/"
const ANUBIS_ENDPOINT = "https://anubisdb.com/subdomains"
const HACKERTARGET_ENDPOINT = "https://api.hackertarget.com/hostsearch/"

const THC_PAGE = 100
const THC_PAGES = 10
export const THC_DOWNLOAD_LIMIT = 10_000

const count = (value: number) => value.toLocaleString("en")

interface ThcPage {
  matching_records: number
  domains: { domain: string; last_seen_on?: string }[]
  next_page_state?: string
}

function thcPage(domain: string, state: string | undefined, signal: AbortSignal) {
  // a string body goes out as text/plain, which the api accepts and which needs no preflight
  return getJson<ThcPage>(`${THC_ENDPOINT}/lookup/subdomains`, {
    method: "POST",
    body: JSON.stringify({ domain, limit: THC_PAGE, ...(state ? { page_state: state } : {}) }),
    signal,
    timeoutMs: 15_000,
  })
}

// how many names are on file, for one cheap request
export function countSubdomains(domain: string, signal?: AbortSignal): Promise<number> {
  return cached(
    `subdomains:count:${domain}`,
    { ttlMs: 30 * 60_000 },
    async (inner) => (await thcPage(domain, undefined, inner)).matching_records,
    signal
  )
}

async function loadThc(domain: string, signal: AbortSignal): Promise<SourceAnswer> {
  let page = await thcPage(domain, undefined, signal)
  const total = page.matching_records
  const found: FoundName[] = []
  const take = (rows: ThcPage["domains"]) =>
    found.push(...rows.map((row) => ({ name: row.domain, seen: row.last_seen_on })))
  take(page.domains)

  // the paged call carries dates 100 names at a time; past a thousand one download is kinder
  if (total > THC_PAGE * THC_PAGES) {
    const query = new URLSearchParams({
      domain,
      limit: String(THC_DOWNLOAD_LIMIT),
      hide_header: "true",
    })
    const csv = await getText(`${THC_ENDPOINT}/subdomains/download?${query}`, {
      signal,
      timeoutMs: 45_000,
    })
    found.push(...csv.split(/\r?\n/).map((name) => ({ name })))
    return {
      found,
      note:
        total > THC_DOWNLOAD_LIMIT
          ? `the first ${count(THC_DOWNLOAD_LIMIT)} of ${count(total)} names, mostly without dates`
          : "mostly without dates, because the list is long",
    }
  }

  while (page.next_page_state && found.length < total) {
    try {
      page = await thcPage(domain, page.next_page_state, signal)
    } catch (error) {
      if (signal.aborted) throw error
      return {
        found,
        cut: true,
        note: `stopped at ${count(found.length)} of ${count(total)} names`,
      }
    }
    if (page.domains.length === 0) break
    take(page.domains)
  }
  return { found }
}

async function loadCertspotter(domain: string, signal: AbortSignal): Promise<SourceAnswer> {
  const { certificates, complete, error } = await issuedCertificates(domain, signal, true)
  return {
    found: certificates.flatMap(({ names, validFrom }) => {
      const seen = new Date(validFrom).toISOString().slice(0, 10)
      return names.map((name) => ({ name, seen }))
    }),
    cut: error !== undefined,
    note: complete
      ? undefined
      : `only the first ${count(certificates.length)} certificates, which are the oldest`,
  }
}

interface CrtShRow {
  // one name per line
  name_value: string
  not_before?: string
}

async function loadCrtSh(domain: string, signal: AbortSignal): Promise<SourceAnswer> {
  const query = new URLSearchParams({ q: `%.${domain}`, output: "json", exclude: "expired" })
  const rows = await getJson<CrtShRow[]>(`${CRTSH_ENDPOINT}?${query}`, {
    signal,
    timeoutMs: 45_000,
  })
  // it has answered [] for names whose certificates other logs were listing at the time
  if (rows.length === 0) {
    throw new NetError(
      "bad-response",
      "crt.sh",
      "crt.sh sent an empty list, which it also does under load"
    )
  }
  return {
    found: rows.flatMap((row) =>
      row.name_value.split("\n").map((name) => ({ name, seen: row.not_before?.slice(0, 10) }))
    ),
  }
}

async function loadAnubis(domain: string, signal: AbortSignal): Promise<SourceAnswer> {
  const names = await getJson<string[]>(`${ANUBIS_ENDPOINT}/${domain}`, {
    signal,
    timeoutMs: 20_000,
  })
  if (!Array.isArray(names)) {
    throw new NetError("bad-response", "anubisdb.com", "anubisdb.com sent no list")
  }
  return {
    found: names.map((name) => ({ name })),
    note: names.length === 0 ? "nothing on file, and its coverage is patchy" : undefined,
  }
}

async function loadHackerTarget(domain: string, signal: AbortSignal): Promise<SourceAnswer> {
  const host = "api.hackertarget.com"
  const text = await getText(`${HACKERTARGET_ENDPOINT}?q=${encodeURIComponent(domain)}`, {
    signal,
    timeoutMs: 20_000,
  })
  // problems arrive as a sentence with status 200
  if (/api count exceeded|quota/i.test(text)) {
    throw new NetError("rate-limited", host, `${host} daily limit reached`)
  }
  const rows = text.split(/\r?\n/).filter((line) => /^[^\s,]+,[^\s,]+$/.test(line))
  if (rows.length === 0 && !/no records|no dns a records/i.test(text)) {
    throw new NetError("bad-response", host, `${host} sent no list`)
  }
  return { found: rows.map((row) => ({ name: row.split(",")[0] })) }
}

export const SUBDOMAIN_SOURCES: readonly SubdomainSource[] = [
  {
    id: "thc",
    label: "ip.thc.org",
    host: "ip.thc.org",
    home: "https://ip.thc.org/docs/",
    basis: "names seen in DNS and certificates",
    load: loadThc,
  },
  {
    id: "certspotter",
    label: "Cert Spotter",
    host: "api.certspotter.com",
    home: "https://sslmate.com/certspotter/",
    basis: "unexpired certificates",
    load: loadCertspotter,
  },
  {
    id: "crtsh",
    label: "crt.sh",
    host: "crt.sh",
    home: "https://crt.sh/",
    basis: "unexpired certificates, often overloaded",
    extra: true,
    load: loadCrtSh,
  },
  {
    id: "anubis",
    label: "AnubisDB",
    host: "anubisdb.com",
    home: "https://anubisdb.com/",
    basis: "names collected by other scans",
    extra: true,
    load: loadAnubis,
  },
  {
    id: "hackertarget",
    label: "HackerTarget",
    host: "api.hackertarget.com",
    home: "https://hackertarget.com/find-dns-host-records/",
    basis: "forward DNS records, a few dozen lookups a day",
    extra: true,
    load: loadHackerTarget,
  },
]

export const sourceById = (id: SubdomainSourceId): SubdomainSource =>
  SUBDOMAIN_SOURCES.find((source) => source.id === id) as SubdomainSource

const HOST = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/

// sources mix case, urls, email addresses, wildcards and names of other domains
export function normalizeName(
  raw: string,
  domain: string
): { name: string; wildcard: boolean } | null {
  let name = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/:].*$/, "")
    .replace(/\.$/, "")
  const wildcard = name.startsWith("*.")
  while (name.startsWith("*.")) name = name.slice(2)
  if (name !== domain && !name.endsWith(`.${domain}`)) return null
  return name.length <= 253 && HOST.test(name) ? { name, wildcard } : null
}

export function mergeNames(
  domain: string,
  answers: readonly { id: SubdomainSourceId; found: readonly FoundName[] }[]
): Subdomain[] {
  const byName = new Map<string, Subdomain>()
  for (const { id, found } of answers) {
    for (const { name: raw, seen } of found) {
      const parsed = normalizeName(raw, domain)
      if (!parsed) continue
      const row = byName.get(parsed.name) ?? { name: parsed.name, wildcard: false, sources: [] }
      row.wildcard ||= parsed.wildcard
      if (!row.sources.includes(id)) row.sources.push(id)
      if (seen && (!row.lastSeen || seen > row.lastSeen)) row.lastSeen = seen
      byName.set(parsed.name, row)
    }
  }
  return [...byName.values()].sort((a, b) => compareNames(a.name, b.name))
}

const collator = new Intl.Collator("en", { numeric: true })

// read from the right, so a host sits next to the ones below it
export function compareNames(a: string, b: string): number {
  const left = a.split(".").reverse()
  const right = b.split(".").reverse()
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = collator.compare(left[i], right[i])
    if (order !== 0) return order
  }
  return left.length - right.length
}

// carries a short list past the cache, so trying again really asks again
class CutShort extends Error {
  constructor(readonly answer: SourceAnswer) {
    super("the list ended early")
  }
}

export async function askSource(
  source: SubdomainSource,
  domain: string,
  signal: AbortSignal
): Promise<SourceAnswer> {
  try {
    return await cached(
      `subdomains:${source.id}:${domain}`,
      { ttlMs: 30 * 60_000 },
      async (inner) => {
        const answer = await source.load(domain, inner)
        if (answer.cut) throw new CutShort(answer)
        return answer
      },
      signal
    )
  } catch (error) {
    if (error instanceof CutShort) return error.answer
    throw error
  }
}

export function describeSourceError(error: unknown): string {
  if (error instanceof NetError) {
    // the free limits here answer without a cors header, which a page sees as no answer at all
    if (error.kind === "unreachable" && !error.status) {
      return "no answer: it is down, or the free limit for this network is used up"
    }
    if (error.kind === "bad-response") return error.message
  }
  const { title, detail } = describeNetError(error)
  return error instanceof NetError && error.kind === "rate-limited" ? `${title}. ${detail}` : title
}
