// the base cronstrue entry on purpose: cronstrue/i18n drags in 31kB of locales nothing here shows
import { Cron } from "croner"
import cronstrue from "cronstrue"
import type { Finding } from "@/lib/findings"
import { pad, sayInZone, zoneChanges, zonedParts } from "@/lib/timezones"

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

// quartz and aws number the week from sunday 1, everyone else from sunday 0
const sundayIsOne = (dialect: CronDialect) => dialect === "quartz" || dialect === "aws"

/** why a field cannot mean anything, or null */
function fieldError(role: CronRole, value: string, dialect: CronDialect): string | null {
  const { label, max, example } = ROLES[role]
  const firstSunday = sundayIsOne(dialect)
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
    // quartz and aws have no 0, but SUN is fine there
    const outside = bounds.find((part) => Number(part) < min || Number(part) > max)
    if (outside !== undefined) return `${label} ${outside} is out of range. Use ${min} to ${max}.`
    if (match[3] === "0") return `${label} has a step of 0. Use 1 or more, such as ${example}.`
    // quartz checks the step only where no range is given
    if (dialect === "quartz" && role !== "year" && !match[2] && Number(match[3]) > max) {
      return `Quartz refuses a step of ${match[3]} in the ${label.toLowerCase()} field. Use 1 to ${max}.`
    }
  }
  if (!value.includes(",")) return null
  // quartz refuses 2#1,2#3 and 2L,6L, and runs 2,4#2 on one day only. aws documents only the # case
  const alone =
    role === "dayOfMonth" ? /W/i : !firstSunday ? null : dialect === "quartz" ? /[#L]/i : /#/
  const mark = day && alone?.exec(value)?.[0].toUpperCase()
  return mark
    ? `A day with ${mark} has to stand alone and not in a list. Write one schedule for each day.`
    : null
}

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

/** a step that leaves its field or range at once, so only the first value is left */
function isLongStep(role: CronRole, token: string): boolean {
  const match = RANGE.exec(token)
  if (!match?.[3]) return false
  const { min, max } = ROLES[role]
  const top = role === "dayOfWeek" ? 6 : max
  const start = match[1] === "*" ? min : numberOf(match[1], role)!
  const end = match[2] ? numberOf(match[2], role)! : top
  return Number(match[3]) > end - start + (end < start ? top - min + 1 : 0)
}

/** cron runs a long step at its first value, where the libraries here refuse it */
const realSteps = (role: CronRole, value: string) =>
  value
    .split(",")
    .map((token) => {
      if (!isLongStep(role, token)) return token
      if (!token.startsWith("*")) return token.split(/[-/]/)[0]
      // a day field keeps its star, which decides how the two combine
      return { dayOfMonth: "*/31", dayOfWeek: "*/7" }[role as string] ?? String(ROLES[role].min)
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
      if (weekday) token = token.replace(/^7-7/, "0-0").replace(/^7(?!\d)/, "0")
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
    const shifted = role === "dayOfWeek" && sundayIsOne(used) ? shiftWeekday(value) : value
    spoken[role] = value === "?" ? "*" : realSteps(role, shifted.toUpperCase())
  }
  if (sundayIsOne(used) && spoken.dayOfMonth !== "*" && spoken.dayOfWeek !== "*") {
    return {
      ok: false,
      error: `${DIALECT_LABEL[used]} takes only one of the two day fields. Put ? in the other.`,
    }
  }
  const fields = { ...spoken }
  for (const role of STANDARD) fields[role] = plainField(role, spoken[role])
  return { ok: true, reading: { dialect: used, typed, fields, spoken, command } }
}

/** quartz and aws want ? in one day field, which one written for other systems may lack */
const lacksMark = ({ dialect, typed }: CronReading) =>
  sundayIsOne(dialect) && !typed.some(({ value }) => value === "?")

