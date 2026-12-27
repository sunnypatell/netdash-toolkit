import { hiddenReason, specialUse } from "@/lib/net/special-use"
import { refang, parseTarget, type Target } from "@/lib/net/target"
import { unicodeHost } from "@/lib/punycode"
import { portEntry, riskOf } from "@/lib/reference/service-ports"
import { TLDS } from "@/lib/tlds"
import { isShortener, stripTracking, unwrapLink } from "@/lib/url-links"
import { addressTools, readAddress } from "./address"
import { clip, open, sentence, type QuickAction, type QuickAnswer, type QuickFact } from "./shared"

type Host = Extract<Target, { kind: "domain" | "ip" }>

const topLevel = (host: string) => host.slice(host.lastIndexOf(".") + 1)

// why a name has no place in public dns
function insideReason(host: string): string | null {
  const use = specialUse(topLevel(host))
  if (use) return sentence(use)
  return hiddenReason(host) ? "Not a public name, only works inside a network" : null
}

export const isKnownName = (host: string) => TLDS.has(topLevel(host)) || insideReason(host) !== null

const USER = /^((?:[a-z][a-z0-9+.-]*:)?\/\/)?[^/?#@\s]*@/i

// a name and password in front of the host never go into an address, a fact or a request
export const withoutUser = (link: string) => link.replace(USER, "$1")

// the rest of what can be asked about a name
const domainTools = (host: string): QuickAction[] => [
  open("ssl-checker", host),
  open("whois-lookup", host, { label: "See who registered it and when it expires" }),
  open("email-diagnostics", host),
  open("subdomain-finder", host),
  open("http-headers", host),
  open("dns-propagation", host),
  open("lookalike-domains", host),
  open("network-tester", host),
]

function nameFacts(host: string): QuickFact[] {
  const facts: QuickFact[] = []
  if (host.split(".").some((label) => label.startsWith("xn--")))
    facts.push(
      { label: "In DNS", value: host },
      { label: "Letters", value: "Not all plain Latin. Check it is the name you expect" }
    )
  const inside = insideReason(host)
  if (inside) facts.push({ label: "Scope", value: inside })
  return facts
}

function domain(host: string): QuickAnswer {
  const inside = insideReason(host) !== null
  return {
    kind: "domain",
    title: `Domain ${unicodeHost(host)}`,
    facts: nameFacts(host),
    actions: inside
      ? [open("dns-tools", host)]
      : [open("lookup", host), open("dns-tools", host), open("ping-traceroute", host)],
    more: inside ? undefined : domainTools(host),
  }
}

const TLS_PORTS = new Set([443, 465, 563, 636, 853, 990, 993, 995, 5061, 5986, 6443, 8443, 9443])

const bracketed = (target: Host) =>
  target.kind === "domain" ? target.host : target.version === 6 ? `[${target.ip}]` : target.ip

export function portFacts(port: number): QuickFact[] {
  const entry = portEntry(port)
  const risk = riskOf(port)
  return [
    {
      label: "Used by",
      value: entry
        ? clip(`${entry.service}: ${entry.description}`, 120)
        : "Nothing well known; see the full IANA list",
    },
    ...(entry ? [{ label: "Transport", value: entry.protocol }] : []),
    ...(risk ? [{ label: "If exposed", value: risk }] : []),
  ]
}

function endpoint(target: Host, port: number): QuickAnswer {
  const host = target.kind === "domain" ? target.host : target.ip
  const address = `${bracketed(target)}:${port}`
  const scan = open("port-scanner", host, {
    label: `Test if port ${port} is open`,
    params: { ports: String(port) },
  })
  const where = open("lookup", host, { label: `Look up ${host}` })
  return {
    kind: "endpoint",
    title: `Port ${port} on ${host}`,
    facts: portFacts(port),
    actions: TLS_PORTS.has(port)
      ? [open("ssl-checker", port === 443 ? host : address), scan, where]
      : [scan, where, open("port-reference", String(port))],
  }
}

function url(typed: string, target: Host): QuickAnswer {
  const absolute = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`
  const wrapped = unwrapLink(absolute)
  const whole = wrapped?.url ?? absolute
  const real = withoutUser(whole)
  const inner = wrapped ? parseTarget(real) : target
  const shown = inner?.kind === "domain" || inner?.kind === "ip" ? inner : target
  const host = shown.kind === "domain" ? shown.host : shown.ip
  const cleaned = stripTracking(real)
  const facts: QuickFact[] = []
  if (wrapped) {
    facts.push(
      { label: "Wrapped by", value: wrapped.by.join(", then ") },
      { label: "Real address", value: clip(real, 160) }
    )
  }
  facts.push({ label: "Host", value: host })
  if (shown.kind === "domain") facts.push(...nameFacts(host))
  if (real !== whole)
    facts.push({ label: "Before the @", value: "A sign-in name, not the site. Left out here" })
  if (shown.port) facts.push({ label: "Port", value: String(shown.port) })
  if (isShortener(host))
    facts.push({ label: "Short link", value: "The real address is hidden until it is followed" })
  if (cleaned.removed.length > 0) {
    facts.push({ label: "Without tracking", value: clip(cleaned.url, 160) })
  }
  const trace = open("redirect-checker", real)
  const look = open("lookup", host, { label: `Look up ${clip(host, 40)}` })
  const headers = open("http-headers", real)
  return {
    kind: "url",
    title: wrapped ? "Wrapped link" : `Link to ${host}`,
    facts,
    actions: wrapped || isShortener(host) ? [trace, look, headers] : [look, headers, trace],
    more: [
      open("security-headers", real),
      open("ssl-checker", host),
      ...(shown.kind === "domain"
        ? [open("dns-tools", host), open("network-tester", host)]
        : addressTools(host)),
    ],
  }
}

function email(address: string, name: string, host: string): QuickAnswer {
  const plus = /^([^+]+)\+(.+)$/.exec(name)
  return {
    kind: "email",
    title: `Email address ${address}`,
    facts: [
      { label: "Domain", value: host },
      ...(plus
        ? [
            {
              label: "Tag",
              value: `${plus[2]}, which many mail services deliver to ${plus[1]}@${host}`,
            },
          ]
        : []),
    ],
    actions: [
      open("email-diagnostics", host, { label: `See if ${clip(host, 40)} can be spoofed` }),
      open("lookup", host, { label: `Look up ${clip(host, 40)}` }),
      open("blocklist-check", host),
    ],
    more: [
      open("lookalike-domains", host),
      open("whois-lookup", host, { label: "See who registered it and when it expires" }),
    ],
  }
}

// where a link that is not for a browser connects when it names no port
const SCHEME_PORT: Record<string, number> = {
  amqp: 5672,
  ftp: 21,
  ftps: 990,
  git: 9418,
  imap: 143,
  imaps: 993,
  ldap: 389,
  ldaps: 636,
  mongodb: 27017,
  mqtt: 1883,
  mysql: 3306,
  pop3: 110,
  pop3s: 995,
  postgres: 5432,
  postgresql: 5432,
  rdp: 3389,
  redis: 6379,
  rediss: 6379,
  rsync: 873,
  rtsp: 554,
  sftp: 22,
  sip: 5060,
  sips: 5061,
  smb: 445,
  smtp: 25,
  smtps: 465,
  ssh: 22,
  telnet: 23,
  tftp: 69,
  vnc: 5900,
  ws: 80,
  wss: 443,
}

// "ssh://git@github.com:22/x" and "git@github.com:org/repo.git": a host and a port
function service(typed: string): QuickAnswer | null {
  const link = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\s]+)/i.exec(typed)
  const copy = /^[\w.-]+@([a-z0-9.-]+):(?!\d+$)\S+$/i.exec(typed)
  const port = link ? SCHEME_PORT[link[1].toLowerCase()] : copy ? 22 : undefined
  if (!port) return null
  const target = parseTarget(withoutUser(link ? link[2] : copy![1]))
  if (target?.kind !== "domain" && target?.kind !== "ip") return null
  return endpoint(target, target.port ?? port)
}

function thisMachine(port: number | null): QuickAnswer {
  const scope = { label: "Scope", value: "This device. Nobody else can reach it by that name" }
  if (port)
    return {
      kind: "endpoint",
      title: `Port ${port} on localhost`,
      facts: [scope, ...portFacts(port)],
      actions: [open("port-reference", String(port))],
    }
  return {
    kind: "domain",
    title: "localhost, this device",
    facts: [scope, { label: "Addresses", value: "127.0.0.1 and ::1" }],
    actions: [open("lookup", "127.0.0.1", { label: "See what this space is for" })],
  }
}

const LOCALHOST = /^(?:https?:\/\/)?localhost(?::(\d{1,5}))?(?:[/?#].*)?$/i
const MAIL = /^(?:mailto:)?<?([^\s@<>:/]+)@([^\s@<>:/?]+)(?:\?\S*)?>?$/i

export function readHost(text: string): QuickAnswer | null {
  if (/\s/.test(text)) return null
  const local = LOCALHOST.exec(text)
  if (local && Number(local[1] ?? 1) <= 65535) return thisMachine(local[1] ? +local[1] : null)
  const mail = MAIL.exec(refang(text))
  const at = mail && parseTarget(mail[2])
  if (mail && at?.kind === "domain") {
    return isKnownName(at.host) ? email(`${mail[1]}@${at.host}`, mail[1], at.host) : null
  }

  const typed = refang(text.replace(/^[<"']+|[>"',;]+$/g, ""))
    // *.example.com is how a certificate names every host under one
    .replace(/^\*\./, "")
    .replace(/^\/\/(?=[^/])/, "https://")
  const other = service(typed)
  if (other) return other
  const target = parseTarget(typed)
  if (target?.kind !== "domain" && target?.kind !== "ip") return null
  if (target.kind === "domain" && !target.scheme && !isKnownName(target.host)) return null

  if (target.path || target.scheme) return url(typed, target)
  if (target.port) return endpoint(target, target.port)
  return target.kind === "domain" ? domain(target.host) : readAddress(target.ip)
}

export function whyNotHost(text: string): string | null {
  const port = /^\S+[a-z\d\]]:(\d+)(?:\/\S*)?$/i.exec(text)?.[1]
  if (port && (Number(port) > 65535 || Number(port) === 0))
    return `Ports go from 1 to 65535, so ${port} is not one.`
  const name = /^https?:\/\/([a-z][a-z\d-]*)\/?$/i.exec(text)?.[1]
  return name ? `${name} has no dot in it, so only your own network can know it.` : null
}

// a name or a mailbox without its ending
export function unfinishedHost(text: string): string | null {
  if (/^[^\s@:/]+@[^\s@]*$/.test(text))
    return "That looks like the start of an email address, such as me@example.com."
  return /^[a-z][a-z\d-]{1,22}[a-z\d]$/i.test(text)
    ? `Is ${text} a domain? Type it with its ending, such as ${text.toLowerCase()}.com.`
    : null
}
