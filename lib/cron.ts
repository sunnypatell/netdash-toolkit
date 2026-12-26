// the base cronstrue entry on purpose: cronstrue/i18n drags in 31kB of locales nothing here shows
import { Cron } from "croner"
import cronstrue from "cronstrue"
import type { Finding } from "@/lib/findings"
import { pad, sayInZone, zoneChanges } from "@/lib/timezones"

export type CronRole = "second" | "minute" | "hour" | "dayOfMonth" | "month" | "dayOfWeek" | "year"

// how an expression counts its fields and its days
export type CronDialect = "unix" | "seconds" | "quartz" | "aws"

export const DIALECT_LABEL: Record<CronDialect, string> = {
  unix: "Crontab, 5 fields",
  seconds: "Seconds first, 6 fields",
  quartz: "Quartz",
  aws: "AWS EventBridge",
}

const ROLES: Record<CronRole, { label: string; min: number; max: number; example: string }> = {
  second: { label: "Second", min: 0, max: 59, example: "*/30" },
  minute: { label: "Minute", min: 0, max: 59, example: "*/15" },
  hour: { label: "Hour", min: 0, max: 23, example: "9-17" },
  dayOfMonth: { label: "Day of month", min: 1, max: 31, example: "1,15" },
  month: { label: "Month", min: 1, max: 12, example: "JAN,JUL" },
  dayOfWeek: { label: "Day of week", min: 0, max: 7, example: "MON-FRI" },
  year: { label: "Year", min: 1970, max: 2099, example: "2030" },
}

// one order for every dialect once it has been read, with sunday as 0
export const STANDARD: readonly CronRole[] = [
  "second",
  "minute",
  "hour",
  "dayOfMonth",
  "month",
  "dayOfWeek",
  "year",
]
const FIVE: CronRole[] = ["minute", "hour", "dayOfMonth", "month", "dayOfWeek"]
const LAYOUT: Record<CronDialect, Partial<Record<number, CronRole[]>>> = {
  unix: { 5: FIVE },
  seconds: { 6: ["second", ...FIVE] },
  quartz: { 6: ["second", ...FIVE], 7: ["second", ...FIVE, "year"] },
  aws: { 6: [...FIVE, "year"] },
}

export const CRON_MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
export const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
const WEEKDAY_NAMES = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ")
const ORDINALS = ["first", "second", "third", "fourth", "fifth"]

export type CronFields = Record<CronRole, string>

export interface CronReading {
  dialect: CronDialect
  // as typed, in the order it was typed
  typed: Array<{ role: CronRole; value: string }>
  // read into one shape: sunday is 0, `?` is `*`, every step has a range
  fields: CronFields
  // the same, with the author's own ranges and steps, which read better in a sentence
  spoken: CronFields
  // what a crontab line runs, when a whole line was pasted
  command: string | null
}

export const isCronMacro = (expression: string) => expression.trim().startsWith("@")