/** the same line with some fields changed, in the format it was read from */
function rewrite(reading: CronReading, change: Partial<CronFields>): string {
  const { dialect, typed, spoken } = reading
  const own = sundayIsOne(dialect)
    ? Object.fromEntries(typed.map((f) => [f.role, f.value]))
    : spoken
  const fields: Partial<CronFields> = { ...own, ...change }
  if (lacksMark(reading)) fields[fields.dayOfWeek === "*" ? "dayOfWeek" : "dayOfMonth"] = "?"
  const line = typed.map(({ role }) => fields[role]).join(" ")
  return dialect === "aws" ? `cron(${line})` : line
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

// plain days stay together, while L, W and # each stand alone where a system takes one at a time
function dayRules(role: "dayOfMonth" | "dayOfWeek", value: string): string[] {
  const tokens = [...new Set(value.split(","))]
  const plain = tokens.filter((token) => valuesOf(role, token) !== null)
  const special = tokens.filter((token) => valuesOf(role, token) === null)
  return plain.length > 0 ? [plain.join(","), ...special] : special
}

/** one schedule for each day rule that is enough to run it */
export function perDayRule(fields: CronFields): CronFields[] {
  if (dayRule(fields) === "both") return [fields]
  const open = { ...fields, dayOfMonth: "*", dayOfWeek: "*" }
  const parts = (["dayOfMonth", "dayOfWeek"] as const).flatMap((role) =>
    fields[role] === "*"
      ? []
      : dayRules(role, fields[role]).map((day) => ({ ...open, [role]: day }))
  )
  return parts.length > 0 ? parts : [fields]
}

function phrase(fields: CronFields): string {
  const dayOfMonth = fields.dayOfMonth.replace("*/31", "1")
  const dayOfWeek = fields.dayOfWeek.replace("*/7", "0")
  return cronstrue.toString(joinFields({ ...fields, dayOfMonth, dayOfWeek }), {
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

const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** the next runs of a schedule in a zone */
export function runsOf(fields: CronFields, timeZone: string, count: number, from: Date): Date[] {
  const project = (part: CronFields) => {
    const wanted = { ...part }
    const before = /^L-(\d+)$/i.exec(wanted.dayOfMonth)
    const back = Number(before?.[1] ?? 0)
    if (before) {
      const months = valuesOf("month", wanted.month) ?? []
      const long = months.filter((month) => daysIn(2028, month) > back)
      if (long.length === 0) return []
      wanted.month = long.join(",")
      wanted.dayOfMonth = "L"
      // croner tests the weekday of the last day, before it counts back
      const days = wanted.dayOfWeek === "*" ? null : valuesOf("dayOfWeek", wanted.dayOfWeek)
      if (days) wanted.dayOfWeek = days.map((day) => (day + back) % 7).join(",")
    }
    const job = new Cron(joinFields(wanted), {
      timezone: timeZone,
      // the either rule is built by hand: croner's own drops a run on 1 march
      domAndDow: true,
      ...(before ? { dayOffset: -back } : {}),
    })
    if (!before) return job.nextRuns(count, from)
    const runs: Date[] = []
    let next = job.nextRun(from)
    while (next && runs.length < count) {
      const { year, month, day } = zonedParts(next.getTime(), timeZone)
      const real = day === daysIn(year, month) - back
      if (real) runs.push(next)
      // croner counts L-28 in a february of 28 days back into january
      next = job.nextRun(real ? next : new Date(next.getTime() + 86_400_000))
    }
    return runs
  }
  const all = perDayRule(fields).flatMap(project)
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

const NEXT_UP: Partial<Record<CronRole, string>> = {
  second: "minute",
  minute: "hour",
  hour: "day",
  dayOfMonth: "month",
  month: "year",
  dayOfWeek: "week",
}
const WHOLE: Partial<Record<CronRole, number>> = {
  second: 60,
  minute: 60,
  hour: 24,
  month: 12,
  dayOfWeek: 7,
}

// ranges such as 22-2
const backwardsIn = (role: CronRole, value: string) =>
  value.split(",").filter((token) => {
    const match = RANGE.exec(token)
    const [low, high] = [match?.[1], match?.[2]].map((part) => numberOf(part ?? "", role))
    return low !== null && high !== null && low > high
  })

/** the traps in an expression that is valid but may not mean what was wanted */
export function cronWarnings(reading: CronReading): Finding[] {
  const { fields, dialect } = reading
  const found: Finding[] = []
  const hours = valuesOf("hour", fields.hour) ?? []
  if (lacksMark(reading)) {
    found.push({
      id: "question-mark",
      severity: "risk",
      title: `${DIALECT_LABEL[dialect]} refuses this without a ? in one day field`,
      why: "It takes only one of the two day fields, and the other has to be ? and not *.",
      fix: rewrite(reading, {}),
    })
  }
  if (fields.minute === "*" && fields.hour !== "*" && fields.second === "0") {
    found.push({
      id: "every-minute",
      severity: "risk",
      title: `This runs ${60 * hours.length} times a day, once a minute while the hour matches`,
      why: "A * in the minute field means all 60 minutes. To run once, put a number there.",
      fix: rewrite(reading, { minute: "0" }),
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
  for (const { role, value } of reading.typed) {
    const tokens = value.split(",")
    const plain = role === "dayOfWeek" && sundayIsOne(dialect) ? shiftWeekday(value) : value
    const values = plain.split(",")
    const at = values.findIndex((token) => isLongStep(role, token))
    const long = tokens[at]
    const every = long?.split("/")[1]
    // */60 does run every 60 minutes, and no month is always 31 days
    if (long && role !== "year" && Number(every) !== WHOLE[role]) {
      const only = fieldMeaning(role, plainField(role, realSteps(role, values[at].toUpperCase())))
      const unit = role.startsWith("day") ? "day" : role
      found.push({
        id: `long-step-${role}`,
        severity: "risk",
        title: `This does not run every ${every} ${unit}s`,
        why: `The count starts again every ${NEXT_UP[role]}, so ${long} means only ${/^\d/.test(only) ? `${unit} ` : ""}${only}.`,
      })
    }
    const backwards = backwardsIn(role, value)[0]
    // quartz documents 22-2 as a range over midnight
    if (backwards && (dialect === "unix" || dialect === "seconds")) {
      const toSunday = role === "dayOfWeek" && /-(?:0|SUN)\b/i.test(backwards)
      // debian reads no value at all from such a field
      const empty = (field: { role: CronRole; value: string }) =>
        backwardsIn(field.role, field.value).length === field.value.split(",").length
      // when neither day field starts with *, the other one is enough to run it
      const otherDay = reading.typed.some(
        (field) =>
          field.role !== role &&
          field.role.startsWith("day") &&
          !starred(field.value) &&
          !empty(field)
      )
      const never = empty({ role, value }) && !(role.startsWith("day") && otherDay)
      found.push({
        id: `backwards-${role}`,
        severity: "risk",
        title:
          dialect === "unix"
            ? `${backwards} may ${never ? "never run" : "be skipped"}`
            : `Some schedulers refuse ${backwards}`,
        why: [
          toSunday
            ? "Sunday counts as 0, so this range runs backwards."
            : "This range runs backwards.",
          dialect === "unix" &&
            `Debian and Ubuntu accept it without an error and ${never ? "never run the job" : `skip those ${role.startsWith("day") ? "day" : role}s`}. Kubernetes refuses it.`,
          "This form means the same and is accepted everywhere.",
        ]
          .filter(Boolean)
          .join(" "),
        fix: rewrite(reading, fields),
      })
    }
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
  if (/^\*\/(?!1$|31$)\d+$/.test(fields.dayOfMonth)) {
    found.push({
      id: "uneven-day",
      severity: "info",
      title: "The count of days starts again on the 1st",
      why: "Two runs can fall closer together than the step where one month ends and the next begins.",
    })
  }
  const days = valuesOf("dayOfMonth", fields.dayOfMonth)
  const months = valuesOf("month", fields.month) ?? []
  const longest = Math.max(...months.map((month) => daysIn(2028, month)))
  if (days && days[0] > 28 && days[0] <= longest && months.some((month) => month !== 1)) {
    const short = months.some((month) => daysIn(2027, month) < days[0])
    if (short) {
      found.push({
        id: "short-months",
        severity: "risk",
        title: `Months without a day ${days[0]} are skipped`,
        why: "Where the scheduler supports it, L means the last day of any month.",
        ...(days[0] === 31 ? { fix: rewrite(reading, { dayOfMonth: "L" }) } : {}),
      })
    }
  }
  // quartz and aws document 0/15
  if (
    !sundayIsOne(dialect) &&
    reading.typed.some(({ value }) => /(?:^|,)[a-z\d]+\/\d/i.test(value))
  ) {
    found.push({
      id: "open-step",
      severity: "improve",
      title: "Some crons refuse a step without a range",
      why: "This form says the same and is accepted everywhere.",
      fix: rewrite(reading, fields),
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
