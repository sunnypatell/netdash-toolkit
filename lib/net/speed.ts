import { formatMs } from "@/lib/net/globalping/results"
import { NetError, describeNetError, describeWait, type ErrorText } from "@/lib/net/request"

export const SPEED_HOST = "speed.cloudflare.com"

export const PLAN_IDS = ["quick", "full"] as const
export type PlanId = (typeof PLAN_IDS)[number]

export interface Plan {
  id: PlanId
  downloadBytes: number
  uploadBytes: number
  // the longest either direction may run
  maxMs: number
  probes: number
}

const MB = 1_000_000

export const PLANS: Record<PlanId, Plan> = {
  quick: { id: "quick", downloadBytes: 15 * MB, uploadBytes: 10 * MB, maxMs: 4000, probes: 10 },
  full: { id: "full", downloadBytes: 250 * MB, uploadBytes: 125 * MB, maxMs: 8000, probes: 20 },
}

export const planBytes = (plan: Plan) => plan.downloadBytes + plan.uploadBytes

// one piece of data on the wire; times are ms on a shared clock
export interface Transfer {
  start: number
  end: number
  bytes: number
}

export interface Rate {
  // ms since the transfer began
  at: number
  mbps: number
}

export interface Load {
  mbps: number | null
  // what it is doing right now, for the running display
  live: number | null
  rates: Rate[]
  // round trips made while the link was busy
  latency: number[]
  bytes: number
  ms: number
}

export interface Server {
  code: string
  city: string | null
  asn: number | null
  network: string | null
  ipVersion: 4 | 6 | null
}

export type Phase = "latency" | "download" | "upload" | "done"

export interface SpeedRun {
  // epoch ms of the start
  at: number
  plan: PlanId
  phase: Phase
  // share of the current phase, 0 to 1
  progress: number
  server: Server | null
  idle: number[]
  download: Load | null
  upload: Load | null
  // browsers throttle a hidden tab, so its numbers read low
  hidden: boolean
  ms: number
}

export function percentile(values: readonly number[], share: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * share
  const low = Math.floor(position)
  const high = Math.ceil(position)
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low)
}

export const median = (values: readonly number[]) => percentile(values, 0.5)

// mean change from one round trip to the next
export function jitter(values: readonly number[]): number | null {
  if (values.length < 2) return null
  let total = 0
  for (let i = 1; i < values.length; i++) total += Math.abs(values[i] - values[i - 1])
  return total / (values.length - 1)
}

export const toMbps = (bytes: number, ms: number) => (ms > 0 ? (bytes * 8) / ms / 1000 : 0)

// ms cloudflare spent on the request itself, which is not the visitor's latency
export function serverTime(header: string | null): number {
  let total = 0
  for (const match of (header ?? "").matchAll(/cfSpeed(?:Edge|Worker);dur=([\d.]+)/g)) {
    total += Number(match[1])
  }
  return total
}

export const WINDOW_MS = 250

// total speed of all parallel transfers in each quarter second
export function ratesOver(transfers: readonly Transfer[], until?: number): Rate[] {
  if (transfers.length === 0) return []
  let from = Infinity
  let end = -Infinity
  let total = 0
  for (const transfer of transfers) {
    from = Math.min(from, transfer.start)
    end = Math.max(end, transfer.end)
    total += transfer.bytes
  }
  const windows = (to: number) => Math.floor((to - from) / WINDOW_MS)
  const count = windows(Math.min(end, until ?? end)) || windows(end)
  if (count <= 0) return end > from ? [{ at: end - from, mbps: toMbps(total, end - from) }] : []

  const filled = new Array<number>(count).fill(0)
  for (const { start, end: stop, bytes } of transfers) {
    const span = stop - start
    const first = Math.floor((start - from) / WINDOW_MS)
    const last = Math.min(count - 1, Math.floor((stop - from) / WINDOW_MS))
    for (let i = first; i <= last; i++) {
      const left = from + i * WINDOW_MS
      const shared = Math.min(stop, left + WINDOW_MS) - Math.max(start, left)
      filled[i] += span > 0 ? (bytes * shared) / span : bytes
    }
  }
  return filled.map((bytes, i) => ({
    at: (i + 1) * WINDOW_MS,
    mbps: toMbps(bytes, WINDOW_MS),
  }))
}

// the 90th percentile ignores the slow start and short stalls that an average would count
export const topSpeed = (rates: readonly Rate[]) =>
  percentile(
    rates.map((rate) => rate.mbps),
    0.9
  )

const SETTLE_WINDOWS = 16

