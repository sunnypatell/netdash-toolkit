import {
  WEEKDAYS,
  dayRule,
  joinFields,
  readCron,
  valuesOf,
  type CronFields,
  type CronReading,
} from "@/lib/cron"
import { pad } from "@/lib/timezones"

// the handful of schedules people build most, as choices instead of syntax
export type SimpleCron =
  | { every: "minutes"; step: number }
  | { every: "hours"; step: number; minute: number }
  | { every: "day"; hour: number; minute: number }
  | { every: "week"; days: number[]; hour: number; minute: number }
  | { every: "month"; day: number | "L"; hour: number; minute: number }

export const MINUTE_STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12]

/** numbers as cron writes them: runs of three or more become a range */
function compress(values: number[], name: (value: number) => string, join = "-"): string {
  const groups: number[][] = []
  for (const value of values) {
    const last = groups.at(-1)
    if (last && last.at(-1) === value - 1) last.push(value)
    else groups.push([value])
  }
  return groups
    .flatMap((group) =>
      group.length > 2 ? [`${name(group[0])}${join}${name(group.at(-1)!)}`] : group.map(name)
    )
    .join(",")
}

const step = (size: number) => (size === 1 ? "*" : `*/${size}`)

export function writeSimple(schedule: SimpleCron): string {
  switch (schedule.every) {
    case "minutes":
      return `${step(schedule.step)} * * * *`
    case "hours":
      return `${schedule.minute} ${step(schedule.step)} * * *`
    case "day":
      return `${schedule.minute} ${schedule.hour} * * *`
    case "week":
      return `${schedule.minute} ${schedule.hour} * * ${compress([...schedule.days].sort(), String) || "*"}`
    case "month":
      return `${schedule.minute} ${schedule.hour} ${schedule.day} * *`
  }
}

/** the choices an expression came from, or null when it says more than they can */
export function readSimple(expression: string): SimpleCron | null {
  const read = readCron(expression)
  if (!read.ok || read.reading.command) return null
  const { second, minute, hour, dayOfMonth, month, dayOfWeek, year } = read.reading.fields
  if (second !== "0" || month !== "*" || year !== "*") return null
  const anyDay = dayOfMonth === "*" && dayOfWeek === "*"
  const stepOf = (value: string) =>
    value === "*" ? 1 : Number(/^\*\/(\d+)$/.exec(value)?.[1] ?? 0)
  const one = (value: string) => (/^\d+$/.test(value) ? Number(value) : null)

  if (hour === "*" && anyDay && MINUTE_STEPS.includes(stepOf(minute))) {
    return { every: "minutes", step: stepOf(minute) }
  }
  const at = one(minute)
  if (at === null) return null
  if (anyDay && HOUR_STEPS.includes(stepOf(hour))) {
    return { every: "hours", step: stepOf(hour), minute: at }
  }
  const time = one(hour)
  if (time === null) return null
  const clock = { hour: time, minute: at }
  if (anyDay) return { every: "day", ...clock }
  if (dayOfWeek === "*") {
    if (dayOfMonth === "L") return { every: "month", day: "L", ...clock }
    const day = one(dayOfMonth)
    return day === null ? null : { every: "month", day, ...clock }
  }
  const days = dayOfMonth === "*" ? valuesOf("dayOfWeek", dayOfWeek) : null
  return days ? { every: "week", days, ...clock } : null
}

export interface Elsewhere {
  system: string
  // ready to paste, or null when the system cannot say this
  text: string | null
  note: string
}

const isPlain = (fields: CronFields) =>
  valuesOf("dayOfMonth", fields.dayOfMonth) !== null &&
  valuesOf("dayOfWeek", fields.dayOfWeek) !== null

const weekdayNumber = (token: string) =>
  /^\d$/.test(token) ? Number(token) % 7 : WEEKDAYS.indexOf(token)

/** quartz and aws need `?` in one day field, so a pair becomes two schedules */
function questionForms(fields: CronFields): CronFields[] {
  const days = valuesOf("dayOfWeek", fields.dayOfWeek)
  const dayOfWeek = days
    ? compress(days, (day) => WEEKDAYS[day])
    : fields.dayOfWeek.replace(/^(\d|[A-Z]{3})/, (day) => String(weekdayNumber(day) + 1))
  if (fields.dayOfWeek === "*") return [{ ...fields, dayOfWeek: "?" }]
  const weekly = { ...fields, dayOfMonth: "?", dayOfWeek }
  return fields.dayOfMonth === "*" ? [weekly] : [{ ...fields, dayOfWeek: "?" }, weekly]
}

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function systemdPart(role: "month" | "dayOfMonth" | "hour" | "minute" | "second", value: string) {
  if (value === "*") return "*"
  const values = valuesOf(role, value)
  if (!values) return null
  const every = /^\*\/(\d+)$/.exec(value)
  if (every) return `${pad(values[0])}/${every[1]}`
  return compress(values, (part) => pad(part), "..")
}

