import { parseNumber } from "./data-units"
import { parseDuration } from "./duration"

// periods are a stated number of seconds, never a vague "month": 30-day month, 365-day year

export type UptimePeriod = "day" | "week" | "month" | "quarter" | "year"

export interface PeriodMeta {
  id: UptimePeriod
  label: string
  // exact seconds in the period, from the day count the label states
  seconds: number
  days: number
}

export const UPTIME_PERIODS: PeriodMeta[] = [
  { id: "day", label: "Day", days: 1, seconds: 86400 },
  { id: "week", label: "Week", days: 7, seconds: 604800 },
  { id: "month", label: "Month", days: 30, seconds: 2592000 },
  { id: "quarter", label: "Quarter", days: 90, seconds: 7776000 },
  { id: "year", label: "Year", days: 365, seconds: 31536000 },
]

export interface SLALevel {
  // how many nines, as written on a slide
  nines: string
  percentage: number
  label: string
}

export const SLA_LEVELS: SLALevel[] = [
  { nines: "1", percentage: 90, label: "One Nine" },
  { nines: "2", percentage: 99, label: "Two Nines" },
  { nines: "2.5", percentage: 99.5, label: "Two and a Half Nines" },
  { nines: "3", percentage: 99.9, label: "Three Nines" },
  { nines: "3.5", percentage: 99.95, label: "Three and a Half Nines" },
  { nines: "4", percentage: 99.99, label: "Four Nines" },
  { nines: "5", percentage: 99.999, label: "Five Nines" },
  { nines: "6", percentage: 99.9999, label: "Six Nines" },
]

// (100 - p) / 100, not 1 - p/100: subtracting before dividing loses fewer bits
export function downtimeSeconds(availabilityPercent: number, periodSeconds: number): number {
  return (periodSeconds * (100 - availabilityPercent)) / 100
}

// the "nines" count a percentage actually earns: 99.9 -> 3
export function ninesOf(availabilityPercent: number): number {
  const unavailable = (100 - availabilityPercent) / 100
  if (unavailable <= 0) return Infinity
  if (unavailable >= 1) return 0
  return -Math.log10(unavailable)
}

// the highest tabulated level a percentage meets, or null when it meets none
export function slaLevelFor(availabilityPercent: number): SLALevel | null {
  let best: SLALevel | null = null
  for (const level of SLA_LEVELS) {
    if (availabilityPercent >= level.percentage) best = level
  }
  return best
}

// round to whole seconds before decomposing; the reverse printed "1h 60m" for 119.8 minutes
export function formatDowntime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "-"
  if (seconds <= 0) return "0s"
  if (seconds < 1) return `${seconds.toFixed(3)}s`
  // 59.996 is "60.00" at two decimals, so it belongs to the minutes branch
  if (seconds < 60 && Number(seconds.toFixed(2)) < 60) return `${Number(seconds.toFixed(2))}s`

  const total = Math.round(seconds)
  const d = Math.floor(total / 86400)
  const h = Math.floor((total % 86400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60

  const parts: string[] = []
  if (d > 0) parts.push(`${d}d`)
  if (h > 0 || parts.length > 0) parts.push(`${h}h`)
  if (m > 0 || parts.length > 0) parts.push(`${m}m`)
  parts.push(`${s}s`)
  // three units is enough resolution at every scale this tool produces
  return parts.slice(0, 3).join(" ")
}

// inverse direction: what availability a downtime budget buys over a period
export function availabilityFor(downtimeSecs: number, periodSeconds: number): number {
  if (periodSeconds <= 0) return 0
  return ((periodSeconds - downtimeSecs) / periodSeconds) * 100
}

export const periodOf = (id: UptimePeriod): PeriodMeta =>
  UPTIME_PERIODS.find((period) => period.id === id)!

// enough decimals to show the digits past the nines, cut rather than rounded up into a better sla
export function formatAvailability(percent: number): string {
  if (percent >= 100) return "100%"
  const nines = ninesOf(percent)
  const digits = Math.min(10, Math.max(2, Math.ceil(nines - 1e-9)))
  const factor = 10 ** digits
  const cut = Math.floor(percent * factor + 1e-6) / factor
  return `${Number(cut.toFixed(digits))}%`
}

export type ParsedAvailability =
  | { ok: true; percent: number; from: "percent" }
  | { ok: true; percent: number; from: "downtime"; downtime: number; period: UptimePeriod }
  | { ok: false; error: string }

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
const ADVERBS: Record<string, UptimePeriod> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
  annually: "year",
}