// true once more data would not change the answer
export function isSettled(rates: readonly Rate[]): boolean {
  if (rates.length < SETTLE_WINDOWS) return false
  const all = topSpeed(rates)
  const early = topSpeed(rates.slice(0, Math.floor(rates.length / 2)))
  return all !== null && early !== null && all > 0 && Math.abs(all - early) / all < 0.05
}

export const FIRST_BYTES = 100_000
const MIN_BYTES = 25_000
// above 100 MB the endpoint refuses requests without a referer
const MAX_BYTES = 25 * MB

export function streamsFor(mbps: number): number {
  if (mbps < 5) return 1
  return mbps < 30 ? 2 : 4
}

export interface SizeInput {
  // speed of the last request on this stream
  mbps: number
  lastBytes: number
  targetMs: number
  // left in the data budget, shared by all streams
  remaining: number
  streams: number
}

// a request long enough to measure, at most ten times the last one, never past the budget
export function nextSize({ mbps, lastBytes, targetMs, remaining, streams }: SizeInput): number {
  if (remaining < MIN_BYTES) return 0
  const wanted = Math.min((mbps * 1000 * targetMs) / 8, lastBytes * 10, MAX_BYTES)
  const share = Math.max(MIN_BYTES, remaining / streams)
  return Math.round(Math.max(MIN_BYTES, Math.min(wanted, share)))
}

export function loadFrom(
  transfers: readonly Transfer[],
  latency: readonly number[],
  bytes: number,
  until?: number
): Load {
  const rates = ratesOver(transfers, until)
  const last = rates.at(-1)
  return {
    mbps: topSpeed(rates),
    live: median(rates.slice(-4).map((rate) => rate.mbps)),
    rates,
    latency: [...latency],
    bytes,
    ms: last?.at ?? 0,
  }
}

const ENOUGH_MS = 1000

// a link that spends the whole budget in under a second may well be faster than the figure
export const isLowerBound = (load: Load | null) =>
  load !== null && load.mbps !== null && load.ms < ENOUGH_MS

// too short a load never fills the buffers it is meant to show
export function loadedLatency(load: Load | null): number | null {
  if (!load || load.ms < ENOUGH_MS || load.latency.length < 3) return null
  return median(load.latency)
}

export type Grade = "A+" | "A" | "B" | "C" | "D" | "F"

// the scale the waveform bufferbloat test made common: ms added by a busy link
const GRADES: ReadonlyArray<[number, Grade]> = [
  [5, "A+"],
  [30, "A"],
  [60, "B"],
  [200, "C"],
  [400, "D"],
]

export function gradeFor(addedMs: number): Grade {
  return GRADES.find(([below]) => addedMs < below)?.[1] ?? "F"
}

export interface Summary {
  download: number | null
  upload: number | null
  downloadAtLeast: boolean
  uploadAtLeast: boolean
  idle: number | null
  jitter: number | null
  downloading: number | null
  uploading: number | null
  // the worse of the two directions
  loaded: number | null
  grade: Grade | null
  bytes: number
}

// a direction that broke off in its first second says nothing about the link
const cutShort = (run: SpeedRun, phase: Phase, load: Load | null) =>
  run.phase === phase && isLowerBound(load)

export function summarize(run: SpeedRun): Summary {
  const idle = median(run.idle)
  const downloading = loadedLatency(run.download)
  const uploading = loadedLatency(run.upload)
  const loaded =
    downloading === null && uploading === null ? null : Math.max(downloading ?? 0, uploading ?? 0)
  return {
    download: cutShort(run, "download", run.download) ? null : (run.download?.mbps ?? null),
    upload: cutShort(run, "upload", run.upload) ? null : (run.upload?.mbps ?? null),
    downloadAtLeast: isLowerBound(run.download),
    uploadAtLeast: isLowerBound(run.upload),
    idle,
    jitter: jitter(run.idle),
    downloading,
    uploading,
    loaded,
    grade: idle === null || loaded === null ? null : gradeFor(Math.max(0, loaded - idle)),
    bytes: (run.download?.bytes ?? 0) + (run.upload?.bytes ?? 0),
  }
}

export function formatMbps(mbps: number | null): string {
  if (mbps === null) return "-"
  if (mbps >= 1000) return `${(mbps / 1000).toFixed(2)} Gbps`
  if (mbps >= 99.95) return `${Math.round(mbps)} Mbps`
  return `${mbps.toFixed(mbps >= 9.995 ? 1 : 2)} Mbps`
}

export function formatData(bytes: number): string {
  if (bytes >= 1000 * MB) return `${(bytes / 1000 / MB).toFixed(1)} GB`
  return `${bytes >= 10 * MB ? Math.round(bytes / MB) : (bytes / MB).toFixed(1)} MB`
}

