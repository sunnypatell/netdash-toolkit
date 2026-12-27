import { runDesktop } from "@/lib/desktop"
import { placeName, probeLabel, probeNetwork, toLocations } from "@/lib/net/globalping/locations"
import { measure } from "@/lib/net/globalping/client"
import { failureText, formatMs, isFinished } from "@/lib/net/globalping/results"
import type { Measurement, MeasurementRequest } from "@/lib/net/globalping/types"
import { hiddenReason } from "@/lib/net/special-use"
import { parseHost, targetText } from "@/lib/net/target"
import type { TraceHop } from "@/types/desktop"

export type PingProtocol = "icmp" | "tcp"

export interface PingTarget {
  host: string
  port?: number
  // why no probe on the internet can reach it, or should even be told its name
  hidden: string | null
}

// nas, localhost:3000 or http://printer/: names without a dot only work on their own network
const SHORT_NAME =
  /^(?:https?:\/\/)?((?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::(\d{1,5}))?(?:\/.*)?$/i
// a link-local address means nothing without the interface after the percent sign
const SCOPED = /^(fe[89ab][0-9a-f]:[0-9a-f:]+)%[\w.-]+$/i

export function readPingTarget(input: string): PingTarget | null {
  const text = input.trim()
  const scoped = SCOPED.exec(text)
  if (scoped) return { host: text.toLowerCase(), hidden: hiddenReason(scoped[1].toLowerCase()) }
  const target = parseHost(text)
  if (target) {
    const host = targetText(target)
    return { host, port: target.port, hidden: hiddenReason(host) }
  }
  const [, name, port] = SHORT_NAME.exec(text) ?? []
  if (!name) return null
  const host = name.toLowerCase()
  return { host, port: port ? Number(port) : undefined, hidden: hiddenReason(host) }
}

export interface PingRow {
  id: string
  from: string
  network: string
  // absent for this device, which has no place on the map
  latitude?: number
  longitude?: number
  ip?: string
  // null when nothing came back
  avg: number | null
  min: number | null
  max: number | null
  // percent
  loss: number | null
  sent?: number
  pending?: boolean
  failure?: string
  raw?: string
}

type PingMeasurement = Extract<Measurement, { type: "ping" }>
type MtrMeasurement = Extract<Measurement, { type: "mtr" }>

export function pingRows(measurement: PingMeasurement): PingRow[] {
  return measurement.results.map(({ probe, result }, index) => {
    const row: PingRow = {
      id: `${probe.country}-${probe.asn}-${index}`,
      from: probeLabel(probe),
      network: probeNetwork(probe),
      latitude: probe.latitude,
      longitude: probe.longitude,
      avg: null,
      min: null,
      max: null,
      loss: null,
      raw: result.rawOutput,
    }
    if (result.status === "in-progress") return { ...row, pending: true }
    if (!isFinished(result)) return { ...row, failure: failureText(result) }
    const { avg, min, max, loss } = result.stats
    return { ...row, ip: result.resolvedAddress, avg, min, max, loss }
  })
}

export interface PingRequest {
  host: string
  places: readonly string[]
  protocol: PingProtocol
  port: number
}

export async function pingFromPlaces(
  { host, places, protocol, port }: PingRequest,
  signal: AbortSignal,
  onRows: (rows: PingRow[]) => void
): Promise<{ id: string; rows: PingRow[] }> {
  const request = {
    type: "ping",
    target: host,
    locations: toLocations(places),
    inProgressUpdates: true,
    measurementOptions: protocol === "tcp" ? { protocol: "TCP", port, packets: 4 } : { packets: 4 },
  } satisfies MeasurementRequest
  const done = await measure(request, {
    signal,
    onUpdate: (partial) => onRows(pingRows(partial as PingMeasurement)),
  })
  return { id: done.id, rows: pingRows(done) }
}

export async function pingFromHere(
  host: string,
  signal: AbortSignal,
  onRow: (row: PingRow) => void
): Promise<PingRow> {
  const times: number[] = []
  let sent = 0
  const row = (extra: Partial<PingRow> = {}): PingRow => ({
    id: "device",
    from: "This device",
    network: "ICMP from the desktop app",
    avg: times.length ? times.reduce((sum, ms) => sum + ms, 0) / times.length : null,
    min: times.length ? Math.min(...times) : null,
    max: times.length ? Math.max(...times) : null,
    loss: sent ? ((sent - times.length) / sent) * 100 : null,
    sent,
    ...extra,
  })
  const report = await runDesktop(
    "ping",
    { host, count: 4 },
    {
      signal,
      onEvent: (reply) => {
        sent++
        if (reply.ms !== null) times.push(reply.ms)
        onRow(row({ pending: true }))
      },
    }
  )
  times.splice(0, Infinity, ...report.replies.flatMap((reply) => reply.ms ?? []))
  sent = report.sent
  return row({ ip: report.ip })
}

export interface PingAsk {
  host: string
  protocol: PingProtocol
  // false when only this device was asked
  world: boolean
}

// how a ping ended, in words
export interface PingOutcome {
  // the part that carries the verdict
  strong: string
  rest: string
  // the figure the sentence ends on
  ms: number | null
  // what to make of it
  after: string
  // a port scan would settle it
  scan?: boolean
}

export function pingOutcome(
  { host, protocol, world }: PingAsk,
  rows: readonly PingRow[],
  complete: boolean
): PingOutcome {
  // replies that came before a stop still count
  const done = rows
    .filter((row) => !row.pending || (!complete && row.avg !== null))
    .map((row) => ({ ...row, pending: false }))
  if (done.length === 0) {
    return { strong: "Stopped", rest: " before a reply came.", ms: null, after: "" }
  }
  // a probe that could not run the test says nothing about the host
  const ran = done.filter((row) => !row.failure)
  const failed = done.length - ran.length
  if (ran.length === 0) {
    const reasons = [...new Set(done.map((row) => row.failure))]
    const after =
      reasons.length === 1 ? `${reasons[0]?.replace(/\.$/, "")}.` : "The table has the reasons."
    return { strong: "No result", rest: ` for ${host}.`, ms: null, after }
  }
  const spare = failed > 0 ? `${failed} more could not run the test.` : ""
  const { answered, median } = summarizePing(ran)
  if (answered === 0) {
    const [maybe, scan] = !world
      ? ["it may ignore ping. A port scan can tell the two apart.", true]
      : [
          protocol === "tcp"
            ? "a firewall may be dropping the connection."
            : "it may ignore ping: try TCP instead.",
          false,
        ]
    return {
      strong: "No reply",
      rest: ` from ${host}${complete ? "" : " before the test was stopped"}.`,
      ms: null,
      after: [`It may be down, or ${maybe}`, spare].filter(Boolean).join(" "),
      scan,
    }
  }
  const total = ran.length
  const alone = ran[0].latitude === undefined ? "this device" : "the one place"
  const from =
    total === 1
      ? alone
      : answered === total
        ? `all ${total} places`
        : `${answered} of ${total} places`
  return {
    strong: host,
    rest: complete
      ? ` answers from ${from}${total === 1 ? " in " : ", median "}`
      : ` answered from ${from} before the stop, ${total === 1 ? "in" : "median"} `,
    ms: median,
    after: spare,
  }
}

export const pingText = ({ strong, rest, ms, after }: PingOutcome): string =>
  `${strong}${rest}${ms === null ? "" : `${formatMs(ms)}.`} ${after}`.trim()

const middle = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2
}

