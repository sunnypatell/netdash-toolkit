import { DesktopError, runDesktop } from "@/lib/desktop"
import { blockText, parseResponseBlocks, type ResponseBlock } from "@/lib/http-header-parse"
import { cached } from "@/lib/net/cache"
import { getToken, GlobalpingError, isOpenPath, measure } from "@/lib/net/globalping/client"
import { probeLabel, probeNetwork, toLocations } from "@/lib/net/globalping/locations"
import { failureText, isFinished, lookupFailure } from "@/lib/net/globalping/results"
import type { HttpOptions } from "@/lib/net/globalping/types"
import { getText, isAbort, NetError } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import {
  addressKey,
  followBlocks,
  nextStep,
  pageStep,
  type HttpExchange,
  type HttpTrace,
} from "@/lib/redirect-chain"
import type { HttpEntry } from "@/lib/security-header-grade"
import { isShortener } from "@/lib/url-links"

export const RELAYS = [
  {
    name: "HackerTarget",
    host: "api.hackertarget.com",
    query: "https://api.hackertarget.com/httpheaders/?q=",
  },
  { name: "da.gd", host: "da.gd", query: "https://da.gd/headers?url=" },
] as const

export const relayName = (host: string): string =>
  RELAYS.find((relay) => relay.host === host)?.name ?? host

// from this day globalping asks for a token to request anything but the front page
const TOKEN_CUTOFF = Date.UTC(2027, 1, 22)

export const needsToken = (href: string, now = Date.now()): boolean => {
  const { pathname, search } = new URL(href)
  return now >= TOKEN_CUTOFF && (search !== "" || !isOpenPath(pathname))
}

// "device" is the desktop app's own connection, anything else a country code
export type From = string

export interface AskOptions {
  method: "HEAD" | "GET"
  from: From
  signal: AbortSignal
}

type Trouble = "dns" | "closed" | "silent" | "private" | "tls" | "no-h2" | "other"

// the site itself failed, which another probe or a relay would not change
class SiteError extends NetError {
  readonly trouble: Trouble

  constructor(url: URL, trouble: Trouble, clause: string) {
    super("refused", url.host, `${url.host}: ${clause}`)
    this.trouble = trouble
  }
}

export function siteTrouble(output: string, port: string): [trouble: Trouble, clause: string] {
  const text = failureText({ status: "failed", rawOutput: output })
  const clause = text.charAt(0).toLowerCase() + text.slice(1).replace(/\.$/, "")
  if (/HTTP\/2 is not supported/i.test(output)) return ["no-h2", "it does not speak HTTP/2"]
  if (lookupFailure(output)) return ["dns", clause]
  if (/only an IPv6 address/.test(output)) {
    return ["other", "it has only an IPv6 address, and this device has no IPv6"]
  }
  if (/ENOTFOUND|ENODATA|NXDOMAIN|not known/i.test(output)) {
    return ["dns", "the name does not resolve"]
  }
  if (/private ip/i.test(output)) return ["private", "the name points to a private address"]
  if (/ECONNREFUSED/i.test(output)) return ["closed", `port ${port} is closed`]
  if (/ETIMEDOUT|EHOSTUNREACH|timed? ?out/i.test(output)) {
    return ["silent", `nothing answered on port ${port} in time`]
  }
  if (/wrong version number|packet length too long/i.test(output)) {
    return ["tls", `port ${port} answers, but not with https`]
  }
  if (/\bssl|\btls|handshake|EPROTO/i.test(output)) {
    return ["tls", "the encrypted connection could not be set up"]
  }
  if (/does not match the HTTP/i.test(output)) {
    return ["other", `port ${port} answers, but not with http`]
  }
  if (/ECONNRESET|socket hang up/i.test(output)) {
    return ["other", "it closed the connection without answering"]
  }
  return ["other", clause]
}

function siteError(url: URL, output: string): SiteError {
  const port = url.port || (url.protocol === "https:" ? "443" : "80")
  const [trouble, clause] = siteTrouble(output, port)
  const other = url.protocol === "https:" && !url.port && ["closed", "silent"].includes(trouble)
  return new SiteError(url, trouble, other ? `${clause}. Try http://${url.host}` : clause)
}

