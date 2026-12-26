import { cached } from "@/lib/net/cache"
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

type Names = readonly (readonly [suffix: string, name: string])[]

const nameFor = (host: string, names: Names) =>
  names.find(([suffix]) => host === suffix || host.endsWith(`.${suffix}`))?.[1]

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
    return { ip, asn: origin.asns[0], prefix: origin.prefix, holder: as?.holder }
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
    exists: answers.some((answer) => answer.status === "NOERROR"),
    cname: aliases.length > 0 ? bare(aliases[aliases.length - 1].data) : undefined,
    addresses: await Promise.all(ips.map((ip) => withNetwork(ip, signal))),
  }
}

const DNS_HOSTS: Names = [
  ["ns.cloudflare.com", "Cloudflare"],
  ["googledomains.com", "Google Cloud DNS"],
  ["google.com", "Google"],
  ["nsone.net", "NS1"],
  ["akam.net", "Akamai"],
  ["dnsmadeeasy.com", "DNS Made Easy"],
  ["domaincontrol.com", "GoDaddy"],
  ["registrar-servers.com", "Namecheap"],
  ["digitalocean.com", "DigitalOcean"],
  ["vercel-dns.com", "Vercel"],
  ["wixdns.net", "Wix"],
  ["squarespacedns.com", "Squarespace"],
  ["dnsimple.com", "DNSimple"],
  ["he.net", "Hurricane Electric"],
  ["linode.com", "Akamai Linode"],
  ["gandi.net", "Gandi"],
  ["ovh.net", "OVHcloud"],
  ["hetzner.com", "Hetzner"],
  ["your-server.de", "Hetzner"],
  ["hetzner.de", "Hetzner"],
  ["ui-dns.com", "IONOS"],
  ["ui-dns.org", "IONOS"],
  ["ui-dns.de", "IONOS"],
  ["porkbun.com", "Porkbun"],
  ["bunny.net", "bunny.net"],
  ["cloudns.net", "ClouDNS"],
  ["desec.io", "deSEC"],
  ["markmonitor.com", "MarkMonitor"],
  ["dynect.net", "Oracle Dyn"],
  ["wordpress.com", "WordPress.com"],
  ["hostinger.com", "Hostinger"],
  ["dns-parking.com", "Hostinger"],
]

export function dnsHost(nameserver: string): string | undefined {
  const name = bare(nameserver)
  if (/(?:^|\.)awsdns-\d+\./.test(name)) return "Amazon Route 53"
  if (/\.azure-dns\.(?:com|net|org|info)$/.test(name)) return "Azure DNS"
  if (/(?:^|\.)ultradns\./.test(name)) return "UltraDNS"
  return nameFor(name, DNS_HOSTS)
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
  const shown = failing ? await resolveDns(domain, "NS", { signal, cd: true }) : answered(ns)
  const nameservers = shown.records.map((record) => bare(record.data)).sort()
  const hosts = nameservers.map(dnsHost).filter((host) => host !== undefined)
  // a servfail that clears once checking is off is the signature's fault, not the server's
  const broken = failing && shown.status === "NOERROR"
  return {
    nameservers,
    hosts: [...new Set(hosts)],
    dnssec: broken ? "broken" : !signed ? "unsigned" : ns.authenticated ? "signed" : "unvalidated",
    reason: broken ? ns.ede?.map((error) => error.text).find(Boolean) : undefined,
  }
}