function roughTime(seconds: number): string {
  if (seconds < 1) return "under a second"
  if (seconds < 90) return `about ${Math.round(seconds)} s`
  const minutes = seconds / 60
  if (minutes < 90) return `about ${Math.round(minutes)} min`
  return `about ${Math.round(minutes / 60)} h`
}

export type UseLevel = "good" | "limited" | "poor"

export interface Use {
  id: "stream" | "call" | "upload" | "game"
  label: string
  // reads after "good for"
  noun: string
  level: UseLevel
  detail: string
}

const STREAM_4K = 25

function streaming(down: number): Use {
  const use = { id: "stream", label: "4K streaming", noun: "4K streaming" } as const
  if (down >= STREAM_4K) {
    const room = Math.floor(down / STREAM_4K)
    const detail =
      room === 1
        ? "Room for one stream."
        : `Room for ${room > 10 ? "more than 10" : room} streams at once.`
    return { ...use, level: "good", detail }
  }
  if (down >= 15) {
    return { ...use, level: "limited", detail: "One 4K stream, if nothing else uses the link." }
  }
  return {
    ...use,
    level: "poor",
    detail:
      down >= 5
        ? "4K needs about 15 Mbps down. HD needs about 5, which fits."
        : "4K needs about 15 Mbps down and HD about 5.",
  }
}

function calling(s: Summary, down: number, up: number): Use {
  const use = { id: "call", label: "Video calls", noun: "video calls" } as const
  const slower = Math.min(down, up)
  const side = up <= down ? "upload" : "download"
  const idle = s.idle ?? 0
  const delay = s.loaded ?? idle
  // the traffic is not to blame when it adds next to nothing
  const steady = s.grade === "A+" || s.grade === "A"
  const both = `${formatMs(idle)} idle and ${formatMs(delay)} on a busy link`
  if (slower < 1) {
    return {
      ...use,
      level: "poor",
      detail: `HD calls need about 4 Mbps each way; ${side} has ${formatMbps(slower)}.`,
    }
  }
  if (delay > 500) {
    return {
      ...use,
      level: "poor",
      detail:
        idle > 500
          ? `Replies take ${formatMs(idle)} even on an idle link, so people talk over each other.`
          : steady
            ? `Replies take ${both}, so people talk over each other.`
            : `Replies take ${formatMs(delay)} when the link is busy, so people talk over each other.`,
    }
  }
  if (slower < 4) {
    return {
      ...use,
      level: "limited",
      detail: `Standard quality. HD needs about 4 Mbps each way; ${side} has ${formatMbps(slower)}.`,
    }
  }
  if (delay > 200) {
    return {
      ...use,
      level: "limited",
      detail:
        idle > 200
          ? `Latency is ${formatMs(idle)} even on an idle link, so calls lag.`
          : steady
            ? `Latency is ${both}, so calls lag.`
            : `Latency reaches ${formatMs(delay)} when the link is busy, so calls lag during large transfers.`,
    }
  }
  if ((s.jitter ?? 0) > 30) {
    return {
      ...use,
      level: "limited",
      detail: `Jitter of ${formatMs(s.jitter)} can make sound break up.`,
    }
  }
  return { ...use, level: "good", detail: "Enough for HD group calls in both directions." }
}

function uploading(up: number): Use {
  const time = roughTime(8000 / up)
  return {
    id: "upload",
    label: "Large uploads",
    noun: "large uploads",
    level: up >= 20 ? "good" : up >= 5 ? "limited" : "poor",
    detail: `1 GB takes ${time}.`,
  }
}

function gaming(s: Summary, idle: number): Use {
  const levelAt = (busy: number): UseLevel =>
    idle <= 60 && busy <= 120 ? "good" : idle <= 120 && busy <= 250 ? "limited" : "poor"
  const busy = s.loaded ?? idle
  const level = levelAt(busy)
  // name the delay that decided it
  const detail =
    level === levelAt(idle)
      ? `${formatMs(idle)} to the nearest Cloudflare server. Your game's server may be further.`
      : `${formatMs(idle)} when idle, but ${formatMs(busy)} while the link is busy.`
  return { id: "game", label: "Online games", noun: "online games", level, detail }
}

export function usesFor(s: Summary): Use[] {
  const uses: Use[] = []
  if (s.download !== null) uses.push(streaming(s.download))
  if (s.download !== null && s.upload !== null) uses.push(calling(s, s.download, s.upload))
  if (s.upload !== null && s.upload > 0) uses.push(uploading(s.upload))
  if (s.idle !== null) uses.push(gaming(s, s.idle))
  return uses
}