async function askProbe(
  url: URL,
  protocol: NonNullable<HttpOptions["protocol"]>,
  { method, from, signal }: AskOptions,
  spend: () => void
): Promise<HttpExchange> {
  for (let retried = false; ; retried = true) {
    const measurement = await measure(
      {
        type: "http",
        target: url.hostname.replace(/^\[|\]$/g, ""),
        locations: toLocations([from]),
        measurementOptions: {
          protocol,
          ...(url.port ? { port: Number(url.port) } : {}),
          request: {
            method,
            ...(url.pathname !== "/" ? { path: url.pathname } : {}),
            ...(url.search ? { query: url.search.slice(1) } : {}),
          },
        },
      },
      { signal, onRequest: spend }
    )
    const answer = measurement.results.at(0)
    if (!answer) throw new NetError("unreachable", "api.globalping.io", "No probe was free there")
    const { probe, result } = answer
    if (!isFinished(result)) {
      const lost =
        result.status !== "failed" ||
        ("failureSource" in result && result.failureSource === "internal")
      if (lost && !retried) continue
      if (lost) {
        throw new NetError("unreachable", "api.globalping.io", "The probe dropped out twice")
      }
      throw siteError(url, result.rawOutput)
    }
    // the first line of the raw answer is the only place that names the version
    const version = /^HTTP\/[\d.]+/.exec(result.rawOutput)?.[0] ?? "HTTP/1.1"
    const [parsed] = parseResponseBlocks(
      `${version} ${result.statusCode} ${result.statusCodeName}\n${result.rawHeaders}`
    )
    return {
      url: url.href,
      method,
      via: "probe",
      block: parsed,
      raw: blockText(parsed),
      body: result.rawBody,
      ip: result.resolvedAddress,
      timings: result.timings,
      tls: result.tls
        ? {
            trusted: result.tls.authorized,
            protocol: result.tls.protocol,
            error: result.tls.error,
          }
        : undefined,
      probe: { place: probeLabel(probe), network: probeNetwork(probe) },
      measurementId: measurement.id,
    }
  }
}

