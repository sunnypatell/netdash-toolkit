import { parseQuantity } from "./data-units"
import { parseDuration } from "./duration"

// ethernet around every packet: 14 header + 4 checksum + 8 preamble + 12 gap
export const ETHERNET_WIRE_BYTES = 38

export interface OverheadPreset {
  id: string
  label: string
  percent: number
  why: string
}

const lostTo = (payload: number, packet = 1500) =>
  Number(((1 - payload / (packet + ETHERNET_WIRE_BYTES)) * 100).toFixed(1))

export const OVERHEADS: readonly OverheadPreset[] = [
  {
    id: "ethernet",
    label: "TCP over Ethernet",
    percent: lostTo(1460),
    why: "Of every 1,538 bytes on the wire, 1,460 are your data. The rest is 40 of IP and TCP headers and 38 of Ethernet framing.",
  },
  {
    id: "timestamps",
    label: "TCP with timestamps (Linux, macOS)",
    percent: lostTo(1448),
    why: "The TCP timestamp option takes 12 more bytes from each packet, so 1,448 of 1,538 bytes are your data.",
  },
  {
    id: "jumbo",
    label: "Jumbo frames, 9000 MTU",
    percent: lostTo(8960, 9000),
    why: "The same headers spread over a larger packet: 8,960 of 9,038 bytes are your data.",
  },
  {
    id: "wireguard",
    label: "WireGuard tunnel",
    percent: lostTo(1380),
    why: "A 1,420-byte packet inside the tunnel carries 1,380 bytes of data, and the outer packet fills 1,538 bytes on the wire.",
  },
  {
    id: "wifi",
    label: "Wi-Fi (estimate)",
    percent: 40,
    why: "Wi-Fi sends headers slowly, waits its turn and acknowledges everything, so expect roughly 60% of the link rate at best.",
  },
  {
    id: "none",
    label: "None",
    percent: 0,
    why: "The line rate itself. Real transfers never reach it.",
  },
]

export const DEFAULT_OVERHEAD = OVERHEADS[0].percent
export const MAX_OVERHEAD = 60

export const explainOverhead = (percent: number): string =>
  OVERHEADS.find((preset) => preset.percent === percent)?.why ??
  `${Number((100 - percent).toFixed(1))}% of the line rate is left for your data.`

export interface TransferInput {
  bytes: number | null
  // line rate, before overhead
  bitsPerSecond: number | null
  seconds: number | null
  overheadPercent: number
}

export interface Transfer {
  solved: "time" | "size" | "speed" | "check"
  bytes: number
  bitsPerSecond: number
  usableBitsPerSecond: number
  seconds: number
  // only for a check, where all three were given
  allowedSeconds: number | null
  neededBitsPerSecond: number | null
}

// any two of size, speed and time give the third; all three ask whether it fits
export function solveTransfer(input: TransferInput): Transfer | null {
  const { bytes, bitsPerSecond, seconds, overheadPercent } = input
  const known = [bytes, bitsPerSecond, seconds].filter((value) => value !== null)
  if (known.length < 2 || known.some((value) => !Number.isFinite(value) || value <= 0)) return null
  if (!(overheadPercent >= 0 && overheadPercent < 100)) return null
  const share = 1 - overheadPercent / 100

  const result = (solved: Transfer["solved"], size: number, rate: number, time: number) => ({
    solved,
    bytes: size,
    bitsPerSecond: rate,
    usableBitsPerSecond: rate * share,
    seconds: time,
    allowedSeconds: null,
    neededBitsPerSecond: null,
  })

  if (bytes === null) {
    return result("size", (bitsPerSecond! * share * seconds!) / 8, bitsPerSecond!, seconds!)
  }
  if (bitsPerSecond === null)
    return result("speed", bytes, (bytes * 8) / seconds! / share, seconds!)
  const time = (bytes * 8) / (bitsPerSecond * share)
  if (seconds === null) return result("time", bytes, bitsPerSecond, time)
  return {
    ...result("check", bytes, bitsPerSecond, time),
    allowedSeconds: seconds,
    neededBitsPerSecond: (bytes * 8) / seconds / share,
  }
}

export interface ReadField<T> {
  value: T | null
  error: string | null
  note: string | null
}

const blank = { value: null, error: null, note: null }

export function readSize(text: string): ReadField<number> {
  if (!text.trim()) return blank
  const parsed = parseQuantity(text, { expect: "size", bareUnit: "GB" })
  if (!parsed.ok) return { ...blank, error: parsed.error }
  if (parsed.value.rate) return { ...blank, error: "That is a speed. Give a size, such as 2.5 TB." }
  if (parsed.value.bits === 0) return { ...blank, error: "Enter a size above zero." }
  return { value: parsed.value.bits / 8, error: null, note: parsed.value.note }
}

export function readSpeed(text: string): ReadField<number> {
  if (!text.trim()) return blank
  const parsed = parseQuantity(text, { expect: "rate", bareUnit: "Mbit" })
  if (!parsed.ok) return { ...blank, error: parsed.error }
  if (parsed.value.bits === 0) return { ...blank, error: "Enter a speed above zero." }
  return { value: parsed.value.bits, error: null, note: parsed.value.note }
}

