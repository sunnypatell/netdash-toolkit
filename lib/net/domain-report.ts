import { cached } from "@/lib/net/cache"
import { failsCheck } from "@/lib/net/dns-lookup"
import { mailRoute, nsProvider } from "@/lib/net/dns-records"
import { resolveDns, type DnsAnswerSet } from "@/lib/net/doh"
import { cymruAs, cymruOrigin } from "@/lib/net/providers/cymru"
import { NetError, getJson } from "@/lib/net/request"
import { endSentence, formatDay } from "@/lib/net/rdap/describe"
import type { Registration } from "@/lib/net/rdap/registration"
import { nonPublicReason } from "@/lib/net/target"

const HOURS = 60 * 60_000

const bare = (name: string) => name.trim().toLowerCase().replace(/\.$/, "")

function answered(answer: DnsAnswerSet): DnsAnswerSet {
  if (answer.status === "NOERROR" || answer.status === "NXDOMAIN") return answer
  const message = `DNS answered ${answer.status} for ${answer.name}`
  throw new NetError("bad-response", answer.resolver, message)
}

export interface HostAddress {
  ip: string
  asn?: number
  holder?: string
  prefix?: string
  // "private", "loopback": an address the internet cannot reach
  special?: string
  // the network could not be looked up, which is not the same as having none
  failed?: boolean
}

export interface Addresses {
  exists: boolean
  cname?: string
  addresses: HostAddress[]
}

async function withNetwork(ip: string, signal: AbortSignal): Promise<HostAddress> {
  const special = nonPublicReason(ip)
  if (special) return { ip, special }
  try {
    const origin = await cymruOrigin(ip, signal)
    if (!origin) return { ip }
    const as = await cymruAs(origin.asns[0], signal).catch(() => null)
    signal.throwIfAborted()
    return { ip, asn: origin.asns[0], prefix: origin.prefix, holder: as?.holder ?? undefined }
  } catch {
    signal.throwIfAborted()
    return { ip, failed: true }
  }
}

export async function findAddresses(host: string, signal: AbortSignal): Promise<Addresses> {
  const answers = await Promise.all([
    resolveDns(host, "A", { signal }).then(answered),
    resolveDns(host, "AAAA", { signal }).then(answered),
  ])
  const ips = answers.flatMap((answer) => answer.records.map((record) => record.data))
  const aliases = answers[0].chain.filter((record) => record.type === "CNAME")
  return {
    // nxdomain behind an alias is about its target, not about this name
    exists: aliases.length > 0 || answers.some((answer) => answer.status === "NOERROR"),
    cname: aliases.length > 0 ? bare(aliases[aliases.length - 1].data) : undefined,
    addresses: await Promise.all(ips.map((ip) => withNetwork(ip, signal))),
  }
}

export type Dnssec = "signed" | "unsigned" | "broken" | "unvalidated"

export interface NameserverFacts {
  nameservers: string[]
  hosts: string[]
  dnssec: Dnssec
  // the resolver's own reason, when validation fails
  reason?: string
}

export async function findNameservers(
  domain: string,
  signal: AbortSignal
): Promise<NameserverFacts> {
  const [ns, ds] = await Promise.all([
    resolveDns(domain, "NS", { signal }),
    resolveDns(domain, "DS", { signal }).then(answered),
  ])
  const signed = ds.records.length > 0
  const failing = ns.status === "SERVFAIL" && signed
  const shown = answered(failing ? await resolveDns(domain, "NS", { signal, cd: true }) : ns)
  const nameservers = shown.records.map((record) => bare(record.data)).sort()
  const hosts = nameservers.map(nsProvider).filter((host) => host !== null)
  // a servfail that clears once checking is off is the signature's fault, unless nobody was reached
  const broken = failing && shown.status === "NOERROR" && failsCheck([ns.ede ?? []], signed)
  return {
    nameservers,
    hosts: [...new Set(hosts)],
    dnssec: broken ? "broken" : !signed ? "unsigned" : ns.authenticated ? "signed" : "unvalidated",
    reason: broken ? ns.ede?.map((error) => error.text).find(Boolean) : undefined,
  }
}

