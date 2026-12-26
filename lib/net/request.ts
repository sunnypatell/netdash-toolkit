import { anySignal } from "@/lib/abort"
import { serviceFor } from "@/lib/net/services"

// every third-party call goes through here, so timeouts, cancellation and failure wording are one thing

export type NetErrorKind =
  | "offline"
  | "timeout"
  | "unreachable"
  | "rate-limited"
  | "not-found"
  | "refused"
  | "bad-response"
  | "unsupported"

export class NetError extends Error {
  readonly kind: NetErrorKind
  readonly host: string
  readonly status?: number
  // seconds until the service says to come back
  readonly retryAfter?: number

  constructor(
    kind: NetErrorKind,
    host: string,
    message: string,
    extra: { status?: number; retryAfter?: number; cause?: unknown } = {}
  ) {
    super(message, { cause: extra.cause })
    this.name = "NetError"
    this.kind = kind
    this.host = host
    this.status = extra.status
    this.retryAfter = extra.retryAfter
  }
}

export interface RequestOptions extends Omit<RequestInit, "signal"> {
  signal?: AbortSignal
  timeoutMs?: number
  // extra attempts after a timeout, a dropped connection or a 5xx; never after a 4xx
  retries?: number
}

const DEFAULT_TIMEOUT = 15_000

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal))
    const stop = () => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop)
      resolve()
    }, ms)
    signal?.addEventListener("abort", stop, { once: true })
  })
}

function abortReason(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException("Aborted", "AbortError")
}

function retryAfterSeconds(headers: Headers): number | undefined {
  const raw = headers.get("retry-after") ?? headers.get("x-ratelimit-reset")
  if (raw === null) return undefined
  const seconds = Number(raw)
  // some services send the epoch second the window ends, others the seconds left
  if (seconds > 1e9) return Math.max(0, Math.round(seconds - Date.now() / 1000))
  if (Number.isFinite(seconds)) return Math.max(0, seconds)
  const at = Date.parse(raw)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.round((at - Date.now()) / 1000))
}

function errorForStatus(host: string, res: Response): NetError {
  const { status } = res
  if (status === 429) {
    const retryAfter = retryAfterSeconds(res.headers)
    return new NetError("rate-limited", host, `${host} is rate limiting this connection`, {
      status,
      retryAfter,
    })
  }
  if (status === 404) return new NetError("not-found", host, `${host} has no record`, { status })
  if (status >= 500) {
    return new NetError("unreachable", host, `${host} is having trouble (HTTP ${status})`, {
      status,
    })
  }
  return new NetError("refused", host, `${host} refused the request (HTTP ${status})`, { status })
}

async function attempt(url: string, options: RequestOptions): Promise<Response> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT, retries: _retries, ...init } = options
  const host = new URL(url).host
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? anySignal(signal, timeout) : timeout

  try {
    return await fetch(url, { ...init, signal: combined })
  } catch (error) {
    if (signal?.aborted) throw abortReason(signal)
    if (timeout.aborted) {
      throw new NetError("timeout", host, `${host} did not answer in ${timeoutMs / 1000} s`, {
        cause: error,
      })
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new NetError("offline", host, "This device is offline", { cause: error })
    }
    // a page cannot tell a dead host from a missing cors header or a content blocker
    throw new NetError("unreachable", host, `Could not reach ${host}`, { cause: error })
  }
}

// resolves for any status; callers that read error bodies use this one
export async function requestRaw(url: string, options: RequestOptions = {}): Promise<Response> {
  const { retries = 0, signal } = options
  for (let tries = 0; ; tries++) {
    try {
      const res = await attempt(url, options)
      if (res.status < 500 || tries >= retries) return res
    } catch (error) {
      const retryable =
        error instanceof NetError && (error.kind === "timeout" || error.kind === "unreachable")
      if (!retryable || tries >= retries) throw error
    }
    await sleep(400 * 2 ** tries, signal)
  }
}

export async function request(url: string, options: RequestOptions = {}): Promise<Response> {
  const res = await requestRaw(url, options)
  if (!res.ok) throw errorForStatus(new URL(url).host, res)
  return res
}

// headers can arrive and the body still stall
function throwIfStalled(url: string, error: unknown, options: RequestOptions) {
  if (options.signal?.aborted) throw abortReason(options.signal)
  if (error instanceof DOMException && error.name === "TimeoutError") {
    const { host } = new URL(url)
    throw new NetError("timeout", host, `${host} stopped sending its answer`, { cause: error })
  }
}

export async function getJson<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const res = await request(url, options)
  try {
    return (await res.json()) as T
  } catch (error) {
    throwIfStalled(url, error, options)
    throw new NetError(
      "bad-response",
      new URL(url).host,
      `${new URL(url).host} sent something that is not JSON`,
      { status: res.status, cause: error }
    )
  }
}

export async function getText(url: string, options: RequestOptions = {}): Promise<string> {
  const res = await request(url, options)
  try {
    return await res.text()
  } catch (error) {
    throwIfStalled(url, error, options)
    throw new NetError("unreachable", new URL(url).host, `Lost ${new URL(url).host} mid-answer`, {
      cause: error,
    })
  }
}

export function describeWait(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} seconds`
  const minutes = Math.round(seconds / 60)
  return minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`
}

export interface ErrorText {
  title: string
  detail: string
}

// one wording per failure, with what to do about it
export function describeNetError(error: unknown): ErrorText {
  if (!(error instanceof NetError)) {
    return {
      title: "Something went wrong",
      detail: error instanceof Error ? error.message : String(error),
    }
  }
  const service = serviceFor(error.host)?.name ?? error.host
  switch (error.kind) {
    case "offline":
      return {
        title: "You are offline",
        detail: "This tool needs a connection. It will work again once you are back online.",
      }
    case "timeout":
      return { title: `${service} took too long`, detail: "Try again in a moment." }
    case "rate-limited":
      return {
        title: `${service} limit reached`,
        detail: error.retryAfter
          ? `The free limit is counted per network. Try again in ${describeWait(error.retryAfter)}.`
          : "The free limit is counted per network. Try again later.",
      }
    case "unreachable":
      return {
        title: error.status ? error.message : `Could not reach ${service}`,
        detail: error.status
          ? "The service is having trouble. Try again shortly."
          : "The service may be down, or a content blocker or firewall may be stopping the request.",
      }
    case "not-found":
      return { title: "Nothing found", detail: error.message }
    default:
      return { title: error.message, detail: "Check the input and try again." }
  }
}
