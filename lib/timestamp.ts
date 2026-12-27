import {
  formatOffset,
  isTimeZone,
  pad,
  zoneOffsetMs,
  zonedParts,
  zonedTimeToEpochMs,
} from "@/lib/timezones"

// instants are bigint nanoseconds since 1970: a float loses the last digits of a filetime or a snowflake
const NS_PER_MS = 1_000_000n
const NS_PER_SECOND = 1_000_000_000n
const NS_PER_DAY = 86_400n * NS_PER_SECOND

export type ClockId =
  | "s"
  | "ms"
  | "us"
  | "ns"
  | "filetime"
  | "webkit"
  | "ntp"
  | "ticks"
  | "cocoa"
  | "cocoa_ns"
  | "excel"

export type PlatformId = "discord" | "x" | "instagram" | "tiktok" | "linkedin" | "mastodon"

export type ReadingId = ClockId | PlatformId

interface Clock {
  id: ClockId
  label: string
  // where a person meets it
  seen: string
  // nanoseconds per unit, and where zero is in unix nanoseconds
  unit: bigint
  zero: bigint
}

const YEAR_1601 = -11_644_473_600n * NS_PER_SECOND
const YEAR_1900 = -2_208_988_800n * NS_PER_SECOND
const YEAR_1 = -62_135_596_800n * NS_PER_SECOND
const YEAR_2001 = 978_307_200n * NS_PER_SECOND
const EXCEL_ZERO = -25_569n * NS_PER_DAY

export const CLOCKS: readonly Clock[] = [
  { id: "s", label: "Unix seconds", seen: "Linux, JWT, most APIs", unit: NS_PER_SECOND, zero: 0n },
  { id: "ms", label: "Unix milliseconds", seen: "JavaScript, Java", unit: NS_PER_MS, zero: 0n },
  {
    id: "us",
    label: "Unix microseconds",
    seen: "systemd journal, BigQuery",
    unit: 1000n,
    zero: 0n,
  },
  { id: "ns", label: "Unix nanoseconds", seen: "Go, Loki, OpenTelemetry", unit: 1n, zero: 0n },
  {
    id: "filetime",
    label: "Windows FILETIME",
    seen: "Active Directory, LDAP, NTFS",
    unit: 100n,
    zero: YEAR_1601,
  },
  {
    id: "webkit",
    label: "Chrome time",
    seen: "Chrome history and cookies, microseconds since 1601",
    unit: 1000n,
    zero: YEAR_1601,
  },
  { id: "ntp", label: "NTP seconds", seen: "since 1900", unit: NS_PER_SECOND, zero: YEAR_1900 },
  { id: "ticks", label: ".NET ticks", seen: "DateTime.Ticks", unit: 100n, zero: YEAR_1 },
  {
    id: "cocoa",
    label: "Apple seconds",
    seen: "Safari history, plists, since 2001",
    unit: NS_PER_SECOND,
    zero: YEAR_2001,
  },
  {
    id: "cocoa_ns",
    label: "Apple nanoseconds",
    seen: "iMessage database",
    unit: 1n,
    zero: YEAR_2001,
  },
  {
    id: "excel",
    label: "Excel serial",
    seen: "days since 1899-12-30",
    unit: NS_PER_DAY,
    zero: EXCEL_ZERO,
  },
]

interface Platform {
  id: PlatformId
  label: string
  shift: bigint
  unit: bigint
  zero: bigint
  // the first year the service handed out ids like this
  since: number
}

const PLATFORMS: readonly Platform[] = [
  {
    id: "discord",
    label: "Discord ID",
    shift: 22n,
    unit: NS_PER_MS,
    zero: 1_420_070_400_000n,
    since: 2015,
  },
  {
    id: "x",
    label: "X (Twitter) ID",
    shift: 22n,
    unit: NS_PER_MS,
    zero: 1_288_834_974_657n,
    since: 2010,
  },
  {
    id: "instagram",
    label: "Instagram ID",
    shift: 23n,
    unit: NS_PER_MS,
    zero: 1_314_220_021_721n,
    since: 2011,
  },
  { id: "tiktok", label: "TikTok ID", shift: 32n, unit: NS_PER_SECOND, zero: 0n, since: 2016 },
  { id: "linkedin", label: "LinkedIn ID", shift: 22n, unit: NS_PER_MS, zero: 0n, since: 2015 },
  { id: "mastodon", label: "Mastodon ID", shift: 16n, unit: NS_PER_MS, zero: 0n, since: 2016 },
]

export const READINGS: ReadonlyArray<{ id: ReadingId; label: string }> = [...CLOCKS, ...PLATFORMS]

const clockById = new Map(CLOCKS.map((clock) => [clock.id, clock]))
const platformById = new Map(PLATFORMS.map((platform) => [platform.id, platform]))

const MIN_NS = YEAR_1
const MAX_NS = 253_402_300_799_999_999_999n

export const nsToMs = (ns: bigint) => Number(floorDiv(ns, NS_PER_MS))
export const msToNs = (ms: number) => BigInt(Math.trunc(ms)) * NS_PER_MS

function floorDiv(value: bigint, by: bigint): bigint {
  const quotient = value / by
  return value % by < 0n ? quotient - 1n : quotient
}