const MAIL_HOSTS: Names = [
  ["google.com", "Google Workspace"],
  ["googlemail.com", "Google Workspace"],
  ["mail.protection.outlook.com", "Microsoft 365"],
  ["mx.microsoft", "Microsoft 365"],
  ["outlook.com", "Microsoft"],
  ["pphosted.com", "Proofpoint"],
  ["ppe-hosted.com", "Proofpoint Essentials"],
  ["mimecast.com", "Mimecast"],
  ["mimecast.co.za", "Mimecast"],
  ["messagelabs.com", "Broadcom Email Security"],
  ["iphmx.com", "Cisco Secure Email"],
  ["barracudanetworks.com", "Barracuda"],
  ["trendmicro.com", "Trend Micro"],
  ["trendmicro.eu", "Trend Micro"],
  ["sophos.com", "Sophos"],
  ["hornetsecurity.com", "Hornetsecurity"],
  ["mx.cloudflare.net", "Cloudflare Email Routing"],
  ["inbound.cf-emailsecurity.net", "Cloudflare Email Security"],
  ["zoho.com", "Zoho Mail"],
  ["zoho.eu", "Zoho Mail"],
  ["zoho.in", "Zoho Mail"],
  ["protonmail.ch", "Proton Mail"],
  ["messagingengine.com", "Fastmail"],
  ["icloud.com", "iCloud Mail"],
  ["amazonaws.com", "Amazon SES"],
  ["awsapps.com", "Amazon WorkMail"],
  ["mailgun.org", "Mailgun"],
  ["sendgrid.net", "SendGrid"],
  ["emailsrvr.com", "Rackspace Email"],
  ["secureserver.net", "GoDaddy"],
  ["privateemail.com", "Namecheap Private Email"],
  ["registrar-servers.com", "Namecheap forwarding"],
  ["kundenserver.de", "IONOS"],
  ["ionos.com", "IONOS"],
  ["ovh.net", "OVHcloud"],
  ["gandi.net", "Gandi"],
  ["infomaniak.ch", "Infomaniak"],
  ["migadu.com", "Migadu"],
  ["tutanota.de", "Tuta"],
  ["titan.email", "Titan"],
  ["hostinger.com", "Hostinger"],
  ["improvmx.com", "ImprovMX"],
  ["forwardemail.net", "Forward Email"],
  ["yandex.net", "Yandex 360"],
  ["yandex.ru", "Yandex 360"],
  ["mail.ru", "Mail.ru"],
  ["qq.com", "Tencent Exmail"],
  ["mxhichina.com", "Alibaba Mail"],
]

export const mailHost = (exchange: string) => nameFor(bare(exchange), MAIL_HOSTS)

export interface MailFacts {
  // the name these facts are about: the host when it takes mail itself, else its domain
  domain: string
  // lowest preference first
  exchanges: string[]
  providers: string[]
  // rfc 7505: a single "." says the domain takes no mail
  refusesMail: boolean
  spf: string[]
  dmarc: { policy: string; inherited: boolean } | null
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
  switch (all[1]) {
    case "-":
      return "SPF rejects other senders (-all)"
    case "~":
      return "SPF marks other senders as suspect (~all)"
    case "?":
      return "SPF takes no position on other senders (?all)"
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
      return `DMARC rejects forged mail (p=reject)${from}`
    case "quarantine":
      return `DMARC sends forged mail to spam (p=quarantine)${from}`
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
  const exchanges = mx.records
    .map((record) => /^(\d+)\s+(\S+)$/.exec(record.data.trim()))
    .filter((match) => match !== null)
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map((match) => bare(match[2]))
  const refusesMail = exchanges.length === 1 && exchanges[0] === ""
  const inherited = own.length !== 1
  const [record] = inherited ? (parent.length === 1 ? parent : []) : own
  const providers = exchanges.map(mailHost).filter((name) => name !== undefined)
  const values = txt.records.map((entry) => entry.data)
  return {
    domain,
    exchanges: refusesMail ? [] : exchanges,
    providers: [...new Set(providers)],
    refusesMail,
    spf: values.filter((value) => /^v=spf1(?:\s|$)/i.test(value)),
    dmarc: record
      ? {
          inherited,
          policy: (inherited && tag(record, "sp")) || tag(record, "p") || "",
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
    return [addresses.exists ? "has no address of its own" : "does not exist in DNS"]
  }
  const networks = networkNames(addresses)
  if (networks.length > 0) return [`is served from ${list(networks.slice(0, 3))}`]
  const [{ special }] = addresses.addresses
  return [special ? `points at a ${special} address, which the internet cannot reach` : "resolves"]
}

function mailPart(mail: MailFacts | undefined): string[] {
  if (!mail) return []
  if (mail.providers.length > 0) return [`gets its mail through ${list(mail.providers)}`]
  if (mail.exchanges.length > 0) return [`takes mail at ${mail.exchanges[0]}`]
  return mail.refusesMail ? ["refuses all mail"] : []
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
