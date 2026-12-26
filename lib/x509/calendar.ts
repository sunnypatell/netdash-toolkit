import { formatDay } from "./dates"

export interface Expiry {
  host: string
  issuer: string
  validTo: number
  // stable per certificate, so importing the file again updates instead of duplicating
  id: string
}

const WARN_DAYS = 14
const DAY = 86_400_000

const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n")
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "")
const date = (at: number) => stamp(at).slice(0, 8)

// rfc 5545 3.1: at most 75 octets a line, continued with a space
function fold(line: string): string {
  const encoder = new TextEncoder()
  const parts: string[] = []
  let part = ""
  let size = 0
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (size + bytes > 74) {
      parts.push(part)
      part = ""
      size = 0
    }
    part += char
    size += bytes
  }
  return [...parts, part].join("\r\n ")
}

const MORNING = "PT9H"
const MORNING_BEFORE = "-PT15H"

function event(
  uid: string,
  at: number,
  now: number,
  summary: string,
  description: string,
  alarms: readonly string[] = [MORNING]
) {
  return [
    "BEGIN:VEVENT",
    `UID:${uid}@netdash`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART;VALUE=DATE:${date(at)}`,
    `DTEND;VALUE=DATE:${date(at + DAY)}`,
    `SUMMARY:${escape(summary)}`,
    `DESCRIPTION:${escape(description)}`,
    "TRANSP:TRANSPARENT",
    ...alarms.flatMap((trigger) => [
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER:${trigger}`,
      `DESCRIPTION:${escape(summary)}`,
      "END:VALARM",
    ]),
    "END:VEVENT",
  ]
}

// when the file says to renew, or null once that day is past
export const renewDay = (validTo: number, now: number) =>
  validTo - WARN_DAYS * DAY > now ? validTo - WARN_DAYS * DAY : null

// rfc 5280 writes "never" as the last second of 9999
export const neverExpires = (validTo: number) => validTo >= Date.UTC(9999, 0)

// two all-day entries per host: one with time left to act, one on the day itself
export function expiryCalendar(entries: readonly Expiry[], now: number): string {
  const lines = entries
    .filter(({ validTo }) => validTo > now && !neverExpires(validTo))
    .flatMap(({ host, issuer, validTo, id }) => {
      const detail = `Certificate for ${host} from ${issuer}, valid until ${formatDay(validTo)}.`
      const warnAt = renewDay(validTo, now)
      const key = `${id
        .replace(/[^0-9a-z]/gi, "")
        .slice(0, 32)
        .toLowerCase()}-${host}`
      return [
        ...(warnAt !== null
          ? event(`${key}-renew`, warnAt, now, `Renew the certificate for ${host}`, detail)
          : []),
        // it may end before nine on the day itself
        ...event(`${key}-expiry`, validTo, now, `Certificate for ${host} expires`, detail, [
          MORNING_BEFORE,
          MORNING,
        ]),
      ]
    })
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//NetDash//Certificate expiry//EN",
      "CALSCALE:GREGORIAN",
      ...lines,
      "END:VCALENDAR",
    ]
      .map(fold)
      .join("\r\n") + "\r\n"
  )
}