export interface Reading {
  id: ReadingId
  label: string
  ns: bigint
}

export type TimestampKind = "numeric" | "id" | "iso" | "text" | "relative"

export type TimestampParse =
  | {
      ok: true
      ns: bigint
      kind: TimestampKind
      // null when the text itself says what it is
      unit: ReadingId | null
      label: string
      note: string | null
      // what else the same digits could mean
      others: Reading[]
    }
  | {
      ok: false
      error: string
      // a real value that stands for no time at all, such as active directory's "never"
      meaning?: true
    }

interface Decimal {
  digits: bigint
  // digits * 10^exponent
  exponent: number
}

const DECIMAL = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,4}))?$/i

function readDecimal(text: string): Decimal | null {
  const plain = /^[+-]?\d{1,3}(?:[,_]\d{3})+$/.test(text) ? text.replace(/[,_]/g, "") : text
  const match = DECIMAL.exec(plain)
  if (!match || !(match[2] || match[3])) return null
  const fraction = match[3] ?? ""
  const digits = BigInt((match[2] ?? "") + fraction)
  return {
    digits: match[1] === "-" ? -digits : digits,
    exponent: Number(match[4] ?? 0) - fraction.length,
  }
}

const wholeOf = ({ digits, exponent }: Decimal): bigint | null => {
  if (exponent >= 0) return exponent > 40 ? null : digits * 10n ** BigInt(exponent)
  const scale = 10n ** BigInt(-exponent)
  return digits % scale === 0n ? digits / scale : null
}

function decimalToNs({ digits, exponent }: Decimal, unit: bigint): bigint | null {
  // anything past this is outside year 9999 in every unit, so do not build the number
  if (exponent > 40 || exponent < -400) return null
  const scaled = digits * unit
  return exponent >= 0
    ? scaled * 10n ** BigInt(exponent)
    : floorDiv(scaled, 10n ** BigInt(-exponent))
}

function readAs(id: ReadingId, value: Decimal): bigint | null {
  const clock = clockById.get(id as ClockId)
  if (clock) {
    const elapsed = decimalToNs(value, clock.unit)
    return elapsed === null ? null : elapsed + clock.zero
  }
  const platform = platformById.get(id as PlatformId)
  const whole = wholeOf(value)
  if (!platform || whole === null || whole < 0n) return null
  return ((whole >> platform.shift) + platform.zero) * platform.unit
}

/** the plain unix scale a number of this size belongs to */
export function detectUnit(value: number | bigint): "s" | "ms" | "us" | "ns" {
  const size = Math.abs(Number(value))
  if (size < 1e11) return "s"
  if (size < 1e14) return "ms"
  if (size < 1e17) return "us"
  return "ns"
}

const year = (y: number) => msToNs(Date.UTC(y, 0, 1))
const FIFTEEN_YEARS = 15n * 365n * NS_PER_DAY

// tried in order; the first reading that lands in years where that format is really used wins
const ORDER: readonly ReadingId[] = [
  "excel",
  "s",
  "ms",
  "us",
  "webkit",
  "ns",
  "filetime",
  "ticks",
  "discord",
  "x",
  "instagram",
  "tiktok",
  "linkedin",
  "mastodon",
  "ntp",
  "cocoa",
  "cocoa_ns",
]

function plausible(id: ReadingId, ns: bigint, now: bigint): boolean {
  const platform = platformById.get(id as PlatformId)
  if (platform) return ns >= year(platform.since) && ns <= now + NS_PER_DAY
  if (id === "s") return ns >= YEAR_1900 && ns <= now + FIFTEEN_YEARS
  // below this a 19 digit number is far more often a snowflake than nanoseconds
  if (id === "ns") return ns >= 1_600_000_000n * NS_PER_SECOND && ns <= now + FIFTEEN_YEARS
  // apple counts from 2001, so any small number would look like that year
  return ns >= year(id.startsWith("cocoa") ? 2007 : 2000) && ns <= now + FIFTEEN_YEARS
}

const inRange = (ns: bigint) => ns >= MIN_NS && ns <= MAX_NS
const OUT_OF_RANGE = "That is out of range: outside the years 1 to 9999. Check the unit."

function readNumber(value: Decimal, unit: ReadingId | "auto", now: bigint): TimestampParse {
  const whole = wholeOf(value)
  const found = ORDER.flatMap((id): Reading[] => {
    // a short number shifted right lands just after any platform's own zero
    if (platformById.has(id as PlatformId) && (whole ?? 0n) < 10n ** 15n) return []
    const ns = readAs(id, value)
    return ns !== null && plausible(id, ns, now) ? [{ id, label: labelOf(id), ns }] : []
  })
  const fallback = detectUnit(whole ?? Number(value.digits) * 10 ** value.exponent)
  const id = unit === "auto" ? (found[0]?.id ?? fallback) : unit
  const ns = readAs(id, value)
  if (ns === null && platformById.has(id as PlatformId)) {
    return {
      ok: false,
      error: `A ${labelOf(id)} is a whole positive number, such as 1180000000000000000.`,
    }
  }
  if (ns === null || !inRange(ns)) return { ok: false, error: OUT_OF_RANGE }
  return {
    ok: true,
    ns,
    kind: platformById.has(id as PlatformId) ? "id" : "numeric",
    unit: id,
    label: labelOf(id),
    note:
      id === "excel" && ns < 61n * NS_PER_DAY + EXCEL_ZERO
        ? "Excel counts a 29 February 1900 that never happened, so it shows serials below 61 one day later."
        : null,
    others: found.filter((reading) => reading.id !== id).slice(0, 4),
  }
}

