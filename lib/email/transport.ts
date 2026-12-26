import { cached } from "@/lib/net/cache"
import { measure } from "@/lib/net/globalping/client"
import { failureText, isFinished, tlsErrorText } from "@/lib/net/globalping/results"
import { NetError } from "@/lib/net/request"
import type { Ask } from "./dns"
import { readReportAddresses, readTags, tagValue, type ReportAddress } from "./tags"

// ---- mta-sts (rfc 8461)

export const POLICY_PATH = "/.well-known/mta-sts.txt"
export const policyUrl = (domain: string) => `https://mta-sts.${domain}${POLICY_PATH}`

export interface MtaStsPolicy {
  mode: string | null
  mx: string[]
  maxAge: number | null
  // each one makes senders ignore the file
  problems: string[]
}

const MODES = ["enforce", "testing", "none"]
const DAY = 86_400
const MAX_AGE_LIMIT = 31_557_600

export function readPolicy(text: string): MtaStsPolicy {
  const fields = text.split(/\r?\n/).flatMap((line) => {
    const at = line.indexOf(":")
    return at === -1
      ? []
      : [{ name: line.slice(0, at).trim().toLowerCase(), value: line.slice(at + 1).trim() }]
  })
  const first = (name: string) => fields.find((field) => field.name === name)?.value
  const problems: string[] = []
  const mode = first("mode")?.toLowerCase() ?? null
  const mx = fields.filter((field) => field.name === "mx").map((field) => field.value.toLowerCase())
  const age = first("max_age")
  const maxAge = age !== undefined && /^\d+$/.test(age) ? Number(age) : null
  if (first("version") !== "STSv1") problems.push("The first line has to be version: STSv1")
  if (!mode || !MODES.includes(mode)) {
    problems.push("mode has to be enforce, testing or none")
  }
  if (mode !== "none" && mx.length === 0) problems.push("No mx line names an allowed mail server")
  if (maxAge === null || maxAge > MAX_AGE_LIMIT) {
    problems.push(`max_age has to be a number of seconds up to ${MAX_AGE_LIMIT}`)
  }
  return { mode, mx, maxAge, problems }
}

export const forgottenFast = ({ mode, maxAge }: Pick<MtaStsPolicy, "mode" | "maxAge">) =>
  mode === "enforce" && maxAge !== null && maxAge < DAY

// *.example.com covers one label only
export function policyAllows(patterns: readonly string[], host: string): boolean {
  return patterns.some((pattern) =>
    pattern.startsWith("*.")
      ? host.slice(host.indexOf(".") + 1) === pattern.slice(2)
      : host === pattern
  )
}

export type PolicyFetch =
  | { state: "pending" }
  | { state: "found"; text: string; policy: MtaStsPolicy; measurementId: string }
  // the file is not served the way senders need it
  | { state: "broken"; reason: string; measurementId?: string }
  | { state: "failed"; error: unknown }

async function askProbe(domain: string, signal: AbortSignal): Promise<PolicyFetch> {
  const measurement = await measure(
    {
      type: "http",
      target: `mta-sts.${domain}`,
      limit: 1,
      measurementOptions: { protocol: "HTTPS", request: { method: "GET", path: POLICY_PATH } },
    },
    { signal }
  )
  const { id: measurementId } = measurement
  const result = measurement.results[0]?.result
  if (!result) return { state: "failed", error: new Error("No probe answered") }
  if (!isFinished(result)) {
    const reason = failureText(result)
    if (
      result.status !== "failed" ||
      !("failureSource" in result) ||
      result.failureSource === "internal"
    ) {
      return { state: "failed", error: new Error(reason) }
    }
    // one probe that ran out of time says more about the way there than about the file
    if (reason === "Timed out") {
      const host = `mta-sts.${domain}`
      return { state: "failed", error: new NetError("timeout", host, `${host} did not answer`) }
    }
    return { state: "broken", reason, measurementId }
  }
  if (result.tls?.authorized === false) {
    const reason = tlsErrorText(result.tls.error) ?? "The certificate is not trusted"
    return { state: "broken", reason, measurementId }
  }
  if (result.statusCode >= 300 && result.statusCode < 400) {
    return { state: "broken", reason: "It redirects, which senders must not follow", measurementId }
  }
  if (result.statusCode !== 200) {
    return { state: "broken", reason: `It answers HTTP ${result.statusCode}`, measurementId }
  }
  const text = result.rawBody ?? ""
  return { state: "found", text, policy: readPolicy(text), measurementId }
}

// the policy host sends no cors header, so one public probe reads the file instead
export async function fetchPolicy(domain: string, signal?: AbortSignal): Promise<PolicyFetch> {
  try {
    return await cached(
      `mta-sts:${domain}`,
      { ttlMs: 10 * 60_000, persist: true },
      async (inner) => {
        const outcome = await askProbe(domain, inner)
        if (outcome.state === "failed") throw outcome.error
        return outcome
      },
      signal
    )
  } catch (error) {
    if (signal?.aborted) throw error
    return { state: "failed", error }
  }
}