export interface MailFacts {
  // the name these facts are about: the host when it takes mail itself, else its domain
  domain: string
  // lowest preference first
  exchanges: string[]
  // who runs the ones that get the mail first, and those same servers in words
  providers: string[]
  receivers: string
  // rfc 7505: a single "." says the domain takes no mail
  refusesMail: boolean
  spf: string[]
  // testing: receivers are asked to apply the next softer policy (rfc 9989 4.7)
  dmarc: { policy: string; inherited: boolean; testing: boolean } | null
  // several records at one name cancel each other out (rfc 9989 4.10)
  dmarcClash: boolean
  services: string[]
}

const VERIFICATIONS: [RegExp, string][] = [
  [/^google-site-verification=/i, "Google"],
  [/^ms=ms\d+/i, "Microsoft 365"],
  [/^apple-domain(?:-verification)?=/i, "Apple"],
  [/^facebook-domain-verification=/i, "Meta"],
  [/^atlassian-domain-verification=/i, "Atlassian"],
  [/^adobe-(?:idp|sign)-/i, "Adobe"],
  [/^docusign=/i, "DocuSign"],
  [/^zoom[-_]?(?:domain[-_])?verif/i, "Zoom"],
  [/^stripe-verification=/i, "Stripe"],
  [/^dropbox-domain-verification=/i, "Dropbox"],
  [/^cisco-ci-domain-verification=|^webexdomainverification/i, "Cisco Webex"],
  [/^onetrust-domain-verification=/i, "OneTrust"],
  [/^openai-domain-verification=/i, "OpenAI"],
  [/^miro-verification=/i, "Miro"],
  [/^notion[-_]/i, "Notion"],
  [/^canva-site-verification=/i, "Canva"],
  [/^hubspot-/i, "HubSpot"],
  [/^twilio-domain-verification=/i, "Twilio"],
  [/^shopify-verification-code=/i, "Shopify"],
  [/^mongodb-site-verification=/i, "MongoDB"],
  [/^postman-domain-verification=/i, "Postman"],
  [/^1password-site-verification=/i, "1Password"],
  [/^docker-verification=/i, "Docker"],
  [/^jamf-site-verification=/i, "Jamf"],
  [/^citrix-verification-code=/i, "Citrix"],
  [/^smartsheet-site-validation=/i, "Smartsheet"],
  [/^teamviewer-sso-verification=/i, "TeamViewer"],
  [/^status-page-domain-verification=/i, "Statuspage"],
  [/^klaviyo-site-verification=/i, "Klaviyo"],
  [/^yandex-verification:/i, "Yandex"],
  [/^globalsign-(?:domain|smime)/i, "GlobalSign"],
  [/^have-i-been-pwned-verification=/i, "Have I Been Pwned"],
]

// tokens a domain publishes to prove itself to a service, which is a fair sign it uses it
export function verifiedServices(records: readonly string[]): string[] {
  const names = VERIFICATIONS.filter(([token]) => records.some((record) => token.test(record)))
  return names.map(([, name]) => name)
}

export function describeSpf(records: readonly string[]): string {
  if (records.length === 0) return "No SPF record"
  if (records.length > 1) return `${records.length} SPF records, which makes all of them invalid`
  const all = /(?:^|\s)([-~?+]?)all(?:\s|$)/i.exec(records[0])
  if (!all) {
    return /\sredirect=/i.test(records[0])
      ? "SPF set by another domain through redirect"
      : "SPF without a rule for other senders"
  }
  const others = /^v=spf1\s+\S?all\b/i.test(records[0]) ? "every sender" : "other senders"
  switch (all[1]) {
    case "-":
      return `SPF rejects ${others} (-all)`
    case "~":
      return `SPF marks ${others} as suspect (~all)`
    case "?":
      return `SPF takes no position on ${others} (?all)`
    default:
      return "SPF lets anyone send (+all)"
  }
}

