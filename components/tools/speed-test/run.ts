import { anySignal } from "@/lib/abort"
import { NetError, getJson, getText, request, sleep } from "@/lib/net/request"
import {
  FIRST_BYTES,
  SPEED_HOST,
  cityOf,
  isSettled,
  loadFrom,
  median,
  nextSize,
  serverFromMeta,
  serverFromTrace,
  serverTime,
  streamsFor,
  toMbps,
  type Load,
  type Plan,
  type Server,
  type SpeedRun,
  type Transfer,
} from "@/lib/net/speed"

const ORIGIN = `https://${SPEED_HOST}`
const now = () => performance.now()

let serial = 0
const nextUrl = (path: string) => `${ORIGIN}/${path}${path.includes("?") ? "&" : "?"}r=${++serial}`

// the browser's own network timings, which leave out connection setup and page work
function networkClock() {
  const seen = new Map<string, PerformanceResourceTiming>()
  const waiting = new Map<string, (entry: PerformanceResourceTiming) => void>()
  const observer =
    typeof PerformanceObserver === "undefined"
      ? null
      : new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
            if (!entry.name.startsWith(ORIGIN)) continue
            const resolve = waiting.get(entry.name)
            if (resolve) resolve(entry)
            else seen.set(entry.name, entry)
          }
        })
  observer?.observe({ type: "resource" })

  return {
    find(url: string): Promise<PerformanceResourceTiming | null> {
      const entry = seen.get(url)
      if (entry || !observer) return Promise.resolve(entry ?? null)
      return new Promise((resolve) => {
        const timer = setTimeout(() => finish(null), 500)
        const finish = (found: PerformanceResourceTiming | null) => {
          clearTimeout(timer)
          waiting.delete(url)
          resolve(found)
        }
        waiting.set(url, finish)
      })
    },
    close: () => observer?.disconnect(),
  }
}

type NetworkClock = ReturnType<typeof networkClock>

async function roundTrip(clock: NetworkClock, signal: AbortSignal): Promise<number | null> {
  const url = nextUrl("__down?bytes=0")
  const began = now()
  const res = await request(url, { signal, timeoutMs: 10_000 })
  const wall = now() - began
  const spent = serverTime(res.headers.get("server-timing"))
  await res.arrayBuffer()
  const entry = await clock.find(url)
  const total = entry && entry.requestStart > 0 ? entry.responseStart - entry.requestStart : wall
  return total > spent ? total - spent : null
}

async function findServer(signal: AbortSignal): Promise<Server | null> {
  const options = { signal, timeoutMs: 8000 }
  try {
    return serverFromMeta(await getJson(`${ORIGIN}/meta`, options))
  } catch {
    // needs a referer, which some privacy settings strip
  }
  try {
    const server = serverFromTrace(await getText(`${ORIGIN}/cdn-cgi/trace`, options))
    if (!server) return null
    const locations = await getJson(`${ORIGIN}/locations`, options).catch(() => null)
    return { ...server, city: cityOf(server.code, locations) }
  } catch {
    return null
  }
}

// random, so nothing on the way can compress it
function makePayload(bytes: number): Blob {
  const block = new Uint8Array(1_000_000)
  for (let at = 0; at < block.length; at += 65_536) {
    crypto.getRandomValues(block.subarray(at, Math.min(at + 65_536, block.length)))
  }
  return new Blob(new Array<Uint8Array<ArrayBuffer>>(Math.ceil(bytes / block.length)).fill(block))
}

function asNetError(error: unknown): NetError {
  if (error instanceof NetError) return error
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return new NetError("timeout", SPEED_HOST, `${SPEED_HOST} stopped answering`, { cause: error })
  }
  return navigator.onLine === false
    ? new NetError("offline", SPEED_HOST, "This device is offline", { cause: error })
    : new NetError("unreachable", SPEED_HOST, `Lost ${SPEED_HOST}`, { cause: error })
}

interface LoadOptions {
  direction: "download" | "upload"
  budget: number
  maxMs: number
  // how long one request should last
  targetMs: number
  firstBytes: number
  idleMs: number
  clock: NetworkClock
  signal: AbortSignal
  onProgress: (load: Load, progress: number) => void
}

const RETRIES = 2
// round trips before this would still see an idle link
const WARM_MS = 250
const PUBLISH_MS = 100

