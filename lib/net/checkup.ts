import { median, timeRoundTrips, type RoundTrips } from "@/lib/browser-ping"
import { runDesktop } from "@/lib/desktop"
import { resolveDns } from "@/lib/net/doh"
import { measure } from "@/lib/net/globalping/client"
import { probeLabel, probeNetwork, toLocations } from "@/lib/net/globalping/locations"
import {
  failureText,
  formatMs,
  isFinished,
  probeOnly,
  tlsErrorText,
  wasCut,
} from "@/lib/net/globalping/results"
import type { HttpFinished, HttpOptions, Measurement, ProbeInfo } from "@/lib/net/globalping/types"
import {
  adapterAddresses,
  edgeTrace,
  familyOf,
  familyStates,
  publicAddress,
  sameEndpoint,
  type AddressState,
  type Trace,
} from "@/lib/net/providers/connection"
import { NetError, describeNetError, getJson, requestRaw } from "@/lib/net/request"
import { hiddenReason } from "@/lib/net/special-use"
import { lookupHref, nonPublicReason } from "@/lib/net/target"
import type { DesktopOps, Family } from "@/types/desktop"

// everything the check-up learned, filled in as it lands; a missing field is still being tested

export interface Reach {
  name: string
  ok: boolean
  // something answered, but not the service that was asked
  imposter?: boolean
}

export interface NetworkTiming extends RoundTrips {
  name: string
  host: string
}

export type HereAnswer = "answers" | "timeout" | "failed" | "blocked"

export interface PlaceAnswer {
  id: string
  from: string
  network: string
  reachable: boolean
  // the probe itself failed, which says nothing about the site
  lost?: boolean
  failure?:
    // these two are often the probe's own line
    | "silence"
    | "lookup"
    | "name"
    | "refused"
    | "cut"
    // the handshake broke, the server ended it, or what answered speaks no tls
    | "tls"
    | "alert"
    | "plain"
    // an answer, though not one that an http/1.1 client can read
    | "unread"
  // asked because the first probe in that country heard nothing
  again?: boolean
  status?: number
  ms?: number
  // why it failed, or what is wrong with the answer
  note?: string
}

// missing: no such name. empty: the name exists without an address. failing: its dns is broken
export type NameStatus = "found" | "missing" | "empty" | "failing" | "unknown"

export interface SiteCheck {
  host: string
  port?: number
  scheme: "http" | "https"
  // these two are only true when the lookup answered: a lost one says nothing about that family
  dns?: {
    status: NameStatus
    addresses: readonly string[]
    noV4?: boolean
    noV6?: boolean
    // what a missing name is an alias for, since then it is the target that does not exist
    alias?: string
  }
  here?: { answer: HereAnswer; ms?: number }
  places?: PlaceAnswer[]
  placesError?: unknown
  measurementId?: string
  // why a failed request from this page proves nothing about the site
  blind?: string
  certificate?: string
  // opens over plain http but not https, and missing when nobody could tell
  plainOnly?: boolean
  // plain http answers, only to send visitors to https at the same address
  upgrades?: boolean
}

export interface LocalCheck {
  gateway?: { ip: string; sent: number; received: number; avg: number | null }
  dnsServers: { server: string; ok: boolean; ms?: number }[]
  adapters: { name: string; addresses: string[] }[]
  // a plain http request came back as something else
  portal?: boolean
}

export interface Evidence {
  online: boolean
  // nothing else answers, and yet this site does
  walled?: boolean
  direct?: Reach[]
  resolvers?: Reach[]
  v4?: AddressState
  v6?: AddressState
  trace?: Trace | null
  traceImposter?: boolean
  networks?: NetworkTiming[]
  site?: SiteCheck
  local?: LocalCheck
}

// the same question by address and by name: when only the addresses answer, dns is what broke
const DIRECT = [
  { name: "1.1.1.1", url: "https://1.1.1.1/dns-query?name=example.com&type=A" },
  { name: "8.8.8.8", url: "https://8.8.8.8/resolve?name=example.com&type=A" },
]
const RESOLVERS = [
  { name: "Cloudflare DNS", url: "https://cloudflare-dns.com/dns-query?name=example.com&type=A" },
  { name: "Google DNS", url: "https://dns.google/resolve?name=example.com&type=A" },
]

// four companies that share no network, each with a file small enough to be all round trip
export const NETWORKS: readonly { name: string; url: string; cors?: boolean }[] = [
  { name: "Cloudflare", url: "https://speed.cloudflare.com/__down?bytes=0", cors: true },
  { name: "Google", url: "https://www.gstatic.com/generate_204" },
  { name: "Fastly", url: "https://www.fastly.com/robots.txt" },
  { name: "Wikipedia", url: "https://www.wikipedia.org/static/favicon/wikipedia.ico" },
]

const PLACES = ["US", "DE", "SG"]

async function reach({ name, url }: { name: string; url: string }, signal: AbortSignal) {
  try {
    const answer = await getJson<{ Status?: number }>(url, {
      signal,
      cache: "no-store",
      credentials: "omit",
      timeoutMs: 5000,
      headers: { Accept: "application/dns-json" },
    })
    return typeof answer.Status === "number"
      ? { name, ok: true }
      : { name, ok: false, imposter: true }
  } catch (error) {
    signal.throwIfAborted()
    // a rate limit is still an answer from the right server
    const limited = error instanceof NetError && error.kind === "rate-limited"
    // a syntax error means a whole answer came back in the wrong language; a cut line looks different
    const imposter = error instanceof NetError && error.cause instanceof SyntaxError
    return { name, ok: limited, ...(imposter ? { imposter } : {}) }
  }
}

type HttpMeasurement = Extract<Measurement, { type: "http" }>

const headerText = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value.join(", ") : (value ?? "")

const unheard = ({ failure }: PlaceAnswer) => failure === "silence" || failure === "lookup"
const nameFailed = ({ failure }: PlaceAnswer) => failure === "name" || failure === "lookup"

function failureOf(raw: string): PlaceAnswer["failure"] {
  if (/DNS resolution|^query\w* E(?:TIMEOUT|CONNREFUSED)/.test(raw)) return "lookup"
  if (/timed? ?out|timeout|ENETUNREACH|EHOSTUNREACH/i.test(raw)) return "silence"
  if (/^(query|getaddrinfo)|ENOTFOUND|ENODATA|NXDOMAIN|not known|private ip/i.test(raw)) {
    return "name"
  }
  // rfc 7301: a server that offers only http/2 ends the handshake with that alert
  if (/does not match the HTTP|no application protocol|Headers Overflow/i.test(raw)) return "unread"
  if (wasCut(raw)) return "cut"
  if (/wrong version number|packet length too long/i.test(raw)) return "plain"
  if (/\balert\b/i.test(raw)) return "alert"
  return / routines:|EPROTO/.test(raw) ? "tls" : "refused"
}

export function readPlaces(measurement: HttpMeasurement): PlaceAnswer[] {
  return measurement.results.map(({ probe, result }, index) => {
    const row = {
      id: `${probe.country}-${probe.asn}-${index}`,
      from: probeLabel(probe),
      network: probeNetwork(probe),
    }
    // a page that stalls halfway has answered all the same
    if ("statusCode" in result && result.statusCode && !isFinished(result)) {
      return { ...row, reachable: true, status: result.statusCode }
    }
    if (!isFinished(result)) {
      const lost =
        result.status !== "failed" ||
        result.failureSource === "internal" ||
        probeOnly(result.rawOutput)
      return {
        ...row,
        reachable: false,
        note: failureText(result),
        ...(lost ? { lost } : { failure: failureOf(result.rawOutput.trim()) }),
      }
    }
    const { statusCode, timings, tls } = result
    const bad = tls && !tls.authorized ? tlsErrorText(tls.error) : null
    return {
      ...row,
      reachable: true,
      status: statusCode,
      ms: timings.total,
      ...(bad ? { note: bad } : {}),
    }
  })
}