const labelOf = (id: ReadingId) =>
  (clockById.get(id as ClockId) ?? platformById.get(id as PlatformId))!.label

const single = (
  ns: bigint,
  kind: TimestampKind,
  label: string,
  note: string | null = null
): TimestampParse =>
  inRange(ns)
    ? { ok: true, ns, kind, unit: null, label, note, others: [] }
    : { ok: false, error: OUT_OF_RANGE }

const FOREVER = (1n << 63n) - 1n

/** a 64 bit ntp timestamp: seconds since 1900 (or 2036) and a binary fraction */
function readNtp(value: bigint): TimestampParse {
  const seconds = value >> 32n
  const fraction = ((value & 0xffff_ffffn) * NS_PER_SECOND) >> 32n
  // rfc 4330: with the top bit clear the count restarted in february 2036
  const second = seconds & 0x8000_0000n ? seconds : seconds + (1n << 32n)
  return single(
    second * NS_PER_SECOND + fraction + YEAR_1900,
    "numeric",
    "NTP timestamp",
    second === seconds ? null : "The top bit is clear, so this counts from 7 February 2036."
  )
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

const fromAlphabet = (text: string, alphabet: string) =>
  [...text].reduce(
    (sum, char) => sum * BigInt(alphabet.length) + BigInt(alphabet.indexOf(char)),
    0n
  )

// rfc 9562 leaves version 8 to whoever makes it, and version 2 to dce security
const UUID_HOLDS: Record<string, string> = {
  2: "a user or group number in place of the exact time",
  4: "random bits, and no time",
  8: "whatever the program that made it put there",
}
export const uuidHolds = (version: string): string => UUID_HOLDS[version] ?? "no time"

function readStructuredId(text: string): TimestampParse | null {
  const uuid =
    /^\{?([0-9a-f]{8})-([0-9a-f]{4})-([1-8])([0-9a-f]{3})-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i.exec(text)
  if (uuid) {
    const [, low, mid, version, high] = uuid
    if (version === "7") {
      return single(BigInt(`0x${low}${mid}`) * NS_PER_MS, "id", "UUID version 7")
    }
    if (version === "1" || version === "6") {
      const hex = version === "1" ? high + mid + low : low + mid + high
      // counted in 100 ns steps from the gregorian calendar, 15 october 1582
      const ns = (BigInt(`0x${hex}`) - 122_192_928_000_000_000n) * 100n
      return single(ns, "id", `UUID version ${version}`)
    }
    return {
      ok: false,
      meaning: true,
      error: `This is a version ${version} UUID. It holds ${uuidHolds(version)}.`,
    }
  }
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(text)) {
    return single(
      fromAlphabet(text.slice(0, 10).toUpperCase(), CROCKFORD) * NS_PER_MS,
      "id",
      "ULID"
    )
  }
  if (/^[0-9a-f]{24}$/i.test(text) && /[a-f]/i.test(text)) {
    return single(BigInt(`0x${text.slice(0, 8)}`) * NS_PER_SECOND, "id", "MongoDB ObjectId")
  }
  return null
}

const POST_LINKS: ReadonlyArray<[PlatformId, RegExp]> = [
  ["x", /(?:twitter|x)\.com\/[^/\s]+\/status(?:es)?\/(\d{15,20})/i],
  ["discord", /discord(?:app)?\.com\/channels\/(?:[\w@]+\/)*(\d{15,20})/i],
  ["tiktok", /tiktok\.com\/\S*?\/(?:video|photo)\/(\d{15,20})/i],
  ["linkedin", /(?:linkedin\.com\/\S*?|urn:li:\w+:)(\d{19})/i],
  ["mastodon", /https?:\/\/[^/\s]+\/@[^/\s]+\/(\d{15,20})/i],
]

function readLink(text: string, now: bigint): TimestampParse | null {
  const shortcode = /instagram\.com\/(?:[^/\s]+\/)?(?:p|reel|tv)\/([\w-]{11})/i.exec(text)
  const found = shortcode
    ? (["instagram", fromAlphabet(shortcode[1], BASE64URL)] as const)
    : POST_LINKS.flatMap(([id, pattern]) => {
        const match = pattern.exec(text)
        return match ? [[id, BigInt(match[1])] as const] : []
      })[0]
  if (!found) return null
  const result = readNumber({ digits: found[1], exponent: 0 }, found[0], now)
  return result.ok
    ? { ...result, unit: null, others: [], label: `${result.label} ${found[1]}` }
    : result
}

const MONTH_NAMES =
  "january february march april may june july august september october november december".split(" ")
const DAY_NAMES = "sunday monday tuesday wednesday thursday friday saturday".split(" ")
const capital = (word: string) => word[0].toUpperCase() + word.slice(1)

const monthOf = (word: string) =>
  word.length >= 3 ? MONTH_NAMES.findIndex((name) => name.startsWith(word.toLowerCase())) + 1 : 0
const weekdayOf = (word: string) =>
  word.length >= 3 ? DAY_NAMES.findIndex((name) => name.startsWith(word.toLowerCase())) : -1

// minutes east of utc. short names are not unique, so every use is said out loud in a note
const ZONE_NAMES: Record<string, number> = {
  Z: 0,
  UT: 0,
  UTC: 0,
  GMT: 0,
  WET: 0,
  WEST: 60,
  BST: 60,
  CET: 60,
  CEST: 120,
  EET: 120,
  EEST: 180,
  MSK: 180,
  IST: 330,
  SGT: 480,
  HKT: 480,
  JST: 540,
  KST: 540,
  AEST: 600,
  AEDT: 660,
  NZST: 720,
  NZDT: 780,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
}

interface ReadZone {
  minutes: number
  note: string | null
}

function readZone(text: string): ReadZone | null {
  const numeric = /^([+-])(\d{2}):?(\d{2})?$/.exec(text)
  if (numeric) {
    const size = Number(numeric[2]) * 60 + Number(numeric[3] ?? 0)
    if (Number(numeric[2]) > 15 || Number(numeric[3] ?? 0) > 59) return null
    return { minutes: numeric[1] === "-" ? -size : size, note: null }
  }
  const name = text.toUpperCase()
  if (!(name in ZONE_NAMES)) return null
  const minutes = ZONE_NAMES[name]
  const plain = name === "Z" || name === "UT" || name === "UTC" || name === "GMT"
  return { minutes, note: plain ? null : `${name} read as ${formatOffset(minutes * 60_000)}.` }
}

interface Fields {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function daysIn(y: number, month: number): number {
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  return month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]
}

function fieldError(f: Fields, fractionNs: bigint): string | null {
  if (f.month < 1 || f.month > 12) return `month ${f.month} is out of range (1 to 12)`
  const days = daysIn(f.year, f.month)
  if (f.day < 1) return `day ${f.day} is out of range (1 to ${days})`
  if (f.day > days) return `${capital(MONTH_NAMES[f.month - 1])} ${f.year} has ${days} days`
  // ecma-262 allows 24:00:00 for the midnight that ends a day, and nothing past it
  const endOfDay = f.hour === 24 && f.minute === 0 && f.second === 0 && fractionNs === 0n
  if (f.hour > 23 && !endOfDay) return `hour ${f.hour} is out of range (0 to 23)`
  if (f.minute > 59) return `minute ${f.minute} is out of range (0 to 59)`
  if (f.second > 59) return `second ${f.second} is out of range (0 to 59)`
  return null
}

function resolve(
  input: string,
  fields: Fields,
  fraction: string | undefined,
  zone: ReadZone | null,
  timeZone: string,
  kind: TimestampKind,
  label: string,
  notes: Array<string | null> = [],
  // the zone came from the text, not from the page
  written = false
): TimestampParse {
  const fractionNs = BigInt((fraction ?? "").slice(0, 9).padEnd(9, "0"))
  if (fields.second === 60) {
    return {
      ok: false,
      error:
        "Second 60 only exists in a leap second, and Unix time has no number for one. Use second 59, or second 0 of the next minute.",
    }
  }
  const wrong = fieldError(fields, fractionNs)
  if (wrong) return { ok: false, error: `"${input}" is not a real date: ${wrong}.` }
  const ms = zone
    ? zonedTimeToEpochMs(fields, "UTC") - zone.minutes * 60_000
    : zonedTimeToEpochMs(fields, timeZone)
  const all = [
    ...notes,
    zone
      ? zone.note
      : written
        ? `Read in ${timeZone} time, as the text says.`
        : `No offset in the text, so it was read as ${timeZone} time.`,
  ]
  return single(msToNs(ms) + fractionNs, kind, label, all.filter(Boolean).join(" ") || null)
}

/** the hour of the day a clock with am or pm shows, or null when the two do not go together */
function hourOf(hour: number, half: string | undefined): number | null {
  if (!half) return hour
  if (/^a/i.test(half)) return hour > 12 ? null : hour % 12
  return hour === 0 ? null : hour < 12 ? hour + 12 : hour
}

const ISO =
  /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9})\d*)?)?(?:\s*([ap]\.?m\b\.?))?\s*(Z|[+-]\d{2}(?::?\d{2})?|[A-Za-z]{2,4})?(?:\s+[A-Za-z]{3,4})?)?$/i
