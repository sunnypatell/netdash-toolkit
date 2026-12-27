import { providerOfMx, serviceOfInclude } from "@/lib/email/providers"
import { spfTerms } from "@/lib/email/spf"
import { fromHex, quote, rdataText, type DnsRecord } from "@/lib/net/dns-wire"
import { nonPublicReason } from "@/lib/net/target"

// what a dns record means, in words and in dig's words

export interface RecordField {
  label: string
  value: string
  note?: string
}

export interface ReadableRecord {
  text: string
  fields: RecordField[]
  // rdata in master-file form with absolute names, for the dig line
  dig: string
}

export const RECORD_TYPES = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "PTR",
  "SRV",
  "CAA",
  "HTTPS",
  "SVCB",
  "DS",
  "DNSKEY",
  "TLSA",
  "SSHFP",
  "NAPTR",
] as const

export type RecordType = (typeof RECORD_TYPES)[number]

export const TYPE_MEANING: Record<string, string> = {
  A: "IPv4 address",
  AAAA: "IPv6 address",
  CNAME: "Alias",
  MX: "Mail servers",
  NS: "Name servers",
  TXT: "Text",
  SOA: "Zone details",
  PTR: "Reverse name",
  SRV: "Service",
  CAA: "Certificate authorities",
  HTTPS: "Web connection hints",
  SVCB: "Service binding",
  DS: "DNSSEC link",
  DNSKEY: "DNSSEC keys",
  TLSA: "Certificate pin (DANE)",
  SSHFP: "SSH host key",
  NAPTR: "Service rewriting",
}

const UNITS: readonly [string, string, number][] = [
  ["day", "days", 86400],
  ["h", "h", 3600],
  ["min", "min", 60],
  ["s", "s", 1],
]

// 300 -> "5 min", 5400 -> "1 h 30 min"; two units say enough
export function ttlText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return `${seconds} s`
  const first = UNITS.findIndex(([, , size]) => seconds >= size)
  if (first === -1) return "0 s"
  let rest = Math.floor(seconds)
  return UNITS.slice(first, first + 2)
    .flatMap(([one, many, size]) => {
      const count = Math.floor(rest / size)
      rest -= count * size
      return count > 0 ? [`${count} ${count === 1 ? one : many}`] : []
    })
    .join(" ")
}

// iana "dns security algorithm numbers"
const DNSSEC_ALGORITHMS: Record<number, string> = {
  1: "RSA/MD5, deprecated",
  3: "DSA/SHA-1",
  5: "RSA/SHA-1",
  6: "DSA-NSEC3-SHA1",
  7: "RSASHA1-NSEC3-SHA1",
  8: "RSA/SHA-256",
  10: "RSA/SHA-512",
  12: "GOST R 34.10-2001",
  13: "ECDSA P-256/SHA-256",
  14: "ECDSA P-384/SHA-384",
  15: "Ed25519",
  16: "Ed448",
}

// iana "delegation signer (ds) resource record (rr) type digest algorithms"
const DS_DIGESTS: Record<number, string> = {
  1: "SHA-1",
  2: "SHA-256",
  3: "GOST R 34.11-94",
  4: "SHA-384",
}

// rfc 6698 2.1.1-2.1.3
const TLSA_USAGE: Record<number, string> = {
  0: "PKIX-TA: a CA that must also chain to a public root",
  1: "PKIX-EE: the server certificate, which must also pass public PKIX",
  2: "DANE-TA: a trust anchor the domain names itself",
  3: "DANE-EE: the server's own certificate or key, no CA needed",
}
const TLSA_SELECTOR: Record<number, string> = {
  0: "Full certificate",
  1: "Public key only (SubjectPublicKeyInfo)",
}
const TLSA_MATCHING: Record<number, string> = {
  0: "Exact match, no hash",
  1: "SHA-256",
  2: "SHA-512",
}

// iana "ssh fingerprint (sshfp) rr types"
const SSHFP_ALGORITHMS: Record<number, string> = {
  1: "RSA",
  2: "DSA",
  3: "ECDSA",
  4: "Ed25519",
  6: "Ed448",
}
const SSHFP_HASHES: Record<number, string> = { 1: "SHA-1", 2: "SHA-256" }

// rfc 8659 4.2-4.4, rfc 9495 for issuemail
const CAA_TAGS: Record<string, string> = {
  issue: "CA allowed to issue certificates for this name",
  issuewild: "CA allowed to issue wildcard certificates",
  iodef: "Where CAs report requests that break this policy",
  issuemail: "CA allowed to issue S/MIME certificates",
  issuevmc: "CA allowed to issue verified mark certificates",
}