export interface MtaStsReport {
  state: "none" | "found" | "invalid" | "failed"
  record: string | null
  id: string | null
  problem: string | null
  // null when there is no record, so there is nothing to fetch
  policy: PolicyFetch | null
}

export async function checkMtaSts(domain: string, ask: Ask): Promise<MtaStsReport> {
  const none = { record: null, id: null, problem: null, policy: null }
  const answer = await ask(`_mta-sts.${domain}`, "TXT")
  if (!answer.ok) return { ...none, state: "failed" }
  const records = answer.values.filter((value) => /^v\s*=\s*STSv1\s*(?:;|$)/.test(value))
  if (records.length === 0) return { ...none, state: "none" }
  const [record] = records
  const id = tagValue(readTags(record), "id") ?? null
  const problem =
    records.length > 1
      ? "More than one record is published, so senders ignore all of them"
      : id === null || !/^[a-z0-9]{1,32}$/i.test(id)
        ? "The id has to be 1 to 32 letters and digits"
        : null
  return {
    state: problem ? "invalid" : "found",
    record,
    id,
    problem,
    policy: problem ? null : { state: "pending" },
  }
}

// ---- tls reports (rfc 8460)

export interface TlsReportingReport {
  state: "none" | "found" | "invalid" | "failed"
  record: string | null
  addresses: ReportAddress[]
  problem: string | null
}

export async function checkTlsReporting(domain: string, ask: Ask): Promise<TlsReportingReport> {
  const answer = await ask(`_smtp._tls.${domain}`, "TXT")
  const none = { record: null, addresses: [], problem: null }
  if (!answer.ok) return { ...none, state: "failed" }
  const records = answer.values.filter((value) => /^v\s*=\s*TLSRPTv1\s*(?:;|$)/.test(value))
  if (records.length === 0) return { ...none, state: "none" }
  const { addresses } = readReportAddresses(tagValue(readTags(records[0]), "rua"))
  const problem =
    records.length > 1
      ? "More than one TLS report record is published, so senders ignore them all"
      : addresses.length === 0
        ? "The TLS report record names no working address"
        : null
  return { state: problem ? "invalid" : "found", record: records[0], addresses, problem }
}

// ---- dane for smtp (rfc 7672)

export interface DaneHost {
  host: string
  // unsigned: records exist, but senders only trust them when dnssec proves them
  // unusable: none has usage 2 or 3, the only ones mail servers act on
  state: "active" | "unsigned" | "unusable" | "none" | "failed"
  records: string[]
}

// cloudflare wraps the hash in parentheses, google does not
const tidyTlsa = (value: string) => {
  const [usage, selector, matching, ...data] = value.replace(/[()]/g, " ").trim().split(/\s+/)
  return `${usage} ${selector} ${matching} ${data.join("").toLowerCase()}`
}

export async function checkDane(hosts: readonly string[], ask: Ask): Promise<DaneHost[]> {
  return Promise.all(
    hosts.map(async (host): Promise<DaneHost> => {
      const answer = await ask(`_25._tcp.${host}`, "TLSA")
      if (!answer.ok) return { host, state: "failed", records: [] }
      const records = answer.values.map(tidyTlsa)
      if (records.length === 0) return { host, state: "none", records }
      const usable = records.some((record) => /^[23] /.test(record))
      return { host, state: !answer.signed ? "unsigned" : usable ? "active" : "unusable", records }
    })
  )
}

// ---- bimi

export interface BimiReport {
  state: "none" | "found" | "invalid" | "failed"
  // the domain that publishes it, which can be the top of the organization
  domain: string | null
  record: string | null
  logo: string | null
  certificate: string | null
  problems: string[]
}

export function readBimi(domain: string, record: string): BimiReport {
  const tags = readTags(record)
  const logo = tagValue(tags, "l") || null
  const certificate = tagValue(tags, "a") || null
  const problems: string[] = []
  if (logo && !/^https:\/\/[^\s]+$/i.test(logo))
    problems.push("The logo in l= has to be an https address")
  if (logo && !/\.svgz?(?:\?|$)/i.test(logo)) problems.push("The logo in l= has to be an SVG file")
  if (certificate && !/^https:\/\//i.test(certificate)) {
    problems.push("The certificate in a= has to be an https address")
  }
  return {
    state: problems.length > 0 ? "invalid" : "found",
    domain,
    record,
    logo,
    certificate,
    problems,
  }
}

export async function checkBimi(domains: readonly string[], ask: Ask): Promise<BimiReport> {
  const none = { domain: null, record: null, logo: null, certificate: null, problems: [] }
  let failed = false
  for (const domain of new Set(domains)) {
    const answer = await ask(`default._bimi.${domain}`, "TXT")
    if (!answer.ok) {
      failed = true
      continue
    }
    const record = answer.values.find((value) => /^v\s*=\s*BIMI1\s*(?:;|$)/i.test(value))
    if (record) return readBimi(domain, record)
  }
  return { ...none, state: failed ? "failed" : "none" }
}