// headers that make the browser throw the answer away, however healthy the site is
export function blindReason(headers: HttpFinished["headers"]): string | undefined {
  const policy = headerText(headers["cross-origin-resource-policy"])
  if (/same-(?:origin|site)/i.test(policy)) return "it refuses requests made by other pages"
  if (/^http:\/\//i.test(headerText(headers.location))) return "it redirects to plain http"
  return undefined
}

// plain http was asked for, and nobody tried the https it leads to
const sentOnward = ({ scheme, upgrades }: SiteCheck) => scheme === "http" && Boolean(upgrades)

function sendsToHttps(site: SiteCheck, headers: HttpFinished["headers"]): boolean {
  const [, to] = /^https:\/\/([^/?#]+)/i.exec(headerText(headers.location)) ?? []
  return to?.toLowerCase().replace(/:443$/, "") === siteName(site).replace(/:443$/, "")
}

// the only kind of address the site has, when dns answered for both
function onlyFamily({ dns }: SiteCheck): Family | null {
  if (!dns?.addresses.length) return null
  return dns.noV4 ? 6 : dns.noV6 ? 4 : null
}

async function askPlaces(
  site: SiteCheck,
  protocol: "HTTP" | "HTTPS",
  places: readonly string[],
  signal: AbortSignal
) {
  const options: HttpOptions = {
    // some healthy sites answer HEAD with an error
    request: { method: "GET" },
    protocol,
    ...(site.port ? { port: site.port } : {}),
    // known from dns already, so no test is spent on finding out
    ...(onlyFamily(site) === 6 ? { ipVersion: 6 as const } : {}),
  }
  return measure(
    {
      type: "http",
      target: site.host,
      locations: toLocations(places, { eyeball: true }),
      timeout: 10,
      measurementOptions: options,
    },
    { signal }
  )
}

const sameProbe = (a: ProbeInfo, b: ProbeInfo) =>
  a.asn === b.asn && a.latitude === b.latitude && a.longitude === b.longitude

// tells a site that a whole country cannot open from one probe with a bad line
async function askAgain(
  site: SiteCheck,
  protocol: "HTTP" | "HTTPS",
  silent: ProbeInfo,
  signal: AbortSignal
): Promise<PlaceAnswer[]> {
  const more = await askPlaces(site, protocol, [silent.country], signal).catch(() => null)
  signal.throwIfAborted()
  if (!more || more.results.some(({ probe }) => sameProbe(probe, silent))) return []
  return readPlaces(more).map((place) => ({ ...place, id: `${place.id}-again`, again: true }))
}

// an http-only site or port would otherwise be reported as down
async function askPlain(
  site: SiteCheck,
  failures: readonly PlaceAnswer["failure"][],
  signal: AbortSignal
): Promise<Pick<SiteCheck, "plainOnly" | "upgrades">> {
  const plain = await askPlaces(site, "HTTP", PLACES.slice(0, 1), signal).catch(() => null)
  signal.throwIfAborted()
  const result = plain?.results.at(0)?.result
  if (!plain || !result || readPlaces(plain)[0].lost) return {}
  if (!isFinished(result)) return { plainOnly: false }
  if (sendsToHttps(site, result.headers)) return { plainOnly: false, upgrades: true }
  const { statusCode: status } = result
  // an https port asked for plain http sends 400, and a cdn that does not know the name 403
  const wrongDoor =
    failures.includes("tls") || failures.includes("alert")
      ? status >= 400
      : status === 400 &&
        (failures.includes("cut") || (Boolean(site.port) && failures.includes("silence")))
  return { plainOnly: status < 500 && !wrongDoor }
}

async function fromElsewhere(site: SiteCheck, signal: AbortSignal): Promise<Partial<SiteCheck>> {
  try {
    const protocol = site.scheme === "http" ? "HTTP" : "HTTPS"
    const done = await askPlaces(site, protocol, PLACES, signal)
    const places = readPlaces(done)
    const answers = done.results.map(({ result }) => result).filter(isFinished)
    const blind = answers.map((answer) => blindReason(answer.headers)).find(Boolean)
    const reached = places.filter((place) => place.reachable)
    const refused = reached.filter((place) => place.note)
    // a filter on one probe's line can swap the certificate for its own
    const certificate = refused.length * 2 > reached.length ? refused[0].note : undefined
    const upgrades =
      site.scheme === "http" &&
      answers.length > 0 &&
      answers.every(({ headers }) => sendsToHttps(site, headers))
    const found: Partial<SiteCheck> = {
      places,
      measurementId: done.id,
      blind,
      certificate,
      ...(upgrades ? { upgrades } : {}),
    }
    const failed = places.flatMap((place, at) => (place.reachable || place.lost ? [] : [at]))
    if (answers.length > 0) {
      const [at] = failed
      if (failed.length !== 1 || !unheard(places[at])) return found
      const more = await askAgain(site, protocol, done.results[at].probe, signal)
      return { ...found, places: [...places, ...more] }
    }
    // where only the lookup failed, https was never tried, and an unread answer came over https
    const tried = failed.map((at) => places[at]).filter((place) => !nameFailed(place))
    if (site.scheme === "http" || tried.every(({ failure }) => failure === "unread")) return found
    const failures = tried.map(({ failure }) => failure)
    return { ...found, ...(await askPlain(site, failures, signal)) }
  } catch (error) {
    signal.throwIfAborted()
    return { placesError: error }
  }
}

async function fromHere(site: SiteCheck, signal: AbortSignal): Promise<SiteCheck["here"]> {
  // the browser stops plain http before it leaves an https page
  if (site.scheme === "http" && window.location.protocol === "https:") return { answer: "blocked" }
  const origin = `${site.scheme}://${site.host}${site.port ? `:${site.port}` : ""}`
  let answer: HereAnswer = "failed"
  // the icon is a second chance: a home page can redirect somewhere the browser will not follow
  for (const path of ["/", "/favicon.ico"]) {
    const startedAt = performance.now()
    try {
      await requestRaw(origin + path, {
        signal,
        mode: "no-cors",
        cache: "no-store",
        credentials: "omit",
        timeoutMs: 7000,
      })
      return { answer: "answers", ms: performance.now() - startedAt }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof NetError && error.kind === "timeout") return { answer: "timeout" }
      answer = "failed"
    }
  }
  return { answer }
}

async function nameOf(site: SiteCheck, signal: AbortSignal): Promise<SiteCheck["dns"]> {
  const answers = await Promise.allSettled(
    ["A", "AAAA"].map((type) => resolveDns(site.host, type, { signal }))
  )
  signal.throwIfAborted()
  const sets = answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : []))
  const addresses = sets.flatMap((set) => set.records.map((record) => record.data))
  const both = (status: string) => sets.length === 2 && sets.every((set) => set.status === status)
  const status =
    addresses.length > 0
      ? "found"
      : both("NXDOMAIN")
        ? "missing"
        : both("NOERROR")
          ? "empty"
          : sets.length === 2 && sets.some((set) => set.status === "SERVFAIL")
            ? "failing"
            : "unknown"
  const [noV4, noV6] = answers.map(
    (answer) =>
      answer.status === "fulfilled" &&
      ["NOERROR", "NXDOMAIN"].includes(answer.value.status) &&
      answer.value.records.length === 0
  )
  // rfc 6604: behind an alias, nxdomain is about the target
  const alias =
    status === "missing"
      ? sets.flatMap((set) => set.chain).findLast((record) => record.type === "CNAME")
      : undefined
  return {
    status,
    addresses,
    noV4,
    noV6,
    ...(alias ? { alias: alias.data.replace(/\.$/, "") } : {}),
  }
}

