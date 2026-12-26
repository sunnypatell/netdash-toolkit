import { cached } from "@/lib/net/cache"
import { NetError, getJson } from "@/lib/net/request"
import type { IssuedCertificate, IssuedList } from "@/lib/x509/live"

// ct logs say what was issued for a name, not what the server presents now
const CERTSPOTTER_ENDPOINT = "https://api.certspotter.com/v1/issuances"

const SOURCE_HOST = "api.certspotter.com"
const FULL_PAGE = 100
const MAX_PAGES = 5
const FIELDS = ["dns_names", "issuer", "issuer.caa_domains", "revoked"]

interface Issuance {
  id: string
  cert_sha256?: string | null
  dns_names?: string[]
  not_before: string
  not_after: string
  revoked?: boolean | null
  issuer?: { name?: string; friendly_name?: string; caa_domains?: string[] | null }
}

const toIssued = (row: Issuance): IssuedCertificate => ({
  id: row.id,
  sha256: row.cert_sha256 ?? null,
  names: row.dns_names ?? [],
  issuer: row.issuer?.friendly_name ?? row.issuer?.name ?? "Unknown issuer",
  caaDomains: row.issuer?.caa_domains ?? [],
  validFrom: Date.parse(row.not_before),
  validTo: Date.parse(row.not_after),
  revoked: row.revoked === true,
})

// cached page by page, so a list that was cut short carries on where it stopped
function issuedPage(query: URLSearchParams, signal: AbortSignal): Promise<IssuedCertificate[]> {
  const url = `${CERTSPOTTER_ENDPOINT}?${query}`
  return cached(
    url,
    { ttlMs: 30 * 60_000, persist: true },
    async (inner) => {
      const rows = await getJson<Issuance[]>(url, { signal: inner, timeoutMs: 20_000 })
      if (!Array.isArray(rows)) {
        throw new NetError("bad-response", SOURCE_HOST, `${SOURCE_HOST} sent no list`)
      }
      return rows.map(toIssued)
    },
    signal
  )
}

// unexpired certificates, newest first: the ones for a host, wildcards included, or for a whole domain
export async function issuedCertificates(
  domain: string,
  signal: AbortSignal,
  wholeDomain = false
): Promise<IssuedList & { error?: unknown }> {
  const query = new URLSearchParams({
    domain,
    [wholeDomain ? "include_subdomains" : "match_wildcards"]: "true",
  })
  for (const field of FIELDS) query.append("expand", field)
  const certificates: IssuedCertificate[] = []
  let complete = false
  let error: unknown
  // the oldest come first, so stopping after one page would hide the newest
  for (let page = 0; page < MAX_PAGES && !complete; page++) {
    try {
      const batch = await issuedPage(query, signal)
      certificates.push(...batch)
      // a short page is the last one, and the empty page behind it would cost another request
      complete = batch.length < FULL_PAGE
      if (!complete) query.set("after", batch.at(-1)!.id)
    } catch (caught) {
      if (page === 0 || signal.aborted) throw caught
      error = caught
      break
    }
  }
  return { certificates: certificates.sort((a, b) => b.validFrom - a.validFrom), complete, error }
}
