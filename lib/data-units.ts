// symbols follow IEC 80000-13:2008: SI prefixes for powers of 1000, IEC for 1024. "kb" is never
// used because it differs from "kB" only by case, the usual source of an 8x or 1.024x error.

export type UnitBase = "decimal" | "binary"
export type UnitKind = "bit" | "byte"

export interface DataUnit {
  // select value and query-string value
  id: string
  // shown next to a figure
  symbol: string
  name: string
  // exact number of bits in one of this unit
  bits: number
  base: UnitBase
  kind: UnitKind
}

const DECIMAL_PREFIXES = [
  { p: "", n: "", exp: 0 },
  { p: "k", n: "kilo", exp: 1 },
  { p: "M", n: "mega", exp: 2 },
  { p: "G", n: "giga", exp: 3 },
  { p: "T", n: "tera", exp: 4 },
  { p: "P", n: "peta", exp: 5 },
  { p: "E", n: "exa", exp: 6 },
]

const BINARY_PREFIXES = [
  { p: "Ki", n: "kibi", exp: 1 },
  { p: "Mi", n: "mebi", exp: 2 },
  { p: "Gi", n: "gibi", exp: 3 },
  { p: "Ti", n: "tebi", exp: 4 },
  { p: "Pi", n: "pebi", exp: 5 },
  { p: "Ei", n: "exbi", exp: 6 },
]

const titleCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

function bitUnit(prefix: string, name: string, factor: number, base: UnitBase): DataUnit {
  return {
    id: `${prefix}bit`,
    symbol: `${prefix}bit`,
    name: titleCase(`${name}bit`),
    bits: factor,
    base,
    kind: "bit",
  }
}

function byteUnit(prefix: string, name: string, factor: number, base: UnitBase): DataUnit {
  return {
    id: `${prefix}B`,
    symbol: `${prefix}B`,
    name: titleCase(`${name}byte`),
    bits: 8 * factor,
    base,
    kind: "byte",
  }
}

// every factor is exact as a double: powers of two always are, and 8 x 10^18 has only 42 odd bits
export const DECIMAL_UNITS: DataUnit[] = DECIMAL_PREFIXES.flatMap(({ p, n, exp }) => [
  bitUnit(p, n, 1000 ** exp, "decimal"),
  byteUnit(p, n, 1000 ** exp, "decimal"),
])

export const BINARY_UNITS: DataUnit[] = BINARY_PREFIXES.flatMap(({ p, n, exp }) => [
  bitUnit(p, n, 1024 ** exp, "binary"),
  byteUnit(p, n, 1024 ** exp, "binary"),
])

export const DATA_UNITS: DataUnit[] = [...DECIMAL_UNITS, ...BINARY_UNITS]

const BY_ID = new Map(DATA_UNITS.map((u) => [u.id, u]))

export function findUnit(id: string): DataUnit | null {
  return BY_ID.get(id) ?? null
}

export interface Conversion {
  unit: DataUnit
  value: number
  display: string
}

// raw digits, never locale-grouped: this is what a copy button should hand over
export function exactString(value: number): string {
  if (!Number.isFinite(value)) return "-"
  if (value === 0) return "0"
  const abs = Math.abs(value)
  if (abs >= 1e21 || abs < 1e-6) return value.toExponential(6)
  // 15 significant digits is the most a double can claim honestly
  return Number(value.toPrecision(15)).toString()
}

// human-facing figure: grouped, and never rounded away to a bare "0"
export function displayString(value: number): string {
  if (!Number.isFinite(value)) return "-"
  if (value === 0) return "0"
  const abs = Math.abs(value)
  if (abs >= 1e15 || abs < 1e-3) return value.toExponential(3)
  return value.toLocaleString("en-US", { maximumFractionDigits: 6 })
}

export function convertAll(value: number, fromId: string): Conversion[] | null {
  const from = findUnit(fromId)
  if (from === null || !Number.isFinite(value) || value < 0) return null
  const bits = value * from.bits
  return DATA_UNITS.map((unit) => {
    const converted = bits / unit.bits
    return { unit, value: converted, display: displayString(converted) }
  })
}