export interface PingSummary {
  answered: number
  total: number
  median: number | null
  fastest: PingRow | null
  slowest: PingRow | null
  // every probe hit a nearby copy, so the numbers say nothing about where the server is
  anycast: boolean
}

type Answered = PingRow & { avg: number }

const radians = (degrees: number) => (degrees * Math.PI) / 180

// great circle, in km
function distance(a: PingRow, b: PingRow): number {
  const [from, to] = [radians(a.latitude ?? 0), radians(b.latitude ?? 0)]
  const across = radians((b.longitude ?? 0) - (a.longitude ?? 0))
  const chord =
    Math.sin((to - from) / 2) ** 2 + Math.cos(from) * Math.cos(to) * Math.sin(across / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(chord))
}

// light in fibre covers about 100 km for each millisecond of a round trip
const tooFarForOne = (a: Answered, b: Answered) =>
  a.ip !== undefined && a.ip === b.ip && distance(a, b) > (a.avg + b.avg) * 100

export function summarizePing(rows: readonly PingRow[]): PingSummary {
  const done = rows.filter((row) => !row.pending)
  const alive = done.filter((row): row is Answered => row.avg !== null)
  const ordered = [...alive].sort((a, b) => a.avg - b.avg)
  const remote = alive.filter((row) => row.latitude !== undefined)
  return {
    answered: alive.length,
    total: done.length,
    median: alive.length ? middle(alive.map((row) => row.avg)) : null,
    fastest: ordered[0] ?? null,
    slowest: ordered.at(-1) ?? null,
    anycast:
      remote.length >= 4 &&
      remote.every((row) => row.avg < 30) &&
      remote.some((row, at) => remote.slice(at + 1).some((other) => tooFarForOne(row, other))),
  }
}

