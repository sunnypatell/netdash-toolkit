import { isUnread, type BulkRow, type Registration } from "@/lib/net/rdap/registration"
import { contactName, type ParsedContact } from "@/lib/rdap"

const DAY = 86_400_000

// close enough to expiry that someone should act on it today
export const EXPIRY_WARNING_DAYS = 30

const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})

export const formatDay = (at: string | number) => day.format(new Date(at))

// calendar days in utc, the way formatDay writes the date beside them
export const daysLeft = (at: string | number, now = Date.now()) =>
  Math.floor(new Date(at).getTime() / DAY) - Math.floor(now / DAY)

const plural = (count: number, unit: string) =>
  `${count.toLocaleString("en")} ${unit}${count === 1 ? "" : "s"}`

export function describeDaysLeft(days: number): string {
  if (days === 0) return "today"
  return days > 0 ? `in ${plural(days, "day")}` : `${plural(-days, "day")} ago`
}

export function describeAge(iso: string, now = Date.now()): string {
  const from = new Date(iso)
  const to = new Date(now)
  const days = Math.floor((now - from.getTime()) / DAY)
  if (days < 0) return "in the future"
  const months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
    (to.getUTCMonth() - from.getUTCMonth()) -
    (to.getUTCDate() < from.getUTCDate() ? 1 : 0)
  if (months < 2) return `${plural(days, "day")} old`
  if (months < 24) return `${plural(months, "month")} old`
  return `${plural(Math.floor(months / 12), "year")} old`
}

// a stand-in is not the owner, but "Example Private Limited" is
export const isPrivacyService = (contact: ParsedContact) =>
  /privacy|proxy|whoisguard|\bprivate\b(?! (?:limited|ltd|bank|equity))/i.test(
    `${contact.organization ?? ""} ${contact.name ?? ""}`
  )

// company names often bring their own full stop
export const endSentence = (text: string) => (text.endsWith(".") ? text : `${text}.`)

export const missingHolder = ({ withheld, partial }: Registration): string =>
  withheld.length > 0 ? "Held back" : partial ? "Not passed on" : "Not published"

export interface Flag {
  tone: "watch" | "bad"
  // two or three words on what needs attention
  label: string
}

export interface Verdict {
  // follows the domain name: "is registered through ..."
  text: string
  flag?: Flag
}

// deleted or about to be, so its expiry date no longer means anything
const LEAVING = ["pending delete", "redemption period", "pending restore"]
const isLeaving = ({ status }: Registration) => status.some((code) => LEAVING.includes(code))

// what the status codes say about the name's future, whatever its expiry date is
export function statusFlag(record: Registration): (Flag & { text: string }) | undefined {
  const { status } = record
  if (record.state !== "registered") return undefined
  // epp keeps "pending delete" beside these two, and then theirs is the one that counts
  if (status.includes("pending restore")) {
    return {
      tone: "bad",
      label: "Being restored",
      text: "It has been deleted, and the last owner has asked for it back.",
    }
  }
  if (status.includes("redemption period")) {
    return {
      tone: "bad",
      label: "Deleted",
      text: "It has been deleted, and only the last owner can still get it back.",
    }
  }
  if (status.includes("pending delete")) {
    return {
      tone: "bad",
      label: "Being deleted",
      text: "It is about to be deleted and released.",
    }
  }
  if (status.some((code) => code.endsWith(" hold"))) {
    return { tone: "bad", label: "On hold", text: "It is on hold, so it does not resolve." }
  }
  if (status.includes("inactive")) {
    return {
      tone: "bad",
      label: "No name servers",
      text: "It has no name servers, so nothing on it resolves.",
    }
  }
  if (status.includes("auto renew period")) {
    return {
      tone: "watch",
      label: "Just auto-renewed",
      text: "It recently reached its expiry date and the registry renewed it, which the registrar can still undo.",
    }
  }
  return undefined
}

function expiryOf(record: Registration, now: number): Verdict {
  if (!record.expires) {
    return {
      text: record.unread?.includes("expires")
        ? "The record gives its expiry date in a form this page cannot read."
        : "No expiry date came with the record.",
    }
  }
  const days = daysLeft(record.expires, now)
  const when = `${formatDay(record.expires)}, ${describeDaysLeft(days)}`
  if (Date.parse(record.expires) < now) {
    return {
      text: `It expired on ${when}. The owner can usually still renew it for a few weeks.`,
      flag: { tone: "bad", label: "Expired" },
    }
  }
  return {
    text: `It expires on ${when}.`,
    flag: days <= EXPIRY_WARNING_DAYS ? { tone: "watch", label: "Expires soon" } : undefined,
  }
}