type Inner = { ip: string; scope: "network" | "device" | "nowhere" }

const SCOPES: Record<string, Inner["scope"]> = {
  private: "network",
  "carrier-grade NAT": "network",
  loopback: "device",
}

// a public name may still point into someone's private network, or at whoever asks
function innerAddress({ dns }: SiteCheck): Inner | null {
  const all = (dns?.addresses ?? []).map((ip) => ({ ip, reason: nonPublicReason(ip) }))
  if (all.some(({ reason }) => reason === null)) return null
  const inner = all.map(({ ip, reason }) => ({ ip, scope: SCOPES[reason ?? ""] ?? "nowhere" }))
  const nearest = (scope: Inner["scope"]) => inner.find((one) => one.scope === scope)
  return nearest("network") ?? nearest("device") ?? inner[0] ?? null
}

const nobodyOutside = (site: SiteCheck) =>
  site.dns?.status === "missing" || site.dns?.status === "empty" || innerAddress(site) !== null

type Bridge = <K extends "interfaces" | "ping" | "dns" | "http">(
  op: K,
  args: DesktopOps[K]["args"],
  options: { signal: AbortSignal }
) => Promise<DesktopOps[K]["result"]>

const PORTAL_CHECK = "http://www.gstatic.com/generate_204"

export async function checkLocal(
  signal: AbortSignal,
  desktop: Bridge = runDesktop
): Promise<LocalCheck> {
  const settings = await desktop("interfaces", {}, { signal })
  const { dnsServers, gateway } = settings
  const quiet = <T>(work: Promise<T>) => work.catch(() => (signal.throwIfAborted(), null))
  const [pinged, servers, plain] = await Promise.all([
    gateway ? quiet(desktop("ping", { host: gateway, count: 5 }, { signal })) : null,
    Promise.all(
      dnsServers.slice(0, 3).map(async (server) => {
        const reply = await quiet(
          desktop("dns", { name: "example.com", type: "A", server }, { signal })
        )
        return reply?.status === "NOERROR"
          ? { server, ok: true, ms: reply.ms }
          : { server, ok: false }
      })
    ),
    quiet(desktop("http", { url: PORTAL_CHECK, follow: 0, timeoutMs: 5000 }, { signal })),
  ])
  const times = pinged?.replies.flatMap((reply) => reply.ms ?? []) ?? []
  return {
    ...(gateway
      ? {
          gateway: {
            ip: gateway,
            sent: pinged?.sent ?? 0,
            received: pinged?.received ?? 0,
            avg: times.length ? times.reduce((sum, ms) => sum + ms, 0) / times.length : null,
          },
        }
      : {}),
    dnsServers: servers,
    adapters: adapterAddresses(settings),
    ...(plain?.hops[0] ? { portal: plain.hops[0].status !== 204 } : {}),
  }
}

// a blocker that stops every request to other sites leaves this one alone
async function ownSiteAnswers(signal: AbortSignal): Promise<boolean> {
  try {
    const url = new URL("/favicon.svg", window.location.href).href
    return (await requestRaw(url, { signal, cache: "no-store", timeoutMs: 5000 })).ok
  } catch {
    signal.throwIfAborted()
    return false
  }
}

export interface CheckupTarget {
  host: string
  port?: number
  scheme?: "http" | "https"
}

// port 80 alone means plain http, and a scheme's own port goes without saying (rfc 9110, 4.2.3)
function siteOf(target: CheckupTarget): SiteCheck {
  const { host, port, scheme = port === 80 ? "http" : "https" } = target
  return { host, port: port === (scheme === "http" ? 80 : 443) ? undefined : port, scheme }
}

export interface CheckupOptions {
  signal: AbortSignal
  update: (evidence: Evidence) => void
  desktop: boolean
}

export async function runCheckup(
  target: CheckupTarget | null,
  { signal, update, desktop }: CheckupOptions
): Promise<Evidence> {
  let evidence: Evidence = {
    online: navigator.onLine !== false,
    ...(target ? { site: siteOf(target) } : {}),
  }
  const learn = (part: Partial<Evidence>) => {
    evidence = { ...evidence, ...part }
    update(evidence)
  }
  const learnSite = (part: Partial<SiteCheck>) =>
    learn({ site: { ...(evidence.site as SiteCheck), ...part } })
  update(evidence)

  const locally = desktop
    ? checkLocal(signal).then(
        (local) => learn({ local }),
        () => signal.throwIfAborted()
      )
    : null

  const direct = Promise.all(DIRECT.map((one) => reach(one, signal))).then((list) =>
    learn({ direct: list })
  )
  const resolvers = Promise.all(RESOLVERS.map((one) => reach(one, signal))).then((list) =>
    learn({ resolvers: list })
  )
  const trace = edgeTrace(signal).then(
    (value) => learn({ trace: value }),
    (error: unknown) => {
      signal.throwIfAborted()
      const imposter = error instanceof NetError && error.kind === "bad-response"
      learn({ trace: null, ...(imposter ? { traceImposter: true } : {}) })
    }
  )
  const families = Promise.allSettled([
    publicAddress(4, signal),
    publicAddress(6, signal),
    trace,
  ]).then(([v4, v6]) => {
    signal.throwIfAborted()
    learn(familyStates(v4, v6, [evidence.trace?.ip]))
  })
  // awaited further down, but a stop can reject them before then
  void Promise.allSettled([families, locally])
  await Promise.all([direct, resolvers, trace])
  if (!anythingAnswers(evidence)) await families

  // nothing below can say more once every request so far has failed
  if (!anythingAnswers(evidence)) {
    // the desktop app loads its own pages from disk, so there it would prove nothing
    if (evidence.online && !desktop) learn({ walled: await ownSiteAnswers(signal) })
    await locally
    signal.throwIfAborted()
    return evidence
  }

  const timings = Promise.all(
    NETWORKS.map(async ({ name, url, cors }) => ({
      name,
      host: new URL(url).host,
      ...(await timeRoundTrips(url, { signal, cors })),
    }))
  ).then((networks) => learn({ networks }))

  const site = evidence.site
  const siteWork = site
    ? [
        // its own turn, so the site is not timed against the probes above
        timings.then(() => fromHere(site, signal)).then((here) => learnSite({ here })),
        nameOf(site, signal).then(async (dns) => {
          learnSite({ dns })
          // a name nobody outside can open is not worth a probe
          learnSite(
            nobodyOutside({ ...site, dns })
              ? { places: [] }
              : await fromElsewhere({ ...site, dns }, signal)
          )
        }),
      ]
    : []
  await Promise.all([families, timings, ...siteWork, locally])
  // this device was sent on to https and failed, so the places have to try that too
  const tried = evidence.site
  if (tried && sentOnward(tried) && /^(failed|timeout)$/.test(tried.here?.answer ?? "")) {
    const { host, port, dns, here } = tried
    const onward: SiteCheck = { host, port, scheme: "https", dns, here }
    learn({ site: onward })
    learnSite(await fromElsewhere(onward, signal))
  }
  signal.throwIfAborted()
  return evidence
}

