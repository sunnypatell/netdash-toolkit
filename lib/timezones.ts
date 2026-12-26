// iana timezone helpers built on Intl only - no date library, zero bundle cost.

const FALLBACK_ZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Toronto",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Moscow",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
]

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

export function listTimeZones(): string[] {
  let zones: string[] = []
  try {
    if (typeof Intl.supportedValuesOf === "function") {
      zones = Intl.supportedValuesOf("timeZone")
    }
  } catch {
    zones = []
  }
  if (zones.length === 0) zones = FALLBACK_ZONES
  const local = localTimeZone()
  const seen = new Set<string>()
  const ordered: string[] = []
  // pinning UTC and the ambient zone to the top keeps the common picks reachable
  for (const zone of ["UTC", local, ...zones]) {
    if (zone && !seen.has(zone)) {
      seen.add(zone)
      ordered.push(zone)
    }
  }
  return ordered
}

// a zone from a shared link can be anything, and Intl throws on one it does not know
export function isTimeZone(zone: string): boolean {
  if (!zone) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export interface ZoneParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const clocks = new Map<string, Intl.DateTimeFormat>()

// building a formatter costs far more than using one, and a dst scan asks hundreds of times
function clockFor(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone)
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
    clocks.set(timeZone, clock)
  }
  return clock
}

/** the wall clock in `timeZone` at an instant */
export function zonedParts(utcMs: number, timeZone: string): ZoneParts {
  const bag: Record<string, string> = {}
  for (const part of clockFor(timeZone).formatToParts(new Date(utcMs))) bag[part.type] = part.value
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour) % 24,
    minute: Number(bag.minute),
    second: Number(bag.second),
  }
}

// Date.UTC reads the years 0 to 99 as 1900 to 1999
function utcOf(year: number, month: number, day: number, h: number, m: number, s: number): number {
  if (year >= 100) return Date.UTC(year, month - 1, day, h, m, s)
  return new Date(Date.UTC(2000, month - 1, day, h, m, s)).setUTCFullYear(year, month - 1, day)
}

/** offset of `timeZone` at the given instant, in ms east of UTC */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = zonedParts(utcMs, timeZone)
  const asUtc = utcOf(p.year, p.month, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

const DAY_MS = 86_400_000

/** wall-clock fields in `timeZone` -> epoch ms, with temporal's "compatible" disambiguation */
export function zonedTimeToEpochMs(
  fields: {
    year: number
    month: number
    day: number
    hour?: number
    minute?: number
    second?: number
  },
  timeZone: string
): number {
  const guess = utcOf(
    fields.year,
    fields.month,
    fields.day,
    fields.hour ?? 0,
    fields.minute ?? 0,
    fields.second ?? 0
  )
  // probing at the utc guess alone sat on opposite sides of the transition east and west of utc
  const before = zoneOffsetMs(guess - DAY_MS, timeZone)
  const offsets = new Set([
    before,
    zoneOffsetMs(guess, timeZone),
    zoneOffsetMs(guess + DAY_MS, timeZone),
  ])
  const candidates = [...offsets]
    .map((offset) => guess - offset)
    .filter((instant) => zoneOffsetMs(instant, timeZone) === guess - instant)
  // an overlap has two valid instants, take the earlier (java.time ZonedDateTime.of does too)
  if (candidates.length > 0) return Math.min(...candidates)
  // a gap has none: the pre-transition offset pushes the wall clock forward by the gap length
  return guess - before
}

export interface ZoneChange {
  // the first instant with the new offset
  at: number
  beforeMs: number
  afterMs: number
}

/** every clock change in a zone between two instants, at most `limit` of them */
export function zoneChanges(fromMs: number, toMs: number, timeZone: string, limit = 4) {
  const found: ZoneChange[] = []
  const end = Math.ceil(toMs / 1000) * 1000
  let left = Math.floor(fromMs / 1000) * 1000
  let leftOffset = zoneOffsetMs(left, timeZone)
  while (left < end && found.length < limit) {
    const right = Math.min(left + DAY_MS, end)
    const rightOffset = zoneOffsetMs(right, timeZone)
    if (rightOffset !== leftOffset) {
      let low = left
      let high = right
      while (high - low > 1000) {
        const middle = Math.floor((low + high) / 2000) * 1000
        if (zoneOffsetMs(middle, timeZone) === leftOffset) low = middle
        else high = middle
      }
      found.push({ at: high, beforeMs: leftOffset, afterMs: rightOffset })
    }
    left = right
    leftOffset = rightOffset
  }
  return found
}

export function formatOffset(offsetMs: number): string {
  const sign = offsetMs < 0 ? "-" : "+"
  const total = Math.abs(Math.round(offsetMs / 60000))
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return `UTC${sign}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS =
  "January February March April May June July August September October November December".split(" ")

export const pad = (value: number, width = 2) => String(value).padStart(width, "0")

/** "Tuesday 14 November 2023, 22:13:20", spelled the same in every browser */
export function sayInZone(utcMs: number, timeZone: string, seconds = true): string {
  const p = zonedParts(utcMs, timeZone)
  const weekday = WEEKDAYS[new Date(utcOf(p.year, p.month, p.day, 0, 0, 0)).getUTCDay()]
  const time = `${pad(p.hour)}:${pad(p.minute)}${seconds ? `:${pad(p.second)}` : ""}`
  return `${weekday} ${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${time}`
}
