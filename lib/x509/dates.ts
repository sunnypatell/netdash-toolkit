const DAY = 86_400_000

const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

const minute = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
})

export const formatDay = (at: number) => day.format(at)
export const formatMinute = (at: number) => `${minute.format(at)} UTC`

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

// whole days left, negative once it is over
export const daysBetween = (from: number, to: number) => Math.floor((to - from) / DAY)

export type DateState = "early" | "expired" | "soon" | "current"

interface Validity {
  validFrom: number
  validTo: number
}

// a 90-day certificate is renewed at 30 days and a 6-day one at 2, so "soon" follows the lifetime
export function dateState({ validFrom, validTo }: Validity, now: number): DateState {
  if (now < validFrom) return "early"
  if (now > validTo) return "expired"
  return validTo - now < Math.min((validTo - validFrom) / 4, 21 * DAY) ? "soon" : "current"
}

export const lifetimeDays = ({ validFrom, validTo }: Validity) =>
  Math.ceil((validTo - validFrom) / DAY)

function hoursLeft(ms: number) {
  const hours = Math.floor(ms / 3_600_000)
  return hours < 1 ? "less than an hour" : plural(hours, "more hour", "more hours")
}

// a clause that starts a sentence: "Valid for 61 more days"
export function validityText(validity: Validity, now: number): string {
  const { validFrom, validTo } = validity
  if (now < validFrom) {
    const wait = daysBetween(now, validFrom)
    return `Not valid until ${formatMinute(validFrom)}${wait > 0 ? `, ${plural(wait, "day")} from now` : ""}`
  }
  if (now > validTo) {
    const ago = daysBetween(validTo, now)
    return `Expired ${ago === 0 ? "within the last day" : `${plural(ago, "day")} ago`}, on ${formatDay(validTo)}`
  }
  const left = daysBetween(now, validTo)
  return left === 0
    ? `Valid for ${hoursLeft(validTo - now)}`
    : `Valid for ${plural(left, "more day", "more days")}`
}
