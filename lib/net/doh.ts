import { cached } from "@/lib/net/cache"
import {
  RR_TYPES,
  decodeMessage,
  encodeQuery,
  rcodeName,
  toBase64Url,
  typeName,
  type DnsMessage,
  type DnsRecord,
  type ExtendedError,
} from "@/lib/net/dns-wire"
import { NetError, getJson, requestRaw } from "@/lib/net/request"

export { RR_TYPES }
export type { DnsRecord, ExtendedError }

// cloudflare answers and google backs it up; both send cors headers and need no key
const CLOUDFLARE_DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query"
const GOOGLE_DOH_ENDPOINT = "https://dns.google/resolve"
// named constants, so the egress scan in csp.test.ts sees every host
const DNSSB_DOH_ENDPOINT = "https://doh.dns.sb/dns-query"
const CONTROLD_DOH_ENDPOINT = "https://freedns.controld.com/p0"
const DNS4EU_DOH_ENDPOINT = "https://unfiltered.joindns4.eu/dns-query"
const IIJ_DOH_ENDPOINT = "https://public.dns.iij.jp/dns-query"

export const DOH_HOSTS = ["cloudflare-dns.com", "dns.google"]

export type ResolverId = "cloudflare" | "google" | "dnssb" | "controld" | "dns4eu" | "iij"

export interface Resolver {
  id: ResolverId
  label: string
  // what people type after dig @, where the service also answers plain dns
  address?: string
  url: string
}

// the public resolvers that answer a web page; quad9, opendns and adguard send no cors header
export const RESOLVERS: readonly Resolver[] = [
  { id: "cloudflare", label: "Cloudflare", address: "1.1.1.1", url: CLOUDFLARE_DOH_ENDPOINT },
  { id: "google", label: "Google", address: "8.8.8.8", url: "https://dns.google/dns-query" },
  { id: "dnssb", label: "DNS.SB", address: "185.222.222.222", url: DNSSB_DOH_ENDPOINT },
  {
    id: "controld",
    label: "Control D",
    address: "76.76.2.0",
    url: CONTROLD_DOH_ENDPOINT,
  },
  {
    id: "dns4eu",
    label: "DNS4EU",
    address: "86.54.11.100",
    url: DNS4EU_DOH_ENDPOINT,
  },
  { id: "iij", label: "IIJ Japan", url: IIJ_DOH_ENDPOINT },
]

export function resolverById(id: ResolverId): Resolver {
  return RESOLVERS.find((resolver) => resolver.id === id)!
}

export interface DnsAnswerSet {
  name: string
  type: string
  status: string
  // the resolver validated the dnssec chain
  authenticated: boolean
  // only records of the type asked for; the cname chain on the way is in `chain`
  records: DnsRecord[]
  chain: DnsRecord[]
  authority: DnsRecord[]
  resolver: string
  // the resolver's own reason, when it gave one
  ede?: ExtendedError[]
}

// one named resolver's full answer
export interface ResolverReply extends DnsAnswerSet {
  ede: ExtendedError[]
  // rrsig records, present when the query asked for dnssec
  signatures: DnsRecord[]
  authoritative: boolean
  ms: number
}

interface DohEntry {
  name: string
  type: number
  TTL: number
  data: string
}

interface DohJson {
  Status: number
  AD?: boolean
  Answer?: DohEntry[]
  Authority?: DohEntry[]
  // cloudflare: "EDE(9): DNSKEY Missing (no SEP matching the DS found)"
  Comment?: string | string[]
  extended_dns_errors?: { info_code: number; extra_text?: string }[]
}

// \034 is a byte and \" is the character after the backslash (rfc 1035 5.1)
function unescape(text: string): string {
  const plain = text.replace(/\\(\d{3}|[^])/g, (_, code: string) =>
    code.length === 3 ? String.fromCharCode(Number(code)) : code
  )
  if (!/[\x80-\xff]/.test(plain) || /[^\0-\xff]/.test(plain)) return plain
  return new TextDecoder().decode(Uint8Array.from(plain, (char) => char.charCodeAt(0)))
}

// long txt records arrive as several quoted strings that are one value on the wire
export function joinTxt(data: string): string {
  // google sends the value bare, and then a quote inside it belongs to it
  if (!/^\s*(?:"(?:[^"\\]|\\[^])*"\s*)+$/.test(data)) return data
  const parts = [...data.matchAll(/"((?:[^"\\]|\\[^])*)"/g)]
  return unescape(parts.map((part) => part[1]).join(""))
}

function toRecord(entry: DohEntry): DnsRecord {
  const type = typeName(entry.type)
  return {
    name: entry.name.replace(/\.$/, "").toLowerCase(),
    type,
    ttl: entry.TTL,
    data: type === "TXT" ? joinTxt(entry.data) : entry.data,
  }
}

function jsonErrors(json: DohJson): ExtendedError[] {
  const google = (json.extended_dns_errors ?? []).map((error) => ({
    code: error.info_code,
    text: error.extra_text ?? "",
  }))
  const cloudflare = [json.Comment ?? []].flat().flatMap((comment) => {
    const match = /^EDE\((\d+)\):?\s*(.*)$/.exec(comment)
    return match ? [{ code: Number(match[1]), text: match[2] }] : []
  })
  return [...google, ...cloudflare]
}