export function readTime(text: string): ReadField<number> {
  if (!text.trim()) return blank
  const seconds = parseDuration(text, 3600)
  if (seconds === null)
    return { ...blank, error: "Enter a time, such as 8 hours, 90 min or 1:30:00." }
  if (seconds === 0) return { ...blank, error: "Enter a time above zero." }
  const bare = /^[\d.,\s]+$/.test(text)
  return { value: seconds, error: null, note: bare ? "No unit given, so read as hours." : null }
}

export function formatTransferDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return "n/a"
  // 999.9 ms is "1.00e+3" at three figures and 59.999 s is "60.00", so both fall through
  const ms = (totalSeconds * 1000).toPrecision(3)
  if (totalSeconds < 1 && Number(ms) < 1000) return `${ms} ms`
  if (totalSeconds < 60 && Number(totalSeconds.toFixed(2)) < 60)
    return `${+totalSeconds.toFixed(2)}s`

  // the floors below never carry; only a sub-minute value that rounded to 60.00 needs lifting
  const total = Math.max(totalSeconds, 60)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = Math.floor(total % 60)

  const parts: string[] = []
  if (days > 0) parts.push(`${days}d`)
  if (hours > 0 || days > 0) parts.push(`${hours}h`)
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return parts.join(" ")
}

export interface CommonLink {
  name: string
  bitsPerSecond: number
  // the share of a radio link rate that is left for traffic; an estimate
  radioShare?: number
}

const WIFI_SHARE = 0.6

// ieee 802.3 line rates, and the peak rate two streams reach on wi-fi
export const COMMON_LINKS: readonly CommonLink[] = [
  { name: "ADSL2+", bitsPerSecond: 24e6 },
  { name: "100 Mbps line or Fast Ethernet", bitsPerSecond: 100e6 },
  { name: "Wi-Fi 5, 80 MHz", bitsPerSecond: 867e6, radioShare: WIFI_SHARE },
  { name: "Gigabit Ethernet", bitsPerSecond: 1e9 },
  { name: "Wi-Fi 6, 80 MHz", bitsPerSecond: 1201e6, radioShare: WIFI_SHARE },
  { name: "Wi-Fi 6E, 160 MHz", bitsPerSecond: 2402e6, radioShare: WIFI_SHARE },
  { name: "2.5 Gigabit Ethernet", bitsPerSecond: 2.5e9 },
  { name: "Wi-Fi 7, 320 MHz", bitsPerSecond: 5765e6, radioShare: WIFI_SHARE },
  { name: "10 Gigabit Ethernet", bitsPerSecond: 10e9 },
  { name: "25 Gigabit Ethernet", bitsPerSecond: 25e9 },
  { name: "100 Gigabit Ethernet", bitsPerSecond: 100e9 },
]

// what a link carries once radio and packet overhead are paid
export const usableRate = (link: CommonLink, overheadPercent: number): number =>
  link.bitsPerSecond * (link.radioShare ?? 1 - overheadPercent / 100)

export interface Activity {
  id: string
  label: string
  down: number
  up: number
  source: string
}

export const ACTIVITIES: readonly Activity[] = [
  {
    id: "video",
    label: "Video meeting, 720p",
    down: 1.8e6,
    up: 2.6e6,
    source: "Zoom, group video at 720p",
  },
  {
    id: "video-hd",
    label: "Video meeting, 1080p",
    down: 4e6,
    up: 2.5e6,
    source: "Microsoft Teams, recommended for meetings",
  },
  {
    id: "voip",
    label: "Phone call",
    down: 87.2e3,
    up: 87.2e3,
    source: "G.711 at 20 ms, with RTP, UDP, IP and Ethernet headers",
  },
  { id: "hd", label: "Streaming, 1080p", down: 5e6, up: 0, source: "Netflix, Full HD" },
  { id: "4k", label: "Streaming, 4K", down: 15e6, up: 0, source: "Netflix, Ultra HD" },
  {
    id: "web",
    label: "Web, mail and chat",
    down: 1.5e6,
    up: 0.3e6,
    source: "Estimate, averaged over a busy minute",
  },
  {
    id: "camera",
    label: "Security camera to the cloud, 1080p",
    down: 0,
    up: 4e6,
    source: "Estimate for H.264 at 1080p; check the camera's own setting",
  },
]

export type Counts = Readonly<Record<string, number>>

export const MAX_COUNT = 100_000

// "video:12,voip:4" keeps the plan short enough for a link
export function parseCounts(text: string): Counts {
  const counts: Record<string, number> = {}
  for (const part of text.split(",")) {
    const [id, count] = part.split(":")
    if (!ACTIVITIES.some((activity) => activity.id === id) || !/^\d{1,6}$/.test(count ?? ""))
      continue
    counts[id] = Math.min(Number(count), MAX_COUNT)
  }
  return counts
}

export const countsText = (counts: Counts): string =>
  ACTIVITIES.filter(({ id }) => counts[id] > 0)
    .map(({ id }) => `${id}:${counts[id]}`)
    .join(",")

export interface Need {
  down: number
  up: number
  // the line to buy, with headroom on top
  lineDown: number
  lineUp: number
}

export function neededBandwidth(counts: Counts, sparePercent: number, extraDown = 0): Need {
  const total = (key: "down" | "up") =>
    ACTIVITIES.reduce((sum, activity) => sum + activity[key] * (counts[activity.id] ?? 0), 0)
  const down = total("down") + extraDown
  const up = total("up")
  const room = 1 - sparePercent / 100
  return { down, up, lineDown: down / room, lineUp: up / room }
}
