import type { Measurement, PingFinished, ProbeInfo, ResultByType, TlsInfo } from "./types"

type Result<M extends Measurement> = M["results"][number]["result"]

export function isFinished<R extends { status: string }>(
  result: R
): result is Extract<R, { status: "finished" }> {
  return result.status === "finished"
}

// the first two columns every probe table shares
export interface ProbeRow<R> {
  key: string
  probe: ProbeInfo
  result: R
}

export function probeRows<M extends Measurement>(measurement: M): ProbeRow<Result<M>>[] {
  return measurement.results.map(({ probe, result }, index) => ({
    key: `${probe.country}-${probe.city}-${probe.asn}-${index}`,
    probe,
    result: result as Result<M>,
  }))
}

// what a failed probe said, minus the noise a reader cannot act on
export function failureText(result: { status: string; rawOutput?: string }): string {
  if (result.status === "offline") return "Probe went offline"
  if (result.status === "in-progress") return "Still running"
  const text = (result.rawOutput ?? "").trim()
  if (/ENOTFOUND|NXDOMAIN|Name or service not known|ENODATA/i.test(text)) {
    return "The name does not resolve"
  }
  if (/private ip/i.test(text)) return "The name resolves to a private address"
  if (/timed? ?out|timeout/i.test(text)) return "Timed out"
  const line = text.split("\n").find((part) => part.trim())
  return line ? line.trim().slice(0, 160) : "The probe reported no reason"
}

export type TcpVerdict = "open" | "refused" | "no-answer" | "unknown"

// for { protocol: "TCP", packets: 1 } with timeout 5: there is no closed/filtered field, but a
// refusal returns at once while silence runs out the clock
export function tcpVerdict(result: ResultByType["ping"]): TcpVerdict {
  if (!isFinished(result)) return "unknown"
  if ((result as PingFinished).stats.rcv > 0) return "open"
  const elapsed = /packet loss, time (\d+) ?ms/.exec(result.rawOutput)?.[1]
  if (elapsed === undefined) return "unknown"
  return Number(elapsed) < 2500 ? "refused" : "no-answer"
}

const TLS_ERRORS: Record<string, string> = {
  CERT_HAS_EXPIRED: "The certificate has expired",
  CERT_NOT_YET_VALID: "The certificate is not valid yet",
  DEPTH_ZERO_SELF_SIGNED_CERT: "The certificate is self-signed",
  SELF_SIGNED_CERT_IN_CHAIN: "The chain ends in a root nobody trusts",
  ERR_TLS_CERT_ALTNAME_INVALID: "The certificate is for a different name",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "An intermediate certificate is missing",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "An intermediate certificate is missing",
  UNABLE_TO_GET_ISSUER_CERT: "An intermediate certificate is missing",
  CERT_REVOKED: "The certificate has been revoked",
}

export function tlsErrorText(code: string | undefined): string | null {
  if (!code) return null
  return TLS_ERRORS[code] ?? code.toLowerCase().replaceAll("_", " ")
}

export function certificateNames(tls: Pick<TlsInfo, "subject">): string[] {
  const names = (tls.subject.alt ?? "")
    .split(",")
    .map((part) => part.trim().replace(/^(?:DNS|IP Address):/i, ""))
    .filter(Boolean)
  if (names.length > 0) return names
  return tls.subject.CN ? [tls.subject.CN] : []
}

export type LatencyBand = 1 | 2 | 3 | 4

export const LATENCY_BANDS: { band: LatencyBand; label: string; below: number }[] = [
  { band: 1, label: "under 50 ms", below: 50 },
  { band: 2, label: "50 to 120 ms", below: 120 },
  { band: 3, label: "120 to 250 ms", below: 250 },
  { band: 4, label: "250 ms and up", below: Infinity },
]

export function latencyBand(ms: number): LatencyBand {
  return LATENCY_BANDS.find((entry) => ms < entry.below)!.band
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "-"
  if (ms < 10) return `${ms.toFixed(1)} ms`
  return `${Math.round(ms).toLocaleString("en-US")} ms`
}