// 20231114T221320Z, and ldap's 20231114221320.0Z. the empty group stands where the other has am and pm
const COMPACT =
  /^((?:19|20)\d{2})(\d{2})(\d{2})(?:T?(\d{2})(\d{2})(\d{2})?(?:[.,](\d{1,9}))?()(Z|[+-]\d{4})?)?$/

// rfc 9557: [Europe/Berlin] after a time names its zone, and [u-ca=hebrew] does not move it
const BRACKETS = /(?:\s?\[[^\][]+\])+$/
// browsers also take short names that are no real zone, and BST is Bangladesh to them
const isWrittenZone = (name: string) =>
  /^(?:[a-z]\S{3,}|utc|gmt|[cemw]et|[ehm]st)$/i.test(name) && isTimeZone(name)

function readIso(input: string, timeZone: string): TimestampParse | null {
  const brackets = BRACKETS.exec(input)?.[0] ?? ""
  const text = input.slice(0, input.length - brackets.length)
  const place = /\[!?([^\]=]+)\]/.exec(brackets)?.[1] ?? ""
  const known = isWrittenZone(place)
  const compact = COMPACT.exec(text)
  const match = compact ?? ISO.exec(text)
  if (!match) return null
  const [, y, month, day, clock, minute, second, fraction, half, offset] = match
  const hour = hourOf(Number(clock ?? 0), half)
  if (hour === null)
    return { ok: false, error: `Hour ${clock} does not go with ${half.toUpperCase()}.` }
  const fields = {
    year: Number(y),
    month: Number(month),
    day: Number(day),
    hour,
    minute: Number(minute ?? 0),
    second: Number(second ?? 0),
  }
  // digits alone are only a date when they make a real one
  if (compact && /^\d+$/.test(text) && fieldError(fields, 0n)) return null
  const zone = offset ? readZone(offset) : known ? null : readZone(place)
  if (offset && !zone) {
    return {
      ok: false,
      error: `Time zone "${offset}" is not one this reads. Use an offset such as +02:00.`,
    }
  }
  const ldap = compact && !text.includes("T") && clock
  const result = resolve(
    input,
    fields,
    fraction,
    zone,
    known ? place : timeZone,
    "iso",
    ldap ? "LDAP generalized time" : "ISO 8601",
    [],
    known
  )
  if (!result.ok || !place) return result
  if (!known && !readZone(place)) {
    result.note = [result.note, `"${place}" was not understood.`].filter(Boolean).join(" ")
  }
  // z and -00:00 say nothing about the local clock, so they cannot disagree with a zone
  if (known && zone && /^(?!-00:?00$)[+-]/.test(offset)) {
    const there = zoneOffsetMs(nsToMs(result.ns), place)
    if (there !== zone.minutes * 60_000)
      result.note = `The offset in the text was used, although ${place} is at ${formatOffset(there)} at that moment.`
  }
  return result
}

