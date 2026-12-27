import type { Piece } from "@/components/net/sentence"
import type { Finding } from "@/lib/findings"
import type { DshieldReport, SpamReport } from "@/lib/net/providers/abuse"
import type { Neighbours } from "@/lib/net/providers/bgpkit"
import type { GeoPlace } from "@/lib/net/providers/geo"
import { hostingSign } from "@/lib/net/providers/hosting"
import type { Exposure, RankedVuln } from "@/lib/net/providers/internetdb"
import type { Route, RouteOrigin, RoutingStatus } from "@/lib/net/providers/ripestat"
import { explainValidity, type RouteValidity } from "@/lib/net/providers/rpki"
import { hasStopped, type TorStatus } from "@/lib/net/providers/tor"
import { endSentence } from "@/lib/net/rdap/describe"
import { COMMON_PORTS } from "@/lib/reference/ports"
import type { AsnOwner } from "./network-record"

// null while the answer is on its way, "failed" when nobody could say
export type Known<T> = T | "failed" | null

const known = <T>(value: Known<T>): T | null => (value === "failed" ? null : value)

const LEGAL =
  /\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|ag|bv|b v|nv|sa|s a|sas|ab|as|oy|plc|pty|srl|spa)\b/g

const bareName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(LEGAL, " ")
    .replace(/\s+/g, " ")
    .trim()

export const sameOrganization = (a: string, b: string) =>
  bareName(a) !== "" && bareName(a) === bareName(b)

export const originName = (origin: RouteOrigin) => origin.holder?.name ?? `AS${origin.asn}`

function list(pieces: Piece[][]): Piece[] {
  return pieces.flatMap((piece, index) => [
    ...(index === 0 ? [] : [index === pieces.length - 1 ? " and " : ", "]),
    ...piece,
  ])
}

const named = (origin: RouteOrigin): Piece[] =>
  origin.holder
    ? [{ strong: origin.holder.name }, " (", { entity: `AS${origin.asn}` }, ")"]
    : [{ entity: `AS${origin.asn}` }]

export function placeText(place: GeoPlace): string {
  const parts = [place.city, place.region, place.country]
  return [...new Set(parts.filter(Boolean))].join(", ")
}

function whereabouts(place: GeoPlace): string {
  if (place.precision === "city") {
    return ` GeoLite places it ${place.city ? "near" : "in"} ${placeText(place)}.`
  }
  if (place.precision === "country") return ` GeoLite only knows the country: ${place.country}.`
  return ""
}

const HOSTING_NOTE = {
  listed: " This network sells servers, so this is probably not someone's home or phone.",
  named: " The network's name suggests that it sells servers, not home or phone lines.",
}

export interface AddressFacts {
  ip: string
  route: Known<Route>
  // the organisation the registry names; null when it names none
  organization: string | null
  place: Known<GeoPlace>
}

export function addressVerdict({ ip, route, organization, place }: AddressFacts): Piece[] {
  if (route === null) return ["Looking up ", { strong: ip }]
  const where = known(place)
  const tail = where ? [whereabouts(where)] : []
  if (route === "failed") {
    return organization
      ? [
          { strong: ip },
          `${endSentence(` is registered to ${organization}`)} Could not check who announces it.`,
          ...tail,
        ]
      : ["Could not check who announces ", { strong: ip }, ".", ...tail]
  }
  if (!route.prefix || route.origins.length === 0) {
    return [
      { strong: ip },
      organization
        ? ` is registered to ${organization} but not announced`
        : " is not announced by any network",
      ", so the rest of the internet has no route to it.",
    ]
  }
  const prefix: Piece = { entity: route.prefix }
  if (route.origins.length > 1) {
    return [
      { strong: ip },
      ` is in `,
      prefix,
      `, which ${route.origins.length} networks announce at once: `,
      ...list(route.origins.map(named)),
      ".",
      ...tail,
    ]
  }
  const [origin] = route.origins
  const hosting = hostingSign(origin.asn, origin.holder?.name)
  if (hosting) tail.unshift(HOSTING_NOTE[hosting])
  if (organization && origin.holder && sameOrganization(organization, origin.holder.name)) {
    return [
      { strong: ip },
      " belongs to ",
      { strong: organization },
      ", which announces it from ",
      { entity: `AS${origin.asn}` },
      " as part of ",
      prefix,
      ".",
      ...tail,
    ]
  }
  return [
    { strong: ip },
    organization ? ` is registered to ${organization} and announced by ` : " is announced by ",
    ...named(origin),
    " as part of ",
    prefix,
    ".",
    ...tail,
  ]
}