// "99.95%", "four nines", "3.5 nines", "43m a month", "8h 45m per year"
export function parseAvailability(text: string, fallback: UptimePeriod): ParsedAvailability {
  const input = text.trim().toLowerCase()
  const nines = /^(\w+|\d\.5)(\s+and\s+a\s+half)?[\s-]+nines?$/.exec(input)
  if (nines) {
    const count = NUMBER_WORDS.indexOf(nines[1]) + 1 || Number(nines[1])
    const half = Boolean(nines[2]) || count % 1 === 0.5
    const whole = Math.floor(count)
    if (whole >= 1 && whole <= 9) {
      // three and a half nines is written 99.95, not the 99.968 a logarithm gives
      const missing = half ? 5 * 10 ** (1 - whole) : 10 ** (2 - whole)
      return { ok: true, percent: Number((100 - missing).toFixed(10)), from: "percent" }
    }
  }

  const amount = parseNumber(
    input.replace(/\s*(?:%|percent)?\s*(?:uptime|availability|available|sla)?$/, "")
  )
  if (amount !== null) {
    return amount <= 100
      ? { ok: true, percent: amount, from: "percent" }
      : { ok: false, error: "Availability is between 0 and 100 percent, such as 99.95%." }
  }

  const per =
    /^(.*?)\s*(?:(?:\/|\bper\b|\ban?\b|\bevery\b|\beach\b)\s*(day|week|month|quarter|year)|(daily|weekly|monthly|quarterly|yearly|annually))$/.exec(
      input
    )
  const period = per ? ((per[2] as UptimePeriod) ?? ADVERBS[per[3]]) : fallback
  const downtime = parseDuration(
    (per ? per[1] : input).replace(/\s*(?:of\s+)?(?:downtime|down|outage)$/, "")
  )
  if (downtime === null) {
    return {
      ok: false,
      error:
        "Enter an availability between 0 and 100, such as 99.9%, or a downtime, such as 43m a month.",
    }
  }
  const { seconds } = periodOf(period)
  if (downtime > seconds) return { ok: false, error: `That is more downtime than a ${period} has.` }
  return {
    ok: true,
    percent: availabilityFor(downtime, seconds),
    from: "downtime",
    downtime,
    period,
  }
}

export interface Budget {
  allowed: number
  used: number
  left: number
  // share of the budget gone; infinite when none was allowed
  usedShare: number
  // availability for the period if nothing else goes wrong
  reached: number
  // how fast it goes compared with a budget that lasts exactly the period
  burnRate: number | null
  // day on which it runs out at this pace, when that is inside the period
  runsOutOnDay: number | null
}

export function errorBudget(
  percent: number,
  period: PeriodMeta,
  used: number,
  day: number | null
): Budget {
  const allowed = downtimeSeconds(percent, period.seconds)
  const usedShare = allowed > 0 ? used / allowed : used > 0 ? Infinity : 0
  const elapsed = day === null ? null : day / period.days
  const burnRate = elapsed ? usedShare / elapsed : null
  const runsOut = burnRate !== null && burnRate > 1 ? period.days / burnRate : null
  return {
    allowed,
    used,
    left: Math.max(0, allowed - used),
    usedShare,
    reached: availabilityFor(Math.min(used, period.seconds), period.seconds),
    burnRate,
    runsOutOnDay: runsOut !== null && usedShare < 1 ? Math.ceil(runsOut) : null,
  }
}

