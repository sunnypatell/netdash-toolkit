import { cached } from "@/lib/net/cache"
import { resolveDns } from "@/lib/net/doh"
import { ripestat } from "@/lib/net/providers/ripestat"
import { hedge } from "@/lib/net/providers/shared"
import { NetError, getJson } from "@/lib/net/request"
import { reverseName } from "@/lib/net/target"

const DSHIELD_ENDPOINT = "https://isc.sans.edu/api/ip"
const STOPFORUMSPAM_ENDPOINT = "https://api.stopforumspam.org/api"

// the registry's own desk, which abusix lists next to the network's
const REGISTRY_DESK = /^hostmaster@(?:afrinic|apnic|arin|lacnic|ripe)\.net$/i

// abusix publishes the abuse mailbox for every address in dns
async function abusixContacts(ip: string, signal?: AbortSignal): Promise<string[]> {
  const name = reverseName(ip).replace(/\.(in-addr|ip6)\.arpa$/, ".abuse-contacts.abusix.zone")
  const answer = await resolveDns(name, "TXT", { signal })
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    throw new NetError("bad-response", answer.resolver, `Abusix answered ${answer.status}`)
  }
  return answer.records
    .flatMap((record) => record.data.split(/[,\s]+/))
    .filter((mail) => mail && !REGISTRY_DESK.test(mail))
}

// where to report abuse from an address, prefix or "AS13335"; empty when nobody published one
export async function abuseContacts(resource: string, signal?: AbortSignal): Promise<string[]> {
  const primary = async () =>
    (await ripestat<{ abuse_contacts: string[] }>("abuse-contact-finder", { resource }, signal))
      .abuse_contacts
  if (/^AS/i.test(resource)) return primary()
  return hedge(primary, () => abusixContacts(resource.split("/")[0], signal), signal)
}

export interface DshieldReport {
  // packets from this address that dshield's sensors logged, and how many targets saw them
  reports: number
  targets: number
  firstSeen: string | null
  lastSeen: string | null
  // named lists it is on; some of them list harmless things such as open resolvers
  feeds: { name: string; lastSeen: string }[]
}

interface DshieldPayload {
  ip?: {
    // false when it could not read the address, and the counts are then somebody else's
    number: string | false
    count: number | null
    attacks: number | null
    mindate: string | null
    maxdate: string | null
    threatfeeds?: Record<string, { firstseen: string; lastseen: string }> | null
  }
}

export function readDshield(asked: string, { ip }: DshieldPayload): DshieldReport {
  if (ip?.number !== asked) {
    throw new NetError("unsupported", "isc.sans.edu", "DShield could not read the address")
  }
  return {
    reports: ip.count ?? 0,
    targets: ip.attacks ?? 0,
    firstSeen: ip.mindate,
    lastSeen: ip.maxdate,
    feeds: Object.entries(ip.threatfeeds ?? {})
      .map(([name, { lastseen }]) => ({ name, lastSeen: lastseen }))
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)),
  }
}

// ipv4 only
export function dshieldReport(ip: string, signal?: AbortSignal): Promise<DshieldReport> {
  const url = `${DSHIELD_ENDPOINT}/${ip}?json`
  return cached(
    // not the url: a tab from before an update can still hold the raw answer under that
    `dshield:${ip}`,
    { ttlMs: 1_800_000, persist: true },
    async (inner) =>
      readDshield(ip, await getJson<DshieldPayload>(url, { signal: inner, timeoutMs: 10_000 })),
    signal
  )
}

export interface SpamReport {
  listed: boolean
  times: number
  lastSeen: string | null
  // their own estimate, 0 to 100
  confidence: number | null
}

interface SpamPayload {
  success: 0 | 1
  error?: string
  ip?: { appears: 0 | 1; frequency: number; lastseen?: string; confidence?: number }
}

export function readSpamReport(body: SpamPayload): SpamReport {
  if (!body.success || !body.ip) {
    throw new NetError(
      "bad-response",
      "api.stopforumspam.org",
      body.error ?? "StopForumSpam gave no answer"
    )
  }
  return {
    listed: body.ip.appears === 1,
    times: body.ip.frequency,
    lastSeen: body.ip.lastseen?.slice(0, 10) ?? null,
    confidence: body.ip.confidence ?? null,
  }
}

export function stopForumSpam(ip: string, signal?: AbortSignal): Promise<SpamReport> {
  const url = `${STOPFORUMSPAM_ENDPOINT}?json&ip=${encodeURIComponent(ip)}`
  return cached(
    `stopforumspam:${ip}`,
    { ttlMs: 1_800_000, persist: true },
    async (inner) =>
      readSpamReport(await getJson<SpamPayload>(url, { signal: inner, timeoutMs: 10_000 })),
    signal
  )
}
