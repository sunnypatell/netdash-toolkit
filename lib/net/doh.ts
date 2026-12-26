import { cached } from "@/lib/net/cache"
import { NetError, getJson } from "@/lib/net/request"

// plain name-to-answer dns for tools that need an answer rather than a resolver comparison.
// cloudflare first, google when it does not answer; both send cors headers and need no key
const CLOUDFLARE_DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query"
const GOOGLE_DOH_ENDPOINT = "https://dns.google/resolve"

export const DOH_HOSTS = ["cloudflare-dns.com", "dns.google"]

export const RR_TYPES: Record<string, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  NAPTR: 35,
  DS: 43,
  SSHFP: 44,
  RRSIG: 46,
  NSEC: 47,
  DNSKEY: 48,
  NSEC3PARAM: 51,
  TLSA: 52,
  CDS: 59,
  CDNSKEY: 60,
  SVCB: 64,
  HTTPS: 65,
  CAA: 257,
}

const TYPE_NAMES = new Map(Object.entries(RR_TYPES).map(([name, code]) => [code, name]))

const RCODES: Record<number, string> = {
  0: "NOERROR",
  1: "FORMERR",
  2: "SERVFAIL",
  3: "NXDOMAIN",
  4: "NOTIMP",
  5: "REFUSED",
}

export interface DnsRecord {
  name: string
  type: string
  ttl: number
  data: string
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
}

interface DohJson {
  Status: number
  AD?: boolean
  Answer?: { name: string; type: number; TTL: number; data: string }[]
  Authority?: { name: string; type: number; TTL: number; data: string }[]
}

// long txt records arrive as several quoted strings that are one value on the wire
export function joinTxt(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
  if (parts.length === 0) return data
  return parts.map((part) => part[1].replace(/\\(.)/g, "$1")).join("")
}

function toRecord(entry: { name: string; type: number; TTL: number; data: string }): DnsRecord {
  const type = TYPE_NAMES.get(entry.type) ?? `TYPE${entry.type}`
  return {
    name: entry.name.replace(/\.$/, "").toLowerCase(),
    type,
    ttl: entry.TTL,
    data: type === "TXT" ? joinTxt(entry.data) : entry.data,
  }
}

async function ask(
  endpoint: string,
  name: string,
  type: string,
  signal: AbortSignal,
  dnssec: boolean
): Promise<DnsAnswerSet> {
  const query = new URLSearchParams({ name, type })
  if (dnssec) query.set("do", "1")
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
    status: RCODES[json.Status] ?? `RCODE${json.Status}`,
    authenticated: json.AD === true,
    records: answers.filter((record) => record.type === type),
    chain: answers.filter((record) => record.type !== type),
    authority: (json.Authority ?? []).map(toRecord),
    resolver: new URL(endpoint).host,
  }
}

export interface ResolveOptions {
  signal?: AbortSignal
  // include RRSIG records in the answer
  dnssec?: boolean
}

export function resolveDns(
  name: string,
  type: string,
  { signal, dnssec = false }: ResolveOptions = {}
): Promise<DnsAnswerSet> {
  const host = name.toLowerCase().replace(/\.$/, "")
  const upper = type.toUpperCase()
  return cached(
    `dns:${host}:${upper}:${dnssec}`,
    { ttlMs: 60_000 },
    async (inner) => {
      try {
        const answer = await ask(CLOUDFLARE_DOH_ENDPOINT, host, upper, inner, dnssec)
        if (answer.status !== "SERVFAIL" && answer.status !== "REFUSED") return answer
        // one resolver's failure is not the domain's, so the second one gets a say
        return await ask(GOOGLE_DOH_ENDPOINT, host, upper, inner, dnssec).catch(() => answer)
      } catch (error) {
        if (inner.aborted || (error instanceof NetError && error.kind === "offline")) throw error
        return ask(GOOGLE_DOH_ENDPOINT, host, upper, inner, dnssec)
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