const tag = (record: string, name: string) =>
  new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*([^;\\s]+)`, "i").exec(record)?.[1].toLowerCase()

export function describeDmarc({ dmarc, dmarcClash }: MailFacts): string {
  if (!dmarc) {
    return dmarcClash ? "More than one DMARC record, so receivers ignore them" : "No DMARC record"
  }
  const from = dmarc.inherited ? ", inherited from the parent domain" : ""
  switch (dmarc.policy) {
    case "reject":
      return dmarc.testing
        ? `DMARC sends forged mail to spam while its policy is tested (p=reject, t=y)${from}`
        : `DMARC rejects forged mail (p=reject)${from}`
    case "quarantine":
      return dmarc.testing
        ? `DMARC only watches while its policy is tested (p=quarantine, t=y)${from}`
        : `DMARC sends forged mail to spam (p=quarantine)${from}`
    case "none":
      return `DMARC only watches (p=none)${from}`
    default:
      return `DMARC record without a valid policy${from}`
  }
}

const dmarcRecords = (answer: DnsAnswerSet) =>
  answered(answer)
    .records.map((record) => record.data)
    .filter((data) => /^v=dmarc1\b/i.test(data))

export async function findMail(
  host: string,
  organization: string,
  signal: AbortSignal
): Promise<MailFacts> {
  const hostMx = await resolveDns(host, "MX", { signal }).then(answered)
  const domain = hostMx.records.length > 0 ? host : organization
  const [mx, txt, own, parent] = await Promise.all([
    domain === host ? hostMx : resolveDns(domain, "MX", { signal }).then(answered),
    resolveDns(domain, "TXT", { signal }).then(answered),
    resolveDns(`_dmarc.${domain}`, "TXT", { signal }).then(dmarcRecords),
    domain === organization
      ? []
      : resolveDns(`_dmarc.${organization}`, "TXT", { signal }).then(dmarcRecords),
  ])
  const { hosts, providers, who } = mailRoute(mx.records.map((entry) => entry.data))
  const inherited = own.length !== 1
  const [record] = inherited ? (parent.length === 1 ? parent : []) : own
  const values = txt.records.map((entry) => entry.data)
  return {
    domain,
    exchanges: hosts,
    providers,
    receivers: who,
    refusesMail: mx.records.length > 0 && hosts.length === 0,
    spf: values.filter((value) => /^v=spf1(?:\s|$)/i.test(value)),
    dmarc: record
      ? {
          inherited,
          policy: (inherited && tag(record, "sp")) || tag(record, "p") || "",
          testing: tag(record, "t") === "y",
        }
      : null,
    dmarcClash: own.length > 1 || parent.length > 1,
    services: verifiedServices(values),
  }
}

const WAYBACK_ENDPOINT = "https://archive.org/wayback/available"

export interface Capture {
  // iso date of the snapshot
  at: string
  url: string
}

// null means none was offered; under load the service also says that about pages it does hold
export function firstCapture(host: string, signal?: AbortSignal): Promise<Capture | null> {
  return cached(
    `wayback:${host}`,
    { ttlMs: 6 * HOURS, persist: true },
    async (inner) => {
      const body = await getJson<{
        archived_snapshots?: { closest?: { timestamp: string; url: string } }
      }>(`${WAYBACK_ENDPOINT}?${new URLSearchParams({ url: host, timestamp: "19960101" })}`, {
        signal: inner,
        timeoutMs: 25_000,
      })
      const closest = body.archived_snapshots?.closest
      const date = /^(\d{4})(\d{2})(\d{2})/.exec(closest?.timestamp ?? "")
      if (!closest || !date) return null
      return {
        at: `${date[1]}-${date[2]}-${date[3]}`,
        url: closest.url.replace(/^http:/, "https:"),
      }
    },
    signal
  )
}

const TRANCO_ENDPOINT = "https://tranco-list.eu/api/ranks/domain"

export interface Popularity {
  rank: number
  date: string
}

// null when the domain is not among the million sites the list holds
export function popularity(domain: string, signal?: AbortSignal): Promise<Popularity | null> {
  return cached(
    `tranco:${domain}`,
    { ttlMs: 6 * HOURS, persist: true },
    async (inner) => {
      const { ranks } = await getJson<{ ranks: Popularity[] }>(`${TRANCO_ENDPOINT}/${domain}`, {
        signal: inner,
        timeoutMs: 15_000,
      })
      return ranks.reduce<Popularity | null>(
        (newest, entry) => (newest && newest.date >= entry.date ? newest : entry),
        null
      )
    },
    signal
  )
}

export interface ReportParts {
  host: string
  domain: string
  registration?: Registration
  addresses?: Addresses
  mail?: MailFacts
}

const list = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`