const SVC_PARAM_LABELS: Record<string, string> = {
  mandatory: "Mandatory keys",
  alpn: "ALPN protocols",
  "no-default-alpn": "No default ALPN",
  port: "Port",
  ipv4hint: "IPv4 hints",
  ech: "ECH config",
  ipv6hint: "IPv6 hints",
  dohpath: "DoH path",
  ohttp: "Oblivious HTTP",
}

const named = (table: Record<number, string>, value: string): string | undefined => {
  const n = Number(value)
  return Number.isInteger(n) ? table[n] : undefined
}

// `raw` keeps the escapes, which a name needs to stay the same name
type Tokens = { value: string; raw: string; quoted: boolean }[]

// rfc 1035 5.1: whitespace separates, double quotes group, backslash escapes (\X and \DDD)
export function tokenize(text: string): Tokens {
  const tokens: Tokens = []
  let i = 0
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++
    if (i >= text.length) break
    const start = i
    let value = ""
    let quoted = false
    let inQuote = false
    while (i < text.length && (inQuote || !/\s/.test(text[i]))) {
      const c = text[i]
      if (c === '"') {
        inQuote = !inQuote
        quoted = true
        i++
      } else if (c === "\\" && i + 1 < text.length) {
        const digits = text.slice(i + 1, i + 4)
        if (/^\d{3}$/.test(digits)) {
          value += String.fromCharCode(Number(digits))
          i += 4
        } else {
          value += text[i + 1]
          i += 2
        }
      } else {
        value += c
        i++
      }
    }
    tokens.push({ value, raw: text.slice(start, i), quoted })
  }
  return tokens
}

export const stripDot = (name: string) =>
  name.length > 1 && name.endsWith(".") ? name.slice(0, -1) : name
const absolute = (name: string) => (name === "." || name.endsWith(".") ? name : `${name}.`)

function fromBase64(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text.replace(/\s+/g, "")), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

// rfc 4034 appendix b
export function dnskeyKeyTag(flags: number, protocol: number, algorithm: number, key: Uint8Array) {
  const rdata = [flags >> 8, flags & 0xff, protocol, algorithm, ...key]
  let ac = 0
  for (let i = 0; i < rdata.length; i++) ac += i & 1 ? rdata[i] : rdata[i] << 8
  ac += (ac >> 16) & 0xffff
  return ac & 0xffff
}

// rfc 1035 8: the first label is the local part, and a dot inside it is escaped
function mailboxOf(rname: string): string | undefined {
  const parts = /^((?:\\.|[^\\.])+)\.(.+)$/.exec(rname)
  return parts ? `${parts[1].replace(/\\(.)/g, "$1")}@${parts[2]}` : undefined
}