function systemdDays(fields: CronFields): { weekday: string; day: string } | null {
  const nth = /^([A-Z]{3}|\d)#([1-5])$/.exec(fields.dayOfWeek)
  const last = /^([A-Z]{3}|\d)L$/.exec(fields.dayOfWeek)
  const nameOf = (token: string) => WEEK[weekdayNumber(token)]
  if ((nth || last) && fields.dayOfMonth !== "*") return null
  if (nth) {
    const first = (Number(nth[2]) - 1) * 7 + 1
    const end = Math.min(first + 6, 31)
    return { weekday: nameOf(nth[1]), day: `${pad(first)}..${pad(end)}` }
  }
  // the last seven days hold exactly one of each weekday
  if (last) return { weekday: nameOf(last[1]), day: "~07/1" }

  const days = valuesOf("dayOfWeek", fields.dayOfWeek)
  const before = /^L(?:-(\d+))?$/.exec(fields.dayOfMonth)
  const day = before
    ? `~${pad(Number(before[1] ?? 0) + 1)}`
    : systemdPart("dayOfMonth", fields.dayOfMonth)
  if (!days || day === null) return null
  // systemd's week starts on monday
  const week = days.map((value) => (value + 6) % 7).sort((a, b) => a - b)
  const weekday = fields.dayOfWeek === "*" ? "" : compress(week, (at) => WEEK[(at + 1) % 7], "..")
  return { weekday, day }
}

function onCalendar(fields: CronFields, timeZone: string): string | null {
  const days = systemdDays(fields)
  const [month, hour, minute, second] = (["month", "hour", "minute", "second"] as const).map(
    (role) => systemdPart(role, fields[role])
  )
  if (!days || month === null || hour === null || minute === null || second === null) return null
  const year = fields.year === "*" ? "*" : /^\d{4}$/.test(fields.year) ? fields.year : null
  if (year === null) return null
  const date = days.day.startsWith("~")
    ? `${year}-${month}${days.day}`
    : `${year}-${month}-${days.day}`
  return `OnCalendar=${days.weekday ? `${days.weekday} ` : ""}${date} ${hour}:${minute}:${second} ${timeZone}`
}

// aws documents 0/15 and lists, and says nothing about a step inside a range
function awsField(role: "minute" | "hour" | "dayOfMonth" | "month", value: string): string {
  const every = /^\*\/(\d+)$/.exec(value)
  if (every) return `${role === "minute" || role === "hour" ? 0 : 1}/${every[1]}`
  return value.includes("/") ? (valuesOf(role, value)?.join(",") ?? value) : value
}

const UTC = /^(?:Etc\/)?(?:UTC|GMT)$/

/** the same schedule in the words of the systems people run it on */
export function elsewhere({ fields }: CronReading, timeZone: string): Elsewhere[] {
  const five = joinFields({ ...fields, second: "0", year: "*" })
  const blocked =
    fields.second !== "0"
      ? "It has no seconds: once a minute is the most often it can run."
      : fields.year !== "*"
        ? "It has no year field."
        : !isPlain(fields)
          ? "It has no L, W or #. Run it more often and check the date in the job."
          : null
  const minutes = valuesOf("minute", fields.minute) ?? []
  const closest = Math.min(
    ...minutes.map((minute, i) => (minutes[i + 1] ?? minutes[0] + 60) - minute)
  )
  const both = dayRule(fields) === "both"
  const differs = both ? " It may run when either day field matches." : ""
  const zone = UTC.test(timeZone) ? null : timeZone

  const eitherDay: CronFields[] =
    dayRule(fields) === "either"
      ? [
          { ...fields, dayOfWeek: "*" },
          { ...fields, dayOfMonth: "*" },
        ]
      : [fields]
  const timers = eitherDay.map((part) => onCalendar(part, timeZone))
  const forms = questionForms(fields)
  const pair = forms.length > 1
  const aws =
    fields.second === "0" && !both && !/^L-/.test(fields.dayOfMonth) && fields.dayOfMonth !== "LW"

  return [
    {
      system: "Crontab",
      text: blocked ? null : five,
      note: blocked ?? "Runs in the server's own time zone.",
    },
    {
      system: "systemd timer",
      text: timers.includes(null) ? null : timers.join("\n"),
      note: timers.includes(null)
        ? "This day rule has no OnCalendar form."
        : "Check it with systemd-analyze calendar.",
    },
    {
      system: "Kubernetes CronJob",
      text: blocked ? null : `schedule: "${five}"${zone ? `\ntimeZone: "${zone}"` : ""}`,
      note: blocked ?? `Without timeZone it uses the control plane's zone.${differs}`,
    },
    {
      system: "GitHub Actions",
      text:
        blocked || closest < 5 ? null : `- cron: "${five}"${zone ? `\n  timezone: "${zone}"` : ""}`,
      note:
        blocked ??
        (closest < 5
          ? "It runs at most once every 5 minutes."
          : `UTC unless timezone is set. Runs can start late when GitHub is busy.${differs}`),
    },
    {
      system: "AWS EventBridge",
      text: aws
        ? forms
            .map(
              (form) =>
                `cron(${awsField("minute", form.minute)} ${awsField("hour", form.hour)} ${awsField("dayOfMonth", form.dayOfMonth)} ${awsField("month", form.month)} ${form.dayOfWeek} ${form.year})`
            )
            .join("\n")
        : null,
      note: aws
        ? `${pair ? "Two schedules, one for each day field. " : ""}Rules run in UTC. EventBridge Scheduler takes a time zone.`
        : fields.second !== "0"
          ? "It has no seconds: once a minute is the most often it can run."
          : "It has no form for this day rule.",
    },
    {
      system: "Quartz",
      text: both
        ? null
        : forms
            .map(
              (form) =>
                `${form.second} ${form.minute} ${form.hour} ${form.dayOfMonth} ${form.month} ${form.dayOfWeek}${form.year === "*" ? "" : ` ${form.year}`}`
            )
            .join("\n"),
      note: both
        ? "It has no form for this day rule."
        : pair
          ? "Two triggers, one for each day field."
          : "Uses the zone set on the trigger.",
    },
  ]
}