// rfc 2822, http dates, syslog, `date`, access logs, cisco clocks: words in any order, but no unknown word
function readWrittenDate(text: string, timeZone: string, now: number): TimestampParse | null {
  const words = text
    .replace(/^[*.](?=[A-Za-z])/, "")
    .replace(/^\[|\]$/g, "")
    // 10/Oct/2000:13:55:36 and 06-Nov-94
    .replace(
      /(\d{1,2})[/-]([A-Za-z]{3,9})[/-](\d{4}|\d{2})(?::(?=\d))?/,
      (_, d, m, y) => `${d} ${m} ${y.length === 2 ? (Number(y) >= 70 ? "19" : "20") + y : y} `
    )
    .replace(/(\d)\s*([ap])\.?m\.?\b/i, "$1 $2m")
    .split(/[\s,]+/)
    .filter(Boolean)

  let month = 0
  let day = 0
  let readYear = 0
  let time: RegExpExecArray | null = null
  let half = ""
  let zone: ReadZone | null = null
  const notes: string[] = []

  for (const word of words) {
    const slashes = /^(\d{1,2})([/.])(\d{1,2})\2(\d{4})$/.exec(word)
    const clock = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?$/.exec(word)
    if (slashes && !month) {
      const [first, second] = [Number(slashes[1]), Number(slashes[3])]
      const dayFirst = slashes[2] === "." || first > 12
      ;[day, month] = dayFirst ? [first, second] : [second, first]
      readYear = Number(slashes[4])
      if (first <= 12 && second <= 12 && first !== second) {
        notes.push(dayFirst ? "Read as day.month.year." : "Read as month/day/year, the US order.")
      }
    } else if (clock && !time) time = clock
    else if (/^[ap]m$/i.test(word) && time) half = word.toLowerCase()
    else if (/^\d{4}$/.test(word) && !readYear) readYear = Number(word)
    else if (/^\d{1,2}(?:st|nd|rd|th)?$/i.test(word) && !day) day = parseInt(word, 10)
    else if (!month && monthOf(word)) month = monthOf(word)
    else if (weekdayOf(word.replace(/\.$/, "")) >= 0 || /^(?:at|on|of)$/i.test(word)) continue
    else {
      const read = readZone(word.replace(/^\(|\)$/g, ""))
      if (!read) return null
      // "+0000 (UTC)" names the zone twice, and the number is the one to trust
      zone ??= read
    }
  }
  if (!month || !day) return null
  if (!readYear) {
    const current = zonedParts(now, timeZone)
    const ahead = month > current.month + 1
    readYear = ahead ? current.year - 1 : current.year
    notes.push(`No year in the text, so ${readYear} was assumed.`)
  }
  const hour = hourOf(Number(time?.[1] ?? 0), half)
  if (hour === null)
    return { ok: false, error: `Hour ${time?.[1]} does not go with ${half.toUpperCase()}.` }
  const fields = {
    year: readYear,
    month,
    day,
    hour,
    minute: Number(time?.[2] ?? 0),
    second: Number(time?.[3] ?? 0),
  }
  return resolve(text, fields, time?.[4], zone, timeZone, "text", "Written date", notes)
}