// keeps the link full with a few parallel requests and times round trips meanwhile
async function runLoad(options: LoadOptions): Promise<Load> {
  const { direction, budget, maxMs, targetMs, firstBytes, idleMs, clock, signal, onProgress } =
    options
  const download = direction === "download"
  const cut = new AbortController()
  const stop = anySignal(signal, cut.signal)
  const transfers: Transfer[] = []
  const latency: number[] = []
  const inFlight = new Map<number, number>()
  const speeds = new Map<number, number>()
  const workers: Array<Promise<void>> = []
  const payload = download ? null : makePayload(Math.min(budget, 25_000_000))
  const start = now()
  let asked = 0
  let received = 0
  let failures = 0
  let published = 0
  let until: number | undefined

  // a post reports nothing until it ends, so the newest stretch of an upload is still unknown
  const known = () => {
    const last = transfers.at(-1)?.end
    if (download || last === undefined || inFlight.size === 0) return undefined
    return Math.max(Math.min(...inFlight.values(), last), last - 1000)
  }
  const snapshot = () => loadFrom(transfers, latency, download ? received : asked, until ?? known())
  const finish = () => {
    if (cut.signal.aborted) return
    until = known()
    cut.abort()
  }
  const publish = () => {
    const time = now()
    if (time - published < PUBLISH_MS || cut.signal.aborted) return
    published = time
    const load = snapshot()
    onProgress(
      load,
      Math.min(1, Math.max((time - start) / maxMs, (download ? received : asked) / budget))
    )
    if (isSettled(load.rates) || (time - start >= maxMs && transfers.length > 0)) finish()
  }

  const pull = async (bytes: number) => {
    let since = now()
    const res = await request(nextUrl(`__down?bytes=${bytes}`), { signal: stop, timeoutMs: 30_000 })
    const reader = res.body?.getReader()
    if (!reader) throw new NetError("unsupported", SPEED_HOST, "This browser cannot stream data")
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      const at = now()
      transfers.push({ start: since, end: at, bytes: value.byteLength })
      received += value.byteLength
      since = at
      publish()
    }
  }

  const push = async (bytes: number) => {
    const began = now()
    await request(nextUrl("__up"), {
      method: "POST",
      body: payload!.slice(0, bytes),
      signal: stop,
      timeoutMs: 30_000,
    })
    // the last round trip only carries the reply
    const took = now() - began
    transfers.push({ start: began, end: began + Math.max(took - idleMs, took / 2), bytes })
  }

  const worker = async (id: number, first: number) => {
    let lastBytes = first
    while (!stop.aborted) {
      const mbps = speeds.get(id)
      const room = { remaining: budget - asked, streams: Math.max(1, workers.length) }
      const bytes = nextSize({
        // a new stream repeats the size that already worked
        mbps: mbps ?? toMbps(first, targetMs),
        lastBytes,
        targetMs,
        ...room,
      })
      if (bytes === 0) return
      asked += bytes
      const began = now()
      inFlight.set(id, began)
      try {
        await (download ? pull(bytes) : push(bytes))
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (cut.signal.aborted) return
        const failure = asNetError(error)
        const dropped = failure.kind === "unreachable" && failure.status === undefined
        if (!dropped || ++failures > RETRIES) {
          cut.abort()
          throw failure
        }
        await sleep(300, signal)
        continue
      } finally {
        inFlight.delete(id)
      }
      speeds.set(id, toMbps(bytes, now() - began))
      lastBytes = bytes
      publish()
      const total = [...speeds.values()].reduce((sum, speed) => sum + speed, 0)
      while (!stop.aborted && workers.length < streamsFor(total)) addWorker(bytes)
    }
  }

  const watchLatency = async () => {
    await sleep(WARM_MS, stop)
    while (!stop.aborted) {
      const ms = await roundTrip(clock, stop).catch(() => null)
      if (ms !== null && !stop.aborted) latency.push(ms)
      await sleep(100, stop)
    }
  }

  // a stalled link sends no progress, so the time limit needs its own clock
  const timeLimit = async () => {
    await sleep(maxMs, stop)
    while (transfers.length === 0) await sleep(100, stop)
    finish()
  }

  const addWorker = (first: number) => {
    const started = worker(workers.length, first)
    // read in order below, so a later one may fail before anyone looks
    started.catch(() => undefined)
    workers.push(started)
  }

  const side = Promise.allSettled([watchLatency(), timeLimit()])
  addWorker(firstBytes)
  try {
    // workers add workers, so wait until the list stops growing
    for (let i = 0; i < workers.length; i++) await workers[i]
  } catch (error) {
    onProgress(snapshot(), 1)
    throw error
  } finally {
    cut.abort()
    await Promise.allSettled([side, ...workers])
  }
  return snapshot()
}

export async function measureSpeed(
  plan: Plan,
  signal: AbortSignal,
  update: (run: SpeedRun) => void
): Promise<SpeedRun> {
  const began = now()
  let run: SpeedRun = {
    at: Date.now(),
    plan: plan.id,
    phase: "latency",
    progress: 0,
    server: null,
    idle: [],
    download: null,
    upload: null,
    hidden: document.hidden,
    ms: 0,
  }
  const set = (patch: Partial<SpeedRun>) => {
    run = { ...run, ...patch, ms: now() - began }
    update(run)
  }
  const onVisibility = () => document.hidden && set({ hidden: true })
  document.addEventListener("visibilitychange", onVisibility)
  const clock = networkClock()

  try {
    set({})
    const server = findServer(signal).then((found) => {
      if (found) set({ server: found })
    })

    // the first round trip pays for the connection, so it is not counted
    await roundTrip(clock, signal)
    const probing = now()
    for (let i = 0; i < plan.probes; i++) {
      if (run.idle.length >= 5 && now() - probing > 3000) break
      const ms = await roundTrip(clock, signal)
      set({
        idle: ms === null ? run.idle : [...run.idle, ms],
        progress: (i + 1) / plan.probes,
      })
    }
    const idle = median(run.idle) ?? 50

    set({ phase: "download", progress: 0 })
    const download = await runLoad({
      direction: "download",
      budget: plan.downloadBytes,
      maxMs: plan.maxMs,
      targetMs: Math.max(1500, idle * 8),
      firstBytes: FIRST_BYTES,
      idleMs: idle,
      clock,
      signal,
      onProgress: (load, progress) => set({ download: load, progress }),
    })

    set({ download, phase: "upload", progress: 0 })
    const upload = await runLoad({
      direction: "upload",
      budget: plan.uploadBytes,
      maxMs: plan.maxMs,
      targetMs: Math.min(2000, Math.max(500, idle * 8)),
      firstBytes: (download.mbps ?? 0) < 2 ? FIRST_BYTES / 4 : FIRST_BYTES,
      idleMs: idle,
      clock,
      signal,
      onProgress: (load, progress) => set({ upload: load, progress }),
    })

    // a slow answer about the server must not hold up the result
    await Promise.race([server, sleep(1500, signal)])
    set({ upload, phase: "done", progress: 1 })
    return run
  } finally {
    clock.close()
    document.removeEventListener("visibilitychange", onVisibility)
  }
}