export function anythingAnswers(evidence: Evidence): boolean {
  const { direct = [], resolvers = [] } = evidence
  return namesWork(evidence) || [...direct, ...resolvers].some((one) => one.ok || one.imposter)
}

function namesWork({ resolvers, trace, v4, v6, networks }: Evidence): boolean {
  return (
    Boolean(resolvers?.some((one) => one.ok)) ||
    Boolean(trace) ||
    v4?.status === "found" ||
    v6?.status === "found" ||
    Boolean(networks?.some((network) => network.samples.length > 0))
  )
}

const meddled = ({ direct, resolvers, traceImposter, local }: Evidence) =>
  Boolean(traceImposter || local?.portal) ||
  [...(direct ?? []), ...(resolvers ?? [])].some((one) => one.imposter)

// while a hotspot waits for its form, nothing behind it answers
const signInFirst = (evidence: Evidence) => Boolean(evidence.local?.portal) && !namesWork(evidence)

export type Mark = "ok" | "problem" | "note" | "unknown" | "waiting"

export interface CheckRow {
  id: string
  title: string
  mark: Mark
  text: string
}

const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`

const SLOW_MS = 150
const UNSTEADY_MS = 40
const WEAK_LINK_MS = 30

export function overallTiming(networks: readonly NetworkTiming[]) {
  const answering = networks.filter((network) => network.median !== null)
  const sent = networks.reduce((sum, network) => sum + network.sent, 0)
  const lost = answering.reduce((sum, network) => sum + network.sent - network.samples.length, 0)
  return {
    median: median(answering.flatMap((network) => network.median ?? [])),
    jitter: median(answering.flatMap((network) => network.jitter ?? [])),
    silent: networks.filter((network) => network.median === null).map((network) => network.name),
    lost,
    sent,
  }
}

function reachRow(evidence: Evidence, done: boolean): CheckRow {
  const row = { id: "reach", title: "Internet" }
  if (!evidence.online && !anythingAnswers(evidence)) {
    return { ...row, mark: "problem", text: "This device reports no network at all" }
  }
  if (!evidence.direct) return { ...row, mark: "waiting", text: "" }
  const answered = evidence.direct.filter((one) => one.ok).map((one) => one.name)
  if (answered.length > 0) {
    return { ...row, mark: "ok", text: `${list(answered)} answered with no name lookup` }
  }
  if (namesWork(evidence)) {
    return { ...row, mark: "ok", text: "Yes, though 1.1.1.1 and 8.8.8.8 did not answer" }
  }
  if (!done) return { ...row, mark: "waiting", text: "" }
  return evidence.walled
    ? { ...row, mark: "note", text: "This site loads, and no other service answers this page" }
    : { ...row, mark: "problem", text: "Nothing answered" }
}

function dnsRow(evidence: Evidence, done: boolean): CheckRow {
  const row = { id: "dns", title: "DNS" }
  const { resolvers } = evidence
  if (!resolvers) return { ...row, mark: "waiting", text: "" }
  const good = resolvers.filter((one) => one.ok).map((one) => one.name)
  if (good.length === resolvers.length) {
    return { ...row, mark: "ok", text: `${list(good)} were found by name, and both answered` }
  }
  if (good.length > 0 || namesWork(evidence)) {
    const silent = resolvers.filter((one) => !one.ok).map((one) => one.name)
    return {
      ...row,
      mark: "note",
      text: `Names resolve, but ${list(silent)} did not answer. Some networks and blockers stop DNS over HTTPS`,
    }
  }
  if (!done) return { ...row, mark: "waiting", text: "" }
  return anythingAnswers(evidence)
    ? { ...row, mark: "problem", text: "Addresses answer, names do not" }
    : { ...row, mark: "unknown", text: "Could not check, because nothing answered" }
}

type Connection = Pick<Evidence, "v4" | "v6" | "direct">

// 1.1.1.1 and 8.8.8.8 are ipv4 addresses, so an answer from either proves that ipv4 works
const familyWorks = (family: Family, { v4, v6, direct }: Connection) =>
  family === 6
    ? v6?.status === "found"
    : v4?.status === "found" || Boolean(direct?.some((one) => one.ok))

// the site's only kind of address, when this connection is known to lack it
function missingFamily(site: SiteCheck, connection: Connection): Family | null {
  const family = onlyFamily(site)
  if (!family || site.here?.answer === "answers" || familyWorks(family, connection)) return null
  const state = family === 4 ? connection.v4 : connection.v6
  return state?.status === "none" || state?.status === "stalled" ? family : null
}

function familyRow(evidence: Evidence, family: Family): CheckRow {
  const row = { id: `ipv${family}`, title: `IPv${family}` }
  const state = family === 4 ? evidence.v4 : evidence.v6
  if (!state) return { ...row, mark: "waiting", text: "" }
  if (state.status !== "found" && familyWorks(family, evidence)) {
    return {
      ...row,
      mark: "ok",
      text: "Works, though the services that show your address did not answer",
    }
  }
  switch (state.status) {
    case "found":
      return { ...row, mark: "ok", text: `Works. Websites see ${state.ip}` }
    case "stalled":
      return { ...row, mark: "problem", text: "Set up on this network, but requests get no answer" }
    case "none":
      return family === 6
        ? {
            ...row,
            mark: "note",
            text: "Not available here. Almost every site still works without it",
          }
        : { ...row, mark: "note", text: "Not available here. Sites without IPv6 will not open" }
    default:
      return { ...row, mark: "unknown", text: "The services that would tell did not answer" }
  }
}

function meddlingRow(evidence: Evidence): CheckRow {
  const row = { id: "between", title: "Interference" }
  const { trace, v4, v6 } = evidence
  if (signInFirst(evidence)) {
    return { ...row, mark: "problem", text: "A sign-in page answers in place of the internet" }
  }
  if (meddled(evidence)) {
    return { ...row, mark: "problem", text: "Something on the network answered for another site" }
  }
  if (trace === undefined || !v4) return { ...row, mark: "waiting", text: "" }
  if (!trace) return { ...row, mark: "unknown", text: "Could not check" }
  if (trace.gateway) {
    return { ...row, mark: "note", text: "Cloudflare Gateway filters this connection" }
  }
  if (trace.warp) return { ...row, mark: "note", text: "Cloudflare WARP carries this connection" }
  const sameFamily = trace.ip && familyOf(trace.ip) === 6 ? v6 : v4
  if (trace.ip && sameFamily?.status === "found" && !sameEndpoint(sameFamily.ip, trace.ip)) {
    return {
      ...row,
      mark: "note",
      text: `Two services see different addresses, ${sameFamily.ip} and ${trace.ip}. A VPN, a relay or two internet lines do this`,
    }
  }
  return {
    ...row,
    mark: "ok",
    text: "Test answers arrive unchanged, and no sign-in page got in the way",
  }
}

function timingRow(evidence: Evidence, done: boolean): CheckRow {
  const row = { id: "latency", title: "Response time" }
  const { networks } = evidence
  if (!networks) {
    return done
      ? { ...row, mark: "unknown", text: "Could not measure" }
      : { ...row, mark: "waiting", text: "" }
  }
  const { median: middle, jitter, silent, lost } = overallTiming(networks)
  if (middle === null) return { ...row, mark: "note", text: `No answer from ${list(silent)}` }
  const parts = [`${formatMs(middle)} median to ${networks.length - silent.length} networks`]
  if (jitter !== null) parts.push(`varies by ${formatMs(jitter)}`)
  if (lost > 0) parts.push(`${lost} ${lost === 1 ? "request" : "requests"} lost`)
  if (silent.length > 0) parts.push(`no answer from ${list(silent)}`)
  const bad = middle > SLOW_MS || lost > 0 || (jitter ?? 0) > UNSTEADY_MS || silent.length > 0
  return { ...row, mark: bad ? "note" : "ok", text: parts.join(", ") }
}

function localRow({ local }: Evidence, done: boolean): CheckRow {
  const row = { id: "router", title: "Your router" }
  if (!local) {
    return done
      ? { ...row, mark: "unknown", text: "Could not read the network settings" }
      : { ...row, mark: "waiting", text: "" }
  }
  const { gateway } = local
  if (!gateway) return { ...row, mark: "unknown", text: "Could not find its address" }
  if (gateway.received === 0) {
    return {
      ...row,
      mark: "note",
      text: `${gateway.ip} did not reply to ping. Some routers never do`,
    }
  }
  const lost = gateway.sent - gateway.received
  return {
    ...row,
    mark: lost > 0 ? "note" : "ok",
    text: `${gateway.ip} replies in ${formatMs(gateway.avg)}${lost > 0 ? `, ${lost} of ${gateway.sent} lost` : ""}`,
  }
}

function siteRow(site: SiteCheck, connection: Connection): CheckRow {
  const row = { id: "site", title: siteName(site) }
  if (!site.here || (!site.places && site.placesError === undefined)) {
    return { ...row, mark: "waiting", text: "" }
  }
  const verdict = judgeSite(site, connection)
  const marks: Record<SiteVerdict["kind"], Mark> = {
    up: "ok",
    "here-only": "note",
    "only-you": "problem",
    patchy: "note",
    down: "problem",
    broken: "note",
    "partly-broken": "note",
    certificate: "problem",
    missing: "problem",
    private: "note",
    "plain-only": "note",
    "no-https": "problem",
    "https-refused": "problem",
    cut: "problem",
    unread: "note",
    blind: "note",
    unknown: "unknown",
  }
  return { ...row, mark: marks[verdict.kind], text: verdict.short }
}

export function checkRows(evidence: Evidence, busy: boolean, desktop: boolean): CheckRow[] {
  const done = !busy
  const rows = [
    ...(desktop ? [localRow(evidence, done)] : []),
    reachRow(evidence, done),
    dnsRow(evidence, done),
    familyRow(evidence, 4),
    familyRow(evidence, 6),
    meddlingRow(evidence),
    timingRow(evidence, done),
    ...(evidence.site ? [siteRow(evidence.site, evidence)] : []),
  ]
  // stopped or cut short: a row that never finished is not a row that passed
  return done
    ? rows.map((row) =>
        row.mark === "waiting" ? { ...row, mark: "unknown", text: "Not tested" } : row
      )
    : rows
}

export interface SiteVerdict {
  kind:
    | "up"
    | "here-only"
    | "only-you"
    | "patchy"
    | "down"
    | "broken"
    | "partly-broken"
    | "certificate"
    | "missing"
    | "private"
    | "plain-only"
    | "no-https"
    | "https-refused"
    | "cut"
    | "unread"
    | "blind"
    | "unknown"
  short: string
  // about the one probe that heard nothing, when that is no fault of the site
  aside?: string
  // what the failures elsewhere have in common, when that says more than a guess
  cause?: string
}

const siteName = ({ host, port }: Pick<SiteCheck, "host" | "port">) =>
  port ? `${host}:${port}` : host

export function judgeSite(site: SiteCheck, connection: Connection = {}): SiteVerdict {
  const { here, dns, certificate, blind } = site
  const places = (site.places ?? []).filter((place) => !place.lost)
  const good = places.filter((place) => place.reachable)
  const failing = places.filter((place) => !place.reachable)
  const nowhere = places.length === 1 ? "the one place asked" : `any of ${places.length} places`
  const of = (count: number) =>
    `${count} of ${places.length} ${places.length === 1 ? "place" : "places"}`
  const share = of(good.length)
  const works = here?.answer === "answers"
  const stopped = here?.answer === "blocked"
  const silent = stopped ? "Browsers block plain HTTP from this page" : "No answer here"
  const nameless = failing.length > 0 && failing.every(nameFailed)
  const cause = nameless
    ? "Where it failed, the name gave no usable address. A recent DNS change or a filter on that network does this."
    : failing.length === 2 && failing.some((place) => place.again)
      ? "Both test machines that failed are in one country, so it may be blocked or hard to reach there."
      : undefined
  // one silence beside an answer says more about that probe than about the site
  const quiet =
    failing.length === 1 &&
    unheard(failing[0]) &&
    !(dns?.status === "failing" && failing[0].failure === "lookup") &&
    (works || good.length > 0)
  const aside = quiet
    ? `One test machine, in ${failing[0].from}, got no answer, often because of its own connection.${good.some((place) => place.again) ? " A second one in the same country got through." : ""}`
    : undefined

  const inner = innerAddress(site)
  if (inner) {
    const { ip, scope } = inner
    const [mine, shut] = {
      network: [
        `Answers here. Its address, ${ip}, is private, so nobody outside can open it`,
        `Its address, ${ip}, is not on the public internet`,
      ],
      device: [
        `Answers here. Its address, ${ip}, is this device itself, so nobody else can open it`,
        `Its address, ${ip}, always means the device you are using`,
      ],
      nowhere: [
        `Answers here, though public DNS gives it ${ip}, which no website on the internet can use`,
        `Its address, ${ip}, is one that no website on the internet can use`,
      ],
    }[scope]
    return works ? { kind: "up", short: mine } : { kind: "private", short: shut }
  }
  if ((dns?.status === "missing" || dns?.status === "empty") && good.length === 0) {
    return works
      ? { kind: "up", short: "Answers here, though public DNS has no address for it" }
      : {
          kind: "missing",
          short: dns.alias
            ? `It is an alias for ${dns.alias}, which does not exist`
            : "Public DNS has no address for this name",
        }
  }
  if (places.length === 0) {
    if (works) {
      return {
        kind: "up",
        short: `Answers here in ${formatMs(here.ms)}. Could not check from elsewhere`,
      }
    }
    return { kind: "unknown", short: `${silent}, and the outside check could not run` }
  }
  if (good.length === 0) {
    const count = (...kinds: PlaceAnswer["failure"][]) =>
      failing.filter(({ failure }) => kinds.includes(failure)).length
    const most = (...kinds: PlaceAnswer["failure"][]) => count(...kinds) * 2 > failing.length
    const unread = count("unread")
    const badTls = most("tls", "alert", "plain")
    if (works) {
      if (most("unread")) {
        return {
          kind: "up",
          short:
            "Answers here. It answers elsewhere too, but not with a page the test machines can read",
        }
      }
      const short = `Answers here, but not from ${nowhere}`
      return quiet
        ? { kind: "up", short, aside }
        : {
            kind: "here-only",
            short,
            cause: badTls
              ? "The test machines could not set up a secure connection, and your browser can. The site may turn them away, or its HTTPS may not suit every program."
              : cause,
          }
    }
    if (site.plainOnly) return { kind: "plain-only", short: "Answers plain HTTP but not HTTPS" }
    if (badTls) {
      return most("alert")
        ? { kind: "https-refused", short: "The server answers, but refuses a secure connection" }
        : { kind: "no-https", short: "The server answers, but HTTPS does not work" }
    }
    if (unread > 0) {
      return {
        kind: "unread",
        short: `Answers from ${of(unread)}, but not with a page the test machines can read. ${silent}`,
      }
    }
    const short = stopped
      ? `No answer from ${nowhere}. ${silent}`
      : `No answer here or from ${nowhere}`
    const cut = count("cut")
    if (cut > 0) {
      return {
        kind: "cut",
        short,
        cause: `in ${of(cut)} the connection was cut before a page arrived. ${
          site.upgrades ? "Its HTTPS may be broken" : "The site may be down"
        }, ${site.port ? "that port may not be for web pages, " : ""}or it may turn away visitors from some countries.`,
      }
    }
    return {
      kind: "down",
      short,
      cause: nameless
        ? "The name gave no usable address there, so its DNS is the likely cause."
        : undefined,
    }
  }
  if (certificate && !works) return { kind: "certificate", short: certificate }
  const untested = stopped
    ? sentOnward(site)
      ? "It sends visitors on to HTTPS, which was not tested"
      : silent
    : blind && !missingFamily(site, connection) && `This page cannot test it: ${blind}`
  const errors = good.filter((place) => (place.status ?? 0) >= 500)
  if (errors.length > 0) {
    const missed = !works && !untested
    return {
      kind: errors.length === good.length ? "broken" : missed ? "patchy" : "partly-broken",
      short: `Answers with an error, HTTP ${errors[0].status}, to ${of(errors.length)}${missed ? ", and does not answer here" : ""}`,
    }
  }
  const fine = failing.length === 0 || quiet
  if (works) {
    return fine
      ? { kind: "up", short: `Answers here and from ${share}`, aside }
      : { kind: "here-only", short: `Answers here, but from only ${share}`, cause }
  }
  if (untested) {
    return fine
      ? { kind: "blind", short: `Answers from ${share}. ${untested}`, aside }
      : { kind: "patchy", short: `Answers from only ${share}. ${untested}`, cause }
  }
  if (!fine) {
    return { kind: "patchy", short: `Answers from only ${share}, and not from here`, cause }
  }
  const only = onlyFamily(site)
  const maybe =
    only && !missingFamily(site, connection) && !familyWorks(only, connection)
      ? `It has only an IPv${only} address, which a connection without IPv${only} cannot reach.`
      : undefined
  return {
    kind: "only-you",
    short: `Answers from ${share}, but not from here`,
    aside: maybe ?? aside,
  }
}

export interface Step {
  text: string
  href?: string
}

export interface Diagnosis {
  tone: "ok" | "warning" | "problem" | "unknown"
  headline: string
  detail: string
  steps: Step[]
}

// a page that is never https, so a hotspot can swap in its sign-in form
const PLAIN_PAGE: Step = {
  text: "On hotel, train or café Wi-Fi? Open a plain page to bring up the sign-in form",
  href: "http://neverssl.com/",
}

const speedStep: Step = { text: "Run a speed test", href: "/tools/speed-test/" }

const pingStep = (host: string): Step => ({
  text: `Ping ${host} from other countries`,
  href: `/tools/ping-traceroute/?host=${encodeURIComponent(host)}`,
})

export function diagnose(evidence: Evidence): Diagnosis {
  const { site, local, networks, v6 } = evidence
  const silence = !anythingAnswers(evidence)
  if (silence && !evidence.online) {
    return {
      tone: "problem",
      headline: "This device is offline.",
      detail: "It reports no network connection, so the fault is before the router.",
      steps: [
        { text: "Check Wi-Fi or the cable, and that airplane mode is off" },
        { text: "Restart the Wi-Fi on this device, then run this again" },
      ],
    }
  }
  if (signInFirst(evidence)) {
    return {
      tone: "problem",
      headline: "This network wants you to sign in first.",
      detail: "A plain request came back as something else, which is how a hotspot shows its form.",
      steps: [PLAIN_PAGE],
    }
  }
  if (silence) {
    if (evidence.walled) {
      return {
        tone: "warning",
        headline: "The internet works, but something blocks this check.",
        detail:
          "This site loads, and every request to another service fails. A content blocker, a browser extension or a strict firewall does that.",
        steps: [
          { text: "Turn off content blockers for this page, then run this again" },
          { text: "On a company or school network, only some sites may be allowed" },
        ],
      }
    }
    if (local?.gateway && local.gateway.received > 0) {
      return {
        tone: "problem",
        headline: "Your router works, but the internet behind it does not.",
        detail: `${local.gateway.ip} replies in ${formatMs(local.gateway.avg)}, and nothing beyond it answers.`,
        steps: [
          { text: "Restart the modem or fibre box, and wait two minutes" },
          {
            text: "Still nothing? The fault is with your provider: call them or check their status page over mobile data",
          },
        ],
      }
    }
    return {
      tone: "problem",
      headline: "You are connected to a network, but nothing on the internet answers.",
      detail: "Requests to several unrelated companies failed, by name and by address.",
      steps: [
        PLAIN_PAGE,
        { text: "Turn off any VPN, firewall or content blocker for a minute, then run this again" },
        {
          text: "Restart the router. If another device on the same Wi-Fi fails too, it is the line, not you",
        },
      ],
    }
  }

  if (!namesWork(evidence) && evidence.direct?.some((one) => one.ok)) {
    return {
      tone: "problem",
      headline: "Your connection works, but DNS does not.",
      detail:
        "Servers answer by address and none answer by name, so the DNS server your device uses is failing.",
      steps: [
        { text: "Set DNS to 1.1.1.1 or 8.8.8.8 on this device, or on the router for everyone" },
        { text: "Restart the router if it is the one answering DNS" },
        PLAIN_PAGE,
      ],
    }
  }
  if (meddled(evidence)) {
    return {
      tone: "problem",
      headline: "Something on this network answers in place of real sites.",
      detail:
        "A request to a known service came back with someone else's content. A sign-in page, a filter or a proxy does this.",
      steps: [PLAIN_PAGE, { text: "On a company or school network, ask the people who run it" }],
    }
  }

  if (site) {
    const found = siteDiagnosis(site, evidence)
    if (found) return found
  }

  const timing = networks ? overallTiming(networks) : null
  const verdict = site && judgeSite(site, evidence)
  const siteNote = verdict
    ? [` ${siteName(site)} ${verdict.short.replace(/^A/, "a")}.`, verdict.aside]
        .filter(Boolean)
        .join(" ")
    : ""
  if (v6?.status === "stalled") {
    return {
      tone: "warning",
      headline: "Your connection works, but IPv6 is broken.",
      detail: `The network offers IPv6 and then drops it, so some sites hang before they open.${siteNote}`,
      steps: [
        { text: "Restart the router" },
        { text: "If it stays broken, turn IPv6 off on the router until your provider fixes it" },
      ],
    }
  }
  if (timing && timing.median === null) {
    return {
      tone: "warning",
      headline: "Your connection works, but ordinary web requests fail.",
      detail: `Names resolve, and ${list(timing.silent)} do not answer. A content blocker or a strict firewall does this.${siteNote}`,
      steps: [{ text: "Turn off content blockers and any VPN, then run this again" }, speedStep],
    }
  }
  if (timing && timing.silent.length > 0) {
    return {
      tone: "warning",
      headline: `Your connection works, but ${list(timing.silent)} ${timing.silent.length === 1 ? "does" : "do"} not answer.`,
      detail: `The other networks respond in ${formatMs(timing.median)}. A filter, a blocker or a fault on that route would look like this.${siteNote}`,
      steps: [
        { text: "Turn off content blockers and any VPN, then run this again" },
        {
          text: "Trace the route from other countries",
          href: "/tools/ping-traceroute/?tab=traceroute",
        },
      ],
    }
  }
  if (timing?.median) {
    const unsteady = timing.lost > 0 || (timing.jitter ?? 0) > UNSTEADY_MS
    const gateway = local?.gateway
    if (
      gateway?.received &&
      (gateway.received < gateway.sent || (gateway.avg ?? 0) > WEAK_LINK_MS)
    ) {
      return {
        tone: "warning",
        headline: "Your connection works, but the link to your router is weak.",
        detail: `${gateway.ip} takes ${formatMs(gateway.avg)} and answered ${gateway.received} of ${gateway.sent} pings. A good link answers all of them in a few milliseconds.${siteNote}`,
        steps: [
          { text: "Move closer to the Wi-Fi, use the 5 GHz band, or plug in a cable" },
          speedStep,
        ],
      }
    }
    if (timing.median > SLOW_MS || unsteady) {
      return {
        tone: "warning",
        headline: `Your connection works, but it is ${timing.median > SLOW_MS ? "slow to respond" : "unsteady"}.`,
        detail: `Requests take ${formatMs(timing.median)}${timing.jitter === null ? "" : ` and vary by ${formatMs(timing.jitter)}`}${timing.lost > 0 ? `, and ${timing.lost} of ${timing.sent} got no answer` : ""}.${siteNote}`,
        steps: [
          { text: "Move closer to the Wi-Fi, or plug in a cable, and compare" },
          { text: "Pause downloads, backups and calls on the same line" },
          speedStep,
        ],
      }
    }
  }
  return {
    tone: "ok",
    // siteDiagnosis has already spoken for a site that is anything but up
    headline: site
      ? `Your connection works, and ${siteName(site)} is up.`
      : "Your connection works.",
    detail: `${timing?.median ? `Names resolve, and independent networks answer in ${formatMs(timing.median)}.` : "Names resolve and servers answer."}${siteNote}`,
    steps: site
      ? [...(verdict?.aside ? [pingStep(site.host)] : []), speedStep]
      : [{ text: "If one site still fails, enter it above and run this again" }, speedStep],
  }
}

const familySteps = (family: Family, stalled: boolean): Step[] => [
  { text: `Try a connection that has IPv${family}. Mobile data may be one` },
  ...(family === 4
    ? [
        {
          // dns64 (rfc 6147)
          text: "Turn off any VPN and any DNS server you set yourself. With only IPv6, the provider's own DNS is often what opens such sites",
        },
        { text: "Restart the router. If that does not help, ask your provider about IPv4" },
      ]
    : [
        {
          text: stalled
            ? "Turn off any VPN and restart the router, since IPv6 is set up here but gets no answer"
            : "Turn off any VPN, check that IPv6 is on in the router, and ask your provider whether it offers IPv6",
        },
      ]),
]

// null when the site is fine and the connection itself deserves the headline
function siteDiagnosis(site: SiteCheck, connection: Connection): Diagnosis | null {
  const { host } = site
  const name = siteName(site)
  const verdict = judgeSite(site, connection)
  const ping = pingStep(host)
  const lookup: Step = { text: `Look up ${host}`, href: lookupHref(host) }
  const servers: Step = {
    text: "See what its DNS servers answer",
    href: `/tools/dns-tools/?name=${encodeURIComponent(host)}`,
  }
  const blocked = site.here?.answer === "blocked"
  const onward = sentOnward(site)
  const aside = verdict.aside ? ` ${verdict.aside}` : ""

  const missing = missingFamily(site, connection)
  const otherWays =
    missing &&
    familySteps(missing, (missing === 4 ? connection.v4 : connection.v6)?.status === "stalled")
  const dnsFails =
    site.dns?.status === "failing"
      ? "Public DNS gets no usable answer for this name, so it opens only where another DNS server still finds it. The site's owner has to fix its DNS."
      : undefined
  // known, not guessed: why it does not open here
  const known = missing
    ? `It has only an IPv${missing} address, and your connection has no working IPv${missing}.`
    : site.here?.answer === "answers"
      ? undefined
      : dnsFails
  const lacking = missing ? ` ${known}` : ""
  // and that explains nothing about the failures elsewhere
  const elsewhere = (guess: string) =>
    known ? `${known} Elsewhere, ${guess}` : guess.charAt(0).toUpperCase() + guess.slice(1)
  // a tab uses the same connection
  const open = (text: string): Step => otherWays?.[0] ?? { text, href: `${site.scheme}://${name}/` }
  const tryIt = open(`Open ${name} in a tab to try it yourself`)
  const later: Step = { text: "Look for the site's status page or social accounts" }
  const upgrades = site.upgrades ? " Plain HTTP only sends visitors there." : ""
  const httpsSteps: Step[] = [
    ...(site.plainOnly === undefined
      ? [{ text: `Try http://${name}`, href: `http://${name}/` }]
      : []),
    {
      text: "See what is wrong with its HTTPS",
      href: `/tools/ssl-checker/?host=${encodeURIComponent(name)}`,
    },
  ]
  const mobile: Step = dnsFails
    ? { text: "Try the site over mobile data, where another DNS server may still find it" }
    : { text: "Try the site over mobile data to compare" }
  switch (verdict.kind) {
    case "missing":
      if (site.dns?.alias) {
        return {
          tone: "problem",
          headline: `Your connection works, but ${host} leads nowhere.`,
          detail: `${verdict.short}. The site's owner has to fix that.`,
          steps: [servers],
        }
      }
      return {
        tone: "problem",
        headline:
          site.dns?.status === "empty"
            ? `Your connection works, but ${host} has no address.`
            : `Your connection works, but ${host} does not exist in DNS.`,
        detail:
          site.dns?.status === "empty"
            ? "The name exists, and its DNS lists no server for a website."
            : "The name may be misspelt, expired or not set up.",
        steps: [
          site.dns?.status === "empty" && !host.startsWith("www.")
            ? { text: `Try www.${host}`, href: `/tools/network-tester/?site=www.${host}` }
            : { text: "Check the spelling" },
          lookup,
        ],
      }
    case "private": {
      const scope = innerAddress(site)?.scope
      if (scope === "network") {
        return {
          tone: "warning",
          headline: `Your connection works, but ${name} is on a private network.`,
          detail: `${verdict.short}.`,
          steps: [{ text: "Connect to that network or its VPN, then try again" }, lookup],
        }
      }
      return {
        tone: "warning",
        headline: `Your connection works, but ${name} ${scope === "device" ? "points to your own device" : "has no usable address"}.`,
        detail: `${verdict.short}. Only the owner of the name can change that.`,
        steps: [lookup],
      }
    }
    case "down":
      return {
        tone: "problem",
        headline: `Your connection works, but ${name} ${
          blocked || (site.places ?? []).filter((place) => !place.lost).length < 2
            ? "seems to be down"
            : site.port
              ? "gives nobody a web page"
              : "is down for everyone"
        }.`,
        detail: `${verdict.short}.${
          dnsFails
            ? " Its DNS servers give no usable answer, which alone takes a site down."
            : verdict.cause
              ? ` ${verdict.cause}`
              : site.upgrades
                ? " Only plain HTTP answers, and it sends visitors on to HTTPS."
                : site.port
                  ? ` Nothing listens on that port, a firewall blocks it, or it ${site.scheme === "http" ? "does not speak plain HTTP" : "is not a web server"}.`
                  : ""
        }${blocked ? lacking : ""}`,
        steps: [
          blocked ? tryIt : { text: "Nothing to fix on your side. Try again in a few minutes" },
          later,
          dnsFails || verdict.cause ? servers : ping,
        ],
      }
    case "cut":
      return {
        tone: "problem",
        headline: `Your connection works, but ${name} did not open ${blocked ? "anywhere we tried" : "here or anywhere else we tried"}.`,
        detail: `${verdict.short}. ${elsewhere(verdict.cause ?? "")}${
          site.upgrades ? " Only plain HTTP answers, and it sends visitors on to HTTPS." : ""
        }`,
        steps: [blocked ? tryIt : { text: "Try again in a few minutes" }, later, ping],
      }
    case "unread":
      return {
        tone: "warning",
        headline: `Your connection works, but the answer of ${name} could not be read.`,
        detail: `${verdict.short}.${lacking} It may be made for apps or other programs, and not for browsers.`,
        steps: [tryIt, ping],
      }
    case "patchy":
      return {
        tone: "warning",
        headline: `Your connection works, but ${name} answers only in some places.`,
        detail: `${verdict.short}. ${
          dnsFails ??
          (verdict.cause
            ? [known, verdict.cause].filter(Boolean).join(" ")
            : elsewhere(
                "the fault is probably on their side, or the site turns some networks away."
              ))
        }`,
        steps: [
          otherWays?.[0] ?? (blocked || site.blind ? tryIt : mobile),
          { text: "Try again in a few minutes" },
          dnsFails ? servers : ping,
        ],
      }
    case "broken":
    case "partly-broken":
      return {
        tone: "warning",
        headline: `Your connection works, but ${name} ${verdict.kind === "broken" ? "answers with an error" : "gives an error in some places"}.`,
        detail: `${verdict.short}. ${elsewhere("either its server is in trouble, or it turns automated visitors away.")}`,
        steps:
          otherWays ??
          (known
            ? [mobile, servers]
            : [
                open(`Open ${name} in a tab to see which`),
                {
                  text: "If you get the error too, the fault is on their side. Try again in a few minutes",
                },
              ]),
      }
    case "certificate":
      return {
        tone: "problem",
        headline: `Your connection works, but browsers refuse ${name}.`,
        detail: `${verdict.short}. The site's owner has to fix that.`,
        steps: [
          {
            text: "See the certificate",
            href: `/tools/ssl-checker/?host=${encodeURIComponent(name)}`,
          },
        ],
      }
    case "only-you":
      return {
        tone: "problem",
        headline: `${name} is up, but not for you.`,
        detail: `${verdict.short}. ${known ?? "Something on your side is in the way, or the site blocks your network."}${aside}`,
        steps: otherWays
          ? [...otherWays, ping]
          : dnsFails
            ? [mobile, servers]
            : [
                open(`Open ${name} in a private window, with content blockers off`),
                { text: "Turn off any VPN, and try mobile data to compare" },
                {
                  text: "Set DNS to 1.1.1.1 or 8.8.8.8, in case your resolver blocks or misplaces it",
                },
                ping,
              ],
      }
    case "here-only":
      return {
        tone: "warning",
        headline: `${name} works for you, but not everywhere.`,
        detail: `${verdict.short}. ${dnsFails ?? verdict.cause ?? "It may block some countries or automated visitors, or be partly down."}`,
        steps: [dnsFails ? servers : ping],
      }
    case "plain-only":
      return {
        tone: "warning",
        headline: `${name} is up, but only without HTTPS.`,
        detail: `HTTPS does not work there, but plain HTTP does.${lacking}`,
        steps: [otherWays?.[0] ?? { text: `Open http://${name}`, href: `http://${name}/` }],
      }
    case "no-https":
      return {
        tone: "problem",
        headline: `Your connection works, but ${site.port ? `${name} does not answer with HTTPS` : `the HTTPS of ${name} does not`}.`,
        detail: `The server answers, but no secure connection can be set up, so browsers cannot open https://${name}.${upgrades} ${
          site.port
            ? "Either its HTTPS is broken, or that port is for something else."
            : "The site's owner has to fix that."
        }`,
        steps: httpsSteps,
      }
    case "https-refused":
      return {
        tone: "problem",
        headline: `Your connection works, but ${name} refuses a secure connection.`,
        detail: `The server answers and then ends the attempt, so https://${name} does not open.${upgrades} Its HTTPS may be set up wrongly, or it may only let in visitors who have a certificate of their own.`,
        steps: httpsSteps,
      }
    case "blind":
      return {
        tone: "ok",
        headline: `Your connection works, and ${name} ${onward ? "answers over plain HTTP" : "is up"}.`,
        detail: `${verdict.short}.${lacking}${aside}`,
        steps: [
          ...(onward
            ? [{ text: `Check https://${name}`, href: `/tools/network-tester/?site=${name}` }]
            : []),
          tryIt,
          ...(aside ? [ping] : []),
        ],
      }
    case "unknown":
      return {
        tone: "unknown",
        headline: `Your connection works, but ${name} ${site.here?.answer === "blocked" ? "could not be tested" : "did not answer you"}.`,
        detail: `${known ? `${known} ` : ""}${
          site.placesError === undefined
            ? "The test machines elsewhere could not test it"
            : `Nobody else could be asked (${describeNetError(site.placesError).title})`
        }, so ${known ? "whether the site is up is not known" : "it may be the site or it may be you"}.`,
        steps: [
          otherWays?.[0] ??
            (dnsFails ? mobile : { text: "Try the site over mobile data to find out which" }),
          dnsFails ? servers : lookup,
        ],
      }
    default:
      return null
  }
}

