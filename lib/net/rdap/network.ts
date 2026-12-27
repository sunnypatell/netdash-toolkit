import { cached } from "@/lib/net/cache"
import { addressToBigInt, bigIntToAddress, blockAt, lastAddress } from "@/lib/net/cidr"
import { NetError, request } from "@/lib/net/request"
import { specialAsnUse } from "@/lib/net/special-use"
import { nonPublicReason, targetText, type Target } from "@/lib/net/target"
import {
  abuseEmails,
  contactName,
  eventDate,
  findHolder,
  flattenEntities,
  normalizeStatus,
  withheldFields,
  type ParsedContact,
  type RDAPASNResponse,
  type RDAPIPResponse,
} from "@/lib/rdap"

// arin and ripe both redirect to whichever registry holds the block, so one is the other's spare
const ARIN_RDAP_ENDPOINT = "https://rdap.arin.net/registry"
const RIPE_RDAP_ENDPOINT = "https://rdap.db.ripe.net"

// each registry names its own whois server in the record, whichever server passed it on
const REGISTRIES: Record<string, string> = {
  "whois.arin.net": "ARIN",
  "whois.ripe.net": "RIPE NCC",
  "whois.apnic.net": "APNIC",
  "whois.lacnic.net": "LACNIC",
  "whois.afrinic.net": "AFRINIC",
  "whois.registro.br": "NIC.br",
}

export type NetworkTarget = Exclude<Target, { kind: "domain" }>

export interface NetworkRecord {
  kind: "ip" | "asn"
  // what was asked, in its canonical form
  query: string
  registry: string
  handle?: string
  name?: string
  type?: string
  country?: string
  // "8.8.8.0 to 8.8.8.255", or the as numbers when a block was handed out together
  range?: string
  prefixes: string[]
  parent?: string
  status: string[]
  holder?: ParsedContact
  contacts: ParsedContact[]
  abuse: string[]
  created?: string
  updated?: string
  remarks: string[]
  withheld: string[]
  source: { host: string; url: string }
  raw: string
}

// a block is only as special as both of its ends: 192.0.0.0/8 starts in a reserved /24
function specialSpace(target: Exclude<NetworkTarget, { kind: "asn" }>): string | null {
  if (target.kind === "ip") return nonPublicReason(target.ip)
  const first = addressToBigInt(target.prefix.split("/")[0])
  if (!first) return null
  const last = lastAddress(blockAt(first.value, target.length, first.version))
  const [start, end] = [first.value, last].map((value) =>
    nonPublicReason(bigIntToAddress(value, first.version))
  )
  return start === end ? start : null
}

// why nobody holds this, so no registry has to be asked
export function unregisteredReason(target: NetworkTarget): string | null {
  if (target.kind === "asn") {
    const use = specialAsnUse(target.asn)
    return use ? `AS${target.asn} is ${use}. No registry has an owner on file for it.` : null
  }
  const reason = specialSpace(target)
  return reason
    ? `${targetText(target)} is ${reason} address space, so no registry has an owner on file for it.`
    : null
}

// ripe and apnic comments carry rows of dashes as decoration
const isText = (line: string) => line.trim() !== "" && !/^[-=*#\s]+$/.test(line)

function parse(
  target: NetworkTarget,
  data: RDAPIPResponse & RDAPASNResponse,
  url: string
): NetworkRecord {
  const contacts = flattenEntities(data.entities)
  const { host } = new URL(url)
  const asn = target.kind === "asn"
  const block = data.startAutnum !== undefined && data.startAutnum !== data.endAutnum
  return {
    kind: asn ? "asn" : "ip",
    query: targetText(target),
    registry: REGISTRIES[data.port43 ?? ""] ?? data.port43 ?? host,
    handle: data.handle,
    name: data.name,
    type: data.type,
    country: data.country,
    range: asn
      ? block
        ? `AS${data.startAutnum} to AS${data.endAutnum}`
        : undefined
      : data.startAddress && `${data.startAddress} to ${data.endAddress}`,
    prefixes: (data.cidr0_cidrs ?? []).map(
      (cidr) => `${cidr.v4prefix ?? cidr.v6prefix}/${cidr.length}`
    ),
    parent: data.parentHandle,
    status: [...new Set((data.status ?? []).map(normalizeStatus))],
    holder: findHolder(contacts),
    contacts,
    abuse: abuseEmails(contacts),
    created: eventDate(data.events, "registration"),
    updated: eventDate(data.events, "last changed"),
    remarks: (data.remarks ?? []).flatMap((remark) => (remark.description ?? []).filter(isText)),
    withheld: withheldFields(data, contacts),
    source: { host, url },
    raw: JSON.stringify(data, null, 2),
  }
}

const pathOf = (target: NetworkTarget) =>
  target.kind === "asn"
    ? `autnum/${target.asn}`
    : `ip/${target.kind === "ip" ? target.ip : target.prefix}`

export const holderName = (record: NetworkRecord): string | undefined =>
  contactName(record.holder) ?? record.name

// the holder as an organisation; a registry sometimes lists only its own maintainer object
export const organizationOf = (record: NetworkRecord | null): string | null =>
  record?.holder?.kind === "org" ? (contactName(record.holder) ?? null) : null

// apnic answers with the whole block when it has nothing on the one number, taken or free
export const isPool = (record: NetworkRecord) =>
  record.kind === "asn" && record.range !== undefined && !holderName(record)

const isNotFound = (error: unknown) => error instanceof NetError && error.kind === "not-found"

async function ask(target: NetworkTarget, signal: AbortSignal): Promise<Response> {
  const path = pathOf(target)
  const options = { signal, timeoutMs: 10_000, headers: { Accept: "application/rdap+json" } }
  try {
    return await request(`${ARIN_RDAP_ENDPOINT}/${path}`, options)
  } catch (first) {
    signal.throwIfAborted()
    // neither has heard of the newest blocks the others were given, so a 404 only counts from both
    return await request(`${RIPE_RDAP_ENDPOINT}/${path}`, options).catch((second: unknown) => {
      if (!isNotFound(second)) throw second
      if (!isNotFound(first)) throw first
      const message = `No regional registry has a record of ${targetText(target)}.`
      throw new NetError("not-found", new URL(ARIN_RDAP_ENDPOINT).host, message, { status: 404 })
    })
  }
}

export function lookupNetwork(target: NetworkTarget, signal?: AbortSignal): Promise<NetworkRecord> {
  const path = pathOf(target)
  return cached(
    `rdap:${path}`,
    { ttlMs: 10 * 60_000 },
    async (inner) => {
      const res = await ask(target, inner)
      // the redirect target is the registry that answered
      const url = res.url || `${ARIN_RDAP_ENDPOINT}/${path}`
      const { host } = new URL(url)
      const body = await res.json().catch(() => null)
      if (!body) {
        const message = `${host} did not send a registration record (HTTP ${res.status})`
        throw new NetError("bad-response", host, message, { status: res.status })
      }
      const record = parse(target, body as RDAPIPResponse & RDAPASNResponse, url)
      // lacnic answers for a free number with a record in its own name
      if (record.type === "UNALLOCATED") {
        const message = `${record.registry} lists ${targetText(target)} as unallocated, so nobody holds it.`
        throw new NetError("not-found", host, message)
      }
      return record
    },
    signal
  )
}