function list(words: readonly string[]): string {
  if (words.length < 2) return words.join("")
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}

export function verdict(uses: readonly Use[]): string {
  const at = (level: UseLevel) => list(uses.filter((u) => u.level === level).map((u) => u.noun))
  const [good, limited, poor] = [at("good"), at("limited"), at("poor")]
  return [
    good && `Good for ${good}.`,
    limited && `Limited for ${limited}.`,
    poor && `Not enough for ${poor}.`,
  ]
    .filter(Boolean)
    .join(" ")
}

// only what a busy link adds. whether calls and games work is up to the list of uses
export function loadSentence(s: Summary): string | null {
  if (s.idle === null || s.loaded === null || s.grade === null) return null
  const change = `from ${formatMs(s.idle)} idle to ${formatMs(s.loaded)} when the link is busy`
  if (s.grade === "A+" || s.grade === "A") {
    return `Latency goes ${change}, so large transfers barely slow anything else.`
  }
  const size = s.grade === "B" ? "small" : s.grade === "C" ? "clear" : "long"
  return `Latency rises ${change}, a ${size} extra delay during large transfers.`
}

export const needsQueueFix = (grade: Grade | null) =>
  grade === "C" || grade === "D" || grade === "F"

interface Meta {
  clientIp?: unknown
  asn?: unknown
  asOrganization?: unknown
  colo?: unknown
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null)

function versionOf(ip: string | null): 4 | 6 | null {
  if (!ip) return null
  return ip.includes(":") ? 6 : 4
}

export function serverFromMeta(meta: unknown): Server | null {
  if (typeof meta !== "object" || meta === null) return null
  const { clientIp, asn, asOrganization, colo } = meta as Meta
  const place = typeof colo === "object" && colo !== null ? (colo as Record<string, unknown>) : null
  const code = text(place?.iata) ?? text(colo)
  if (!code) return null
  return {
    code,
    city: text(place?.city),
    asn: typeof asn === "number" ? asn : null,
    network: text(asOrganization),
    ipVersion: versionOf(text(clientIp)),
  }
}

export function serverFromTrace(trace: string): Server | null {
  const field = (name: string) => new RegExp(`^${name}=(.+)$`, "m").exec(trace)?.[1].trim() ?? null
  const code = field("colo")
  if (!code) return null
  return { code, city: null, asn: null, network: null, ipVersion: versionOf(field("ip")) }
}

// the city behind an airport code, from the list cloudflare publishes beside the test
export function cityOf(code: string, locations: unknown): string | null {
  if (!Array.isArray(locations)) return null
  const place = (locations as Array<Record<string, unknown> | null>).find((l) => l?.iata === code)
  return text(place?.city)
}

export const serverName = (server: Server) =>
  server.city ? `${server.city} (${server.code})` : server.code

export function describeSpeedError(error: unknown, run: SpeedRun | null): ErrorText {
  if (!(error instanceof NetError)) return describeNetError(error)
  const started = run !== null && run.idle.length > 0
  if (error.kind === "offline" && started) {
    return {
      title: `The connection dropped during the ${run.phase} test`,
      detail: "This device went offline. Anything below was measured before that.",
    }
  }
  if (error.kind === "rate-limited") {
    return {
      title: "Cloudflare is limiting this network",
      detail: `It caps how much test data one address may use and does not publish the amount. ${
        error.retryAfter
          ? `Try again in ${describeWait(error.retryAfter)}.`
          : "Wait a while before the next run, or use the quick test."
      }`,
    }
  }
  if (error.status === 403) {
    return {
      title: "Cloudflare refused this connection",
      detail:
        "It turns away some VPNs, proxies and shared addresses. Try without the VPN or from another network.",
    }
  }
  if (error.kind === "unreachable" && error.status === undefined) {
    return started
      ? {
          title: `The ${run.phase} test broke off`,
          detail:
            "Either the connection dropped or Cloudflare stopped accepting test traffic from this network; a browser cannot tell which. Wait a minute and try again.",
        }
      : {
          title: `Could not reach ${SPEED_HOST}`,
          detail:
            "A content blocker, firewall or DNS filter may be blocking it. Nothing was measured.",
        }
  }
  return describeNetError(error)
}

// what a finished run leaves behind on this device
export interface SpeedRecord {
  at: number
  plan: PlanId
  download: number
  upload: number
  idle: number | null
  loaded: number | null
  grade: Grade | null
  jitter: number | null
  server: string | null
  network: string | null
  bytes: number
}

export const HISTORY_MAX = 20