const SPAN_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 }
const CALENDAR: Record<string, "day" | "month"> = { d: "day", w: "day", mo: "month", y: "month" }
const PART =
  /(\d+(?:\.\d+)?|an?)\s*(mo(?:nths?)?|(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|years?|yrs?|[smhdwy]))(?![a-z])/gi

// a single capital M is a month in elasticsearch and grafana
const unitOf = (word: string) => (word === "M" || /^mo/i.test(word) ? "mo" : word[0].toLowerCase())

// a zone has no answer before year 1, or where a Date ends
const withinYears = (ms: number) => ms >= nsToMs(MIN_NS) && ms <= nsToMs(MAX_NS)

/** wall-clock arithmetic, so a day across a clock change is still a day */
function shift(ms: number, timeZone: string, unit: "day" | "month", by: number): number {
  const p = zonedParts(ms, timeZone)
  // the parts stop at whole seconds
  const rest = ((ms % 1000) + 1000) % 1000
  if (unit === "month") {
    const months = p.year * 12 + (p.month - 1) + by
    const target = { ...p, year: Math.floor(months / 12), month: (((months % 12) + 12) % 12) + 1 }
    if (target.year < 1 || target.year > 9999) return by * Infinity
    const day = Math.min(p.day, daysIn(target.year, target.month))
    return zonedTimeToEpochMs({ ...target, day }, timeZone) + rest
  }
  const near = ms + by * 86_400_000
  return withinYears(near) ? zonedTimeToEpochMs({ ...p, day: p.day + by }, timeZone) + rest : near
}

function readSpan(text: string, now: number, timeZone: string): number | null {
  const match =
    /^(?:now\s*(?=[+-]))?(in\s+|\+\s*|-\s*)?(.+?)(\s+(?:ago|from now|later|before now))?$/i.exec(
      text
    )
  if (!match) return null
  const [, before, body, after] = match
  if (!before === !after) return null
  if (body.replace(PART, "").replace(/\band\b|[\s,]/gi, "")) return null
  const sign = /-/.test(before ?? "") || /ago|before/i.test(after ?? "") ? -1 : 1
  let at = now
  const parts = [...body.matchAll(PART)]
  if (parts.length === 0) return null
  const units = parts.map(([, , word]) => unitOf(word))
  for (const [i, [, amount, word]] of parts.entries()) {
    // "1H 30M" and "5M 30S" still mean minutes
    const minutes = word === "M" && (units[i - 1] === "h" || units[i + 1] === "s")
    const unit = minutes ? "m" : units[i]
    const count = (/^an?$/i.test(amount) ? 1 : Number(amount)) * sign
    const size = unit === "w" ? 7 : unit === "y" ? 12 : 1
    if (unit in SPAN_MS) at += count * SPAN_MS[unit]
    else if (Number.isInteger(count * size)) at = shift(at, timeZone, CALENDAR[unit], count * size)
    else return null
    // any time out of range will do
    if (!withinYears(at)) return sign * 8e15
  }
  return at
}

const TIME_OF_DAY =
  /(?:\bat\s+)?\b(noon|midnight|\d{1,2}(?::\d{2}){0,2}\s*[ap]m|\d{1,2}(?::\d{2}){1,2})$/i

function readTimeOfDay(text: string): { hour: number; minute: number; second: number } | null {
  if (/^noon$/i.test(text)) return { hour: 12, minute: 0, second: 0 }
  if (/^midnight$/i.test(text)) return { hour: 0, minute: 0, second: 0 }
  const match = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*([ap]m)?$/i.exec(text)
  if (!match) return null
  const half = match[4]?.toLowerCase()
  const hour = Number(match[1])
  if (half ? hour < 1 || hour > 12 : hour > 23) return null
  const time = {
    hour: half ? (hour % 12) + (half === "pm" ? 12 : 0) : hour,
    minute: Number(match[2] ?? 0),
    second: Number(match[3] ?? 0),
  }
  return time.minute > 59 || time.second > 59 ? null : time
}

/** "3 hours ago", "now-15m", "tomorrow 9am", "next friday 5pm" */
function readRelative(text: string, now: number, timeZone: string): TimestampParse | null {
  if (/^now$/i.test(text)) return single(msToNs(now), "relative", "The current time")
  const span = readSpan(text, now, timeZone)
  if (span !== null) return single(msToNs(span), "relative", "Relative time")

  const step = /^(next|last)\s+(week|month|year)$/i.exec(text)
  if (step) {
    const sign = step[1].toLowerCase() === "next" ? 1 : -1
    const size = { week: 7, month: 1, year: 12 }[step[2].toLowerCase()] ?? 1
    const at = shift(now, timeZone, /week/i.test(step[2]) ? "day" : "month", sign * size)
    return single(msToNs(at), "relative", "Relative time")
  }

  const flipped = text.replace(/^(\S+(?:\s*[ap]m)?)\s+(?:on\s+)?(\D+)$/i, (whole, first, rest) =>
    readTimeOfDay(first) ? `${rest} ${first}` : whole
  )
  const timeMatch = TIME_OF_DAY.exec(flipped)
  const time = timeMatch ? readTimeOfDay(timeMatch[1]) : null
  if (timeMatch && !time) return null
  const phrase = (timeMatch ? flipped.slice(0, timeMatch.index) : flipped).trim().toLowerCase()
  if (!phrase && !time) return null

  const today = zonedParts(now, timeZone)
  const weekdayToday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay()
  const named = /^(?:(next|last|this|on)\s+)?([a-z]+)$/.exec(phrase)
  let offset: number
  if (!phrase || phrase === "today") offset = 0
  else if (phrase === "tomorrow") offset = 1
  else if (phrase === "yesterday") offset = -1
  else if (named && weekdayOf(named[2]) >= 0) {
    const ahead = (weekdayOf(named[2]) - weekdayToday + 7) % 7
    if (named[1] === "last") offset = ahead - 7
    else offset = named[1] === "next" && ahead === 0 ? 7 : ahead
  } else return null

  const at = zonedTimeToEpochMs(
    { ...today, day: today.day + offset, hour: 0, minute: 0, second: 0, ...time },
    timeZone
  )
  return single(msToNs(at), "relative", "Relative time", `Counted in ${timeZone} time.`)
}

