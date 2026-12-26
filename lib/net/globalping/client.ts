import { NetError, requestRaw, sleep } from "@/lib/net/request"
import type {
  ApiErrorBody,
  CreateMeasurementResponse,
  Measurement,
  MeasurementRequest,
  RateLimits,
} from "./types"

// real probes in 120+ countries, called straight from the visitor's browser, so the 250 free
// tests an hour belong to the visitor and nothing here costs the site anything
export const GLOBALPING_HOST = "api.globalping.io"
const GLOBALPING_API = "https://api.globalping.io/v1"

const TOKEN_KEY = "netdash-globalping-token"

export interface Quota {
  limit: number
  remaining: number
  // epoch ms, so the note can count down without another request
  resetsAt: number
}

export class GlobalpingError extends NetError {
  readonly type: string
  readonly params: Record<string, string>

  constructor(
    kind: NetError["kind"],
    type: string,
    message: string,
    extra: { status?: number; retryAfter?: number; params?: Record<string, string> } = {}
  ) {
    super(kind, GLOBALPING_HOST, message, extra)
    this.name = "GlobalpingError"
    this.type = type
    this.params = extra.params ?? {}
  }
}

let quota: Quota | null = null
const listeners = new Set<() => void>()

export function getQuota(): Quota | null {
  return quota
}

export function subscribeQuota(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function setQuota(next: Quota) {
  quota = next
  listeners.forEach((listener) => listener())
}

// the visitor's own free token, kept on this device only
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // storage blocked: the token simply does not persist
  }
  listeners.forEach((listener) => listener())
}

function authorization(token = getToken()): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

const numberHeader = (headers: Headers, name: string) => {
  const raw = headers.get(name)
  return raw === null ? null : Number(raw)
}

function readQuota(headers: Headers) {
  const limit = numberHeader(headers, "x-ratelimit-limit")
  if (limit === null) return
  setQuota({
    limit,
    remaining: numberHeader(headers, "x-ratelimit-remaining") ?? 0,
    resetsAt: Date.now() + (numberHeader(headers, "x-ratelimit-reset") ?? 0) * 1000,
  })
}

function friendlyMessage(type: string, message: string, params: Record<string, string>): string {
  const detail = Object.values(params)[0] ?? message
  if (/private/i.test(detail)) {
    return "That address is private, so probes on the internet cannot reach it. The desktop app can."
  }
  if (/blacklisted/i.test(detail)) {
    return "Globalping refuses this target because it is on a phishing or malware list."
  }
  if (type === "no_probes_found") return "No probe is online in the places you picked."
  if (type === "unauthorized") return "Globalping did not accept the saved token."
  if (type === "validation_error" && params.target) return "Enter a public host name or IP address."
  return detail
}

async function toError(res: Response): Promise<GlobalpingError> {
  const body = (await res.json().catch(() => null)) as ApiErrorBody | null
  const type = body?.error?.type ?? "api_error"
  const params = body?.error?.params ?? {}
  const message = friendlyMessage(type, body?.error?.message ?? res.statusText, params)
  const retryAfter =
    numberHeader(res.headers, "x-ratelimit-reset") ??
    numberHeader(res.headers, "retry-after") ??
    undefined
  const kind =
    res.status === 429 ? "rate-limited" : res.status === 404 ? "not-found" : ("refused" as const)
  return new GlobalpingError(kind, type, message, { status: res.status, retryAfter, params })
}

export interface MeasureOptions {
  signal?: AbortSignal
  onUpdate?: (measurement: Measurement) => void
}

type MeasurementFor<R extends MeasurementRequest> = Extract<Measurement, { type: R["type"] }>

export async function measure<R extends MeasurementRequest>(
  body: R,
  { signal, onUpdate }: MeasureOptions = {}
): Promise<MeasurementFor<R>> {
  const res = await requestRaw(`${GLOBALPING_API}/measurements`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authorization() },
    body: JSON.stringify(body),
    signal,
  })
  readQuota(res.headers)
  if (res.status !== 202) throw await toError(res)

  const { id } = (await res.json()) as CreateMeasurementResponse
  const deadline = Date.now() + ((body.timeout ?? 30) + 10) * 1000

  for (;;) {
    // no if-none-match by hand: it costs a preflight per poll, and the http cache revalidates anyway
    const poll = await requestRaw(`${GLOBALPING_API}/measurements/${id}`, { signal, retries: 2 })
    if (poll.status === 429) {
      await sleep((numberHeader(poll.headers, "retry-after") ?? 5) * 1000, signal)
      continue
    }
    if (!poll.ok) throw await toError(poll)
    const measurement = (await poll.json()) as MeasurementFor<R>
    if (measurement.status !== "in-progress") return measurement
    onUpdate?.(measurement)
    if (Date.now() > deadline) return measurement
    await sleep(500, signal)
  }
}

// free to call, so a token can be tried without spending a test
async function askQuota(token: string | null) {
  const res = await requestRaw(`${GLOBALPING_API}/limits`, { headers: authorization(token) })
  if (!res.ok) throw await toError(res)
  const { create } = ((await res.json()) as RateLimits).rateLimit.measurements
  setQuota({
    limit: create.limit,
    remaining: create.remaining,
    resetsAt: Date.now() + create.reset * 1000,
  })
}

// kept only once globalping has accepted it. false when this browser blocks storage
export async function saveToken(token: string): Promise<boolean> {
  await askQuota(token)
  writeToken(token)
  return getToken() === token
}

export function forgetToken() {
  writeToken(null)
  // the count belongs to the address again; a failure only leaves the old number up
  askQuota(null).catch(() => {})
}

// globalping wants a token for custom http paths from 2027-02-22; these stay open to everyone
export function isOpenPath(path: string): boolean {
  return (
    path === "" ||
    path === "/" ||
    path === "/robots.txt" ||
    path === "/favicon.ico" ||
    path.startsWith("/.well-known/")
  )
}

export function measurementUrl(id: string): string {
  return `https://globalping.io/?measurement=${encodeURIComponent(id)}`
}
