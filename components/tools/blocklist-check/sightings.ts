import { cached } from "@/lib/net/cache"
import { NetError, getJson, isAbort } from "@/lib/net/request"

// who has logged traffic or forum spam from an address: evidence, not a blocklist

export interface Sighting {
  source: string
  href: string
  state: "seen" | "none" | "unchecked"
  text: string
}

export interface DshieldJson {
  ip?: {
    number?: string | false
    count?: number | null
    attacks?: number | null
    maxdate?: string | null
    threatfeeds?: Record<string, { lastseen: string }>
  }
}

const count = (value: number) => value.toLocaleString("en-US")

export function readDshield(ip: string, json: DshieldJson): Omit<Sighting, "source" | "href"> {
  const record = json.ip
  // for an address it cannot read the service answers with totals for nothing in particular
  if (record?.number !== ip)
    return { state: "unchecked", text: "The answer was not about this address." }
  const feeds = Object.keys(record.threatfeeds ?? {})
  const named =
    feeds.length > 0
      ? ` Named in ${feeds.length === 1 ? "one feed" : `${feeds.length} feeds`}: ${feeds.slice(0, 6).join(", ")}${feeds.length > 6 ? " and more" : ""}. Some feeds only track harmless scanners and services.`
      : ""
  if (!record.count) {
    return {
      state: feeds.length > 0 ? "seen" : "none",
      text: `No unwanted packets logged by its sensors.${named}`,
    }
  }
  return {
    state: "seen",
    text: `${count(record.count)} unwanted packets logged at ${count(record.attacks ?? 0)} targets${record.maxdate ? `, last on ${record.maxdate}` : ""}.${named}`,
  }
}

export interface StopForumSpamJson {
  success: number
  error?: string
  ip?: {
    appears?: number
    frequency?: number
    lastseen?: string
    confidence?: number
  }
}

export function readForumSpam(json: StopForumSpamJson): Omit<Sighting, "source" | "href"> {
  if (json.success !== 1 || !json.ip) {
    return { state: "unchecked", text: json.error ?? "The answer could not be read." }
  }
  const { appears, frequency = 0, lastseen, confidence } = json.ip
  if (!appears) return { state: "none", text: "No forum spam reported from this address." }
  const last = lastseen ? `, last on ${lastseen.slice(0, 10)}` : ""
  const sure = confidence === undefined ? "" : ` Their confidence is ${Math.round(confidence)}%.`
  return {
    state: "seen",
    text: `Reported ${count(frequency)} ${frequency === 1 ? "time" : "times"} for forum spam${last}.${sure}`,
  }
}

async function ask<T>(
  source: string,
  href: string,
  url: string,
  read: (json: T) => Omit<Sighting, "source" | "href">,
  signal: AbortSignal
): Promise<Sighting> {
  try {
    const json = await cached(
      url,
      { ttlMs: 30 * 60_000, persist: true },
      (inner) => getJson<T>(url, { signal: inner, timeoutMs: 10_000 }),
      signal
    )
    return { source, href, ...read(json) }
  } catch (error) {
    if (signal.aborted || isAbort(error)) throw error
    const limited = error instanceof NetError && error.kind === "rate-limited"
    return {
      source,
      href,
      state: "unchecked",
      text: limited ? "Its free limit is used up for now." : "It did not answer.",
    }
  }
}

export function findSightings(ip: string, signal: AbortSignal): Promise<Sighting[]> {
  const jobs = [
    ask<StopForumSpamJson>(
      "StopForumSpam",
      `https://www.stopforumspam.com/ipcheck/${encodeURIComponent(ip)}`,
      `https://api.stopforumspam.org/api?json&ip=${encodeURIComponent(ip)}`,
      readForumSpam,
      signal
    ),
  ]
  // dshield mangles ipv6 and answers about something else
  if (!ip.includes(":")) {
    jobs.unshift(
      ask<DshieldJson>(
        "SANS ISC DShield",
        `https://isc.sans.edu/ipinfo/${ip}`,
        `https://isc.sans.edu/api/ip/${ip}?json`,
        (json) => readDshield(ip, json),
        signal
      )
    )
  }
  return Promise.all(jobs)
}