const unquote = (text: string) =>
  text
    .trim()
    // a header, a json member or an ldap attribute: keep what follows the name
    .replace(/^["']?[a-z_][\w.-]*["']?\s*[:=]\s*(?=["'\d+-]|[A-Z][a-z]{2})/i, "")
    .replace(/^["']+|["',;]+$/g, "")
    .trim()

export const TIMESTAMP_HINT =
  'Try 1700000000, 2026-01-05 09:00, "3 hours ago", a log line\'s date or a Discord ID.'

export function parseTimestampInput(
  input: string,
  options: { unit?: ReadingId | "auto"; timeZone?: string; now?: number } = {}
): TimestampParse {
  const { unit = "auto", timeZone = "UTC", now = Date.now() } = options
  const raw = input.trim()
  if (!raw) return { ok: false, error: `Enter a time. ${TIMESTAMP_HINT}` }
  const nowNs = msToNs(now)
  const linked = readLink(raw, nowNs)
  if (linked) return linked
  // unix forms with a wrapper: `date -d @`, .net json, discord markup
  const wrapped = /^(?:@|\/?Date\(|<t:)(-?\d+)(?:\)\/?|(?::\w)?>)?$/.exec(raw)
  const text = wrapped ? wrapped[1] : unquote(raw)

  if (unit === "auto") {
    const whole = readIso(text, timeZone)
    if (whole) {
      // eight digits are a date to a person and also a unix time in 1970
      const digits = /^\d+$/.test(text) ? readDecimal(text) : null
      const other = digits ? readNumber(digits, "auto", nowNs) : null
      if (whole.ok && other?.ok && other.unit) {
        whole.others = [{ id: other.unit, label: other.label, ns: other.ns }]
      }
      return whole
    }
  }

  const hex =
    /^0x([0-9a-f]{1,16})$|^([0-9a-f]{8})\.([0-9a-f]{8})$|^(?=.*[a-f])([0-9a-f]{16})$/i.exec(text)
  const number = hex
    ? { digits: BigInt(`0x${hex[1] ?? hex[4] ?? hex[2] + hex[3]}`), exponent: 0 }
    : readDecimal(text)
  if (number) {
    const value = wholeOf(number)
    if (value === FOREVER) {
      return {
        ok: false,
        meaning: true,
        error:
          "This is the largest 64 bit number. Active Directory uses it for never, for example an account that does not expire.",
      }
    }
    if (
      unit === "auto" &&
      value !== null &&
      (hex?.[2] || (value > FOREVER && value >> 64n === 0n))
    ) {
      return readNtp(value)
    }
    return readNumber(number, unit, nowNs)
  }
  return (
    readStructuredId(text) ??
    readRelative(text, now, timeZone) ??
    readWrittenDate(text, timeZone, now) ?? {
      ok: false,
      error: `Could not read "${raw.length > 60 ? `${raw.slice(0, 60)}...` : raw}" as a time. ${TIMESTAMP_HINT}`,
    }
  )
}

/** the instant in one clock's own numbers, whole units, rounded down */
export function instantIn(ns: bigint, id: ClockId): string {
  const { unit, zero } = clockById.get(id)!
  if (id === "excel") {
    const millionths = floorDiv((ns - zero) * 1_000_000n + unit / 2n, unit)
    const size = millionths < 0n ? -millionths : millionths
    return `${millionths < 0n ? "-" : ""}${size / 1_000_000n}.${String(size % 1_000_000n).padStart(6, "0")}`
  }
  return floorDiv(ns - zero, unit).toString()
}

/** the 64 bit ntp form in hex, as ntpq prints it */
export function ntpHex(ns: bigint): string {
  const since = ns - YEAR_1900
  const seconds = floorDiv(since, NS_PER_SECOND)
  const fraction = ((since - seconds * NS_PER_SECOND) << 32n) / NS_PER_SECOND
  const word = (value: bigint) => (value & 0xffff_ffffn).toString(16).padStart(8, "0")
  return `${word(seconds)}.${word(fraction)}`
}

/** the smallest id a platform could have handed out at this instant, for before and after searches */
export function smallestId(ns: bigint, id: "discord" | "x"): string | null {
  const { zero, shift: bits } = platformById.get(id)!
  const since = floorDiv(ns, NS_PER_MS) - zero
  return since < 0n ? null : (since << bits).toString()
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/** ISO 8601 in a zone, with as many decimals as the instant has */
export function isoIn(ns: bigint, timeZone: string): string {
  const ms = nsToMs(ns)
  const p = zonedParts(ms, timeZone)
  const rest = String(ns - floorDiv(ns, NS_PER_SECOND) * NS_PER_SECOND).padStart(9, "0")
  const decimals = rest.endsWith("000000")
    ? rest.slice(0, 3)
    : rest.endsWith("000")
      ? rest.slice(0, 6)
      : rest
  const offset = timeZone === "UTC" ? "Z" : formatOffset(zoneOffsetMs(ms, timeZone)).slice(3)
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.${decimals}${offset}`
}

export function httpDate(ns: bigint): string {
  const date = new Date(nsToMs(ns))
  const month = capital(MONTH_NAMES[date.getUTCMonth()]).slice(0, 3)
  return `${WEEKDAY[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${month} ${pad(date.getUTCFullYear(), 4)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} GMT`
}

export const ldapTime = (ns: bigint) =>
  `${new Date(nsToMs(ns)).toISOString().slice(0, 19).replace(/\D/g, "")}.0Z`

const plural = (count: number | bigint, word: string) =>
  `${count.toLocaleString("en-US")} ${word}${Number(count) === 1 ? "" : "s"}`

export interface Span {
  // days, hours, minutes and seconds of elapsed time
  elapsed: string
  // the same distance counted on a calendar, when it is a month or more
  calendar: string | null
  seconds: string
}

/** how far apart two instants are, whichever comes first */
export function spanBetween(a: bigint, b: bigint, timeZone: string): Span {
  const [from, to] = a <= b ? [a, b] : [b, a]
  const total = (to - from) / NS_PER_SECOND
  const under = to - from - total * NS_PER_SECOND
  const parts = [
    [total / 86_400n, "day"],
    [(total / 3_600n) % 24n, "hour"],
    [(total / 60n) % 60n, "minute"],
    [total % 60n, "second"],
  ] as const
  const shown = parts.filter(([count]) => count > 0n).map(([count, word]) => plural(count, word))
  const fraction = under ? `.${String(under).padStart(9, "0").replace(/0+$/, "")}` : ""

  const start = zonedParts(nsToMs(from), timeZone)
  const end = zonedParts(nsToMs(to), timeZone)
  let months = (end.year - start.year) * 12 + end.month - start.month
  const at = shift(nsToMs(from), timeZone, "month", months)
  if (at > nsToMs(to)) months -= 1
  const reached = shift(nsToMs(from), timeZone, "month", months)
  // counted on the wall clock, because a day has 23 or 25 hours where the clocks change
  const dayOf = (p: typeof start) =>
    zonedTimeToEpochMs({ year: p.year, month: p.month, day: p.day }, "UTC") / 86_400_000
  const timeOf = (p: typeof start, ns: bigint) =>
    p.hour * 3600 +
    p.minute * 60 +
    p.second +
    Number(ns - floorDiv(ns, NS_PER_SECOND) * NS_PER_SECOND) / 1e9
  const early = timeOf(end, to) < timeOf(start, from) ? 1 : 0
  const days = Math.max(0, dayOf(end) - dayOf(zonedParts(reached, timeZone)) - early)
  const calendar = [
    [Math.floor(months / 12), "year"],
    [months % 12, "month"],
    [days, "day"],
  ] as const
  return {
    elapsed: shown.join(" ") || (under ? "less than a second" : "no time at all"),
    calendar:
      months > 0
        ? calendar
            .filter(([count]) => count > 0)
            .map(([count, word]) => plural(count, word))
            .join(" ")
        : null,
    seconds: `${total.toLocaleString("en-US")}${fraction}`,
  }
}

const RELATIVE_STEPS: ReadonlyArray<[number, string]> = [
  [31_536_000_000, "year"],
  [2_592_000_000, "month"],
  [604_800_000, "week"],
  [86_400_000, "day"],
  [3_600_000, "hour"],
  [60_000, "minute"],
  [1000, "second"],
]

export function formatRelativeToNow(epochMs: number, nowMs: number): string {
  const diff = epochMs - nowMs
  const abs = Math.abs(diff)
  for (let i = 0; i < RELATIVE_STEPS.length; i++) {
    let [size, label] = RELATIVE_STEPS[i]
    if (abs < size) continue
    let value = Math.round(abs / size)
    // 59.5 minutes rounds to 60, which is the next unit up
    if (i > 0 && value * size >= RELATIVE_STEPS[i - 1][0]) {
      ;[size, label] = RELATIVE_STEPS[i - 1]
      value = Math.round(abs / size)
    }
    // "3 years" for 2.6 of them is only honest with a word in front
    const rough = size >= 3_600_000 && Math.abs(abs - value * size) > abs * 0.02
    const words = `${rough ? "about " : ""}${plural(value, label)}`
    return diff < 0 ? `${words} ago` : `in ${words}`
  }
  return "now"
}
