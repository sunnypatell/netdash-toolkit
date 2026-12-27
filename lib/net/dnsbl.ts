import { runDesktop } from "@/lib/desktop"
import { cached } from "@/lib/net/cache"
import { joinTxt } from "@/lib/net/doh"
import { limiter } from "@/lib/net/providers/shared"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { getJson } from "@/lib/net/request"
import { reverseName } from "@/lib/net/target"

// dns blocklists. an answer counts only after the same resolver has seen the list's own test entries

export type Weight = "high" | "medium" | "low" | "fact"

export const WEIGHT_LABEL: Record<Weight, string> = {
  high: "High impact",
  medium: "Some impact",
  low: "Low impact",
  fact: "Not a complaint",
}

// what an entry means, what gets something listed and how it ends
type About = Pick<Zone, "means" | "why" | "leave">

export interface ZoneCode {
  label: string
  weight?: Weight
  // where one code means something else than the rest of the list
  about?: Partial<About>
}

export interface Zone {
  zone: string
  name: string
  kind: "ip" | "domain"
  weight: Weight
  // what the list covers, for the table
  covers: string
  // what being on it means and who acts on it
  means: string
  // what gets something listed
  why: string
  // how a listing ends
  leave: string
  link: (value: string) => string
  linkLabel: string
  // must be listed, and must not be
  canary: string
  clean: string
  // where ipv6 is asked: this zone or another; missing when the list holds ipv4 only
  v6?: string
  codes?: Record<string, ZoneCode>
  // the last octet is a set of flags rather than one code
  flags?: Record<number, ZoneCode>
  // answers in 127/8 that mean "not talking to you"
  refusals?: string[]
  // refuses public resolvers, so only the machine's own resolver may ask
  ownResolver?: true
}

const IP_TEST = { kind: "ip", canary: "2.0.0.127", clean: "1.0.0.127" } as const
const NAME_TEST = { kind: "domain", canary: "test", clean: "invalid" } as const

const POLICY: ZoneCode = {
  label: "Policy list: an address that should not send mail directly",
  weight: "fact",
}

const XBL: ZoneCode = { label: "Exploits list: infected or hijacked machine" }