export function recordOf(run: SpeedRun): SpeedRecord | null {
  const s = summarize(run)
  if (run.phase !== "done" || s.download === null || s.upload === null) return null
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    at: run.at,
    plan: run.plan,
    download: round(s.download),
    upload: round(s.upload),
    idle: s.idle === null ? null : round(s.idle),
    loaded: s.loaded === null ? null : round(s.loaded),
    grade: s.grade,
    jitter: s.jitter === null ? null : round(s.jitter),
    server: run.server && serverName(run.server),
    network: run.server?.network ?? null,
    bytes: s.bytes,
  }
}

const GRADE_NAMES = new Set<unknown>([...GRADES.map(([, grade]) => grade), "F"])

// storage can hold anything, so an entry that is not a run is dropped
export function parseHistory(raw: string | null): SpeedRecord[] {
  let stored: unknown
  try {
    stored = JSON.parse(raw ?? "[]")
  } catch {
    return []
  }
  if (!Array.isArray(stored)) return []
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
  return stored
    .flatMap((entry: unknown): SpeedRecord[] => {
      if (typeof entry !== "object" || entry === null) return []
      const r = entry as Record<string, unknown>
      const [at, download, upload] = [number(r.at), number(r.download), number(r.upload)]
      if (at === null || download === null || upload === null) return []
      return [
        {
          at,
          plan: r.plan === "quick" ? "quick" : "full",
          download,
          upload,
          idle: number(r.idle),
          loaded: number(r.loaded),
          grade: GRADE_NAMES.has(r.grade) ? (r.grade as Grade) : null,
          jitter: number(r.jitter),
          server: text(r.server),
          network: text(r.network),
          bytes: number(r.bytes) ?? 0,
        },
      ]
    })
    .slice(0, HISTORY_MAX)
}

// newest first; only runs on the same provider are compared, a phone hotspot says nothing about home
export function trendSentence(records: readonly SpeedRecord[]): string | null {
  const [latest, ...older] = records
  if (!latest) return null
  const same = older.filter((r) => r.network === latest.network)
  const usual = median(same.map((r) => r.download))
  if (same.length < 2 || !usual) return null
  const change = Math.round((latest.download / usual - 1) * 100)
  const base = `the median of your ${same.length} earlier runs on this network`
  if (Math.abs(change) < 10) return `The last download is in line with ${base}.`
  return `The last download is ${Math.abs(change)}% ${change < 0 ? "below" : "above"} ${base}.`
}

const when = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
})

const speedText = (mbps: number | null, atLeast: boolean) =>
  mbps === null ? "not measured" : `${atLeast ? "at least " : ""}${formatMbps(mbps)}`

export function resultText(run: SpeedRun): string {
  const s = summarize(run)
  const latency = [
    s.idle !== null && `${formatMs(s.idle)} idle`,
    s.downloading !== null && `${formatMs(s.downloading)} while downloading`,
    s.uploading !== null && `${formatMs(s.uploading)} while uploading`,
  ].filter(Boolean)
  const { server } = run
  return [
    `Speed test, ${when.format(run.at)}`,
    `Download: ${speedText(s.download, s.downloadAtLeast)}`,
    `Upload: ${speedText(s.upload, s.uploadAtLeast)}`,
    latency.length > 0 && `Latency: ${latency.join(", ")}`,
    s.jitter !== null && `Jitter: ${formatMs(s.jitter)}`,
    s.grade && `Bufferbloat grade: ${s.grade}`,
    server && `Server: Cloudflare ${serverName(server)}`,
    server?.network && `Provider: ${server.network}${server.asn ? ` (AS${server.asn})` : ""}`,
    run.hidden && "The tab was in the background for part of this test, so it may read low.",
  ]
    .filter(Boolean)
    .join("\n")
}

export const SAMPLE_COLUMNS = ["Test", "Sample", "Value", "Unit"] as const
type SampleRow = [test: string, sample: string, value: string, unit: string]

export function sampleRows(run: SpeedRun): SampleRow[] {
  const speeds = (name: string, load: Load | null) =>
    (load?.rates ?? []).map((rate): SampleRow => [
      name,
      `${(rate.at / 1000).toFixed(2)} s`,
      rate.mbps.toFixed(2),
      "Mbps",
    ])
  const trips = (name: string, values: readonly number[] = []) =>
    values.map((ms, i): SampleRow => [name, String(i + 1), ms.toFixed(1), "ms"])
  return [
    ...speeds("Download", run.download),
    ...speeds("Upload", run.upload),
    ...trips("Latency, idle", run.idle),
    ...trips("Latency, downloading", run.download?.latency),
    ...trips("Latency, uploading", run.upload?.latency),
  ]
}
