import type { Finding } from "@/lib/findings"
import { resolveDns } from "@/lib/net/doh"
import { countryName } from "@/lib/net/providers/geo"
import { hedge } from "@/lib/net/providers/shared"
import { exitByDns } from "@/lib/net/providers/tor"
import { NetError, getJson, getText } from "@/lib/net/request"
import { nonPublicReason, reverseName } from "@/lib/net/target"
import { compressIPv6, expandIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import { formatOffset, isTimeZone, zoneOffsetMs } from "@/lib/timezones"
import type { DesktopOps, Family } from "@/types/desktop"

// never from a cache: the whole point is what the connection looks like right now
const FRESH = { cache: "no-store", credentials: "omit", timeoutMs: 6000 } as const

const EDGE = "https://speed.cloudflare.com"

// each host has records for one family only, so the answer cannot be the wrong family
const ADDRESS_SOURCES: Record<Family, readonly string[]> = {
  4: ["https://api.ipify.org/", "https://ipv4.icanhazip.com/"],
  6: ["https://api6.ipify.org/", "https://ipv6.icanhazip.com/"],
}

export const STUN_HOST = "stun.cloudflare.com"

export const familyOf = (ip: string): Family => (ip.includes(":") ? 6 : 4)

const familyKey = (ip: string) => (familyOf(ip) === 4 ? "v4" : "v6")

const validFor = (family: Family, ip: string) =>
  family === 4 ? isValidIPv4(ip) : ip.includes(":") && isValidIPv6(ip)

async function askAddress(url: string, family: Family, signal: AbortSignal): Promise<string> {
  const text = (await getText(url, { ...FRESH, signal })).trim()
  if (!validFor(family, text)) {
    const { host } = new URL(url)
    throw new NetError("bad-response", host, `${host} sent something that is not an IP address`)
  }
  return family === 6 ? compressIPv6(text) : text
}

const HEDGE_MS = 1200

const failureKind = (error: unknown) =>
  error instanceof NetError && error.status === undefined ? error.kind : null

export async function publicAddress(family: Family, signal: AbortSignal): Promise<string> {
  const [primary, spare] = ADDRESS_SOURCES[family]
  const errors: unknown[] = []
  const ask = (url: string) => () =>
    askAddress(url, family, signal).catch((error: unknown) => {
      errors.push(error)
      throw error
    })
  try {
    return await hedge(ask(primary), ask(spare), signal, HEDGE_MS)
  } catch (error) {
    signal.throwIfAborted()
    // one refusal beside one silence says something about the services, not about the family
    if (new Set(errors.map(failureKind)).size === 1) throw error
    throw new NetError("bad-response", new URL(primary).host, "The address services disagree")
  }
}

export type AddressState =
  | { status: "found"; ip: string }
  // refused at once, which is what a missing route looks like
  | { status: "none" }
  // the request left and nothing came back
  | { status: "stalled" }
  // the services failed or were blocked, which says nothing about the connection
  | { status: "unknown" }

export type FamilyStates = Record<"v4" | "v6", AddressState>

type Outcome = PromiseSettledResult<string>

function addressState(outcome: Outcome, otherFamilyAnswered: boolean): AddressState {
  if (outcome.status === "fulfilled") return { status: "found", ip: outcome.value }
  const kind = otherFamilyAnswered ? failureKind(outcome.reason) : null
  if (kind === "timeout") return { status: "stalled" }
  return { status: kind === "unreachable" ? "none" : "unknown" }
}

// a refusal means "no such family" only when the same services answered over the other one;
// otherwise a content blocker stopping both would read as no ipv4 and no ipv6
export function familyStates(
  v4: Outcome,
  v6: Outcome,
  // what cloudflare saw, which fills in for a service that a blocker stopped
  spares: readonly (string | undefined)[] = []
): FamilyStates {
  const states = {
    v4: addressState(v4, v6.status === "fulfilled"),
    v6: addressState(v6, v4.status === "fulfilled"),
  }
  for (const ip of spares) {
    const key = ip && familyKey(ip)
    if (key && states[key].status !== "found") states[key] = { status: "found", ip }
  }
  return states
}

// asked again for every leak test, since a vpn may have come up after the page was opened
export async function currentAddresses(signal: AbortSignal): Promise<FamilyStates> {
  const [v4, v6, trace] = await Promise.allSettled([
    publicAddress(4, signal),
    publicAddress(6, signal),
    edgeTrace(signal),
  ])
  signal.throwIfAborted()
  return familyStates(v4, v6, trace.status === "fulfilled" ? [trace.value.ip] : [])
}

interface CloudflareMeta {
  clientIp: string
  httpProtocol?: string
  asn?: number
  asOrganization?: string
  country?: string
  region?: string
  city?: string
  colo?: string | { iata?: string; city?: string }
}

export interface Edge {
  // over whichever family the browser picked
  ip: string
  http?: string
  asn?: number
  provider?: string
  country?: string
  region?: string
  city?: string
  colo?: { code: string; city?: string }
}

export function readEdge(meta: CloudflareMeta): Edge {
  const colo = typeof meta.colo === "string" ? { iata: meta.colo } : meta.colo
  return {
    ip: familyOf(meta.clientIp) === 6 ? compressIPv6(meta.clientIp) : meta.clientIp,
    http: meta.httpProtocol,
    asn: meta.asn || undefined,
    provider: meta.asOrganization || undefined,
    country: meta.country || undefined,
    region: meta.region || undefined,
    city: meta.city || undefined,
    ...(colo?.iata ? { colo: { code: colo.iata, city: colo.city } } : {}),
  }
}

export async function edgeDetails(signal: AbortSignal): Promise<Edge> {
  const meta = await getJson<CloudflareMeta>(`${EDGE}/meta`, { ...FRESH, signal })
  if (!meta.clientIp) {
    throw new NetError("bad-response", new URL(EDGE).host, "Cloudflare sent no address")
  }
  return readEdge(meta)
}

export interface Trace {
  ip?: string
  http?: string
  tls?: string
  country?: string
  colo?: string
  warp: boolean
  gateway: boolean
  postQuantum: boolean
}

export function parseTrace(text: string): Trace | null {
  const fields = new Map(
    text.split("\n").flatMap((line) => {
      const at = line.indexOf("=")
      return at > 0 ? [[line.slice(0, at), line.slice(at + 1).trim()] as const] : []
    })
  )
  // a login page or a filter's block page answers 200 too
  if (!fields.has("fl") || !fields.has("ip")) return null
  return {
    ip: fields.get("ip"),
    // h3 here, http/2 and http/1.1 for the others
    http: fields
      .get("http")
      ?.replace(/^h(?=\d)/, "http/")
      .toUpperCase(),
    tls: fields.get("tls"),
    country: fields.get("loc"),
    colo: fields.get("colo"),
    warp: /^(?:on|plus)$/.test(fields.get("warp") ?? ""),
    gateway: fields.get("gateway") === "on",
    postQuantum: /mlkem|kyber/i.test(fields.get("kex") ?? ""),
  }
}

export async function edgeTrace(signal: AbortSignal): Promise<Trace> {
  const trace = parseTrace(await getText(`${EDGE}/cdn-cgi/trace`, { ...FRESH, signal }))
  if (trace) return trace
  const { host } = new URL(EDGE)
  throw new NetError("bad-response", host, `Something other than ${host} answered`)
}

interface GeoJs {
  ip?: string
  country?: string
  country_code?: string
  region?: string
  city?: string
  accuracy?: number
  timezone?: string
  asn?: number
  organization_name?: string
}

export interface Place {
  // the address it describes, which a split vpn can make a different one
  ip?: string
  country?: string
  region?: string
  city?: string
  accuracyKm?: number
  timezone?: string
  asn?: number
  provider?: string
}

// the country's centre with a 1000 km radius: the database knows the country and no more
const COUNTRY_ONLY_KM = 1000

// what geojs sends when it has no as number, from the range set aside for private use
const NO_ASN = 64512

export function readPlace(geo: GeoJs): Place {
  const precise = (geo.accuracy ?? COUNTRY_ONLY_KM) < COUNTRY_ONLY_KM
  const provided = geo.asn !== NO_ASN && geo.organization_name !== "Unknown"
  return {
    ip: geo.ip,
    country: geo.country_code ? originName(geo.country_code) : geo.country,
    // without a city the zone is only that of the country's middle
    ...(precise
      ? {
          region: geo.region,
          city: geo.city,
          accuracyKm: geo.accuracy,
          // an older browser may not know a renamed zone, and then it cannot compare
          timezone: geo.timezone && isTimeZone(geo.timezone) ? geo.timezone : undefined,
        }
      : {}),
    ...(provided ? { asn: geo.asn, provider: geo.organization_name } : {}),
  }
}

export async function addressPlace(signal: AbortSignal): Promise<Place> {
  return readPlace(
    await getJson<GeoJs>("https://get.geojs.io/v1/ip/geo.json", { ...FRESH, signal })
  )
}

// cloudflare adds two codes that are no country: XX for unknown and T1 for tor
const originName = (code: string | undefined) =>
  code && code !== "XX" && code !== "T1" ? countryName(code) : undefined

export function placeText(place: Pick<Place, "city" | "region" | "country">): string {
  const parts = [place.city, place.region === place.city ? undefined : place.region, place.country]
  return parts.filter(Boolean).join(", ")
}

export const edgePlaceText = ({ city, country }: Edge) =>
  placeText({ city, country: originName(country) })

// null when the address has no reverse name; a failed lookup throws instead
export async function reverseNameOf(ip: string, signal: AbortSignal): Promise<string | null> {
  const answer = await resolveDns(reverseName(ip), "PTR", { signal })
  const name = answer.records[0]?.data.replace(/\.$/, "")
  if (name) return name
  // broken reverse zones are common, and a servfail is not an empty answer
  if (answer.status === "NOERROR" || answer.status === "NXDOMAIN") return null
  throw new NetError("bad-response", answer.resolver, `The reverse zone answered ${answer.status}`)
}

// apple names these three as the exits of icloud private relay
const RELAY_ASNS: Record<number, string> = {
  13335: "Cloudflare",
  36183: "Akamai",
  54113: "Fastly",
}

// networks that sell servers, not home lines: vpn, proxy and remote desktop exits live here
const HOSTING_ASNS = new Set([
  8075, 8100, 9009, 12876, 14061, 14618, 16276, 16509, 20473, 24940, 28753, 30633, 31898, 35916,
  36236, 36352, 39351, 40676, 45102, 46562, 51167, 53667, 60068, 60781, 62240, 63949, 132203,
  136787, 207137, 212238, 396982,
])
const HOSTING_NAME =
  /\b(?:hosting|hoster|datacent(?:er|re)|data cent(?:er|re)|vps|vpn|dedicated servers?|colocation|cloud)\b/i

const CARRIER_NAT_NAME = /(?:^|[.-])(?:cg-?nat|cgn|lsn)[\d-]*(?:[.-]|$)/i
const NAT_NAME = /(?:^|[.-])nat[\d-]*(?:[.-]|$)/i

// only what there is evidence for; silence here is not proof of a plain home line
export function connectionClues(
  report: ConnectionReport,
  browserZone: string,
  now: number
): Finding[] {
  const { edge, trace, place, tor } = report
  const names = Object.values(report.names ?? {})
  const asn = edge?.asn ?? place?.asn
  const provider = edge?.provider ?? place?.provider ?? ""
  const clues: Finding[] = []

  if (tor || edge?.country === "T1" || trace?.country === "T1") {
    clues.push({
      id: "tor",
      severity: "info",
      title: "This address is a Tor exit",
      why: "Websites see the exit relay, not you. Many of them block these addresses or ask for a CAPTCHA.",
      source: tor ? "Tor Project exit list" : "Cloudflare",
    })
  }
  if (trace?.warp || trace?.gateway) {
    clues.push({
      id: "warp",
      severity: "info",
      title: trace.gateway
        ? "Traffic passes through Cloudflare Gateway"
        : "Cloudflare WARP is carrying this connection",
      evidence: `warp=${trace.warp ? "on" : "off"}, gateway=${trace.gateway ? "on" : "off"}`,
      why: trace.gateway
        ? "A company or school usually sets this up, and it can filter and log what you open."
        : "Websites see a Cloudflare address in place of the one your provider gave you.",
      source: "Cloudflare",
    })
  } else if (asn && RELAY_ASNS[asn]) {
    clues.push({
      id: "relay",
      severity: "info",
      title: `This address belongs to ${RELAY_ASNS[asn]}, not to an internet provider`,
      evidence: `AS${asn} ${provider}`.trim(),
      why: "iCloud Private Relay and some VPN apps leave the internet from here.",
    })
  } else if (asn && (HOSTING_ASNS.has(asn) || HOSTING_NAME.test(provider))) {
    clues.push({
      id: "hosting",
      severity: "info",
      title: HOSTING_ASNS.has(asn)
        ? "This address belongs to a hosting company"
        : "This address seems to belong to a hosting company",
      evidence: `AS${asn} ${provider}`.trim(),
      why: "Home and mobile lines rarely look like this. VPNs, proxies, cloud desktops and company gateways do.",
    })
  }

  const other = seenBy(report).find((ip) => {
    const own = ip && report[familyKey(ip)]
    return own && own.status === "found" && !sameEndpoint(own.ip, ip)
  })
  if (other) {
    const own = report[familyKey(other)]
    clues.push({
      id: "two-addresses",
      severity: "info",
      title: "Two services see two different addresses",
      evidence: `${own?.status === "found" ? own.ip : ""} and ${other}`,
      why: "A VPN or proxy that covers only some sites does this, and so do two internet lines that share the load. The provider and location shown above can belong to either one.",
    })
  }

  const gap = zoneGap(browserZone, place?.timezone, now)
  if (gap) {
    clues.push({
      id: "timezone",
      severity: "info",
      title: "Your clock and your address disagree about where you are",
      evidence: `Browser ${browserZone} (${gap.browser}), address ${place?.timezone} (${gap.address})`,
      why: "A VPN does this, and so does travelling or a provider that registers its addresses in one city. Websites can compare the two as well.",
    })
  }

  const carrier = names.find((name) => name && CARRIER_NAT_NAME.test(name))
  const shared = carrier ?? names.find((name) => name && NAT_NAME.test(name))
  if (shared) {
    clues.push({
      id: "cgnat",
      severity: "info",
      title: carrier
        ? "Your provider probably shares this address between customers"
        : "This address is probably shared with other people",
      evidence: shared,
      why: carrier
        ? "The reverse name mentions carrier-grade NAT. Port forwarding does not work behind it, and other customers can get the address blocked."
        : "The reverse name mentions NAT, which puts many devices behind one address. An office, a school or a mobile provider does this, and what others do can get the address blocked.",
    })
  }
  return clues
}

// which of the signs above could not be looked for, so silence never reads as an all-clear
export function uncheckedClues({ edge, trace, place, tor }: ConnectionReport): string[] {
  return [
    !(edge?.asn ?? place?.asn) && "who owns the address",
    !place?.timezone && "whether its time zone matches yours",
    !trace && "Cloudflare WARP",
    // cloudflare marks tor visitors as country T1, so either source will do
    (tor ?? null) === null && !(edge?.country ?? trace?.country) && "Tor",
  ].filter((part) => part !== false)
}

// offsets, not names: Europe/Paris against Europe/Berlin is no mismatch
export function zoneGap(
  browserZone: string,
  addressZone: string | undefined,
  now: number
): { browser: string; address: string } | null {
  if (!addressZone) return null
  try {
    const browser = zoneOffsetMs(now, browserZone)
    const address = zoneOffsetMs(now, addressZone)
    return browser === address
      ? null
      : { browser: formatOffset(browser), address: formatOffset(address) }
  } catch {
    return null
  }
}

export interface IceCandidate {
  type: string
  address: string
  port: number
}

// candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> ...
export function parseCandidate(line: string): IceCandidate | null {
  const parts = line
    .trim()
    .replace(/^a=/, "")
    .replace(/^candidate:/, "")
    .split(/\s+/)
  if (parts.length < 8 || parts[6] !== "typ") return null
  return { address: parts[4], port: Number(parts[5]), type: parts[7] }
}

// one line per adapter, without the addresses that only work on the wire next to it
export function adapterAddresses({
  interfaces,
}: DesktopOps["interfaces"]["result"]): { name: string; addresses: string[] }[] {
  return interfaces
    .filter((item) => !item.internal)
    .map(({ name, addresses }) => ({
      name,
      addresses: addresses
        .filter(({ scope }) => scope === "global" || scope === "private")
        .map(({ address, prefix }) => `${address}/${prefix}`),
    }))
    .filter(({ addresses }) => addresses.length > 0)
}

const network64 = (ip: string) => expandIPv6(ip).split(":").slice(0, 4).join(":")

// privacy addresses rotate inside one /64, so the same /64 is the same home
export const sameEndpoint = (a: string, b: string) =>
  a === b || (familyOf(a) === 6 && familyOf(b) === 6 && network64(a) === network64(b))

// null means the browser has no webrtc at all
export function judgeWebRtc(lines: readonly string[] | null, web: FamilyStates): Finding[] {
  if (lines === null) {
    return [
      {
        id: "off",
        severity: "ok",
        title: "WebRTC is turned off in this browser",
        why: "A page has nothing to ask, so nothing can leak this way. Video calls in the browser will not work either.",
      },
    ]
  }
  const seen = seenAddresses(web)
  const candidates = lines.flatMap((line) => parseCandidate(line) ?? [])
  const unique = (values: string[]) => [...new Set(values)]
  const hidden = unique(
    candidates.filter((c) => c.address.endsWith(".local")).map((c) => c.address)
  )
  const addresses = unique(
    candidates
      .filter((c) => isValidIPv4(c.address) || isValidIPv6(c.address))
      .map((c) => c.address.toLowerCase())
  )
  const publics = addresses.filter((ip) => nonPublicReason(ip) === null)
  const locals = addresses.filter((ip) =>
    ["private", "link-local", "carrier-grade NAT"].includes(nonPublicReason(ip) ?? "")
  )
  const strangers = publics.filter((ip) => !seen.some((known) => sameEndpoint(ip, known)))
  // with no web address to compare against, a stranger is no leak yet
  const leaks = strangers.filter((ip) => web[familyKey(ip)].status !== "unknown")
  const findings: Finding[] = []

  if (publics.length === 0) {
    findings.push({
      id: "no-public",
      severity: "unknown",
      title: "WebRTC gave no public address in this test",
      why: "UDP may be blocked on this network, or the browser, an extension or a VPN limits WebRTC. Nothing leaked here, but another network could behave differently.",
    })
  } else if (seen.length === 0) {
    findings.push({
      id: "no-baseline",
      severity: "unknown",
      title: `WebRTC shows ${publics.join(" and ")}`,
      why: "The address websites see could not be read, so there is nothing to compare this with.",
    })
  } else if (leaks.length > 0) {
    findings.push({
      id: "leak",
      severity: "risk",
      title: `WebRTC shows ${leaks.join(" and ")}, which is not the address websites see`,
      evidence: `Websites see ${seen.join(", ")}`,
      why: "Any page can read this without asking. If you use a VPN, this is probably the address it is meant to hide: turn on WebRTC protection in the VPN or the browser. Without one, a provider that spreads customers over several addresses looks the same.",
    })
  } else if (strangers.length > 0) {
    findings.push({
      id: "no-baseline",
      severity: "unknown",
      title: `WebRTC also shows ${strangers.join(" and ")}`,
      evidence: `Websites see ${seen.join(", ")}`,
      why: `The IPv${familyOf(strangers[0])} address websites see could not be read, so there is nothing to compare this with.`,
    })
  } else {
    findings.push({
      id: "no-leak",
      severity: "ok",
      title: "WebRTC shows only the address websites already see",
      evidence: publics.join(", "),
    })
  }

  if (locals.length > 0) {
    const carrier = locals.find((ip) => nonPublicReason(ip) === "carrier-grade NAT")
    findings.push({
      id: "local-visible",
      severity: "improve",
      title: "Pages can read your address on the local network",
      evidence: locals.join(", "),
      why: carrier
        ? `${carrier} is from the range used for carrier-grade NAT and by mesh VPNs such as Tailscale.`
        : "It shows how your network is numbered and helps to tell your device apart from others.",
    })
  }
  if (hidden.length > 0) {
    findings.push({
      id: "mdns",
      severity: "ok",
      title: "Your local addresses are hidden",
      evidence: hidden.join(", "),
      why: "The browser puts a random .local name (mDNS) where the local address would be, so a page learns nothing from it.",
    })
  }
  return findings
}

export interface ConnectionReport {
  // epoch ms of the start of the check
  at?: number
  v4?: AddressState
  v6?: AddressState
  // null once the service has failed; undefined while it is still being asked
  edge?: Edge | null
  trace?: Trace | null
  place?: Place | null
  // reverse names by address; null when there is none
  names?: Record<string, string | null>
  tor?: boolean | null
}

export const seenAddresses = ({ v4, v6 }: Pick<ConnectionReport, "v4" | "v6">): string[] =>
  [v4, v6].flatMap((state) => (state?.status === "found" ? [state.ip] : []))

const seenBy = ({ edge, trace, place }: ConnectionReport): string[] =>
  [edge?.ip, trace?.ip, place?.ip].filter((ip) => ip !== undefined)

export async function readConnection(
  signal: AbortSignal,
  update: (report: ConnectionReport) => void
): Promise<ConnectionReport> {
  let report: ConnectionReport = { at: Date.now() }
  const learn = (part: Partial<ConnectionReport>) => {
    report = { ...report, ...part }
    update(report)
  }
  const failures: unknown[] = []
  const soft = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
      return await work
    } catch (error) {
      signal.throwIfAborted()
      failures.push(error)
      return null
    }
  }
  const described = new Set<string>()
  const describe = async (ip: string) => {
    if (described.has(ip)) return
    described.add(ip)
    await Promise.all([
      soft(reverseNameOf(ip, signal).then((name) => ({ name }))).then((found) => {
        if (found) learn({ names: { ...report.names, [ip]: found.name } })
      }),
      familyOf(ip) === 4 &&
        soft(exitByDns(ip, signal)).then((tor) => learn({ tor: tor && tor.role === "exit" })),
    ])
  }

  const v4 = publicAddress(4, signal)
  const v6 = publicAddress(6, signal)
  const families = Promise.allSettled([v4, v6])
  const settle = async () => {
    const [first, second] = await families
    signal.throwIfAborted()
    const spares = seenBy(report)
    if (first.status === "fulfilled" || second.status === "fulfilled" || spares.length > 0) {
      learn(familyStates(first, second, spares))
    }
    await Promise.all(seenAddresses(report).map(describe))
  }
  // these name an address too, often first and also when a blocker stops the others
  const hear = async (part: Pick<ConnectionReport, "edge" | "trace" | "place">) => {
    const [ip] = seenBy(part)
    learn({
      ...part,
      ...(ip && !report[familyKey(ip)] ? { [familyKey(ip)]: { status: "found", ip } } : {}),
    })
    await settle()
  }
  // settled from the start, so a stop halfway leaves no rejection unhandled
  const follow = Promise.allSettled([
    v4.then((ip) => learn({ v4: { status: "found", ip } })),
    v6.then((ip) => learn({ v6: { status: "found", ip } })),
    soft(edgeDetails(signal)).then((edge) => hear({ edge })),
    soft(edgeTrace(signal)).then((trace) => hear({ trace })),
    soft(addressPlace(signal)).then((place) => hear({ place })),
  ])
  await settle()
  await follow
  signal.throwIfAborted()

  if (seenAddresses(report).length === 0) throw failures[0] ?? new Error("No service answered")
  return report
}