export const ZONES: readonly Zone[] = [
  {
    ...IP_TEST,
    zone: "zen.spamhaus.org",
    name: "Spamhaus ZEN",
    weight: "high",
    covers: "Spam sources, infected machines and dynamic ranges",
    means: "The list most mail servers rely on. Many refuse mail outright because of it.",
    why: "Spam, malware traffic, or an address range its owner says should not send mail directly.",
    leave: "Their checker names the exact list and what to do for it.",
    link: spamhausLink,
    linkLabel: "Check and request removal",
    v6: "zen.spamhaus.org",
    ownResolver: true,
    codes: {
      "127.0.0.2": { label: "Spam source (SBL)" },
      "127.0.0.3": { label: "Spam source found automatically (CSS)" },
      "127.0.0.4": XBL,
      "127.0.0.5": XBL,
      "127.0.0.6": XBL,
      "127.0.0.7": XBL,
      "127.0.0.9": { label: "Hijacked or criminal network (DROP)" },
      "127.0.0.10": POLICY,
      "127.0.0.11": POLICY,
    },
  },
  {
    ...IP_TEST,
    zone: "bl.spamcop.net",
    name: "SpamCop",
    weight: "high",
    covers: "Spam reported by its recipients",
    means: "Many mail filters use it, to refuse mail or to score it as spam.",
    why: "People reported spam from this address, or it wrote to a spam trap, within the last day or so.",
    leave: "It drops off about a day after the last report. Find and stop the spam first.",
    link: (ip) => `https://www.spamcop.net/bl.shtml?${ip}`,
    linkLabel: "See the listing",
    v6: "bl.spamcop.net",
  },
  {
    ...IP_TEST,
    zone: "b.barracudacentral.org",
    name: "Barracuda",
    weight: "high",
    covers: "Spam seen by Barracuda mail filters",
    means: "Barracuda mail filters check it, so mail to a company behind one is often refused.",
    why: "Spam from this address reached Barracuda's traps or customers. New mail servers on a reused address inherit old listings.",
    leave: "Fix the cause, then send their removal form with a short explanation.",
    link: () => "https://www.barracudacentral.org/rbl/removal-request",
    linkLabel: "Request removal",
    v6: "b.barracudacentral.org",
  },
  {
    ...IP_TEST,
    zone: "psbl.surriel.com",
    name: "PSBL",
    weight: "medium",
    covers: "Mail sent to spam traps",
    means: "Some mail filters add spam points for it.",
    why: "It sent mail to an address that exists only to catch spam, and was not known as a mail server.",
    leave: "Anyone can remove an address there. It comes back if the spam does.",
    link: (ip) => `https://psbl.org/remove?ip=${ip}`,
    linkLabel: "Remove it",
  },
  {
    ...IP_TEST,
    zone: "bl.mailspike.net",
    name: "Mailspike",
    weight: "medium",
    covers: "Sender reputation from many mail systems",
    means: "Some mail filters add spam points or refuse mail for it.",
    why: "Most of the mail seen from this address looked like spam, or an outbreak started from it.",
    leave: "The score recovers as good mail replaces the spam. Their page takes requests.",
    link: () => "https://mailspike.io/ip_verify",
    linkLabel: "Check and request removal",
    codes: {
      "127.0.0.2": { label: "Part of a fresh spam outbreak" },
      "127.0.0.10": { label: "Worst reputation" },
      "127.0.0.11": { label: "Very bad reputation" },
      "127.0.0.12": { label: "Bad reputation" },
      "127.0.0.13": { label: "Suspicious reputation", weight: "low" },
    },
  },
  {
    ...IP_TEST,
    zone: "truncate.gbudb.net",
    name: "GBUdb Truncate",
    weight: "medium",
    covers: "Addresses that send almost nothing but spam",
    means: "Some mail servers refuse the connection because of it.",
    why: "Over 95% of the mail their sensors saw from this address was spam or malware.",
    leave: "Only the numbers remove it. It clears by itself once the bad mail stops.",
    link: () => "http://www.gbudb.com/truncate/index.jsp",
    linkLabel: "How the list works",
  },
  {
    ...IP_TEST,
    zone: "bl.blocklist.de",
    name: "blocklist.de",
    weight: "medium",
    covers: "Attacks on servers in the last 48 hours",
    means: "Firewalls block it. A listing usually means the machine is compromised or scanning.",
    why: "Servers running fail2ban reported login attempts, web attacks or spam from this address.",
    leave: "It drops off 48 hours after the last attack. Look for the infected machine.",
    link: (ip) => `https://www.blocklist.de/en/view.html?ip=${encodeURIComponent(ip)}`,
    linkLabel: "See the attacks",
    v6: "bl.blocklist.de",
  },
  {
    ...IP_TEST,
    zone: "dnsbl.dronebl.org",
    name: "DroneBL",
    weight: "medium",
    covers: "Open proxies, bots and abused machines",
    means: "Chat networks, forums and game servers refuse connections because of it.",
    why: "The address ran an open proxy, a bot or a login attack, or belongs to an abused VPN.",
    leave: "Close the proxy or clean the machine, then ask on their lookup page.",
    link: (ip) => `https://dronebl.org/lookup?ip=${encodeURIComponent(ip)}`,
    linkLabel: "Look up and request removal",
    v6: "dnsbl.dronebl.org",
    codes: Object.fromEntries(
      (
        [
          [3, "IRC spam drone"],
          [5, "Bottler"],
          [6, "Unknown worm or spambot"],
          [7, "DDoS drone"],
          [8, "Open SOCKS proxy"],
          [9, "Open HTTP proxy"],
          [10, "Proxy chain"],
          [11, "Web page proxy"],
          [12, "Open DNS resolver"],
          [13, "Automated password guessing"],
          [14, "Open WinGate proxy"],
          [15, "Compromised router or gateway"],
          [16, "Self-spreading worm"],
          [17, "Botnet address"],
          [18, "Possibly compromised mail or DNS host"],
          [19, "Abused VPN service"],
          [255, "Uncategorized threat"],
        ] as const
      ).map(([code, label]) => [`127.0.0.${code}`, { label }])
    ),
  },
  {
    ...IP_TEST,
    zone: "dnsbl-1.uceprotect.net",
    name: "UCEPROTECT level 1",
    weight: "low",
    covers: "Single addresses that hit their traps",
    means: "Few mail servers refuse mail on this list alone.",
    why: "The address wrote to one of their spam traps or probed their servers.",
    leave:
      "It expires by itself 7 days after the last hit. There is no need to pay for faster removal.",
    link: (ip) => `https://www.uceprotect.net/en/rblcheck.php?ipr=${ip}`,
    linkLabel: "See the listing",
  },
  {
    ...IP_TEST,
    zone: "bl.spameatingmonkey.net",
    name: "Spam Eating Monkey",
    weight: "low",
    covers: "Mail sent to spam traps",
    means: "Few mail servers refuse mail on this list alone.",
    why: "It sent mail to addresses that exist only to catch spam.",
    leave: "Their lookup page shows the listing and the way out.",
    link: (ip) => `https://spameatingmonkey.com/lookup/${ip}`,
    linkLabel: "Look up and request removal",
    v6: "bl.ipv6.spameatingmonkey.net",
  },
  {
    ...IP_TEST,
    zone: "all.s5h.net",
    name: "s5h.net",
    weight: "low",
    covers: "Spam and attacks on one operator's servers",
    means: "A small list. Few mail servers use it.",
    why: "It sent spam to, or attacked, servers run by the list's owner.",
    leave: "Open their removal page from the listed address itself and it is removed at once.",
    link: () => "https://www.usenix.org.uk/content/rbl.html",
    linkLabel: "How to be removed",
    v6: "all.s5h.net",
  },
  {
    ...IP_TEST,
    zone: "torexit.dan.me.uk",
    name: "Tor exit nodes",
    weight: "fact",
    covers: "Addresses where Tor traffic comes out",
    means: "Traffic from this address can be from anyone using Tor. Some sites block all of it.",
    why: "Someone runs a Tor exit relay here. That is a service, not an accusation.",
    leave: "It goes away once the relay stops.",
    link: (ip) => `https://metrics.torproject.org/rs.html#search/${encodeURIComponent(ip)}`,
    linkLabel: "See the relay",
  },
  {
    ...NAME_TEST,
    zone: "dbl.spamhaus.org",
    name: "Spamhaus DBL",
    weight: "high",
    covers: "Domains used in spam, phishing and malware",
    means: "Many mail servers refuse any message that contains a listed domain.",
    why: "The domain was seen in spam, phishing or malware, or was registered by a known offender.",
    leave: "Their checker explains the listing and takes removal requests.",
    link: spamhausLink,
    linkLabel: "Check and request removal",
    canary: "dbltest.com",
    clean: "example.com",
    ownResolver: true,
    refusals: ["127.0.1.255"],
    codes: {
      "127.0.1.2": { label: "Spam domain" },
      "127.0.1.4": { label: "Phishing domain" },
      "127.0.1.5": { label: "Malware domain" },
      "127.0.1.6": { label: "Botnet control domain" },
      "127.0.1.102": { label: "Legitimate site abused for spam" },
      "127.0.1.103": { label: "Abused redirector" },
      "127.0.1.104": { label: "Legitimate site abused for phishing" },
      "127.0.1.105": { label: "Legitimate site abused for malware" },
      "127.0.1.106": { label: "Legitimate site abused for botnet control" },
    },
  },
  {
    ...NAME_TEST,
    zone: "multi.surbl.org",
    name: "SURBL",
    weight: "high",
    covers: "Domains in spam, phishing and malware, and throwaway mail services",
    means: "Mail that links to a listed domain is often refused or filed as spam.",
    why: "The domain appeared in unwanted mail, or the site was broken into and used by someone else.",
    leave: "Clean the site if it was broken into, then ask through their lookup page.",
    link: () => "https://surbl.org/surbl-analysis",
    linkLabel: "Look up and request removal",
    canary: "test.surbl.org",
    refusals: ["127.0.0.1"],
    flags: {
      4: {
        label: "Disposable mail domain",
        weight: "fact",
        about: {
          means: "Some sign-up forms refuse its addresses, and some mail filters add spam points.",
          why: "The domain offers throwaway mail addresses. That is a kind of service, not an accusation.",
          leave:
            "There is nothing to clean up. If it is no such service, say so on their lookup page.",
        },
      },
      8: { label: "Phishing" },
      16: { label: "Malware" },
      32: {
        label: "Click tracker domain",
        weight: "medium",
        about: {
          means: "Some mail filters add spam points to mail that links to it.",
          why: "It tracks clicks in mail from senders who write to people who never confirmed they want it.",
          leave: "Stop mailing people who did not confirm, then ask through their lookup page.",
        },
      },
      64: { label: "Spam and abuse" },
      128: { label: "Cracked site" },
    },
  },
  {
    ...NAME_TEST,
    zone: "dbl.nordspam.com",
    name: "NordSpam",
    weight: "medium",
    covers: "Domains in spam to Nordic countries",
    means: "Some mail filters in Nordic countries add spam points for it.",
    why: "The domain was seen in spam sent to Nordic recipients.",
    leave: "Their delisting page takes requests.",
    link: () => "https://www.nordspam.com/delist/",
    linkLabel: "Request removal",
  },
  {
    ...NAME_TEST,
    zone: "uribl.abuse.ro",
    name: "abuse.ro",
    weight: "low",
    covers: "Domains in spam to Romania",
    means: "Few mail servers outside Romania use it.",
    why: "The domain was advertised in spam sent to Romanian recipients.",
    leave: "Contact them through their site.",
    link: () => "https://abuse.ro/",
    linkLabel: "Open abuse.ro",
    codes: {
      "127.0.0.2": { label: "Heavily advertised in spam" },
      "127.0.0.4": { label: "Advertised in spam" },
      "127.0.0.9": {
        label: "Dynamic DNS domain",
        weight: "fact",
        about: {
          why: "The domain gives people names of their own under it. Spammers use those too, but that alone is no accusation.",
        },
      },
    },
  },
  {
    ...NAME_TEST,
    zone: "dbl.suomispam.net",
    name: "Suomispam",
    weight: "low",
    covers: "Domains in spam to Finland",
    means: "Few mail servers outside Finland use it.",
    why: "The domain was seen in spam sent to Finnish recipients.",
    leave: "Contact them through their site.",
    link: () => "https://suomispam.net/",
    linkLabel: "Open suomispam.net",
    codes: {
      "127.0.0.2": { label: "Spam source" },
      "127.0.0.3": { label: "Wider listing around a spam problem" },
      "127.0.0.4": { label: "Site that spam leads to" },
      "127.0.0.5": { label: "Suspicious activity" },
    },
  },
]

