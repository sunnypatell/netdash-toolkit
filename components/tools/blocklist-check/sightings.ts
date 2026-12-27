import {
  dshieldReport,
  stopForumSpam,
  type DshieldReport,
  type SpamReport,
} from "@/lib/net/providers/abuse"
import { NetError, isAbort, type NetErrorKind } from "@/lib/net/request"

// who has logged traffic or forum spam from an address: evidence, not a blocklist

export interface Sighting {
  source: string
  href: string
  state: "seen" | "none" | "unchecked"
  text: string
}

type Reading = Pick<Sighting, "state" | "text">

const count = (value: number) => value.toLocaleString("en-US")

export function describeDshield({ reports, targets, lastSeen, feeds }: DshieldReport): Reading {
  const names = feeds.slice(0, 6).map((feed) => feed.name)
  const named =
    feeds.length > 0
      ? ` Named in ${feeds.length === 1 ? "one feed" : `${feeds.length} feeds`}: ${names.join(", ")}${feeds.length > 6 ? " and more" : ""}. Some feeds only track harmless scanners and services.`
      : ""
  if (reports === 0) {
    return {
      state: feeds.length > 0 ? "seen" : "none",
      text: `No unwanted packets logged by its sensors.${named}`,
    }
  }
  return {
    state: "seen",
    text: `${count(reports)} unwanted ${reports === 1 ? "packet" : "packets"} logged at ${count(targets)} ${targets === 1 ? "target" : "targets"}${lastSeen ? `, last on ${lastSeen}` : ""}.${named}`,
  }
}

export function describeForumSpam({ listed, times, lastSeen, confidence }: SpamReport): Reading {
  if (!listed) return { state: "none", text: "No forum spam reported from this address." }
  const last = lastSeen ? `, last on ${lastSeen}` : ""
  const sure = confidence === null ? "" : ` Their confidence is ${Math.round(confidence)}%.`
  return {
    state: "seen",
    text: `Reported ${count(times)} ${times === 1 ? "time" : "times"} for forum spam${last}.${sure}`,
  }
}

const FAILURE: Partial<Record<NetErrorKind, string>> = {
  "rate-limited": "Its free limit is used up for now.",
  "bad-response": "The answer could not be read.",
  unsupported: "The answer was not about this address.",
}

async function ask<T>(
  source: string,
  href: string,
  report: Promise<T>,
  describe: (report: T) => Reading,
  signal: AbortSignal
): Promise<Sighting> {
  try {
    return { source, href, ...describe(await report) }
  } catch (error) {
    if (signal.aborted || isAbort(error)) throw error
    const text = (error instanceof NetError && FAILURE[error.kind]) || "It did not answer."
    return { source, href, state: "unchecked", text }
  }
}

export function findSightings(ip: string, signal: AbortSignal): Promise<Sighting[]> {
  const jobs = [
    ask(
      "StopForumSpam",
      `https://www.stopforumspam.com/ipcheck/${encodeURIComponent(ip)}`,
      stopForumSpam(ip, signal),
      describeForumSpam,
      signal
    ),
  ]
  // dshield mangles ipv6 and answers about something else
  if (!ip.includes(":")) {
    jobs.unshift(
      ask(
        "SANS ISC DShield",
        `https://isc.sans.edu/ipinfo/${ip}`,
        dshieldReport(ip, signal),
        describeDshield,
        signal
      )
    )
  }
  return Promise.all(jobs)
}