// "12m, 3m 20s": outages add up
export function parseOutages(text: string): number | null {
  let total = 0
  for (const part of text.split(/[,;\n]/)) {
    if (!part.trim()) continue
    const seconds = parseDuration(part, 60)
    if (seconds === null) return null
    total += seconds
  }
  return total
}

export interface Service {
  name: string
  // every copy or alternative, any one of which is enough
  copies: number[]
  percent: number
  // share of the whole chain's downtime
  share: number
}

export interface Chain {
  services: Service[]
  percent: number
  problems: { line: number; text: string }[]
}

const MAX_COPIES = 20

function parseCopies(text: string): { name: string; copies: number[] } | null {
  const match = /^(?:(.*?)[\s:=,]+)?(\d{1,3}(?:[.,]\d+)?)\s*%?(?:\s*[x×*]\s*(\d{1,2}))?$/i.exec(
    text.trim()
  )
  const percent = match && parseNumber(match[2])
  if (!match || percent === null || percent > 100) return null
  const count = Math.min(MAX_COPIES, Math.max(1, Number(match[3] ?? 1)))
  return { name: match[1]?.trim() ?? "", copies: Array<number>(count).fill(percent) }
}

const missing = (percent: number) => (100 - percent) / 100

const HOLDS_A_VALUE = /\b9\d\.\d|\d\s*%|^[\d.\s]+$/

// "Web 99.9, DB 99.95" is two services; "Web, 99.9" and "Web 99,9" are one
function splitServices(line: string): string[] {
  const parts: string[] = []
  let open = ""
  for (const piece of line
    .replace(/(?<![\w.,])(\d{1,3}),(\d+)(?![\d.,])/g, "$1.$2")
    .split(/[,;]/)) {
    open = open ? `${open},${piece}` : piece
    const read = parseCopies(open.split("|").at(-1)!)
    if (read && (read.copies[0] >= 90 || open.includes("%"))) {
      parts.push(open)
      open = ""
    }
  }
  return [...parts, open].map((part) => part.trim()).filter(Boolean)
}

// one service a line or comma; "x2" is two copies and "|" separates alternatives
export function serviceChain(text: string): Chain {
  const problems: Chain["problems"] = []
  const rows: { name: string; copies: number[]; down: number }[] = []
  const entries = text
    .split("\n")
    .flatMap((line, index) => splitServices(line).map((entry) => ({ entry, line: index + 1 })))
  for (const { entry, line } of entries) {
    const parts = entry.split("|").map(parseCopies)
    const good = parts.flatMap((part) => (part && !HOLDS_A_VALUE.test(part.name) ? [part] : []))
    if (good.length < parts.length) {
      problems.push({ line, text: entry })
      continue
    }
    const copies = good.flatMap((part) => part.copies)
    const name = good
      .map((part) => part.name)
      .filter(Boolean)
      .join(" or ")
    rows.push({
      name: name || `Service ${rows.length + 1}`,
      copies,
      // all copies have to be down at once
      down: copies.reduce((product, percent) => product * missing(percent), 1),
    })
  }
  const down = 1 - rows.reduce((product, row) => product * (1 - row.down), 1)
  const sum = rows.reduce((total, row) => total + row.down, 0)
  return {
    problems,
    percent: 100 - down * 100,
    services: rows.map((row) => ({
      name: row.name,
      copies: row.copies,
      percent: 100 - row.down * 100,
      share: sum > 0 ? row.down / sum : 0,
    })),
  }
}

// what the chain would reach with one more copy of its weakest service
export function withSpare(chain: Chain): { name: string; percent: number } | null {
  const weakest = chain.services.reduce<Service | null>(
    (worst, service) => (!worst || service.percent < worst.percent ? service : worst),
    null
  )
  if (!weakest || weakest.percent >= 100 || weakest.percent <= 0) return null
  const spare = Math.max(...weakest.copies)
  const better = 1 - missing(weakest.percent) * missing(spare)
  return {
    name: weakest.name,
    percent: Math.min(100, (chain.percent / (weakest.percent / 100)) * better),
  }
}