export const zonesFor = (kind: Zone["kind"], ownResolver: boolean): Zone[] =>
  ZONES.filter((zone) => zone.kind === kind && (ownResolver || !zone.ownResolver))

export function spamhausLink(value: string): string {
  const kind = /^[\d.]+$|:/.test(value) ? "ip" : "domain"
  return `https://check.spamhaus.org/query/${kind}/${encodeURIComponent(value)}`
}

export interface DnsblAnswer {
  status: string
  data: string[]
}

export interface DnsblResolver {
  id: string
  // the machine's own resolver, which lists that refuse public ones will answer
  own?: true
  ask: (name: string, type: "A" | "TXT", signal: AbortSignal) => Promise<DnsblAnswer>
}

const STATUS: Record<number, string> = { 0: "NOERROR", 2: "SERVFAIL", 3: "NXDOMAIN", 5: "REFUSED" }

interface DohJson {
  Status: number
  Answer?: { type: number; data: string }[]
}

const slot = limiter(16)

function overHttps(id: string, endpoint: string): DnsblResolver {
  return {
    id,
    ask: (name, type, signal) =>
      slot(async () => {
        const json = await getJson<DohJson>(`${endpoint}?${new URLSearchParams({ name, type })}`, {
          signal,
          timeoutMs: 6000,
          headers: { Accept: "application/dns-json" },
        })
        const wanted = type === "A" ? 1 : 16
        return {
          status: STATUS[json.Status] ?? `RCODE${json.Status}`,
          data: (json.Answer ?? [])
            .filter((record) => record.type === wanted)
            .map((record) => (type === "TXT" ? joinTxt(record.data) : record.data)),
        }
      }, signal),
  }
}

