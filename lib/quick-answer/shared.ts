import { getToolBySlug } from "@/lib/tool-registry"

export type QuickAnswerKind =
  | "ipv4-network"
  | "ipv4-address"
  | "ipv6"
  | "mask"
  | "range"
  | "address-list"
  | "asn"
  | "mac"
  | "oui"
  | "mac-table"
  | "domain"
  | "url"
  | "endpoint"
  | "email"
  | "port"
  | "http-status"
  | "numbers"
  | "timestamp"
  | "cron"
  | "cve"
  | "hash"
  | "jwt"
  | "base64"
  | "pem"
  | "packet"
  | "mail-headers"
  | "http-headers"
  | "dns-record"
  | "json"
  | "user-agent"
  | "color"
  | "software"
  | "text"

export interface QuickFact {
  label: string
  value: string
}

export interface QuickAction {
  slug: string
  label: string
  href: string
  // goes into the tool's own field instead of the address: it is long, private, or has line breaks
  paste?: string
}

export interface QuickAnswer {
  kind: QuickAnswerKind
  // what was recognised, in plain words
  title: string
  facts: QuickFact[]
  // the tool that owns this input first, opened with the input filled in; three at most
  actions: QuickAction[]
  // other tools that take the same input
  more?: QuickAction[]
  // an ipv4 address and its prefix, drawn as a bit ruler
  bits?: { address: string; prefix: number }
}

export type Recogniser = (text: string) => QuickAnswer | null

// the address parameter each tool reads its input from
const PARAM = {
  "blocklist-check": "q",
  "cidr-reference": "q",
  "cidr-workbench": "a",
  "color-converter": "c",
  "cron-parser": "cron",
  "cve-lookup": "q",
  "dns-record-builder": "value",
  "dns-propagation": "name",
  "dns-tools": "name",
  "email-diagnostics": "q",
  "http-headers": "url",
  "ioc-extractor": "q",
  "ip-converter": "q",
  "ip-enumerator": "q",
  "ipv6-tools": "q",
  "lookalike-domains": "q",
  lookup: "q",
  "mac-formatter": "q",
  "network-tester": "site",
  "oui-lookup": "q",
  "ping-traceroute": "host",
  "port-reference": "q",
  "port-scanner": "host",
  "redirect-checker": "url",
  "security-headers": "url",
  "ssl-checker": "host",
  "subdomain-finder": "domain",
  "subnet-calculator": "q",
  "subnet-mask-converter": "mask",
  "timestamp-converter": "ts",
  "user-agent-parser": "ua",
  "vlsm-planner": "q",
  "whois-lookup": "q",
} as const

export type InputSlug = keyof typeof PARAM

const DOES: Record<string, string> = {
  "blocklist-check": "Check the blocklists",
  "cidr-reference": "Find it in the prefix table",
  "cidr-workbench": "Merge, compare or subtract",
  "color-converter": "Convert it",
  "conflict-checker": "Find address conflicts",
  "cron-parser": "See the next runs",
  "cve-lookup": "Look up the vulnerability",
  "dns-propagation": "Compare DNS worldwide",
  "dns-tools": "Read its DNS records",
  "email-diagnostics": "Check its mail records",
  "http-headers": "Read its HTTP headers",
  "ip-converter": "Convert it",
  "ip-enumerator": "List every address",
  "ipv6-tools": "Take it apart",
  "lookalike-domains": "Find lookalike domains",
  lookup: "Look it up",
  "mac-formatter": "Rewrite it in every notation",
  "network-tester": "See if it is down for everyone",
  "oui-lookup": "Find the vendor",
  "ping-traceroute": "Ping it from around the world",
  "port-reference": "See what uses the port",
  "port-scanner": "Test which ports are open",
  "redirect-checker": "See where it leads",
  "security-headers": "Grade its security headers",
  "ssl-checker": "Check its certificate",
  "subdomain-finder": "Find its subdomains",
  "subnet-calculator": "Calculate the subnet",
  "subnet-mask-converter": "Convert the mask",
  "timestamp-converter": "Convert it",
  "user-agent-parser": "Read the user agent",
  "vlsm-planner": "Plan subnets inside it",
  "whois-lookup": "See who holds it",
}

interface OpenOptions {
  label?: string
  params?: Record<string, string>
}

export const link = (slug: string, params: Record<string, string> = {}) => {
  const query = new URLSearchParams(params).toString()
  return `/tools/${slug}/${query ? `?${query}` : ""}`
}

const labelOf = (slug: string) => DOES[slug] ?? `Open ${getToolBySlug(slug)?.title ?? slug}`

export const open = (
  slug: InputSlug,
  value: string,
  { label = labelOf(slug), params }: OpenOptions = {}
): QuickAction => ({ slug, label, href: link(slug, { [PARAM[slug]]: value, ...params }) })

export const paste = (
  slug: string,
  text: string,
  { label = labelOf(slug), params }: OpenOptions = {}
): QuickAction => ({ slug, label, href: link(slug, params), paste: text })

export const count = (n: number | bigint) => n.toLocaleString("en-US")

export const many = (n: number | bigint, one: string, more = `${one}s`) =>
  `${count(n)} ${BigInt(n) === 1n ? one : more}`

export const sentence = (text: string) => text[0].toUpperCase() + text.slice(1)

// the quotes, brackets and full stop of the sentence something was copied from
export function peel(text: string): string {
  const bare = text.replace(/^[\s"'`(<]+/, "")
  // a closing bracket belongs to a link that opened one
  const tail = bare.includes("(") ? /[\s"'`>.,;!?]+$/ : /[\s"'`)>.,;!?]+$/
  return bare.replace(tail, "").replace(/([^:]):$/, "$1")
}

export const clip = (text: string, max = 80) =>
  text.length > max ? `${text.slice(0, max - 1)}\u2026` : text