// bits in `value` of `fromId`, or null when either input is unusable
export function toBits(value: number, fromId: string): number | null {
  const from = findUnit(fromId)
  if (from === null || !Number.isFinite(value)) return null
  return value * from.bits
}

// "1,500", "1 500" and "1_500" are thousands; a comma that cannot be one is a decimal point
export function parseNumber(text: string): number | null {
  const trimmed = text.trim()
  const plain = /^[1-9]\d{0,2}(?:([,\s_'’])\d{3})(?:\1\d{3})*(?:\.\d+)?$/.test(trimmed)
    ? trimmed.replace(/[,\s_'’]/g, "")
    : trimmed.replace(/^(\d+),(\d+)$/, "$1.$2")
  if (!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(plain)) return null
  const value = Number(plain)
  return Number.isFinite(value) ? value : null
}

export interface Quantity {
  // bits, or bits per second when `rate` is set
  bits: number
  rate: boolean
  // the input in standard spelling: "1.5 TiB", "100 Mbps"
  label: string
  // how an ambiguous unit was read
  note: string | null
}

export type ParsedQuantity = { ok: true; value: Quantity } | { ok: false; error: string }

interface QuantityOptions {
  // a speed field reads "10G" as 10 Gbps and "100 MB" as 100 MB/s
  expect?: "size" | "rate"
  // unit id for a number on its own
  bareUnit?: string
}

const PREFIX_WORDS: Record<string, string> = {
  kilo: "k",
  mega: "M",
  giga: "G",
  tera: "T",
  peta: "P",
  exa: "E",
  kibi: "Ki",
  mebi: "Mi",
  gibi: "Gi",
  tebi: "Ti",
  pebi: "Pi",
  exbi: "Ei",
}

const SECONDS_PER: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 }
const PERIOD_NAMES: Record<string, string> = { m: "a minute", h: "an hour", d: "a day" }

export const rateSymbol = (unit: DataUnit): string =>
  unit.kind === "bit" && unit.base === "decimal"
    ? `${unit.symbol.slice(0, -3)}bps`
    : `${unit.symbol}/s`

function splitPeriod(unit: string): { stem: string; period: string | null } {
  const spelled =
    /^(.*?)\s*(?:\/|\bper\b|\ban?\b)\s*(s(?:ec(?:ond)?)?|m(?:in(?:ute)?)?|h(?:(?:ou)?r)?|d(?:ay)?)$/i.exec(
      unit
    )
  if (spelled) return { stem: spelled[1], period: spelled[2][0].toLowerCase() }
  const short = /^(.*b)ps$/i.exec(unit)
  return short ? { stem: short[1], period: "s" } : { stem: unit, period: null }
}

function readUnit(
  text: string,
  options: QuantityOptions
): { unit: DataUnit; period: string | null; note: string | null } | null {
  if (!text) {
    const unit = options.bareUnit ? findUnit(options.bareUnit) : null
    if (!unit) return null
    const symbol = options.expect === "rate" ? rateSymbol(unit) : unit.symbol
    return { unit, period: null, note: `No unit given, so read as ${symbol}.` }
  }
  const { stem, period } = splitPeriod(text)
  if (!stem) return null
  const rate = period !== null || options.expect === "rate"
  const found = (id: string, note: string | null = null) => {
    const unit = findUnit(id)
    return unit && { unit, period, note }
  }

  const word = /^(kilo|mega|giga|tera|peta|exa|kibi|mebi|gibi|tebi|pebi|exbi)?(bit|byte)s?$/i.exec(
    stem
  )
  if (word) {
    const prefix = word[1] ? PREFIX_WORDS[word[1].toLowerCase()] : ""
    return found(prefix + (word[2].toLowerCase() === "bit" ? "bit" : "B"))
  }

  const ethernet = /^([mgt])b?e$/i.exec(stem)
  if (ethernet) {
    const unit = findUnit(`${ethernet[1].toUpperCase()}bit`)
    return unit && { unit, period: "s", note: null }
  }

  const symbol = /^(k|m|g|t|p|e)?(i)?(bits?|bytes?|b)?$/i.exec(
    stem.replace(/^(meg|gig|ter)(?:a|s)?$/i, (_, name: string) => name[0])
  )
  if (!symbol || (symbol[2] && !symbol[1])) return null
  const [, letter = "", binary, tail = ""] = symbol
  const scale = letter
    ? binary
      ? `${letter.toUpperCase()}i`
      : letter.toLowerCase() === "k"
        ? "k"
        : letter.toUpperCase()
    : ""
  const bits = `${scale}bit`
  const bytes = `${scale}B`

  if (/^bit/i.test(tail)) return found(bits)
  if (/^byte/i.test(tail)) return found(bytes)
  if (!tail) {
    if (rate) return found(bits)
    return found(
      bytes,
      options.expect ? null : `Read as ${bytes}. For a link speed, write ${letter}bps.`
    )
  }
  if (tail === "B") {
    // MBps is bytes, but MBPS in capitals is nearly always a shouted Mbps
    const shouted = /BPS$/.test(text)
    return shouted
      ? found(bits, `Read as ${rateSymbol(findUnit(bits)!)}. For bytes, write ${bytes}/s.`)
      : found(bytes)
  }
  // a small b means bits in a speed and in Mb; "500 mb" is a file size typed in a hurry
  if (rate || !letter) return found(bits)
  return letter === letter.toLowerCase()
    ? found(bytes, `Read as ${bytes}. For bits, write ${bits}.`)
    : found(bits, `Read as ${bits}. For bytes, write ${bytes}.`)
}

// "1.5 TiB", "100 Mbps", "2,000 megabytes", "10GbE", "2 TB/day"
export function parseQuantity(text: string, options: QuantityOptions = {}): ParsedQuantity {
  const example = options.expect === "rate" ? "100 Mbps or 1 Gbps" : "500 MB, 1.5 TiB or 100 Mbps"
  const trimmed = text.trim()
  if (/^[-−]/.test(trimmed)) return { ok: false, error: "Enter a value of zero or more." }
  const match = /^([\d.,_'’\s]*[\d.](?:e[+-]?\d+)?)\s*(.*)$/i.exec(trimmed)
  const amount = match && parseNumber(match[1])
  if (!match || amount === null)
    return { ok: false, error: `Enter a number and a unit, such as ${example}.` }
  const read = readUnit(match[2].trim(), options)
  if (!read) {
    return {
      ok: false,
      error: match[2].trim()
        ? `"${match[2].trim()}" is not a unit this tool knows. Try ${example}.`
        : `Add a unit, such as ${example}.`,
    }
  }

  const { unit, period, note } = read
  const rate = period !== null || options.expect === "rate"
  const named = period ? PERIOD_NAMES[period] : undefined
  return {
    ok: true,
    value: {
      bits: (amount * unit.bits) / (period ? SECONDS_PER[period] : 1),
      rate,
      label: `${displayString(amount)} ${
        named ? `${unit.symbol} ${named}` : rate ? rateSymbol(unit) : unit.symbol
      }`,
      note,
    },
  }
}

interface ScaleOptions {
  kind: UnitKind
  base?: UnitBase
  rate?: boolean
  digits?: number
}

// the largest unit that keeps the figure at one or more, to a few significant digits
export function formatBits(
  bits: number,
  { kind, base = "decimal", rate = false, digits = 4 }: ScaleOptions
): string {
  const units = (
    base === "decimal" ? DECIMAL_UNITS : [...DECIMAL_UNITS.slice(0, 2), ...BINARY_UNITS]
  ).filter((unit) => unit.kind === kind)
  // rounding first carries 999.96 MB up to 1 GB
  const rounded = (unit: DataUnit) => Number((bits / unit.bits).toPrecision(digits))
  const unit = units.findLast((candidate) => rounded(candidate) >= 1) ?? units[0]
  const value = bits / unit.bits
  // an integer part longer than `digits` is shown whole, never as 1,024 rounded to 1,020
  const text = value.toLocaleString("en-US", {
    maximumSignificantDigits: Math.max(digits, Math.trunc(value).toString().length),
  })
  return `${text} ${rate ? rateSymbol(unit) : unit.symbol}`
}

export const formatSize = (bytes: number, base: UnitBase = "decimal"): string =>
  formatBits(bytes * 8, { kind: "byte", base })

export const formatSpeed = (bitsPerSecond: number): string =>
  formatBits(bitsPerSecond, { kind: "bit", rate: true })