const SERVICES = new Map(COMMON_PORTS.map((entry) => [entry.port, entry.service]))

const MORE_SERVICES: Record<number, string> = {
  81: "HTTP alternate",
  2083: "cPanel",
  2087: "cPanel WHM",
  2222: "SSH alternate",
  5601: "Kibana",
  7547: "CWMP router management",
  8000: "HTTP alternate",
  8081: "HTTP alternate",
  8291: "MikroTik Winbox",
  8888: "HTTP alternate",
  9100: "Printer or node exporter",
  9200: "Elasticsearch",
  9300: "Elasticsearch",
  10000: "Webmin",
  11211: "Memcached",
}

export const serviceName = (port: number): string | null =>
  SERVICES.get(port) ?? MORE_SERVICES[port] ?? null

// services that are meant to sit behind a firewall or a vpn
const SENSITIVE = new Set([
  23, 135, 139, 445, 1433, 1521, 2375, 3306, 3389, 5432, 5601, 5900, 5984, 6379, 7547, 8291, 9200,
  9300, 10250, 11211, 27017,
])

export const sensitivePorts = (ports: readonly number[]) =>
  ports.filter((port) => SENSITIVE.has(port))

const TAG_FINDINGS: Record<string, Pick<Finding, "severity" | "title">> = {
  compromised: { severity: "risk", title: "Shodan tagged this host as compromised" },
  malware: { severity: "risk", title: "Shodan tagged this host for malware" },
  c2: { severity: "risk", title: "Shodan tagged this host as a command and control server" },
  doublepulsar: { severity: "risk", title: "Shodan found the DoublePulsar implant here" },
  "eol-product": { severity: "improve", title: "Runs software past its end of life" },
  "eol-os": { severity: "improve", title: "Runs an operating system past its end of life" },
  honeypot: { severity: "info", title: "Shodan thinks this is a honeypot" },
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`

export function validityFinding(validity: RouteValidity): Finding | null {
  if (validity.state !== "invalid") return null
  return {
    id: `rpki-${validity.asn}`,
    severity: "broken",
    title: `The route from AS${validity.asn} is RPKI invalid`,
    evidence: explainValidity(validity),
    why: "Networks that check route origins drop it, so parts of the internet cannot reach this address. It is either a stale ROA or somebody announcing space that is not theirs.",
    source: "RIPE NCC Routinator",
  }
}

export function moasFinding(origins: readonly RouteOrigin[]): Finding | null {
  if (origins.length < 2) return null
  return {
    id: "moas",
    severity: "info",
    title: `${origins.length} networks announce this prefix at the same time`,
    evidence: origins.map((origin) => `AS${origin.asn} ${origin.holder?.name ?? ""}`).join(", "),
    why: "Normal for anycast and for networks under one owner. If the names have nothing to do with each other, it can be a hijack or a leak.",
  }
}

export interface AddressEvidence {
  route: Route | null
  validity: readonly RouteValidity[]
  exposure: Exposure | null
  vulns: readonly RankedVuln[]
  tor: TorStatus | null
  dshield: DshieldReport | null
  spam: SpamReport | null
}

// only what somebody would act on; everything else stays in its own section
export function addressFindings(evidence: AddressEvidence): Finding[] {
  const { route, validity, exposure, vulns, tor, dshield, spam } = evidence
  const findings: (Finding | null)[] = [
    ...validity.map(validityFinding),
    route && moasFinding(route.origins),
  ]
  if (tor?.role === "exit" && hasStopped(tor)) {
    findings.push({
      id: "tor-exit",
      severity: "info",
      title: "This was a Tor exit relay within the past week",
      why: "It is not running now. Traffic from before it stopped belongs to anonymous Tor users, not to whoever runs the address.",
      source: "Tor Project",
    })
  } else if (tor?.role === "exit") {
    findings.push({
      id: "tor-exit",
      severity: "risk",
      title: "This is a Tor exit relay",
      why: "Traffic from it belongs to anonymous Tor users, not to whoever runs the address. Blocking it blocks all of them.",
      source: "Tor Project",
    })
  }
  const exploited = vulns.filter((vuln) => vuln.exploited)
  if (exploited.length > 0) {
    findings.push({
      id: "kev",
      severity: "risk",
      title: `${plural(exploited.length, "possible vulnerability", "possible vulnerabilities")} here ${exploited.length === 1 ? "is" : "are"} known to be exploited`,
      evidence: exploited
        .slice(0, 6)
        .map((vuln) => vuln.id)
        .join(", "),
      why: "Shodan infers these from version banners, so a patched server can still show them. Check the installed version before acting.",
      source: "Shodan InternetDB, CISA KEV",
    })
  }
  const open = sensitivePorts(exposure?.ports ?? [])
  if (open.length > 0) {
    findings.push({
      id: "sensitive-ports",
      severity: "risk",
      title: `${open.length === 1 ? "A service" : "Services"} that should not face the internet answered here`,
      evidence: open.map((port) => `${port} ${serviceName(port) ?? ""}`.trim()).join(", "),
      why: "Databases, file sharing and remote control are usual ways in. If this is yours, put them behind a firewall or a VPN.",
      source: "Shodan InternetDB, weekly snapshot",
    })
  }
  for (const tag of exposure?.tags ?? []) {
    const known = TAG_FINDINGS[tag]
    if (known) findings.push({ id: `tag-${tag}`, ...known, source: "Shodan InternetDB" })
  }
  if (dshield && dshield.reports > 0) {
    findings.push({
      id: "dshield",
      severity: "risk",
      title: `DShield sensors logged ${plural(dshield.reports, "report")} about it`,
      evidence: `${plural(dshield.targets, "target")}, last on ${dshield.lastSeen ?? "an unknown date"}`,
      why: "DShield collects firewall logs from volunteers, so this is unwanted traffic somebody received from it.",
      source: "SANS ISC DShield",
    })
  }
  if (spam?.listed) {
    findings.push({
      id: "spam",
      severity: "risk",
      title: `StopForumSpam has ${plural(spam.times, "spam report")} about it`,
      evidence: spam.lastSeen ? `last on ${spam.lastSeen}` : undefined,
      source: "StopForumSpam",
    })
  }
  return findings.filter((finding) => finding !== null)
}

export interface PrefixFacts {
  prefix: string
  route: Known<Route>
  status: Known<RoutingStatus>
  // one per origin; null while nobody has said
  validity: readonly RouteValidity[] | null
}

function signature(validity: readonly RouteValidity[] | null): string {
  if (!validity || validity.length === 0) return ""
  const one = validity.length === 1
  const invalid = validity.filter((entry) => entry.state === "invalid").length
  if (invalid > 0) {
    return one
      ? "its origin is RPKI invalid"
      : `${invalid} of its ${validity.length} origins ${invalid === 1 ? "is" : "are"} RPKI invalid`
  }
  if (validity[0].state === "not-found") return "no ROA protects it"
  return one ? "its origin is RPKI valid" : "its origins are RPKI valid"
}

export function prefixVerdict({ prefix, route, status, validity }: PrefixFacts): Piece[] {
  if (route === null) return ["Looking up ", { strong: prefix }]
  if (route === "failed") return ["Could not check who announces ", { strong: prefix }, "."]
  if (!route.prefix || route.origins.length === 0) {
    if (status === null || status === "failed") {
      return [
        { strong: prefix },
        " is not announced as a whole. ",
        status === null
          ? "Checking for smaller blocks inside it."
          : "Could not check for smaller blocks inside it.",
      ]
    }
    const inside = status.moreSpecific.length
    return inside > 0
      ? [
          { strong: prefix },
          ` is not announced as a whole, but ${inside >= 50 ? "at least 50" : inside} smaller ${inside === 1 ? "block" : "blocks"} inside it ${inside === 1 ? "is" : "are"}.`,
        ]
      : [{ strong: prefix }, " is not announced, so the rest of the internet has no route to it."]
  }
  const who = list(route.origins.map(named))
  if (route.prefix !== prefix) {
    return [
      { strong: prefix },
      " is not announced on its own. Its traffic follows ",
      { entity: route.prefix },
      ", announced by ",
      ...who,
      ".",
    ]
  }
  const seen = known(status)
  const share = seen && seen.peers > 0 ? seen.seenBy / seen.peers : null
  const reach =
    share === null
      ? ""
      : share > 0.95
        ? " Nearly all of RIPE's vantage points see it"
        : ` Only ${Math.round(share * 100)}% of RIPE's vantage points see it`
  const signed = signature(validity)
  return [
    { strong: prefix },
    " is announced by ",
    ...who,
    ".",
    reach && signed ? `${reach}, and ${signed}.` : reach ? `${reach}.` : "",
    !reach && signed ? ` ${signed[0].toUpperCase()}${signed.slice(1)}.` : "",
  ]
}