const FIELD_SHAPE =
  /^(?:\?|(?:\*|\d{1,4}|[a-z]{3})(?:-(?:\d{1,4}|[a-z]{3}))?(?:[/#]\d+)?[LW]?|LW|L(?:-\d+)?)$/i
const isFieldShaped = (word: string) => word.split(",").every((part) => FIELD_SHAPE.test(part))

function numberOf(token: string, role: CronRole): number | null {
  if (/^\d{1,4}$/.test(token)) return Number(token)
  const names = role === "month" ? MONTHS : role === "dayOfWeek" ? WEEKDAYS : []
  const index = names.indexOf(token.toUpperCase())
  return index === -1 ? null : role === "month" ? index + 1 : index
}

const RANGE = /^(\*|[a-z]{3}|\d{1,4})(?:-([a-z]{3}|\d{1,4}))?(?:\/(\d{1,4}))?$/i
const SPECIAL: Partial<Record<CronRole, RegExp>> = {
  dayOfMonth: /^(?:L|LW|L-\d{1,2}|(?:[1-9]|[12]\d|3[01])W)$/i,
  dayOfWeek: /^(?:[0-7]|[a-z]{3})(?:L|#[1-5])$/i,
}

/** why a field cannot mean anything, or null */
function fieldError(role: CronRole, value: string, dialect: CronDialect): string | null {
  const { label, max, example } = ROLES[role]
  const firstSunday = dialect === "quartz" || dialect === "aws"
  const min = role === "dayOfWeek" && firstSunday ? 1 : ROLES[role].min
  const day = role === "dayOfMonth" || role === "dayOfWeek"
  if (value === "*" || (value === "?" && day)) return null
  for (const token of value.split(",")) {
    if (/^H\b/i.test(token)) {
      return `H in the ${label.toLowerCase()} field is Jenkins' own: it picks a value for each job. Put a number there to see real times.`
    }
    if (SPECIAL[role]?.test(token)) continue
    if (role === "dayOfWeek" && firstSunday && /^L$/i.test(token)) continue
    const match = RANGE.exec(token)
    const bounds = match ? [match[1], match[2]].filter((part) => part && part !== "*") : []
    const numbers = bounds.map((part) => numberOf(part!, role))
    if (!match || (match[1] === "*" && match[2]) || numbers.includes(null)) {
      return `${label} cannot be "${token}". Use ${min} to ${max}${role === "month" ? " or JAN to DEC" : role === "dayOfWeek" ? " or SUN to SAT" : ""}, such as ${example}.`
    }
    const outside = numbers.find((number) => number! < min || number! > max)
    if (outside !== undefined) return `${label} ${outside} is out of range. Use ${min} to ${max}.`
    if (match[3] === "0") return `${label} has a step of 0. Use 1 or more, such as ${example}.`
  }
  return null
}

// quartz and aws number the week from sunday 1, everyone else from sunday 0
const shiftWeekday = (value: string) =>
  value
    .split(",")
    .map((token) => {
      if (/^L$/i.test(token)) return "6"
      const match = /^(\d)(?:-(\d))?(.*)$/.exec(token)
      if (!match) return token
      return `${Number(match[1]) - 1}${match[2] ? `-${Number(match[2]) - 1}` : ""}${match[3]}`
    })
    .join(",")

/** a start with a step gets its end, a wrapping range becomes a list, and sunday is only ever 0 */
function plainField(role: CronRole, value: string): string {
  const { min, max: top } = ROLES[role]
  const weekday = role === "dayOfWeek"
  const max = weekday ? 6 : top
  return value
    .split(",")
    .map((token) => {
      if (weekday && /^7(?!\d)/.test(token)) token = `0${token.slice(1)}`
      const match = RANGE.exec(token)
      if (!match || match[1] === "*") return token
      const start = numberOf(match[1], role)
      if (start === null) return token
      if (!match[2]) return match[3] ? `${start}-${max}/${match[3]}` : token
      const end = numberOf(match[2], role)
      if (end === null || (start <= end && end <= max)) return token
      const span = max - min + 1
      const values: number[] = []
      const last = end < start ? end + span : end
      for (let at = start; at <= last; at += Number(match[3] ?? 1)) {
        values.push(((at - min) % span) + min)
      }
      return values.join(",")
    })
    .join(",")
}

/** every number a plain field matches, or null for L, W and # */
export function valuesOf(role: CronRole, value: string): number[] | null {
  const { min } = ROLES[role]
  const max = role === "dayOfWeek" ? 6 : ROLES[role].max
  const found = new Set<number>()
  for (const token of value.split(",")) {
    const match = RANGE.exec(token)
    if (!match) return null
    const start = match[1] === "*" ? min : numberOf(match[1], role)
    if (start === null) return null
    const end = match[1] === "*" ? max : match[2] ? numberOf(match[2], role)! : start
    for (let at = start; at <= end; at += Number(match[3] ?? 1)) {
      found.add(role === "dayOfWeek" ? at % 7 : at)
    }
  }
  return [...found].sort((a, b) => a - b)
}

type Read = { ok: true; reading: CronReading } | { ok: false; error: string }

function guessDialect(words: string[]): CronDialect {
  if (words.length === 7) return "quartz"
  if (words.length !== 6) return "unix"
  if (words[3] === "?" || words[5] === "?") return "quartz"
  if (words[2] === "?" || words[4] === "?" || /^\d{4}\b/.test(words[5])) return "aws"
  return "seconds"
}

const FIELD_COUNT: Record<CronDialect, string> = {
  unix: "5 fields: minute, hour, day of month, month, day of week",
  seconds: "6 fields, starting with seconds",
  quartz: "6 or 7 fields, starting with seconds",
  aws: "6 fields, ending with the year",
}

/** reads an expression, a whole crontab line, a yaml line or cron(...) */
export function readCron(expression: string, dialect: CronDialect | "auto" = "auto"): Read {
  const text = expression
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^-? ?(?:cron|schedule) ?: ?/i, "")
    .replace(/ #.*$/, "")
    .replace(/^["'](.*)["']$/, "$1")
  if (!text) return { ok: false, error: "Enter a cron expression, such as 0 9 * * 1-5." }

  const wrapped = /^cron\((.*)\)$/i.exec(text)
  let words = (wrapped ? wrapped[1] : text).trim().split(" ")
  let command: string | null = null
  if (words[0].startsWith("@")) {
    const macro = CRON_MACROS[words[0].toLowerCase()]
    if (!macro) {
      return {
        ok: false,
        error: `${words[0]} is not a macro. Use ${Object.keys(CRON_MACROS).join(", ")} or @reboot.`,
      }
    }
    command = words.slice(1).join(" ") || null
    words = macro.split(" ")
  } else if (dialect === "unix" || dialect === "auto") {
    const extra = words.slice(5, 7)
    const isLine = words.length > 5 && (words.length > 7 || !extra.every(isFieldShaped))
    if (isLine) {
      command = words.slice(5).join(" ")
      words = words.slice(0, 5)
    }
  }

  const used = wrapped ? "aws" : dialect === "auto" ? guessDialect(words) : dialect
  const layout = LAYOUT[used][words.length]
  if (!layout) {
    const count = `${words.length} field${words.length === 1 ? "" : "s"}`
    return {
      ok: false,
      error:
        dialect === "auto" && !wrapped
          ? `This has ${count}. A cron expression has ${FIELD_COUNT.unix}. It can also be a macro such as @daily.`
          : `This has ${count}. ${DIALECT_LABEL[used].split(",")[0]} takes ${FIELD_COUNT[used]}.`,
    }
  }

  const spoken: CronFields = {
    second: "0",
    minute: "*",
    hour: "*",
    dayOfMonth: "*",
    month: "*",
    dayOfWeek: "*",
    year: "*",
  }
  const typed = layout.map((role, i) => ({ role, value: words[i] }))
  for (const { role, value } of typed) {
    const error = fieldError(role, value, used)
    if (error) return { ok: false, error }
    const shifted =
      role === "dayOfWeek" && (used === "quartz" || used === "aws") ? shiftWeekday(value) : value
    spoken[role] = value === "?" ? "*" : shifted.toUpperCase()
  }
  if (
    (used === "quartz" || used === "aws") &&
    spoken.dayOfMonth !== "*" &&
    spoken.dayOfWeek !== "*"
  ) {
    return {
      ok: false,
      error: `${DIALECT_LABEL[used]} takes only one of the two day fields. Put ? in the other.`,
    }
  }
  const fields = { ...spoken }
  for (const role of STANDARD) fields[role] = plainField(role, spoken[role])
  return { ok: true, reading: { dialect: used, typed, fields, spoken, command } }
}

/** the shortest standard form: seconds and year only when they say something */
export function joinFields(fields: CronFields): string {
  const { second, minute, hour, dayOfMonth, month, dayOfWeek, year } = fields
  const five = [minute, hour, dayOfMonth, month, dayOfWeek]
  if (year !== "*") return [second, ...five, year].join(" ")
  return (second === "0" ? five : [second, ...five]).join(" ")
}

// cronie sets DOM_STAR and DOW_STAR on a field's first character, so "*/2" counts as a star
const starred = (value: string) => value.startsWith("*")

export type DayRule = "either" | "both" | null

/** how the two day fields combine, when both say something */
export function dayRule({ dayOfMonth, dayOfWeek }: CronFields): DayRule {
  if (dayOfMonth === "*" || dayOfWeek === "*") return null
  return starred(dayOfMonth) || starred(dayOfWeek) ? "both" : "either"
}

function phrase(fields: CronFields): string {
  return cronstrue.toString(joinFields(fields), {
    throwExceptionOnParseError: true,
    use24HourTimeFormat: true,
    verbose: false,
  })
}

/** cronstrue says "and" between the day fields, where cron means "or" */
export function describeFields(spoken: CronFields): string {
  if (dayRule(spoken) !== "either") {
    const text = phrase(spoken)
    const daily = spoken.dayOfMonth === "*" && spoken.dayOfWeek === "*"
    return /^At [\d: and,]+$/.test(text) && daily ? `${text}, every day` : text
  }
  const open = { ...spoken, dayOfMonth: "*", month: "*", dayOfWeek: "*", year: "*" }
  const time = phrase(open)
  const after = (part: Partial<CronFields>) => phrase({ ...open, ...part }).slice(time.length)
  const days = after({ dayOfMonth: spoken.dayOfMonth })
  const weekdays = after({ dayOfWeek: spoken.dayOfWeek }).replace(/^, (?:only )?/, "")
  const rest = after({ month: spoken.month, year: spoken.year })
  return `${time}${days}, or ${weekdays}${rest}`
}

export function describeCron(expression: string): {
  description: string | null
  error: string | null
} {
  if (/^@reboot\b/i.test(expression.trim())) return { description: "Once at startup", error: null }
  const read = readCron(expression)
  if (!read.ok) return { description: null, error: read.error }
  try {
    return { description: describeFields(read.reading.spoken), error: null }
  } catch {
    return { description: null, error: "This expression could not be put into words." }
  }
}

/** the next runs of a schedule in a zone */
export function runsOf(fields: CronFields, timeZone: string, count: number, from: Date): Date[] {
  const project = (part: Partial<CronFields>) => {
    const wanted = { ...fields, ...part }
    const before = /^L-(\d+)$/i.exec(wanted.dayOfMonth)
    if (before) wanted.dayOfMonth = "L"
    return new Cron(joinFields(wanted), {
      timezone: timeZone,
      // the either rule is built by hand: croner's own drops a run on 1 march
      domAndDow: true,
      ...(before ? { dayOffset: -Number(before[1]) } : {}),
    }).nextRuns(count, from)
  }
  if (dayRule(fields) !== "either") return project({})
  const all = [...project({ dayOfWeek: "*" }), ...project({ dayOfMonth: "*" })]
  return [...new Map(all.map((date) => [date.getTime(), date])).values()]
    .sort((a, b) => a.getTime() - b.getTime())
    .slice(0, count)
}

export interface CronAnalysis {
  reading: CronReading | null
  // @reboot has no times, but it is not a mistake
  startup: boolean
  description: string | null
  error: string | null
  runs: Date[]
  // the expression is fine and still has no next run
  noRuns: string | null
}

export function analyzeCron(
  expression: string,
  options: {
    timeZone?: string
    count?: number
    from?: Date | null
    dialect?: CronDialect | "auto"
  } = {}
): CronAnalysis {
  const { timeZone = "UTC", count = 5, from = new Date(), dialect = "auto" } = options
  const nothing = { reading: null, startup: false, description: null, runs: [], noRuns: null }
  if (/^@reboot\b/i.test(expression.trim())) {
    return {
      ...nothing,
      startup: true,
      description: "Once at startup",
      error: null,
      noRuns: "@reboot runs once at startup, so it has no times to list.",
    }
  }
  const read = readCron(expression, dialect)
  if (!read.ok) return { ...nothing, error: read.error }
  const { reading } = read
  try {
    const description = describeFields(reading.spoken)
    const runs = from ? runsOf(reading.fields, timeZone, count, from) : []
    return {
      ...nothing,
      reading,
      description,
      error: null,
      runs,
      noRuns:
        from && runs.length === 0 ? "No date from now on matches this, so it never runs." : null,
    }
  } catch {
    return { ...nothing, error: "This mix of values is not one a cron can run." }
  }
}

const listOf = (items: string[]) =>
  items.length > 12
    ? `${items.slice(0, 6).join(", ")} ... ${items.at(-1)} (${items.length} values)`
    : items.join(", ")

/** what one field matches, in values rather than syntax */
export function fieldMeaning(role: CronRole, value: string): string {
  const unit = ROLES[role].label.toLowerCase().replace("day of month", "day")
  if (value === "*") return role === "dayOfWeek" ? "any day" : `every ${unit}`
  const values = valuesOf(role, value)
  if (values) {
    const names = values.map((at) =>
      role === "dayOfWeek" ? WEEKDAY_NAMES[at] : role === "month" ? MONTHS[at - 1] : String(at)
    )
    const whole = values.length > 2 && values.at(-1)! - values[0] === values.length - 1
    return whole ? `${names[0]} to ${names.at(-1)}` : listOf(names)
  }
  return value
    .split(",")
    .map((token) => {
      const weekday = (text: string) => WEEKDAY_NAMES[numberOf(text, "dayOfWeek")! % 7]
      const nth = /^(\w+)#(\d)$/.exec(token)
      if (nth) return `${ORDINALS[Number(nth[2]) - 1]} ${weekday(nth[1])} of the month`
      if (role === "dayOfWeek" && /.L$/.test(token)) return `last ${weekday(token.slice(0, -1))}`
      if (token === "L") return "last day of the month"
      if (token === "LW") return "last Monday to Friday of the month"
      if (token.startsWith("L-")) return `${token.slice(2)} days before the last`
      if (token.endsWith("W")) return `Monday to Friday nearest day ${token.slice(0, -1)}`
      return token
    })
    .join(", ")
}

export const roleLabel = (role: CronRole) => ROLES[role].label

/** the traps in an expression that is valid but may not mean what was wanted */
export function cronWarnings(reading: CronReading): Finding[] {
  const { fields, spoken, dialect } = reading
  const found: Finding[] = []
  const hours = valuesOf("hour", fields.hour) ?? []
  if (fields.minute === "*" && fields.hour !== "*" && fields.second === "0") {
    found.push({
      id: "every-minute",
      severity: "risk",
      title: `This runs ${60 * hours.length} times a day, once a minute while the hour matches`,
      why: "A * in the minute field means all 60 minutes. To run once, put a number there.",
      fix: joinFields({ ...spoken, minute: "0" }),
    })
  }
  const rule = dayRule(fields)
  if (rule === "either") {
    found.push({
      id: "day-rule",
      severity: "risk",
      title: "Either day field is enough to run it",
      why: `When both are set, cron runs on days that match one or the other, not only on days that match both. Spring needs both to match.`,
    })
  } else if (rule === "both") {
    found.push({
      id: "day-rule",
      severity: "info",
      title: "Both day fields have to match",
      why: "Linux cron combines them because one starts with *. Kubernetes and GitHub may run it when either matches, so avoid setting both.",
    })
  }
  for (const [role, size, unit] of [
    ["second", 60, "second"],
    ["minute", 60, "minute"],
    ["hour", 24, "hour"],
  ] as const) {
    const step = /^\*\/(\d+)$/.exec(fields[role])
    const every = Number(step?.[1] ?? 1)
    if (every > 1 && every < size && size % every !== 0) {
      const last = Math.floor((size - 1) / every) * every
      const gap = size - last
      found.push({
        id: `uneven-${role}`,
        severity: "info",
        title: `The gap is not always ${every} ${unit}s`,
        why: `*/${every} starts again from 0, so the run at ${last} is followed by one ${gap} ${unit}${gap === 1 ? "" : "s"} later.`,
      })
    }
  }
  if (/^\*\/(?!1$)\d+$/.test(fields.dayOfMonth)) {
    found.push({
      id: "uneven-day",
      severity: "info",
      title: "The count of days starts again on the 1st",
      why: "Two runs can fall closer together than the step where one month ends and the next begins.",
    })
  }
  const days = valuesOf("dayOfMonth", fields.dayOfMonth)
  const months = valuesOf("month", fields.month) ?? []
  const longest = Math.max(
    ...months.map((month) => new Date(Date.UTC(2028, month, 0)).getUTCDate())
  )
  if (days && days[0] > 28 && days[0] <= longest && months.some((month) => month !== 1)) {
    const short = months.some((month) => new Date(Date.UTC(2027, month, 0)).getUTCDate() < days[0])
    if (short) {
      found.push({
        id: "short-months",
        severity: "risk",
        title: `Months without a day ${days[0]} are skipped`,
        why: "Where the scheduler supports it, L means the last day of any month.",
        ...(days[0] === 31 ? { fix: joinFields({ ...spoken, dayOfMonth: "L" }) } : {}),
      })
    }
  }
  if (reading.typed.some(({ value }) => /(?:^|,)[a-z\d]+\/\d/i.test(value))) {
    found.push({
      id: "open-step",
      severity: "improve",
      title: "Some crons refuse a step without a range",
      why: "This form says the same and is accepted everywhere.",
      fix: joinFields(fields),
    })
  }
  if (dialect === "seconds" && /\d/.test(fields.dayOfWeek.replace(/#\d|\/\d/g, ""))) {
    found.push({
      id: "weekday-count",
      severity: "info",
      title: "Weekdays were read with Sunday as 0",
      why: "Quartz counts Sunday as 1. If this runs there, choose Quartz as the format.",
    })
  }
  return found
}

const clockAt = (wallMs: number) => {
  const date = new Date(wallMs)
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}

/** clock changes in the next year that touch this schedule */
export function dstNotes(
  fields: CronFields,
  timeZone: string,
  from: Date,
  lastShown: Date | undefined
): Finding[] {
  const start = from.getTime()
  const changes = zoneChanges(start, start + 370 * 86_400_000, timeZone, 2)
  return changes.flatMap((change): Finding[] => {
    const day = sayInZone(change.at, timeZone).split(",")[0]
    const forward = change.afterMs > change.beforeMs
    const first = change.at + Math.min(change.beforeMs, change.afterMs)
    const last = change.at + Math.max(change.beforeMs, change.afterMs)
    if (!starred(fields.hour)) {
      // the wall clock treated as utc, so the missing or repeated hour is an ordinary hour
      const [hit] = runsOf(fields, "UTC", 1, new Date(first - 1000))
      if (hit && hit.getTime() < last) {
        const time = clockAt(hit.getTime())
        return [
          {
            id: `dst-${change.at}`,
            severity: "risk",
            title: forward ? `${time} does not exist on ${day}` : `${time} happens twice on ${day}`,
            why: forward
              ? `Clocks jump from ${clockAt(first)} to ${clockAt(last)}. Linux cron runs a job set for one time right after the jump. Other schedulers may skip it.`
              : `Clocks go back from ${clockAt(last)} to ${clockAt(first)}. Linux cron runs a job set for one time once. Other schedulers may run it twice.`,
          },
        ]
      }
    }
    if (!lastShown || change.at > lastShown.getTime() || starred(fields.hour)) return []
    return [
      {
        id: `dst-${change.at}`,
        severity: "info",
        title: `Clocks ${forward ? "go forward" : "go back"} on ${day}`,
        why: "The runs keep their local time, so their UTC time moves.",
      },
    ]
  })
}

export function formatRelativeMs(ms: number): string {
  const units: Array<[number, string]> = [
    [86_400_000, "d"],
    [3_600_000, "h"],
    [60_000, "m"],
    [1000, "s"],
  ]
  let left = Math.abs(ms)
  const chunks: string[] = []
  for (const [size, suffix] of units) {
    const value = Math.floor(left / size)
    left -= value * size
    if (value === 0 && chunks.length === 0) continue
    chunks.push(`${value}${suffix}`)
    if (chunks.length === 2) break
  }
  if (chunks.length === 0) return "now"
  return ms < 0 ? `${chunks.join(" ")} ago` : `in ${chunks.join(" ")}`
}