// what a link may carry: the site and nothing else from a pasted address
export const siteText = ({ host, port, scheme }: CheckupTarget) =>
  `${scheme === "http" ? "http://" : ""}${siteName({ host, port })}`

// why a host cannot be compared from outside, in words for the field
export function unsuitableSite(host: string): string | null {
  const hidden = hiddenReason(host)
  if (hidden) return `${hidden}, so nobody outside your network can test it.`
  if (/^[\d.]+$/.test(host) || host.includes(":")) {
    return "Enter a site name, such as example.com. Ping & Traceroute can test a bare address."
  }
  return null
}

export function reportText(evidence: Evidence, desktop: boolean): string {
  const { headline, detail, steps } = diagnose(evidence)
  const words: Record<Mark, string> = {
    ok: "OK",
    problem: "PROBLEM",
    note: "NOTE",
    unknown: "UNKNOWN",
    waiting: "WAITING",
  }
  return [
    `${headline} ${detail}`,
    "",
    ...checkRows(evidence, false, desktop).map(
      (row) => `${words[row.mark]}\t${row.title}: ${row.text}`
    ),
    ...(evidence.networks ?? []).map(
      (network) =>
        `\t${network.name}: ${network.median === null ? "no answer" : `${formatMs(network.median)} median of ${network.samples.length}`}`
    ),
    ...(evidence.site?.places ?? []).map(
      (place) =>
        `\t${evidence.site?.host} from ${place.from}: ${place.reachable ? `HTTP ${place.status}` : place.lost ? "not tested" : "failed"}${place.note ? `, ${place.note}` : ""}`
    ),
    "",
    ...steps.map((step) => `- ${step.text}${step.href ? ` (${step.href})` : ""}`),
  ].join("\n")
}