export function networkNames(addresses: Addresses): string[] {
  return [
    ...new Set(
      addresses.addresses.flatMap(({ asn, holder }) =>
        // "CLOUDFLARENET - Cloudflare, Inc." reads better from the dash on
        asn ? [holder ? holder.replace(/^\S+ - /, "") : `AS${asn}`] : []
      )
    ),
  ]
}

function registrationPart(registration: Registration | undefined): string[] {
  if (registration?.state === "delegated") return ["is delegated in DNS"]
  if (registration?.state !== "registered") return []
  const through = registration.registrar?.name ? ` through ${registration.registrar.name}` : ""
  const until = registration.expires ? ` until ${formatDay(registration.expires)}` : ""
  return [`is registered${through}${until}`]
}

function addressPart(addresses: Addresses | undefined): string[] {
  if (!addresses) return []
  if (addresses.addresses.length === 0) {
    if (addresses.cname) return [`is an alias for ${addresses.cname}, which has no address`]
    return [addresses.exists ? "has no address of its own" : "does not exist in DNS"]
  }
  const networks = networkNames(addresses)
  if (networks.length > 0) return [`is served from ${list(networks.slice(0, 3))}`]
  const [{ special }] = addresses.addresses
  return [special ? `points at a ${special} address, which the internet cannot reach` : "resolves"]
}

function mailPart(mail: MailFacts | undefined): string[] {
  if (!mail) return []
  if (!mail.receivers) return mail.refusesMail ? ["refuses all mail"] : []
  return [
    `${mail.providers.length > 0 ? "gets its mail through" : "takes mail at"} ${mail.receivers}`,
  ]
}

// follows the host name, and only says what has been answered so far
export function reportVerdict({
  host,
  domain,
  registration,
  addresses,
  mail,
}: ReportParts): string {
  const below = host !== domain
  if (registration?.state === "not-registered" && !addresses?.addresses.length) {
    const word = registration.via === "relay" ? "does not appear to be" : "is not"
    return below ? `does not exist. ${domain} ${word} registered.` : `${word} registered.`
  }
  if (registration?.state === "reserved") {
    return `cannot be registered. ${registration.note ?? "The name is reserved"}.`
  }
  const registered = registrationPart(registration)
  if (!below) {
    const parts = [...registered, ...addressPart(addresses), ...mailPart(mail)]
    return parts.length > 0 ? endSentence(list(parts)) : ""
  }
  // www.example.com is not what was registered, so its domain gets its own sentence
  const ownMail = mail?.domain === host ? mailPart(mail) : []
  const about = [...addressPart(addresses), ...ownMail]
  const above = [...registered, ...(mail?.domain === host ? [] : mailPart(mail))]
  const sentences = [
    ...(about.length > 0 ? [endSentence(list(about))] : []),
    ...(above.length > 0 ? [endSentence(`${domain} ${list(above)}`)] : []),
  ]
  // the caller puts the host in front, so a lone sentence about the domain has to say how they relate
  return about.length > 0 || above.length === 0
    ? sentences.join(" ")
    : `is a name under ${domain}. ${sentences.join(" ")}`
}
