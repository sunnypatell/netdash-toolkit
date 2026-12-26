import { parseNumber } from "./data-units"

const MONTH = 30 * 86400
const YEAR = 365 * 86400

const UNITS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:us|µs|μs|usecs?|microseconds?)$/, 1e-6],
  [/^(?:ms|msecs?|millis|milliseconds?)$/, 1e-3],
  [/^(?:s|secs?|seconds?)$/, 1],
  [/^(?:m|mins?|minutes?)$/, 60],
  [/^(?:h|hrs?|hours?)$/, 3600],
  [/^(?:d|days?)$/, 86400],
  [/^(?:w|wks?|weeks?)$/, 7 * 86400],
  [/^(?:mo|months?)$/, MONTH],
  [/^(?:y|yrs?|years?)$/, YEAR],
]

const PART = /^([\d.,]*\d|an?(?=\s)|half an(?=\s))\s*([a-zµμ]+)[\s,+]*(?:and\s+)?/

// seconds in "1h 30m", "90 min", "an hour", "1:30:00". a bare number needs `bareUnit`, in seconds
export function parseDuration(text: string, bareUnit?: number): number | null {
  let rest = text.trim().toLowerCase()
  if (!rest) return null

  const clock = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(rest)
  if (clock) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0)

  const bare = parseNumber(rest)
  if (bare !== null) return bareUnit === undefined ? null : bare * bareUnit

  let total = 0
  while (rest) {
    const part = PART.exec(rest)
    if (!part) return null
    const seconds = UNITS.find(([name]) => name.test(part[2]))?.[1]
    const amount = part[1].startsWith("half")
      ? 0.5
      : /^an?$/.test(part[1])
        ? 1
        : parseNumber(part[1])
    if (seconds === undefined || amount === null) return null
    total += amount * seconds
    rest = rest.slice(part[0].length)
  }
  return total
}
