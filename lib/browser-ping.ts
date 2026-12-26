import { NetError, requestRaw } from "@/lib/net/request"

// a page cannot send icmp. what it can do is time small requests on a connection that is already
// open, which is one round trip plus whatever the server spends thinking

export interface RoundTrips {
  // ms, oldest first; the request that opened the connection is not in here
  samples: number[]
  sent: number
  median: number | null
  // mean change between neighbours, the usual meaning of jitter
  jitter: number | null
  // true when the server lets a page see the network part on its own
  exact: boolean
  error?: unknown
}

export interface RoundTripOptions {
  signal: AbortSignal
  samples?: number
  timeoutMs?: number
  // for hosts that send cors headers; only then is the timing entry there in time to read
  cors?: boolean
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

export function jitterOf(samples: readonly number[]): number | null {
  if (samples.length < 2) return null
  const steps = samples.slice(1).map((ms, index) => Math.abs(ms - samples[index]))
  return steps.reduce((sum, step) => sum + step, 0) / steps.length
}

type TimedEntry = Pick<
  PerformanceResourceTiming,
  "startTime" | "requestStart" | "responseStart"
> & {
  serverTiming?: readonly { duration: number }[]
}

// first byte minus request, less the server's own work; zeros mean the host withheld its timing
export function networkTime(entry: TimedEntry | undefined, startedAt: number): number | null {
  if (!entry || entry.startTime < startedAt - 1 || !entry.requestStart) return null
  const busy = (entry.serverTiming ?? []).reduce((sum, part) => sum + part.duration, 0)
  const ms = entry.responseStart - entry.requestStart
  // some servers round their own time up past the whole wait
  return ms > busy ? ms - busy : ms
}

export async function timeRoundTrips(
  url: string,
  { signal, samples = 5, timeoutMs = 5000, cors = false }: RoundTripOptions
): Promise<RoundTrips> {
  const times: number[] = []
  let sent = 0
  let exact = true
  let failure: unknown

  for (let turn = 0; turn <= samples; turn++) {
    const startedAt = performance.now()
    if (turn > 0) sent++
    try {
      const res = await requestRaw(url, {
        mode: cors ? "cors" : "no-cors",
        cache: "no-store",
        credentials: "omit",
        signal,
        timeoutMs,
      })
      const elapsed = performance.now() - startedAt
      await res.arrayBuffer()
      // the first request also pays for dns, tcp and tls
      if (turn === 0) continue
      const entries = performance.getEntriesByName(url) as PerformanceResourceTiming[]
      const network = networkTime(entries.at(-1), startedAt)
      if (network === null) exact = false
      times.push(network ?? elapsed)
    } catch (error) {
      signal.throwIfAborted()
      failure = error
      // a host that never opened will not open five times over
      if (turn === 0 || (error instanceof NetError && error.kind === "offline")) {
        sent = Math.max(sent, 1)
        break
      }
    }
  }
  return {
    samples: times,
    sent,
    median: median(times),
    jitter: jitterOf(times),
    exact: exact && times.length > 0,
    ...(failure === undefined ? {} : { error: failure }),
  }
}