async function ask(
  endpoint: string,
  name: string,
  type: string,
  signal: AbortSignal,
  { dnssec, cd }: { dnssec: boolean; cd: boolean }
): Promise<DnsAnswerSet> {
  const query = new URLSearchParams({ name, type })
  if (dnssec) query.set("do", "1")
  if (cd) query.set("cd", "1")
  const json = await getJson<DohJson>(`${endpoint}?${query}`, {
    signal,
    timeoutMs: 6000,
    // a safelisted accept header, so this stays a simple request with no preflight
    headers: { Accept: "application/dns-json" },
  })
  const answers = (json.Answer ?? []).map(toRecord)
  return {
    name,
    type,
    status: rcodeName(json.Status),
    authenticated: json.AD === true,
    records: answers.filter((record) => record.type === type),
    chain: answers.filter((record) => record.type !== type),
    authority: (json.Authority ?? []).map(toRecord),
    resolver: new URL(endpoint).host,
    ede: jsonErrors(json),
  }
}

export interface ResolveOptions {
  signal?: AbortSignal
  // include RRSIG records in the answer
  dnssec?: boolean
  // ask for the answer even when it fails dnssec validation
  cd?: boolean
  // one named resolver, with no fallback; without it cloudflare answers and google backs it up
  resolver?: ResolverId
}

const cleanName = (name: string) => name.toLowerCase().replace(/\.$/, "")

export function resolveDns(
  name: string,
  type: string,
  { signal, dnssec = false, cd = false, resolver }: ResolveOptions = {}
): Promise<DnsAnswerSet> {
  if (resolver) return askResolver(resolver, name, type, { signal, dnssec, cd })
  const host = cleanName(name)
  const upper = type.toUpperCase()
  const flags = { dnssec, cd }
  return cached(
    `dns:${host}:${upper}:${dnssec}:${cd}`,
    { ttlMs: 60_000 },
    async (inner) => {
      try {
        const answer = await ask(CLOUDFLARE_DOH_ENDPOINT, host, upper, inner, flags)
        if (answer.status !== "SERVFAIL" && answer.status !== "REFUSED") return answer
        // one resolver's failure is not the domain's, so the second one gets a say
        return await ask(GOOGLE_DOH_ENDPOINT, host, upper, inner, flags).catch(() => answer)
      } catch (error) {
        if (inner.aborted || (error instanceof NetError && error.kind === "offline")) throw error
        return ask(GOOGLE_DOH_ENDPOINT, host, upper, inner, flags)
      }
    },
    signal
  )
}

export async function resolveValues(
  name: string,
  type: string,
  options?: ResolveOptions
): Promise<string[]> {
  return (await resolveDns(name, type, options)).records.map((record) => record.data)
}

export function toReply(
  message: DnsMessage,
  asked: { name: string; type: string; resolver: string; ms: number }
): ResolverReply {
  const { answers } = message
  return {
    ...asked,
    status: message.status,
    authenticated: message.authenticated,
    authoritative: message.authoritative,
    records: answers.filter((record) => record.type === asked.type),
    chain: answers.filter((record) => record.type !== asked.type && record.type !== "RRSIG"),
    signatures: asked.type === "RRSIG" ? [] : answers.filter((record) => record.type === "RRSIG"),
    authority: message.authority,
    ede: message.errors,
  }
}

export interface AskOptions extends Omit<ResolveOptions, "resolver"> {
  // skips the short shared cache, for a second look at something that is changing
  fresh?: boolean
}

// the wire format, since three of these speak nothing else and it carries flags json leaves out
async function askWire(
  id: ResolverId,
  name: string,
  type: string,
  signal: AbortSignal | undefined,
  { dnssec = false, cd = false }: AskOptions
): Promise<ResolverReply> {
  const { url } = resolverById(id)
  const { host } = new URL(url)
  const started = performance.now()
  const res = await requestRaw(
    `${url}?dns=${toBase64Url(encodeQuery(name, type, { dnssec, cd }))}`,
    {
      signal,
      timeoutMs: 8000,
      // without this the browser's own cache answers, with a ttl that stopped counting down
      cache: "no-store",
      headers: { Accept: "application/dns-message" },
    }
  )
  const ms = performance.now() - started
  if (res.status === 429) {
    throw new NetError("rate-limited", host, `${host} is rate limiting this connection`, {
      status: 429,
    })
  }
  try {
    // dns.sb wraps a real servfail message in an http 503, so the body decides
    const message = decodeMessage(new Uint8Array(await res.arrayBuffer()))
    return toReply(message, { name, type, resolver: host, ms })
  } catch (error) {
    signal?.throwIfAborted()
    throw new NetError(
      res.ok ? "bad-response" : "unreachable",
      host,
      res.ok
        ? `${host} sent something that is not a DNS answer`
        : `${host} is having trouble (HTTP ${res.status})`,
      { status: res.status, cause: error }
    )
  }
}

export function askResolver(
  id: ResolverId,
  name: string,
  type: string,
  { signal, fresh = false, ...flags }: AskOptions = {}
): Promise<ResolverReply> {
  const host = cleanName(name)
  const upper = type.toUpperCase()
  if (fresh) return askWire(id, host, upper, signal, flags)
  return cached(
    `doh:${id}:${host}:${upper}:${flags.dnssec ?? false}:${flags.cd ?? false}`,
    { ttlMs: 15_000 },
    (inner) => askWire(id, host, upper, inner, flags),
    signal
  )
}
