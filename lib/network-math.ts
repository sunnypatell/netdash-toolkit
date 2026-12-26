import { ETHERNET_WIRE_BYTES } from "./bandwidth"
import { parseNumber } from "./data-units"
import { parseDuration } from "./duration"

// exact defined value of c, in km/s
export const SPEED_OF_LIGHT_KM_S = 299792.458
export const KM_PER_MILE = 1.609344

export type Medium = "fiber" | "copper" | "wireless"

// single-mode fibre has a refractive index near 1.47, so light moves at about 0.67 c in it
export const VELOCITY_FACTORS: Readonly<Record<Medium, number>> = {
  fiber: 0.67,
  copper: 0.65,
  wireless: 0.9997,
}

// there and back, on a straight line, with no equipment in the way
export const roundTripFloor = (km: number, medium: Medium): number =>
  (2 * km * 1000) / (SPEED_OF_LIGHT_KM_S * VELOCITY_FACTORS[medium])

export interface Route {
  name: string
  km: number
  medium: Medium
}

// great-circle distances; the satellite path goes up and down once each way
export const ROUTES: readonly Route[] = [
  { name: "Across a city", km: 50, medium: "fiber" },
  { name: "London to Frankfurt", km: 640, medium: "fiber" },
  { name: "New York to Los Angeles", km: 3970, medium: "fiber" },
  { name: "London to New York", km: 5570, medium: "fiber" },
  { name: "London to Singapore", km: 10850, medium: "fiber" },
  { name: "London to Sydney", km: 17000, medium: "fiber" },
  { name: "Geostationary satellite", km: 71572, medium: "wireless" },
]

export type ParsedPath =
  { ok: true; rttMs: number; km: number | null } | { ok: false; error: string }

// "70 ms", or a distance such as "5570 km"
export function parsePath(text: string, medium: Medium): ParsedPath {
  const trimmed = text.trim()
  const distance = /^([\d.,_\s]*\d)\s*(km|kilomet(?:er|re)s?|mi|miles?|m|met(?:er|re)s?)$/i.exec(
    trimmed
  )
  if (distance) {
    const amount = parseNumber(distance[1])
    const unit = distance[2].toLowerCase()
    const km = unit.startsWith("mi") ? KM_PER_MILE : unit.startsWith("k") ? 1 : 0.001
    if (amount === null || amount <= 0) return { ok: false, error: "Enter a distance above zero." }
    return { ok: true, rttMs: roundTripFloor(amount * km, medium), km: amount * km }
  }
  const seconds = parseDuration(trimmed, 0.001)
  if (seconds === null) {
    return { ok: false, error: "Enter a round-trip time or a distance, such as 70 ms or 5570 km." }
  }
  if (seconds <= 0) return { ok: false, error: "Enter a round-trip time above zero." }
  return { ok: true, rttMs: seconds * 1000, km: null }
}

// "0.01%", "1 in 10,000" or "1e-6"; a bare number is a percentage. the result is a fraction
export function parseLoss(text: string): number | null {
  const trimmed = text.trim()
  if (!trimmed) return 0
  const odds = /^([\d.,]+)\s*(?:in|\/|out of)\s*([\d.,\s]+)$/i.exec(trimmed)
  if (odds) {
    const [part, whole] = [parseNumber(odds[1]), parseNumber(odds[2])]
    const share = part !== null && whole ? part / whole : null
    return share !== null && share < 1 ? share : null
  }
  if (/^\d(?:\.\d+)?e-\d+$/i.test(trimmed)) return Number(trimmed)
  const percent = parseNumber(trimmed.replace(/\s*%$/, ""))
  return percent !== null && percent < 100 ? percent / 100 : null
}

// rfc 7323 caps the window scale shift at 14
export const MAX_WINDOW_BYTES = 65535 * 2 ** 14

export const bandwidthDelayBytes = (bitsPerSecond: number, rttMs: number): number =>
  (bitsPerSecond * rttMs) / 8000

export interface TcpPath {
  bitsPerSecond: number
  rttMs: number
  windowBytes: number
  // fraction of packets lost
  loss: number
  connections: number
  mtu: number
}

// what keeps a transfer from going faster
export type Limit = "link" | "window" | "loss"

export interface TcpLimits {
  // data the line carries once headers are paid
  link: number
  window: number
  // reno after mathis et al. 1997, and cubic after rfc 9438; null without loss
  mathis: number | null
  cubic: number | null
  loss: number | null
  limitedBy: Limit
  bitsPerSecond: number
  bdpBytes: number
}

const HEADERS = 40

export function tcpLimits(path: TcpPath): TcpLimits | null {
  const { bitsPerSecond, rttMs, windowBytes, loss, connections, mtu } = path
  const positive = [bitsPerSecond, rttMs, windowBytes, connections, mtu - HEADERS]
  if (!positive.every((value) => Number.isFinite(value) && value > 0)) return null
  if (!(loss >= 0 && loss < 1)) return null

  const rtt = rttMs / 1000
  const segmentBits = (mtu - HEADERS) * 8
  const link = bitsPerSecond * ((mtu - HEADERS) / (mtu + ETHERNET_WIRE_BYTES))
  const window = (connections * windowBytes * 8) / rtt
  const mathis = loss > 0 ? (connections * segmentBits * Math.sqrt(1.5 / loss)) / rtt : null
  // rfc 9438 s5.1 with its own constants, C 0.4 and beta 0.7
  const cubic = loss > 0 ? (connections * segmentBits * 1.054 * (rtt / loss) ** 0.75) / rtt : null
  // cubic never does worse than reno: rfc 9438 s4.3
  const lossLimit = mathis === null || cubic === null ? null : Math.max(mathis, cubic)

  const limits: [Limit, number][] = [
    ["link", link],
    ["window", window],
    ["loss", lossLimit ?? Infinity],
  ]
  const [limitedBy, slowest] = limits.reduce((least, next) => (next[1] < least[1] ? next : least))
  return {
    link,
    window,
    mathis,
    cubic,
    loss: lossLimit,
    limitedBy,
    bitsPerSecond: slowest,
    bdpBytes: bandwidthDelayBytes(bitsPerSecond, rttMs),
  }
}

// the loss rate below which the line, not loss, becomes the limit
export function tolerableLoss(path: TcpPath, link: number): number {
  const rtt = path.rttMs / 1000
  const share = (path.connections * (path.mtu - HEADERS) * 8) / (rtt * link)
  return Math.min(1, Math.max(1.5 * share ** 2, rtt * (1.054 * share) ** (4 / 3)))
}

export interface Measured {
  // bytes that must have been in flight, per connection, to reach the measured speed
  inFlightBytes: number
  fit: "matches" | "slower" | "faster"
}

// the model is good to about a third, so anything closer counts as explained
export function compareMeasured(
  measured: number,
  limits: TcpLimits,
  path: Pick<TcpPath, "rttMs" | "connections">
): Measured {
  const ratio = measured / limits.bitsPerSecond
  return {
    inFlightBytes: bandwidthDelayBytes(measured, path.rttMs) / path.connections,
    fit: ratio > 1.3 ? "faster" : ratio < 0.7 ? "slower" : "matches",
  }
}