// not resolveDns: it may switch resolver between the test entry and the real question
export const PUBLIC_RESOLVERS: readonly DnsblResolver[] = [
  overHttps("cloudflare", "https://cloudflare-dns.com/dns-query"),
  overHttps("google", "https://dns.google/resolve"),
]

export const OWN_RESOLVER: DnsblResolver = {
  id: "own",
  own: true,
  ask: (name, type, signal) =>
    slot(async () => {
      const reply = await runDesktop("dns", { name, type }, { signal })
      return {
        status: reply.status,
        data: reply.answers
          .filter((record) => record.type === type)
          .map((record) => (type === "TXT" ? joinTxt(record.data) : record.data)),
      }
    }, signal),
}

// why there is no verdict; none of these may ever read as clean
export type Why = "canary" | "refused" | "no-answer" | "network" | "ipv4-only"

export const WHY_TEXT: Record<Why, string> = {
  canary: "The list failed its own test entry, so an empty answer would prove nothing.",
  refused: "The list refuses questions that come through this DNS resolver.",
  "no-answer": "The list's name servers did not answer.",
  network: "The DNS question did not get through.",
  "ipv4-only": "This list holds IPv4 addresses only.",
}

export type Verdict =
  | {
      state: "listed"
      codes: string[]
      labels: string[]
      weight: Weight
      // set when these codes mean something else than the list as a whole
      about?: Partial<About>
      // the list's own words
      reason: string | null
    }
  | { state: "clean" }
  | { state: "unchecked"; why: Why; error?: unknown }