function describeRegistered(record: Registration, now: number): Verdict {
  const { holder } = record
  const owner = holder && !isPrivacyService(holder) ? contactName(holder) : undefined
  const through = record.registrar?.name ? ` through ${record.registrar.name}` : ""
  const start = endSentence(`is registered${owner ? ` to ${owner}` : ""}${through}`)
  const special = statusFlag(record)
  const expiry = expiryOf(record, now)
  if (!special) return { ...expiry, text: `${start} ${expiry.text}` }
  const { text, ...flag } = special
  return {
    text: [start, text, !isLeaving(record) && expiry.text].filter(Boolean).join(" "),
    flag,
  }
}

function describeMissing(record: Registration, tld: string): string {
  if (record.note) return `is not registered. ${record.note}.`
  const inDns = record.unconfirmed
    ? "DNS could not be asked to confirm that."
    : "It is not in DNS either."
  return record.via === "registry"
    ? `is not registered. The ${tld} registry has no record of it. ${inDns}`
    : `does not appear to be registered. ${record.source?.host} found no record. ${inDns}`
}

export function describeRegistration(record: Registration, now = Date.now()): Verdict {
  const tld = record.domain.slice(record.domain.lastIndexOf("."))
  switch (record.state) {
    case "registered":
      return describeRegistered(record, now)
    case "not-registered":
      return { text: describeMissing(record, tld) }
    case "delegated":
      return {
        text: "is delegated in DNS, so it is in use. No registration record could be read, so its holder and expiry date are not known here.",
      }
    case "not-delegated":
      return {
        text: "is not in DNS, and no registration record could be read. It may be free, or registered without name servers.",
      }
    case "reserved":
      return { text: `cannot be registered. ${record.note ?? "The name is reserved"}.` }
    case "unknown":
      return {
        text: "could not be checked. Neither a registration server nor DNS gave an answer.",
      }
  }
}

export const STATE_LABEL: Record<Registration["state"], string> = {
  registered: "Registered",
  "not-registered": "Not registered",
  delegated: "In DNS",
  "not-delegated": "Not in DNS",
  reserved: "Reserved name",
  unknown: "Could not check",
}

export const isoDay = (iso: string) => new Date(iso).toISOString().slice(0, 10)

// soonest first, then the ones without a date, in the order they were asked
export const byExpiry = (a: BulkRow, b: BulkRow) =>
  (a.record?.expires ? Date.parse(a.record.expires) : Infinity) -
    (b.record?.expires ? Date.parse(b.record.expires) : Infinity) || 0

const are = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

// one or two sentences on a whole list, worst news first
export function describeBulk(rows: readonly BulkRow[], asked: number, now = Date.now()): string {
  const gone = rows.filter((row) => row.record && isLeaving(row.record)).length
  const dated = rows.filter((row) => row.record?.expires && !isLeaving(row.record)).sort(byExpiry)
  const soon = dated.filter(
    (row) => daysLeft(row.record?.expires ?? "", now) <= EXPIRY_WARNING_DAYS
  )
  const urgent = rows.flatMap(({ domain, record }) => {
    const flag = record && statusFlag(record)
    return flag?.tone === "bad" ? [`${domain} (${flag.label.toLowerCase()})`] : []
  })
  const free = rows.filter((row) => row.record?.state === "not-registered").length
  const unread = rows.filter((row) => !row.record || isUnread(row.record)).length
  const undated = rows.length - gone - dated.length - free - unread
  const [first] = dated
  const next = first?.record?.expires
    ? ` The first is ${first.domain}, on ${formatDay(first.record.expires)}.`
    : ""
  const within = `within ${EXPIRY_WARNING_DAYS} days`
  const none =
    dated.length + gone < rows.length
      ? "Of the names with a date, none expires"
      : gone > 0
        ? "Nothing else expires"
        : "Nothing expires"

  return [
    rows.length < asked && `Stopped after ${rows.length} of ${asked}.`,
    urgent.length > 0 && `Look at ${urgent.join(", ")} first.`,
    dated.length === 0
      ? gone === 0 && "None of these names came back with an expiry date."
      : soon.length > 0
        ? `${are(soon.length, "domain expires", "domains expire")} ${within} or already did.${next}`
        : `${none} ${within}.${next}`,
    unread > 0 && `${unread} could not be read from a registry.`,
    free > 0 && `${are(free, "is", "are")} not registered.`,
    dated.length + gone > 0 && undated > 0 && `${are(undated, "has", "have")} no published date.`,
  ]
    .filter(Boolean)
    .join(" ")
}
