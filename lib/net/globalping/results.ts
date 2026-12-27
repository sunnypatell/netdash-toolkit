import type { Measurement, PingFinished, ProbeInfo, ResultByType } from "./types"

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

// the lookup itself broke, so the host was never asked: in "queryA ECONNREFUSED" a dns server refused
export function lookupFailure(text: string): string | null {
  if (/DNS resolution|\bETIMEOUT\b/.test(text)) return "The DNS lookup got no answer in time"
  const failed = /^query\w* (?!ENOTFOUND|ENODATA)(E\w+)|\b(EAI_\w+)/.exec(text)
  return failed && `The DNS lookup failed (${failed[1] ?? failed[2]})`
}

// the line went dead before an answer, and the text never tells who cut it
export const wasCut = (text: string) =>
  /ECONNRESET|socket hang up|^other side closed|disconnected before secure TLS|unexpected eof/i.test(
    text
  )

// openssl turns away servers without rfc 5746, and browsers do not
export const probeOnly = (text: string) => /unsafe legacy renegotiation/i.test(text)

// what a failed probe said, minus the noise a reader cannot act on
export function failureText(result: { status: string; rawOutput?: string }): string {
  if (result.status === "offline") return "Probe went offline"
  if (result.status === "in-progress") return "Still running"
  const text = (result.rawOutput ?? "").trim()
  const lookup = lookupFailure(text)
  if (lookup) return lookup
  if (/ENOTFOUND|NXDOMAIN|Name or service not known|ENODATA/i.test(text)) {
    return "The name does not resolve"
  }
  if (/private ip/i.test(text)) return "The name resolves to a private address"
  if (/timed? ?out|timeout/i.test(text)) return "Timed out"
  if (wasCut(text)) return "The connection was cut before an answer"
  if (probeOnly(text))
    return "The probe refuses an old TLS setting of this server, and browsers accept it"
  const tls = / routines:[^:]*:([^:\n]+)/.exec(text)
  if (tls) return `The TLS handshake failed (${tls[1].trim()})`
  const line = text.split("\n").find((part) => part.trim())
  return line ? line.trim().slice(0, 160) : "The probe reported no reason"
}

export type TcpVerdict = "open" | "refused" | "no-answer" | "unknown"

// for { protocol: "TCP", packets: 1 } with timeout 5: there is no closed/filtered field, but a
// refusal, like a missing route, returns at once while silence runs out the clock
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
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "The chain does not lead to a public root",
  UNABLE_TO_GET_ISSUER_CERT: "The chain does not lead to a public root",
  CERT_REVOKED: "The certificate has been revoked",
}

export function tlsErrorText(code: string | undefined): string | null {
  if (!code) return null
  return TLS_ERRORS[code] ?? code.toLowerCase().replaceAll("_", " ")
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
  // a windows ping reports nothing finer than "<1ms"
  if (ms < 0.05) return "under 1 ms"
  if (ms < 10) return `${ms.toFixed(1)} ms`
  return `${Math.round(ms).toLocaleString("en-US")} ms`
}

// for a file, where a clock's full float is noise
export const roundMs = (ms: number): number => Math.round(ms * 10) / 10