const WEIGHTS: Weight[] = ["high", "medium", "low", "fact"]

export const heaviest = (weights: readonly Weight[]): Weight =>
  WEIGHTS.find((weight) => weights.includes(weight)) ?? "fact"

function labelsFor(zone: Zone, code: string): ZoneCode[] {
  if (zone.flags) {
    const last = Number(code.split(".")[3])
    return Object.entries(zone.flags)
      .filter(([bit]) => last & Number(bit))
      .map(([, code]) => code)
  }
  return zone.codes?.[code] ? [zone.codes[code]] : []
}

export function judge(zone: Zone, answer: DnsblAnswer): Verdict {
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    return { state: "unchecked", why: answer.status === "REFUSED" ? "refused" : "no-answer" }
  }
  if (answer.data.length === 0) return { state: "clean" }
  if (answer.data.some((ip) => ip.startsWith("127.255.255.") || zone.refusals?.includes(ip))) {
    return { state: "unchecked", why: "refused" }
  }
  // a real listing lives in 127/8; anything else is a parked zone or a resolver rewriting answers
  if (!answer.data.every((ip) => ip.startsWith("127.")))
    return { state: "unchecked", why: "canary" }
  const found = answer.data.flatMap((code) => labelsFor(zone, code))
  const weightOf = (code: ZoneCode) => code.weight ?? zone.weight
  const weight = found.length > 0 ? heaviest(found.map(weightOf)) : zone.weight
  return {
    state: "listed",
    codes: answer.data,
    labels: [...new Set(found.map((code) => code.label))],
    weight,
    // the gravest entry decides what the listing means
    about: found.find((code) => weightOf(code) === weight)?.about,
    reason: null,
  }
}

// epoch seconds become dates, and boilerplate that says nothing about this entry is dropped
export function readReason(texts: readonly string[]): string | null {
  const useful = texts
    .filter((text) => !/^(?:\d{10}|list generated.*)$/i.test(text.trim()))
    .map((text) =>
      text
        .replace(/^(1[5-9]\d{8})\|(.*)$/, "$2, $1")
        .replace(/\b1[5-9]\d{8}\b/g, (epoch) =>
          new Date(Number(epoch) * 1000).toISOString().slice(0, 10)
        )
        .trim()
    )
    .filter(Boolean)
  return useful.length > 0 ? [...new Set(useful)].join("; ").slice(0, 300) : null
}

const isAddress = (value: string) => /^[\d.]+$|:/.test(value)
const isV6 = (value: string) => value.includes(":")