export interface AsnFacts {
  asn: number
  overview: Known<AsnOwner>
  // the registries answered and hold no record, so a name comes from an older copy
  unregistered: boolean
  country: string | null
  prefixes: { v4: number; v6: number } | null
  providers: Neighbours | null
  customers: Neighbours | null
}

export function asnVerdict(facts: AsnFacts): Piece[] {
  const { asn, overview, unregistered, country, prefixes, providers, customers } = facts
  const self: Piece = { strong: `AS${asn}` }
  if (overview === null) return ["Looking up ", self]
  if (overview === "failed") return ["Could not check who holds ", self, "."]
  if (!overview.holder) {
    return [
      self,
      overview.assigned
        ? " is assigned, but no source names its holder."
        : " is not assigned to anyone.",
    ]
  }
  const { name } = overview.holder
  const intro: Piece[] = unregistered
    ? [
        "No registry has a record of ",
        self,
        " now. Older data names ",
        { strong: name },
        " as its holder.",
      ]
    : [
        self,
        " is ",
        { strong: name },
        // a company name can bring its own full stop
        country ? ` (${country}).` : name.endsWith(".") ? "" : ".",
      ]
  if (overview.announced === false || (prefixes && prefixes.v4 + prefixes.v6 === 0)) {
    return [...intro, " It announces nothing at the moment."]
  }
  if (!prefixes) return intro
  const { v4, v6 } = prefixes
  const announced =
    v4 > 0 && v6 > 0
      ? `${v4.toLocaleString("en")} IPv4 and ${plural(v6, "IPv6 prefix", "IPv6 prefixes")}`
      : plural(
          v4 + v6,
          `${v4 > 0 ? "IPv4" : "IPv6"} prefix`,
          `${v4 > 0 ? "IPv4" : "IPv6"} prefixes`
        )
  // inferred from paths, so it is worded as what the paths suggest
  const suggested = [
    providers && plural(providers.total, "transit provider"),
    customers && plural(customers.total, "customer"),
  ].filter(Boolean)
  return [
    ...intro,
    ` It announces ${announced}.`,
    suggested.length > 0 ? ` BGP paths suggest ${suggested.join(" and ")}.` : "",
  ]
}
