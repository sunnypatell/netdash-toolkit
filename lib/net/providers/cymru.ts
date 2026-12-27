import { resolveDns } from "@/lib/net/doh"
import { NetError } from "@/lib/net/request"
import { reverseName } from "@/lib/net/target"

// team cymru's ip-to-asn service, asked over dns: free, no key, answers in tens of milliseconds

export interface CymruOrigin {
  asns: number[]
  prefix: string
  // where the block is registered, which says nothing about where it is used
  country: string | null
  registry: string | null
  allocated: string | null
}

export interface CymruAs {
  asn: number
  country: string | null
  registry: string | null
  allocated: string | null
  // null for a number so new that nobody has named its holder yet
  holder: string | null
}

// all there is for a new number: nothing, a dash, or the handle of a contact ("AS275149 - JDR23")
const UNNAMED = /^(?:|-|\S+ -|AS\d+ - [A-Z]{2,5}\d+)$/

export const isNamed = (holder: string) => !UNNAMED.test(holder.trim())

const fields = (txt: string) => txt.split("|").map((part) => part.trim())

export const lengthOf = (prefix: string) => Number(prefix.split("/")[1])

export function parseOrigin(txt: string): CymruOrigin | null {
  const [asns, prefix, country, registry, allocated] = fields(txt)
  const numbers = asns.split(/\s+/).map(Number).filter(Boolean)
  if (!prefix?.includes("/") || numbers.length === 0) return null
  return {
    asns: numbers,
    prefix,
    country: country || null,
    registry: registry || null,
    allocated: allocated || null,
  }
}

export function parseAs(txt: string): CymruAs | null {
  const [asn, country, registry, allocated, ...name] = fields(txt)
  // it lists free numbers too, without a country or a date
  if (!Number(asn) || (!country && !allocated)) return null
  const holder = name.join("|").replace(/,\s*[A-Z]{2}$/, "")
  return {
    asn: Number(asn),
    country: country || null,
    registry: registry || null,
    allocated: allocated || null,
    holder: isNamed(holder) ? holder : null,
  }
}

// one record per covering route, and only the longest one carries traffic
export function mostSpecific(records: readonly string[]): CymruOrigin | null {
  const origins = records.map(parseOrigin).filter((origin) => origin !== null)
  if (origins.length === 0) return null
  const longest = Math.max(...origins.map((origin) => lengthOf(origin.prefix)))
  const best = origins.filter((origin) => lengthOf(origin.prefix) === longest)
  return { ...best[0], asns: [...new Set(best.flatMap((origin) => origin.asns))] }
}

async function txt(name: string, signal?: AbortSignal): Promise<string[]> {
  const answer = await resolveDns(name, "TXT", { signal })
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    throw new NetError("bad-response", answer.resolver, `Team Cymru answered ${answer.status}`)
  }
  return answer.records.map((record) => record.data)
}

// null when no route covers the address
export async function cymruOrigin(ip: string, signal?: AbortSignal): Promise<CymruOrigin | null> {
  const name = reverseName(ip)
    .replace(/\.in-addr\.arpa$/, ".origin.asn.cymru.com")
    .replace(/\.ip6\.arpa$/, ".origin6.asn.cymru.com")
  return mostSpecific(await txt(name, signal))
}

// null when the number is not assigned
export async function cymruAs(asn: number, signal?: AbortSignal): Promise<CymruAs | null> {
  const [record] = await txt(`AS${asn}.asn.cymru.com`, signal)
  return record ? parseAs(record) : null
}