const FIELDS: Record<string, (t: Tokens) => RecordField[] | null> = {
  MX: (t) =>
    t.length === 2
      ? [
          { label: "Preference", value: t[0].value, note: "lower is tried first" },
          { label: "Mail server", value: stripDot(t[1].value) },
        ]
      : null,
  SRV: (t) =>
    t.length === 4
      ? [
          { label: "Priority", value: t[0].value, note: "lower is tried first" },
          { label: "Weight", value: t[1].value, note: "share among equal priorities" },
          { label: "Port", value: t[2].value },
          { label: "Target", value: stripDot(t[3].value) },
        ]
      : null,
  SOA: (t) => {
    if (t.length !== 7) return null
    const rname = stripDot(t[1].raw)
    const timer = (label: string, value: string, note?: string): RecordField => ({
      label,
      value,
      note: [ttlText(Number(value)), note].filter(Boolean).join(", "),
    })
    return [
      { label: "Primary name server", value: stripDot(t[0].value) },
      { label: "Responsible mailbox", value: rname, note: mailboxOf(rname) },
      { label: "Serial", value: t[2].value, note: serialNote(t[2].value) },
      timer("Refresh", t[3].value),
      timer("Retry", t[4].value),
      timer("Expire", t[5].value),
      timer(
        "Negative TTL",
        t[6].value,
        "the longest a missing name is cached; a shorter TTL on this record wins (RFC 2308)"
      ),
    ]
  },
  CAA: (t) => {
    if (t.length !== 3) return null
    const flags = Number(t[0].value)
    return [
      {
        label: "Flags",
        value: t[0].value,
        // rfc 8659 4.1: bit 0 (128) is issuer critical
        note:
          flags & 128 ? "critical: a CA that does not understand the tag must refuse" : undefined,
      },
      { label: "Tag", value: t[1].value, note: CAA_TAGS[t[1].value.toLowerCase()] },
      { label: "Value", value: t[2].value },
    ]
  },
  DS: (t) =>
    t.length >= 4
      ? [
          { label: "Key tag", value: t[0].value, note: "matches the DNSKEY with this tag" },
          { label: "Algorithm", value: t[1].value, note: named(DNSSEC_ALGORITHMS, t[1].value) },
          { label: "Digest type", value: t[2].value, note: named(DS_DIGESTS, t[2].value) },
          {
            label: "Digest",
            value: t
              .slice(3)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  DNSKEY: (t) => {
    if (t.length < 4) return null
    const flags = Number(t[0].value)
    const key = t
      .slice(3)
      .map((x) => x.value)
      .join("")
    const bytes = fromBase64(key)
    const role =
      flags & 256
        ? flags & 1
          ? "zone key, secure entry point (KSK)"
          : "zone key (ZSK)"
        : "not a zone signing key"
    const fields: RecordField[] = [
      { label: "Flags", value: t[0].value, note: role },
      { label: "Protocol", value: t[1].value, note: t[1].value === "3" ? undefined : "must be 3" },
      { label: "Algorithm", value: t[2].value, note: named(DNSSEC_ALGORITHMS, t[2].value) },
    ]
    if (bytes && t[2].value !== "1") {
      fields.push({
        label: "Key tag",
        value: String(dnskeyKeyTag(flags, Number(t[1].value), Number(t[2].value), bytes)),
        note: "computed here (RFC 4034 appendix B); a DS names its key by this",
      })
    }
    fields.push({ label: "Public key", value: key })
    return fields
  },
  TLSA: (t) =>
    t.length >= 4
      ? [
          { label: "Usage", value: t[0].value, note: named(TLSA_USAGE, t[0].value) },
          { label: "Selector", value: t[1].value, note: named(TLSA_SELECTOR, t[1].value) },
          { label: "Matching type", value: t[2].value, note: named(TLSA_MATCHING, t[2].value) },
          {
            label: "Association data",
            value: t
              .slice(3)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  SSHFP: (t) =>
    t.length >= 3
      ? [
          {
            label: "Key algorithm",
            value: t[0].value,
            note: named(SSHFP_ALGORITHMS, t[0].value),
          },
          {
            label: "Fingerprint type",
            value: t[1].value,
            note: named(SSHFP_HASHES, t[1].value),
          },
          {
            label: "Fingerprint",
            value: t
              .slice(2)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  NAPTR: (t) =>
    t.length === 6
      ? [
          { label: "Order", value: t[0].value, note: "lower is processed first" },
          { label: "Preference", value: t[1].value, note: "tie-break within one order" },
          { label: "Flags", value: t[2].value || "(none)" },
          { label: "Services", value: t[3].value || "(none)" },
          { label: "Regexp", value: t[4].value || "(none)" },
          {
            label: "Replacement",
            value: t[5].value === "." ? "." : stripDot(t[5].value),
            note: t[5].value === "." ? "none; the regexp applies" : undefined,
          },
        ]
      : null,
  SVCB: (t) => {
    if (t.length < 2) return null
    const priority = Number(t[0].value)
    const target = t[1].value
    const fields: RecordField[] = [
      {
        label: "Priority",
        value: t[0].value,
        note:
          priority === 0
            ? "AliasMode: the service lives at the target name"
            : "ServiceMode: lower is preferred",
      },
      {
        label: "Target",
        value: target === "." ? "." : stripDot(target),
        // rfc 9460 2.5: "." means the owner name in service mode
        note:
          target === "." ? (priority === 0 ? "no service offered" : "this same name") : undefined,
      },
    ]
    for (const param of t.slice(2)) {
      const eq = param.value.indexOf("=")
      const key = eq === -1 ? param.value : param.value.slice(0, eq)
      const value = eq === -1 ? "(present)" : param.value.slice(eq + 1)
      fields.push({ label: SVC_PARAM_LABELS[key] ?? key, value })
    }
    return fields
  },
}
FIELDS.HTTPS = FIELDS.SVCB

// rdata positions that hold a domain name, so dig output can show them absolute
const NAME_POSITIONS: Record<string, number[]> = {
  CNAME: [0],
  DNAME: [0],
  NS: [0],
  PTR: [0],
  MX: [1],
  SRV: [3],
  SOA: [0, 1],
  NAPTR: [5],
  SVCB: [1],
  HTTPS: [1],
}
// rdata positions that are character-strings and must stay quoted
const QUOTED_POSITIONS: Record<string, (index: number) => boolean> = {
  CAA: (i) => i === 2,
  NAPTR: (i) => i >= 2 && i <= 4,
  TXT: () => true,
}

function serialize(type: string, tokens: Tokens, names: (n: string) => string): string {
  const namePositions = NAME_POSITIONS[type] ?? []
  const isQuoted = QUOTED_POSITIONS[type]
  return tokens
    .map((token, index) => {
      if (namePositions.includes(index)) return names(token.raw)
      if (isQuoted?.(index)) return quote(token.value)
      if ((type === "SVCB" || type === "HTTPS") && index >= 2) {
        const eq = token.value.indexOf("=")
        const value = token.value.slice(eq + 1)
        return eq !== -1 && (value === "" || /[\s"]/.test(value))
          ? `${token.value.slice(0, eq)}=${quote(value)}`
          : token.value
      }
      return token.quoted ? quote(token.value) : token.value
    })
    .join(" ")
}

const GENERIC = /^\\#\s+(\d+)((?:\s+[0-9a-f]+)*)\s*$/i

// "\\# 4 c0000201" is how a resolver writes a type it does not know (rfc 3597)
function decodeGeneric(type: string, data: string): string | null {
  const match = GENERIC.exec(data)
  const bytes = match && fromHex(match[2])
  return bytes && bytes.length === Number(match[1]) ? rdataText(type, bytes) : null
}

// one character-string holds 255 bytes, and dig writes anything past plain ascii as \195
function quoteTxt(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const strings = Array.from({ length: Math.max(1, Math.ceil(bytes.length / 255)) }, (_, at) =>
    Array.from(bytes.subarray(at * 255, (at + 1) * 255), (byte) => {
      if (byte < 0x20 || byte > 0x7e) return `\\${String(byte).padStart(3, "0")}`
      return String.fromCharCode(byte).replace(/[\\"]/g, "\\$&")
    }).join("")
  )
  return strings.map((string) => `"${string}"`).join(" ")
}

export function readRecord(type: string, data: string): ReadableRecord {
  const upper = type.toUpperCase()
  const raw = data.trim()
  // a decoded txt value: quotes still in it were published as part of it
  if (upper === "TXT") return { text: data, fields: [], dig: quoteTxt(data) }
  const text = GENERIC.test(raw) ? decodeGeneric(upper, raw) : raw
  // a blob with no decoder is still valid master-file rdata, so it stays verbatim
  if (text === null) return { text: raw, fields: [], dig: raw }

  const tokens = tokenize(text)
  return {
    text: NAME_POSITIONS[upper] ? serialize(upper, tokens, stripDot) : text,
    fields: FIELDS[upper]?.(tokens) ?? [],
    dig: serialize(upper, tokens, absolute),
  }
}

export function digLine(record: DnsRecord): string {
  const { dig } = readRecord(record.type, record.data)
  return `${absolute(record.name)}\t${record.ttl}\tIN\t${record.type}\t${dig}`
}

export function digText(records: readonly DnsRecord[]): string {
  return records.map(digLine).join("\n")
}

const HEX_TYPES = new Set(["DS", "CDS", "TLSA", "SSHFP"])

// one spelling per value, so two resolvers that agree compare equal whatever format they sent
export function canonicalValue(type: string, data: string): string {
  if (type === "TXT") return data
  const { text } = readRecord(type, data)
  const tokens = tokenize(text).map((token) => token.value)
  if (type === "DNSKEY") return [...tokens.slice(0, 3), tokens.slice(3).join("")].join(" ")
  if (HEX_TYPES.has(type)) {
    const head = type === "SSHFP" ? 2 : 3
    return [...tokens.slice(0, head), tokens.slice(head).join("").toLowerCase()].join(" ")
  }
  const joined = tokens.join(" ")
  return type === "CAA" || type === "NAPTR" || type === "HTTPS" || type === "SVCB"
    ? joined
    : joined.toLowerCase()
}

export const canonicalValues = (type: string, records: readonly { data: string }[]) =>
  [...new Set(records.map((record) => canonicalValue(type, record.data)))].sort()

type Suffixes = readonly (readonly [string, string])[]

const NS_HOSTS: Suffixes = [
  ["cloudflare.com", "Cloudflare"],
  ["domaincontrol.com", "GoDaddy"],
  ["googledomains.com", "Google Cloud DNS"],
  ["google.com", "Google"],
  ["nsone.net", "NS1"],
  ["dynect.net", "Oracle Dyn"],
  ["akam.net", "Akamai"],
  ["registrar-servers.com", "Namecheap"],
  ["digitalocean.com", "DigitalOcean"],
  ["linode.com", "Akamai Cloud"],
  ["hetzner.com", "Hetzner"],
  ["hetzner.de", "Hetzner"],
  ["first-ns.de", "Hetzner"],
  ["your-server.de", "Hetzner"],
  ["vercel-dns.com", "Vercel"],
  ["dnsimple.com", "DNSimple"],
  ["dnsimple-edge.net", "DNSimple"],
  ["dnsmadeeasy.com", "DNS Made Easy"],
  ["constellix.com", "Constellix"],
  ["ovh.net", "OVHcloud"],
  ["gandi.net", "Gandi"],
  ["wixdns.net", "Wix"],
  ["squarespacedns.com", "Squarespace"],
  ["wordpress.com", "WordPress.com"],
  ["name-services.com", "Enom"],
  ["worldnic.com", "Network Solutions"],
  ["dns-parking.com", "Hostinger"],
  ["hostinger.com", "Hostinger"],
  ["ui-dns.com", "IONOS"],
  ["ui-dns.org", "IONOS"],
  ["ui-dns.de", "IONOS"],
  ["ui-dns.biz", "IONOS"],
  ["markmonitor.com", "MarkMonitor"],
  ["bluehost.com", "Bluehost"],
  ["hostgator.com", "HostGator"],
  ["dreamhost.com", "DreamHost"],
  ["siteground.net", "SiteGround"],
  ["he.net", "Hurricane Electric"],
  ["desec.io", "deSEC"],
  ["desec.org", "deSEC"],
  ["bunny.net", "bunny.net"],
  ["cloudns.net", "ClouDNS"],
  ["porkbun.com", "Porkbun"],
  ["name.com", "Name.com"],
  ["yandexcloud.net", "Yandex Cloud"],
  ["alidns.com", "Alibaba Cloud"],
  ["hichina.com", "Alibaba Cloud"],
  ["dnspod.net", "DNSPod"],
  ["sedoparking.com", "Sedo parking"],
  ["parkingcrew.net", "ParkingCrew parking"],
  ["bodis.com", "Bodis parking"],
]

const ALIAS_HOSTS: Suffixes = [
  ["cloudfront.net", "Amazon CloudFront"],
  ["elb.amazonaws.com", "an AWS load balancer"],
  ["awsglobalaccelerator.com", "AWS Global Accelerator"],
  ["amplifyapp.com", "AWS Amplify"],
  ["elasticbeanstalk.com", "AWS Elastic Beanstalk"],
  ["amazonaws.com", "AWS"],
  ["vercel-dns.com", "Vercel"],
  ["vercel-dns-017.com", "Vercel"],
  ["vercel.app", "Vercel"],
  ["cdn.cloudflare.net", "Cloudflare"],
  ["pages.dev", "Cloudflare Pages"],
  ["workers.dev", "Cloudflare Workers"],
  ["github.io", "GitHub Pages"],
  ["gitlab.io", "GitLab Pages"],
  ["netlify.app", "Netlify"],
  ["netlifyglobalcdn.com", "Netlify"],
  ["herokudns.com", "Heroku"],
  ["herokuapp.com", "Heroku"],
  ["onrender.com", "Render"],
  ["fly.dev", "Fly.io"],
  ["railway.app", "Railway"],
  ["azurewebsites.net", "Azure App Service"],
  ["azurestaticapps.net", "Azure Static Web Apps"],
  ["trafficmanager.net", "Azure Traffic Manager"],
  ["azureedge.net", "Azure CDN"],
  ["azurefd.net", "Azure Front Door"],
  ["cloudapp.azure.com", "an Azure virtual machine"],
  ["cloudapp.net", "Azure"],
  ["blob.core.windows.net", "Azure Storage"],
  ["fastly.net", "Fastly"],
  ["fastlylb.net", "Fastly"],
  ["akamaiedge.net", "Akamai"],
  ["akamai.net", "Akamai"],
  ["edgekey.net", "Akamai"],
  ["edgesuite.net", "Akamai"],
  ["b-cdn.net", "bunny.net"],
  ["cdn77.org", "CDN77"],
  ["googlehosted.com", "Google"],
  ["web.app", "Firebase Hosting"],
  ["firebaseapp.com", "Firebase Hosting"],
  ["myshopify.com", "Shopify"],
  ["squarespace.com", "Squarespace"],
  ["wixdns.net", "Wix"],
  ["webflow.com", "Webflow"],
  ["webflow.io", "Webflow"],
  ["wpengine.com", "WP Engine"],
  ["pantheonsite.io", "Pantheon"],
  ["ghost.io", "Ghost"],
  ["readthedocs.io", "Read the Docs"],
  ["zendesk.com", "Zendesk"],
  ["hubspot.net", "HubSpot"],
  ["statuspage.io", "Statuspage"],
  ["sendgrid.net", "SendGrid"],
]

function ownerOf(table: Suffixes, host: string): string | null {
  const name = stripDot(host).toLowerCase()
  const match = table.find(([suffix]) => name === suffix || name.endsWith(`.${suffix}`))
  return match ? match[1] : null
}

export function nsProvider(host: string): string | null {
  if (/\.awsdns-\d+\./i.test(host)) return "Amazon Route 53"
  if (/\.azure-dns\./i.test(host)) return "Azure DNS"
  if (/\.ultradns\./i.test(host)) return "UltraDNS"
  return ownerOf(NS_HOSTS, host)
}

export const aliasProvider = (host: string) => ownerOf(ALIAS_HOSTS, host)

export const mailProvider = (host: string) =>
  providerOfMx(stripDot(host).toLowerCase())?.name ?? null

export interface MailRoute {
  // in the order senders try them, without the "." of a null mx
  hosts: string[]
  // who runs the hosts with the lowest preference; the others only stand in for them (rfc 5321 5.1)
  providers: string[]
  // the same hosts in words, by their own names where nobody is recognised
  who: string
}

export function mailRoute(records: readonly string[]): MailRoute {
  const found = records
    .map((data) => data.trim().split(/\s+/))
    .map(([preference, host = "."]) => ({
      preference: Number(preference),
      host: stripDot(host).toLowerCase(),
    }))
    .filter(({ host }) => host !== ".")
    .sort((a, b) => a.preference - b.preference)
  const first = found.filter(({ preference }) => preference === found[0].preference)
  const names = [...new Set(first.map(({ host }) => mailProvider(host) ?? host))]
  const hosts = found.map(({ host }) => host)
  return {
    hosts,
    providers: names.filter((name) => !hosts.includes(name)),
    who: names.length > 3 ? `${names[0]} and ${names.length - 1} more servers` : joinList(names),
  }
}

const CA_NAMES: Record<string, string> = {
  "letsencrypt.org": "Let's Encrypt",
  "pki.goog": "Google Trust Services",
  "digicert.com": "DigiCert",
  "sectigo.com": "Sectigo",
  "comodoca.com": "Sectigo",
  "comodo.com": "Sectigo",
  "usertrust.com": "Sectigo",
  "globalsign.com": "GlobalSign",
  "amazon.com": "Amazon",
  "amazontrust.com": "Amazon",
  "awstrust.com": "Amazon",
  "amazonaws.com": "Amazon",
  "godaddy.com": "GoDaddy",
  "starfieldtech.com": "GoDaddy",
  "ssl.com": "SSL.com",
  "entrust.net": "Entrust",
  "certum.pl": "Certum",
  "buypass.com": "Buypass",
  "identrust.com": "IdenTrust",
  "harica.gr": "HARICA",
  "actalis.it": "Actalis",
}

const list = new Intl.ListFormat("en", { type: "conjunction" })
export const joinList = (items: readonly string[]) => list.format(items)

// which authorities the records let in, as one sentence (rfc 8659)
export function caaSentence(records: readonly { data: string }[]): string | null {
  const entries = records.flatMap((record) => {
    const [, tag, value] = tokenize(readRecord("CAA", record.data).text)
    return tag && value ? [{ tag: tag.value.toLowerCase(), value: value.value }] : []
  })
  const names = (tag: string) => [
    ...new Set(
      entries
        .filter((entry) => entry.tag === tag)
        .map((entry) => entry.value.split(";")[0].trim().toLowerCase())
        .filter(Boolean)
        .map((domain) => CA_NAMES[domain] ?? domain)
    ),
  ]
  const has = (tag: string) => entries.some((entry) => entry.tag === tag)
  if (!has("issue") && !has("issuewild")) return null
  const issue = names("issue")
  const wild = names("issuewild")
  const parts: string[] = []
  if (has("issue")) {
    parts.push(
      issue.length > 0
        ? `Only ${joinList(issue)} may issue certificates for this name.`
        : "No authority may issue certificates for this name."
    )
  }
  if (has("issuewild") && (!has("issue") || wild.join() !== issue.join())) {
    parts.push(
      wild.length > 0
        ? `Wildcard certificates may come from ${joinList(wild)}.`
        : "No authority may issue wildcard certificates."
    )
  }
  return parts.join(" ")
}

export interface TxtMeaning {
  label: string
  note?: string
  // a token that only proves who controls the name
  proof?: true
}

const SPF_REST: Record<string, string> = {
  "-": "is rejected",
  "~": "is marked as suspect",
  "?": "is neither trusted nor refused",
}

const DMARC_POLICY: Record<string, string> = {
  none: "Mail that fails the checks is delivered as usual and only reported.",
  quarantine: "Mail that fails the checks goes to spam.",
  reject: "Mail that fails the checks is refused.",
}
// t=y asks for the next softer policy (rfc 9989 4.7)
const DMARC_TESTED: Record<string, string> = {
  quarantine:
    "The policy is being tested (t=y), so mail that fails the checks is still to be delivered as usual, not sent to spam.",
  reject:
    "The policy is being tested (t=y), so mail that fails the checks is to go to spam for now, not to be refused.",
}

const SPF_OWN = new Set(["a", "mx", "ip4", "ip6", "exists", "ptr"])

function spfMeaning(value: string): TxtMeaning {
  const terms = spfTerms(value)
  const end = terms.findIndex((term) => term.name === "all" && !term.modifier)
  const all = terms[end]?.qualifier
  // nothing after all is looked at (rfc 7208 5.1)
  const senders = (all ? terms.slice(0, end) : terms).filter((term) => !term.modifier)
  if (all === "-" && senders.length === 0) {
    return {
      label: "SPF",
      note: "The domain sends no mail, and mail claiming to be from it is rejected.",
    }
  }
  const services = (qualifier: string) =>
    senders
      .filter((term) => term.name === "include" && term.value && term.qualifier === qualifier)
      .map(({ value: domain = "" }) => serviceOfInclude(domain.toLowerCase()) ?? domain)
  const allowed = [...new Set(services("+"))]
  const neutral = [...new Set(services("?"))]
  if (senders.some((term) => SPF_OWN.has(term.name) && term.qualifier === "+")) {
    allowed.push(allowed.length > 0 ? "the servers it lists itself" : "the servers it lists")
  }
  const others = allowed.length + neutral.length > 0 ? "anywhere else" : "anywhere"
  const redirect = terms.find((term) => term.modifier && term.name === "redirect")?.value
  const source = redirect && (serviceOfInclude(redirect.toLowerCase()) ?? redirect)
  let rest = `It has no all term, so mail from ${others} is neither trusted nor refused.`
  if (all === "+") rest = "Mail from anywhere at all is accepted, which defeats the record."
  else if (all) rest = `Mail from ${others} ${SPF_REST[all]}.`
  else if (source && allowed.length > 0) {
    rest = `For mail from anywhere else, the rules come from ${source}.`
  } else if (source) rest = `The rules come from ${source}.`
  return {
    label: "SPF",
    note: [
      allowed.length > 0 && `Lets ${joinList(allowed)} send mail for the domain.`,
      neutral.length > 0 && `Takes no position on mail from ${joinList(neutral)}.`,
      others === "anywhere" && all && all !== "+" && "Names no servers that may send mail.",
      rest,
    ]
      .filter(Boolean)
      .join(" "),
  }
}

// services whose token does not name them
const TOKEN_OWNERS: readonly [RegExp, string][] = [
  [/^google-site-verification=/i, "Google"],
  [/^ms=(?:ms)?[0-9a-z]+$/i, "Microsoft 365"],
  [/^apple-domain(?:-verification)?=/i, "Apple"],
  [/^docusign=/i, "DocuSign"],
  [/^zoom_verify_/i, "Zoom"],
  [/^notion_verify_/i, "Notion"],
  [/^adobe-idp-site-verification=/i, "Adobe"],
  [/^amazonses:/i, "Amazon SES"],
  [/^mscid=/i, "Microsoft"],
  [/^have-i-been-pwned-verification=/i, "Have I Been Pwned"],
  [/^globalsign-/i, "GlobalSign"],
  [/^openai-domain-verification=/i, "OpenAI"],
  [/^cisco-ci-domain-verification=/i, "Cisco Webex"],
  [/^webexdomainverification/i, "Cisco Webex"],
  [/^teamviewer-sso-verification=/i, "TeamViewer"],
]

export function txtMeaning(owner: string, value: string): TxtMeaning | null {
  if (/^v=spf1(?:\s|$)/i.test(value)) return spfMeaning(value)
  const quoted = /^["\u201c]\s*v=(spf|dmarc|dkim)1/i.exec(value)
  if (quoted) {
    return {
      label: `Not valid ${quoted[1].toUpperCase()}`,
      note: "The quotes are part of the published value, so mail servers skip it. Publish it without them.",
    }
  }
  if (/^v=dmarc1/i.test(value)) {
    const policy = /;\s*p\s*=\s*(\w+)/i.exec(value)?.[1].toLowerCase()
    const testing = /;\s*t\s*=\s*y\s*(?:;|$)/i.test(value)
    const note = policy && ((testing && DMARC_TESTED[policy]) || DMARC_POLICY[policy])
    return { label: "DMARC", note: note || undefined }
  }
  if (/^v=dkim1/i.test(value) || /\._domainkey\./i.test(owner)) {
    if (/(?:^|;)\s*p=\s*(?:;|$)/i.test(value)) {
      return {
        label: "DKIM key",
        note: "Withdrawn: the key is empty, so mail signed with it fails.",
      }
    }
    return { label: "DKIM key", note: "Receivers use it to check signatures on mail." }
  }
  if (/^v=stsv1/i.test(value)) {
    return { label: "MTA-STS", note: "Asks mail servers to insist on encryption." }
  }
  if (/^v=tlsrptv1/i.test(value)) {
    return { label: "TLS reporting", note: "Where to report failed mail encryption." }
  }
  if (/^v=bimi1/i.test(value)) return { label: "BIMI", note: "The logo shown beside mail." }
  const known = TOKEN_OWNERS.find(([pattern]) => pattern.test(value))
  if (known) return { label: `Ownership proof for ${known[1]}`, proof: true }
  // the usual shape is "<service>-domain-verification=<token>"
  const generic =
    /^_?([a-z0-9.]+(?:[-_][a-z0-9.]+)*?)[-_](?:site[-_]|domain[-_]|sso[-_]|code[-_])*verif(?:y|ication)[a-z0-9_-]*[=:]/i.exec(
      value
    )
  if (generic) {
    const service = generic[1].replace(/[-_]/g, " ")
    return {
      label: `Ownership proof for ${service[0].toUpperCase()}${service.slice(1)}`,
      proof: true,
    }
  }
  return null
}

const ALPN_NAMES: Record<string, string> = {
  h3: "HTTP/3",
  h2: "HTTP/2",
  "http/1.1": "HTTP/1.1",
}

function serialNote(serial: string): string | undefined {
  const match = /^(20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d\d)$/.exec(serial)
  if (!match) return undefined
  return `written as a date: ${match[1]}-${match[2]}-${match[3]}, change ${Number(match[4])}`
}

const ADDRESS_NOTES: Record<string, string> = {
  "this network": "Leads nowhere. This is how a name is switched off or blocked.",
  unspecified: "Leads nowhere. This is how a name is switched off or blocked.",
  loopback: "Points every visitor back at their own device.",
  private: "A private address, which only works inside the network that uses it.",
  "link-local": "A link-local address, which only works on the same network segment.",
  "carrier-grade NAT": "An address a provider shares among customers, not reachable from outside.",
}

function addressNote(ip: string): string | null {
  const reason = nonPublicReason(ip)
  return reason && (ADDRESS_NOTES[reason] ?? `Not a public address (${reason}).`)
}

export function recordNote(record: DnsRecord): string | null {
  const { fields } = readRecord(record.type, record.data)
  const field = (label: string) => fields.find((entry) => entry.label === label)?.value
  switch (record.type) {
    case "A":
    case "AAAA":
      return addressNote(record.data)
    case "MX": {
      const host = field("Mail server") ?? ""
      if (host === "." || host === "") return "This domain accepts no mail (RFC 7505)."
      return mailProvider(host)
    }
    case "NS":
      return nsProvider(record.data)
    case "CNAME": {
      const owner = aliasProvider(record.data)
      return owner && `Hosted by ${owner}.`
    }
    case "SRV":
      return field("Target") === "." ? "The service is explicitly not offered here." : null
    case "HTTPS":
    case "SVCB": {
      if (field("Priority") === "0") return "An alias: the service lives at the target name."
      const protocols = (field("ALPN protocols") ?? "")
        .split(",")
        .filter(Boolean)
        .map((id) => ALPN_NAMES[id] ?? id)
      return (
        [
          protocols.length > 0 && `Browsers may connect with ${joinList(protocols)} right away.`,
          field("ECH config") && "Encrypted Client Hello hides the site name in the handshake.",
        ]
          .filter(Boolean)
          .join(" ") || null
      )
    }
    default:
      return null
  }
}

// "_imaps._tcp.example.com"
const SERVICES: Record<string, string> = {
  _imap: "IMAP mailboxes",
  _imaps: "IMAP mailboxes over TLS",
  _pop3s: "POP3 mailboxes over TLS",
  _submission: "Sending mail",
  _submissions: "Sending mail over TLS",
  _autodiscover: "Exchange mailbox setup",
  _caldavs: "Calendars",
  _carddavs: "Contacts",
  _sip: "SIP calls",
  _sips: "SIP calls over TLS",
  _sipfederationtls: "Teams and Skype federation",
  "_xmpp-client": "XMPP chat clients",
  "_xmpp-server": "XMPP chat servers",
  _matrix: "Matrix chat",
  "_matrix-fed": "Matrix chat",
  _minecraft: "Minecraft server",
  _ldap: "LDAP directory",
  _kerberos: "Kerberos sign-in",
  _stun: "STUN",
  _turn: "TURN relay",
}

export const serviceMeaning = (owner: string) => SERVICES[owner.split(".")[0].toLowerCase()] ?? null
