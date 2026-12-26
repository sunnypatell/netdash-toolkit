import { cached } from "@/lib/net/cache"
import { NetError, requestRaw } from "@/lib/net/request"

const HOST = "observatory-api.mdn.mozilla.net"
const SCAN_ENDPOINT = "https://observatory-api.mdn.mozilla.net/api/v2/scan?host="

export interface ObservatoryScan {
  grade: string
  score: number
  scannedAt: string
  passed: number
  total: number
  href: string
}

interface ScanBody {
  error?: string | null
  message?: string
  details_url?: string
  scanned_at?: string
  grade?: string | null
  score?: number | null
  tests_passed?: number
  tests_quantity?: number
}

export const observatoryPage = (host: string): string =>
  `https://developer.mozilla.org/en-US/observatory/analyze?host=${encodeURIComponent(host)}`

// it looks at the front page only, keeps the result public and repeats a scan at most once a minute
export function scanObservatory(host: string, signal: AbortSignal): Promise<ObservatoryScan> {
  const load = async (signal: AbortSignal): Promise<ObservatoryScan> => {
    const res = await requestRaw(SCAN_ENDPOINT + encodeURIComponent(host), {
      method: "POST",
      signal,
      timeoutMs: 45_000,
    })
    if (res.status === 429) {
      throw new NetError("rate-limited", HOST, `${HOST} is rate limiting this connection`)
    }
    const body = (await res.json().catch(() => null)) as ScanBody | null
    if (typeof body?.score !== "number" || !body.grade) {
      const said = body?.message ?? body?.error
      throw new NetError(
        "refused",
        HOST,
        said ? `Observatory said: ${said}` : `Observatory could not scan ${host}`
      )
    }
    return {
      grade: body.grade,
      score: body.score,
      scannedAt: body.scanned_at ?? new Date().toISOString(),
      passed: body.tests_passed ?? 0,
      total: body.tests_quantity ?? 0,
      href: body.details_url ?? observatoryPage(host),
    }
  }
  return cached(`observatory:${host}`, { ttlMs: 60_000 }, load, signal)
}