async function askDevice(url: URL, { method, signal }: AskOptions): Promise<HttpExchange> {
  try {
    const { hops } = await runDesktop(
      "http",
      { url: url.href, method, follow: 0, timeoutMs: 15_000 },
      { signal }
    )
    const hop = hops.at(0)
    if (!hop) throw siteError(url, "")
    const block: ResponseBlock = {
      status: hop.status,
      statusText: hop.statusText,
      httpVersion: hop.httpVersion.replace(/^HTTP\//i, "").replace(/^([23])\.0$/, "$1"),
      fields: hop.headers.map(([name, value]) => ({ name, value })),
    }
    return {
      url: url.href,
      method,
      via: "device",
      block,
      raw: blockText(block),
      ip: hop.ip,
      timings: hop.timings,
      tls: hop.tls && {
        trusted: hop.tls.authorized,
        protocol: hop.tls.protocol,
        error: hop.tls.error,
      },
    }
  } catch (error) {
    if (error instanceof DesktopError) throw siteError(url, error.message)
    throw error
  }
}

async function askPublic(url: URL, options: AskOptions, spend: () => void): Promise<HttpExchange> {
  // redirects need no version, so they skip the extra test an http/1.1 server would cost
  if (url.protocol === "http:") return askProbe(url, "HTTP", options, spend)
  if (options.method === "GET") {
    try {
      return await askProbe(url, "HTTP2", options, spend)
    } catch (error) {
      if (!(error instanceof SiteError) || error.trouble !== "no-h2") throw error
    }
  }
  return askProbe(url, "HTTPS", options, spend)
}

const FRESH_MS = 60_000

function ask(
  href: string,
  options: AskOptions,
  spend: () => void,
  fresh: boolean
): Promise<HttpExchange> {
  const url = new URL(addressKey(href))
  const load = (signal: AbortSignal) =>
    options.from === "device"
      ? askDevice(url, { ...options, signal })
      : askPublic(url, { ...options, signal }, spend)
  if (fresh) return load(options.signal)
  const key = `http:${options.from}:${options.method}:${url.href}`
  return cached(key, { ttlMs: FRESH_MS }, load, options.signal)
}

// ---- relays: they fetch the address from their own server and follow it to the end

async function askRelay(relay: (typeof RELAYS)[number], href: string, signal: AbortSignal) {
  const text = await getText(relay.query + encodeURIComponent(href), { signal, timeoutMs: 25_000 })
  if (!/^HTTP\/\d/m.test(text)) {
    if (/api count exceeded|quota|rate limit/i.test(text)) {
      throw new NetError("rate-limited", relay.host, `${relay.host} is rate limiting this network`)
    }
    throw new NetError("refused", relay.host, `${relay.name} could not fetch ${href}`)
  }
  return followBlocks(parseResponseBlocks(text), href, {
    method: "HEAD",
    via: "relay",
    relay: relay.host,
  })
}

async function viaRelay(href: string, signal: AbortSignal) {
  let first: unknown
  for (const relay of RELAYS) {
    try {
      const key = `http-relay:${relay.host}:${href}`
      return await cached(key, { ttlMs: 5 * FRESH_MS }, (s) => askRelay(relay, href, s), signal)
    } catch (error) {
      if (isAbort(error)) throw error
      first ??= error
    }
  }
  throw first
}

// why a probe cannot be used although the site may be fine; null when the site itself failed
function relayReason(error: unknown): string | null {
  if (!(error instanceof NetError) || error instanceof SiteError) return null
  if (error instanceof GlobalpingError) {
    if (/phishing or malware/.test(error.message)) return "listed"
    if (error.type === "authentication_required") {
      return "Globalping needs a token for anything but a front page."
    }
    if (error.kind === "rate-limited") return "The free Globalping tests for this hour are used up."
    if (!error.status || error.status < 500) return null
  }
  return error instanceof GlobalpingError ||
    error.kind === "unreachable" ||
    error.kind === "timeout"
    ? "Globalping could not be reached."
    : null
}

// ---- a whole chain

export interface TraceOptions extends AskOptions {
  maxHops?: number
  // ask again even if the same address was checked a moment ago
  fresh?: boolean
  // open short links that move on inside the page
  followPages?: boolean
  onUpdate?: (partial: HttpTrace) => void
}

export async function traceUrl(
  start: string,
  { maxHops = 10, fresh = false, followPages = false, onUpdate, ...options }: TraceOptions
): Promise<HttpTrace> {
  const { signal, from } = options
  const trace: HttpTrace = { start, hops: [], end: "arrived", tests: 0, listed: [] }
  const spend = () => void trace.tests++
  const seen = new Set<string>()
  const done = (end: HttpTrace["end"], next?: string, error?: string): HttpTrace => ({
    ...trace,
    end,
    next,
    error,
  })

  let url = start
  for (;;) {
    signal.throwIfAborted()
    // a public name can point inward; only the device itself could follow it there
    if (from !== "device" && trace.hops.length > 0) {
      const hidden = hiddenReason(new URL(url).hostname)
      if (hidden) return done("private", url, hidden)
    }

    let hop: HttpExchange
    try {
      if (from !== "device" && needsToken(url) && !getToken()) {
        throw new GlobalpingError("refused", "authentication_required", "A token is needed")
      }
      hop = await ask(url, options, spend, fresh)
      // some servers refuse HEAD, so an error only counts once GET agrees
      if (
        options.method === "HEAD" &&
        [400, 403, 404, 405, 406, 500, 501, 503].includes(hop.block.status)
      ) {
        hop = await ask(url, { ...options, method: "GET" }, spend, fresh)
      }
    } catch (error) {
      if (isAbort(error)) throw error
      const reason = relayReason(error)
      if (!reason) {
        if (trace.hops.length === 0) throw error
        return done("failed", url, error instanceof Error ? error.message : String(error))
      }
      if (reason === "listed") trace.listed.push(new URL(url).hostname)
      try {
        const rest = await viaRelay(url, signal)
        trace.relayReason =
          reason === "listed"
            ? "Globalping refuses addresses on phishing and malware lists."
            : reason
        trace.hops.push(...rest.hops)
        return done(rest.end === "unfinished" ? "limit" : rest.end, rest.next)
      } catch (relayError) {
        if (isAbort(relayError)) throw relayError
        // the first refusal explains more than the relay's
        if (trace.hops.length === 0) throw error
        return done("failed", url, error instanceof Error ? error.message : String(error))
      }
    }

    trace.hops.push(hop)
    seen.add(addressKey(url))
    let step = nextStep(hop.block, url)
    const next = step.kind === "go" ? step.url : undefined
    onUpdate?.({ ...trace, hops: [...trace.hops], end: "unfinished", next })

    if (step.kind === "stay" && followPages && hop.block.status === 200) {
      step = pageStep(hop.block, hop.body, url)
      if (step.kind === "stay" && hop.body == null && isShortener(new URL(url).hostname)) {
        const page = await ask(url, { ...options, method: "GET" }, spend, fresh).catch(
          (error: unknown) => {
            if (isAbort(error)) throw error
            return null
          }
        )
        if (page) step = pageStep(page.block, page.body, url)
      }
    }
    if (step.kind === "stay") return done("arrived")
    if (step.kind === "app") return done("app", step.url)
    if (step.kind === "unreadable") return done("unreadable", step.location)
    if (seen.has(addressKey(step.url))) return done("loop", step.url)
    if (trace.hops.length >= maxHops) return done("limit", step.url)
    url = step.url
  }
}

// what http:// on the same host does, or null when that could not be told
export async function checkHttpEntry(
  host: string,
  options: Omit<AskOptions, "method">
): Promise<HttpEntry | null> {
  const start = `http://${host}/`
  try {
    const { block } = await ask(start, { ...options, method: "HEAD" }, () => {}, false)
    const step = nextStep(block, start)
    if (step.kind === "go") {
      const to = new URL(step.url)
      if (to.protocol === "http:") return "stays-http"
      return to.hostname === new URL(start).hostname ? "upgrades" : "leaves"
    }
    // a bot check, a rate limit or a refused HEAD says nothing about visitors
    return block.status >= 400 && ![404, 410].includes(block.status) ? null : "no-redirect"
  } catch (error) {
    if (isAbort(error)) throw error
    return error instanceof SiteError && ["closed", "silent"].includes(error.trouble)
      ? "closed"
      : null
  }
}