export interface PathHop {
  hop: number
  ip: string | null
  name?: string
  asn?: number
  avg: number | null
  best: number | null
  worst: number | null
  loss: number
  sent: number
}

export interface PathReport {
  id?: string
  from: string
  ip: string | null
  reached: boolean
  hops: PathHop[]
  raw?: string
}

export function mtrPath(measurement: MtrMeasurement): PathReport | null {
  const entry = measurement.results[0]
  if (!entry) return null
  const { probe, result } = entry
  const from = `${probeLabel(probe)}, ${probeNetwork(probe)}`
  if (!isFinished(result)) {
    return { id: measurement.id, from, ip: null, reached: false, hops: [], raw: result.rawOutput }
  }
  const hops = result.hops.map((hop, index) => ({
    hop: index + 1,
    ip: hop.resolvedAddress,
    ...(hop.resolvedHostname && hop.resolvedHostname !== hop.resolvedAddress
      ? { name: hop.resolvedHostname }
      : {}),
    ...(hop.asn[0] ? { asn: hop.asn[0] } : {}),
    avg: hop.stats.rcv > 0 ? hop.stats.avg : null,
    best: hop.stats.rcv > 0 ? hop.stats.min : null,
    worst: hop.stats.rcv > 0 ? hop.stats.max : null,
    loss: hop.stats.loss,
    sent: hop.stats.total,
  }))
  return {
    id: measurement.id,
    from,
    ip: result.resolvedAddress,
    reached: hops.some((hop) => hop.ip !== null && hop.ip === result.resolvedAddress),
    hops,
    raw: result.rawOutput,
  }
}

function deviceHop(hop: TraceHop): PathHop {
  return {
    hop: hop.hop,
    ip: hop.ip,
    name: hop.name,
    asn: hop.asn,
    avg: hop.avg,
    best: hop.best,
    worst: hop.worst,
    loss: hop.sent ? ((hop.sent - hop.received) / hop.sent) * 100 : 0,
    sent: hop.sent,
  }
}

export async function traceFromPlace(
  host: string,
  country: string,
  protocol: PingProtocol,
  signal: AbortSignal
): Promise<PathReport> {
  const done = await measure(
    {
      type: "mtr",
      target: host,
      locations: toLocations([country]),
      measurementOptions:
        protocol === "tcp" ? { protocol: "TCP", port: 443, packets: 5 } : { packets: 5 },
    },
    { signal }
  )
  const report = mtrPath(done)
  if (!report) throw new Error(`No probe in ${placeName(country)} is free right now.`)
  if (report.hops.length === 0) {
    throw new Error(failureText({ status: "failed", rawOutput: report.raw }))
  }
  return report
}

export async function traceFromHere(
  host: string,
  signal: AbortSignal,
  onReport: (report: PathReport) => void
): Promise<PathReport> {
  const hops = new Map<number, PathHop>()
  const report = (extra: Partial<PathReport> = {}): PathReport => ({
    from: "this device",
    ip: null,
    reached: false,
    hops: [...hops.values()].sort((a, b) => a.hop - b.hop),
    ...extra,
  })
  const done = await runDesktop(
    "trace",
    { host },
    {
      signal,
      onEvent: (hop) => {
        hops.set(hop.hop, deviceHop(hop))
        onReport(report())
      },
    }
  )
  return report({ ip: done.ip, reached: done.reached, hops: done.hops.map(deviceHop) })
}

export function traceText({ hops, reached }: PathReport, host: string, complete: boolean): string {
  const last = hops.findLast((hop) => hop.ip !== null)
  if (!complete) {
    return last ? `Stopped at hop ${last.hop}` : "Stopped before a router replied"
  }
  if (reached) return `Reached ${host} in ${hops.length} ${hops.length === 1 ? "hop" : "hops"}`
  return last ? `Replies stop after hop ${last.hop}, short of ${host}` : "No router replied"
}

// a middle hop that drops packets while later ones do not is only rate limiting its replies
export function lossMatters(hops: readonly PathHop[], index: number): boolean {
  const { loss } = hops[index]
  if (loss === 0) return false
  return hops.slice(index + 1).every((later) => later.ip === null || later.loss > 0)
}