export function zoneQuestion(zone: Zone, value: string): string | null {
  if (!isAddress(value)) return `${value}.${zone.zone}`
  const base = isV6(value) ? zone.v6 : zone.zone
  return base ? `${reverseName(value).replace(/\.(?:in-addr|ip6)\.arpa$/, "")}.${base}` : null
}

class Untrusted extends Error {
  constructor(readonly why: Why) {
    super(why)
  }
}

const TRUST_MS = 10 * 60_000

// rfc 5782 section 5: the test entry must be listed and its neighbour must not
function trust(zone: Zone, v6: boolean, resolver: DnsblResolver, signal: AbortSignal) {
  const names = v6
    ? ["::ffff:7f00:2", "::ffff:7f00:1"].map((ip) => zoneQuestion(zone, ip)!)
    : [`${zone.canary}.${zone.zone}`, `${zone.clean}.${zone.zone}`]
  return cached(
    `dnsbl:${resolver.id}:${names[0]}`,
    { ttlMs: TRUST_MS },
    async (inner) => {
      const [listed, clean] = await Promise.all(
        names.map(async (name) => judge(zone, await resolver.ask(name, "A", inner)))
      )
      // the test entry may use a code that means nothing elsewhere, so only its presence counts
      if (listed.state === "unchecked") throw new Untrusted(listed.why)
      if (clean.state === "unchecked") throw new Untrusted(clean.why)
      if (listed.state !== "listed" || clean.state !== "clean") throw new Untrusted("canary")
      return true
    },
    signal
  )
}

export async function checkZone(
  zone: Zone,
  value: string,
  resolvers: readonly DnsblResolver[],
  signal: AbortSignal
): Promise<Verdict> {
  const question = zoneQuestion(zone, value)
  if (!question) return { state: "unchecked", why: "ipv4-only" }
  let failed: Verdict = { state: "unchecked", why: zone.ownResolver ? "refused" : "no-answer" }
  for (const resolver of resolvers) {
    if (zone.ownResolver && !resolver.own) continue
    try {
      await trust(zone, isAddress(value) && isV6(value), resolver, signal)
      const verdict = judge(zone, await resolver.ask(question, "A", signal))
      if (verdict.state === "clean") return verdict
      if (verdict.state === "listed") {
        const texts = await resolver.ask(question, "TXT", signal).catch(() => {
          signal.throwIfAborted()
          return null
        })
        return { ...verdict, reason: readReason(texts?.data ?? []) }
      }
      failed = verdict
    } catch (error) {
      signal.throwIfAborted()
      failed =
        error instanceof Untrusted
          ? { state: "unchecked", why: error.why }
          : { state: "unchecked", why: "network", error }
    }
  }
  return failed
}

// several names asked of one list count as one list, and a listing of any of them wins
export function mergeVerdicts(verdicts: readonly (Verdict | null)[]): Verdict | null {
  const listed = verdicts.find((one) => one?.state === "listed")
  if (listed) return listed
  if (verdicts.length === 0 || verdicts.includes(null)) return null
  return verdicts.find((one) => one?.state === "unchecked") ?? verdicts[0]
}

export interface Tally {
  listed: number
  checked: number
  unchecked: number
}

export function tally(verdicts: readonly (Verdict | null)[]): Tally {
  const of = (state: Verdict["state"]) => verdicts.filter((one) => one?.state === state).length
  const listed = of("listed")
  return { listed, checked: listed + of("clean"), unchecked: of("unchecked") }
}

const LINE =
  /^pools?[.-]?\d|(?:^|[.-])(?:dyn|dynamic|dhcp|dial|dsl|adsl|vdsl|ppp|cable|cust|customer|res|residential|home|mobile|cpe|ftth|fttp|broadband|hsd|fios|lightspeed|dip)\d*(?:[.-]|$)/i
const SERVER = /static|(?:^|[.-])(?:mail|mx|mta|smtp)\d*(?:[.-]|$)/i

// names internet providers give to home and mobile lines; home.pl and mobile.de are companies
export function looksDynamic(reverse: string): boolean {
  const host = reverse.slice(0, -registrableDomain(reverse).length)
  return LINE.test(host) && !SERVER.test(host)
}
