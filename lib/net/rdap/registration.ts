import { desktopBridge, runDesktop } from "@/lib/desktop"
import { cached } from "@/lib/net/cache"
import { resolveDns } from "@/lib/net/doh"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { backendOf, rdapRoute, tldOf } from "@/lib/net/rdap/route"
import { BARE_HOST, HANDLE, hostName, readWhois, type UnreadField } from "@/lib/net/rdap/whois-text"
import { NetError, describeNetError, getJson, getText, requestRaw } from "@/lib/net/request"
import { specialUse } from "@/lib/net/special-use"
import { unicodeHost } from "@/lib/punycode"
import {
  EMAIL,
  PLACEHOLDER,
  abuseEmails,
  addEmail,
  contactName,
  eventDate,
  findHolder,
  flattenEntities,
  normalizeStatus,
  rdapErrorText,
  registrarLink,
  withheldFields,
  type ParsedContact,
  type RDAPDomainResponse,
} from "@/lib/rdap"

export type RegistrationState =
  | "registered"
  // the registry, or a whois relay, has no record of it
  | "not-registered"
  // no registration record could be read, so these two are only what dns shows
  | "delegated"
  | "not-delegated"
  // set aside by standard, never for sale
  | "reserved"
  | "unknown"

export interface Attempt {
  host: string
  reason: string
}

export interface RawRecord {
  host: string
  text: string
}

export interface Registrar {
  name?: string
  ianaId?: string
  url?: string
}

export interface Registration {
  domain: string
  // the name as people write it, when it differs from the ascii form
  unicode?: string
  state: RegistrationState
  via: "registry" | "relay" | "dns" | "standard"
  registrar?: Registrar
  holder?: ParsedContact
  contacts: ParsedContact[]
  abuse: string[]
  created?: string
  updated?: string
  expires?: string
  status: string[]
  nameservers: string[]
  // null when the source does not say
  signed: boolean | null
  withheld: string[]
  // stated in the raw answer, in a form this app cannot read
  unread?: UnreadField[]
  // the relay that read it hands on only part, so a gap says nothing about the registry
  partial?: boolean
  // where the registrar publishes its own copy of the record
  registrarUrl?: string
  // a whois server has no page to link to
  source?: { host: string; url?: string }
  // sources asked before the one that answered, and what went wrong
  attempts: Attempt[]
  // no record was found, and dns could not be asked to confirm that the name is unused
  unconfirmed?: boolean
  note?: string
  raw: RawRecord[]
}

const WHO_DAT_ENDPOINT = "https://who-dat.as93.net"
const DA_GD_ENDPOINT = "https://da.gd/w"

const readable = (domain: string) => (domain.includes("xn--") ? unicodeHost(domain) : undefined)

const empty = (domain: string) => ({
  domain,
  unicode: readable(domain),
  contacts: [],
  abuse: [],
  status: [],
  nameservers: [],
  signed: null,
  withheld: [],
  attempts: [],
  raw: [],
})

const pretty = (value: unknown) => JSON.stringify(value, null, 2)

const unique = (values: readonly string[]) => [...new Set(values)]

const webUrl = (url: string | null | undefined) =>
  url ? (/^https?:\/\//i.test(url) ? url : `http://${url}`) : undefined

export function registrationFromRdap(
  domain: string,
  data: RDAPDomainResponse,
  url: string
): Registration {
  const contacts = flattenEntities(data.entities)
  const entity = data.entities?.find((item) => item.roles?.includes("registrar"))
  const registrar = contacts.find((contact) => contact.roles.includes("registrar"))
  const { host } = new URL(url)
  return {
    ...empty(domain),
    state: "registered",
    via: "registry",
    registrar: entity && {
      name: contactName(registrar),
      ianaId: entity.publicIds?.find((id) => /registrar/i.test(id.type ?? ""))?.identifier,
      url: webUrl(entity.links?.find((link) => link.rel === "about")?.href),
    },
    holder: findHolder(contacts),
    contacts,
    abuse: abuseEmails(contacts),
    created: eventDate(data.events, "registration"),
    updated: eventDate(data.events, "last changed"),
    expires: eventDate(data.events, "expiration", "registrar expiration"),
    status: unique((data.status ?? []).map(normalizeStatus)),
    nameservers: unique((data.nameservers ?? []).map((ns) => hostName(ns.ldhName ?? ""))).filter(
      Boolean
    ),
    signed: data.secureDNS?.delegationSigned ?? null,
    withheld: withheldFields(data, contacts),
    registrarUrl: registrarLink(data),
    source: { host, url },
    raw: [{ host, text: pretty(data) }],
  }
}

interface WhoDatContact {
  name: string | null
  organization: string | null
  email: string | null
  phone: string | null
  address?: Record<string, string | null> | null
}

export interface WhoDatResult {
  domain: string
  domainUnicode?: string | null
  isRegistered: boolean
  registrar: {
    name: string | null
    ianaId: number | string | null
    url: string | null
    abuseEmail?: string | null
    abusePhone?: string | null
  }
  status: string[]
  nameservers: { name: string }[]
  dnssec: { signed: boolean | null }
  dates: { created: string | null; updated: string | null; expires: string | null }
  contacts?: Partial<Record<"registrant" | "admin" | "tech" | "billing", WhoDatContact>>
  meta?: { source?: string }
}

function whoDatContact(role: string, contact: WhoDatContact | undefined): ParsedContact[] {
  if (!contact) return []
  const keep = (value: string | null) => (value && !PLACEHOLDER.test(value) ? value : undefined)
  const named = (value: string | null) => (value && HANDLE.test(value) ? undefined : keep(value))
  const address = Object.values(contact.address ?? {}).filter(Boolean)
  const parsed: ParsedContact = {
    roles: [role],
    name: named(contact.name),
    organization: named(contact.organization),
    emails: [],
    phones: [keep(contact.phone)].filter((value) => value !== undefined),
    address: address.length > 0 ? address.join(", ") : undefined,
    // its own "redacted" flag is set on every contact it read nothing for
    withheld: [contact.name, contact.organization, contact.email, contact.phone, ...address].some(
      (value) => value && PLACEHOLDER.test(value)
    ),
    depth: 0,
  }
  const email = keep(contact.email)
  if (email) addEmail(parsed, email)
  return [parsed]
}

// a relay passes on whatever the registry wrote, and a date nobody can read is no date
const validDate = (text: string | null) =>
  text && /^\d{4}-\d{2}-\d{2}/.test(text) && Date.parse(text) ? text : undefined

export function registrationFromWhoDat(domain: string, data: WhoDatResult): Registration {
  const contacts = [
    ...whoDatContact("registrant", data.contacts?.registrant),
    ...whoDatContact("administrative", data.contacts?.admin),
    ...whoDatContact("technical", data.contacts?.tech),
  ]
  const { host } = new URL(WHO_DAT_ENDPOINT)
  const { registrar } = data
  const holder = findHolder(contacts)
  const { name, organization } = data.contacts?.registrant ?? {}
  // from a whois text it says "not signed" also when the text does not mention dnssec
  const unsaid = !data.isRegistered || (data.meta?.source === "whois" && !data.dnssec.signed)
  return {
    ...empty(domain),
    state: data.isRegistered ? "registered" : "not-registered",
    via: "relay",
    registrar:
      registrar.name || registrar.url
        ? {
            name: registrar.name ?? undefined,
            ianaId: registrar.ianaId ? String(registrar.ianaId) : undefined,
            url: webUrl(registrar.url),
          }
        : undefined,
    holder,
    unread: !holder && HANDLE.test(organization ?? name ?? "") ? ["holder"] : undefined,
    contacts,
    abuse: EMAIL.test(registrar.abuseEmail ?? "") ? [registrar.abuseEmail!] : [],
    created: validDate(data.dates.created),
    // nic.lv stamps its whole database with one time, which is not when this name changed
    updated: domain.endsWith(".lv") ? undefined : validDate(data.dates.updated),
    expires: validDate(data.dates.expires),
    status: unique(data.status.map(normalizeStatus)),
    // dns.lu puts addresses behind each host, and the relay lists those as servers too
    nameservers: unique(
      data.nameservers.flatMap(({ name }) => (BARE_HOST.test(name) ? hostName(name) : []))
    ),
    signed: unsaid ? null : data.dnssec.signed,
    partial: data.isRegistered || undefined,
    withheld: data.isRegistered ? withheldFields({}, contacts) : [],
    source: { host, url: `${WHO_DAT_ENDPOINT}/${domain}` },
    raw: [{ host, text: pretty(data) }],
  }
}

// "no match", "x.cl: no entries found", "domain has not been registered", but not a legal notice
const FREE_TEXT =
  /^(?!.*\b(?:whether|if|or)\b).{0,90}\b(?:no match|not found|nothing found|no entries found|no object found|no data (?:was )?found|not (?:been )?registered|does not exist|is free)|^\s*(?:domain )?status:\s*(?:free|available)\b/im

// da.gd asks ripe about an ending it has no server for, and ripe holds no domain names
const WRONG_DATABASE = /^% This is the RIPE Database/m

// da.gd reads the registry's utf-8 as latin-1, one character per byte
function repairUtf8(text: string): string {
  if (!/[\x80-\xff]/.test(text) || /[^\0-\xff]/.test(text)) return text
  try {
    const bytes = Uint8Array.from(text, (char) => char.charCodeAt(0))
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return text
  }
}

export function registrationFromWhois(
  domain: string,
  answer: string,
  server?: string
): Registration | null {
  if (WRONG_DATABASE.test(answer)) return null
  const text = repairUtf8(answer).trim()
  const host = server ?? new URL(DA_GD_ENDPOINT).host
  const base = {
    ...empty(domain),
    via: server ? ("registry" as const) : ("relay" as const),
    source: { host, url: server ? undefined : `${DA_GD_ENDPOINT}/${domain}` },
    raw: [{ host, text }],
  }
  const { registrar, ...found } = readWhois(text)
  if (found.nameservers.length === 0 && !registrar?.name && !found.created) {
    return FREE_TEXT.test(text) ? { ...base, state: "not-registered" } : null
  }
  return {
    ...base,
    ...found,
    state: "registered",
    registrar: registrar && { ...registrar, url: webUrl(registrar.url) },
    holder: findHolder(found.contacts),
    withheld: withheldFields({}, found.contacts),
  }
}

export interface Delegation {
  state: "delegated" | "not-delegated" | "no-such-tld" | "unknown"
  nameservers: string[]
}

// what dns alone can prove: a zone cut exists here, or the parent zone says there is none
export async function delegation(domain: string, signal?: AbortSignal): Promise<Delegation> {
  const answer = await resolveDns(domain, "NS", { signal })
  const nameservers = answer.records.map((record) => hostName(record.data)).sort()
  if (nameservers.length > 0) return { state: "delegated", nameservers }
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    return { state: "unknown", nameservers }
  }
  const zone = answer.authority.find((record) => record.type === "SOA")?.name
  if (answer.status === "NXDOMAIN") {
    return { state: zone === "" ? "no-such-tld" : "not-delegated", nameservers }
  }
  if (zone === undefined) return { state: "unknown", nameservers }
  return { state: zone === domain ? "delegated" : "not-delegated", nameservers }
}

// follows the host's own name: "da.gd: did not answer in time"
function reasonFor(host: string, error: unknown): string {
  if (!(error instanceof NetError)) return describeNetError(error).title
  switch (error.kind) {
    case "unreachable":
      if (error.status === 501) return "knows no server for this ending"
      if (error.status) return `answered HTTP ${error.status}`
      // these servers drop the cors header on a 429, so a page cannot tell a block from an outage
      return "did not answer, or is refusing this network for now"
    case "rate-limited":
      return "the free limit for this network is used up for now"
    case "timeout":
      return "did not answer in time"
    default:
      return error.message.replace(`${host} `, "")
  }
}

const attempt = (host: string, error: unknown): Attempt => ({
  host,
  reason: reasonFor(host, error),
})

function giveUpIfOver(error: unknown, signal: AbortSignal) {
  if (signal.aborted) throw signal.reason
  if (error instanceof NetError && error.kind === "offline") throw error
}

async function askRegistry(base: string, domain: string, signal: AbortSignal) {
  const url = `${base}domain/${encodeURIComponent(domain)}`
  const { host } = new URL(url)
  const res = await requestRaw(url, {
    signal,
    timeoutMs: 10_000,
    retries: 1,
    headers: { Accept: "application/rdap+json" },
  })
  const body: unknown = await res.json().catch(() => null)
  signal.throwIfAborted()
  if (res.ok && typeof body === "object" && body !== null) {
    return registrationFromRdap(domain, body as RDAPDomainResponse, res.url || url)
  }
  const said = rdapErrorText(body)
  if (res.status === 404) {
    const missing: Registration = {
      ...empty(domain),
      state: "not-registered",
      via: "registry",
      source: { host, url },
      raw: body ? [{ host, text: pretty(body) }] : [],
    }
    return missing
  }
  if (res.status === 429) {
    throw new NetError("rate-limited", host, `${host} is rate limiting this connection`, {
      status: 429,
    })
  }
  throw new NetError(
    "bad-response",
    host,
    res.ok
      ? `${host} sent something that is not a registration record`
      : `${host} answered HTTP ${res.status}${said ? ` (${said})` : ""}`,
    { status: res.status }
  )
}

const IANA_WHOIS = "whois.iana.org"

// the desktop app can ask the registry's own whois server, with nobody in between
async function askWhoisServer(domain: string, signal: AbortSignal, attempts: Attempt[]) {
  if (!desktopBridge()) return null
  try {
    const { answers } = await runDesktop("whois", { query: domain }, { signal })
    // iana only says who to ask next, and its own record of the ending would read as the domain's
    const own = answers.filter(({ server }) => server !== IANA_WHOIS)
    const [first, ...others] = own.flatMap(
      ({ server, text }) => registrationFromWhois(domain, text, server) ?? []
    )
    if (first) {
      const raw = own.map((answer) => ({ host: answer.server, text: answer.text }))
      // a thin registry leaves the holder to the registrar, which was asked next
      const fuller =
        first.contacts.length === 0 && others.find((other) => other.contacts.length > 0)
      if (!fuller) return { ...first, raw }
      const { holder, contacts, withheld } = fuller
      const unread = first.unread?.filter((field) => field !== "holder" && field !== "contacts")
      return { ...first, holder, contacts, withheld, unread, raw }
    }
    attempts.push({
      host: own[0]?.server ?? IANA_WHOIS,
      reason:
        own.length > 0
          ? "sent an answer without a registration in it"
          : "knows no server for this ending",
    })
  } catch (error) {
    giveUpIfOver(error, signal)
    attempts.push(attempt("WHOIS server", error))
  }
  return null
}

async function askRelays(domain: string, signal: AbortSignal, attempts: Attempt[]) {
  try {
    const data = await getJson<WhoDatResult>(`${WHO_DAT_ENDPOINT}/${domain}`, {
      signal,
      timeoutMs: 12_000,
    })
    if (typeof data.isRegistered === "boolean") return registrationFromWhoDat(domain, data)
    attempts.push({ host: new URL(WHO_DAT_ENDPOINT).host, reason: "sent no verdict" })
  } catch (error) {
    giveUpIfOver(error, signal)
    attempts.push(attempt(new URL(WHO_DAT_ENDPOINT).host, error))
  }
  try {
    const text = await getText(`${DA_GD_ENDPOINT}/${domain}`, { signal, timeoutMs: 12_000 })
    const parsed = registrationFromWhois(domain, text)
    if (parsed) return parsed
    attempts.push({
      host: new URL(DA_GD_ENDPOINT).host,
      reason: "sent an answer without a registration in it",
    })
  } catch (error) {
    giveUpIfOver(error, signal)
    attempts.push(attempt(new URL(DA_GD_ENDPOINT).host, error))
  }
  return null
}

async function load(domain: string, signal: AbortSignal): Promise<Registration> {
  const tld = tldOf(domain)
  const special = specialUse(tld)
  if (special) {
    return { ...empty(domain), state: "reserved", via: "standard", note: `.${tld} is ${special}` }
  }

  const attempts: Attempt[] = []
  const route = await rdapRoute(tld, signal)
  let found: Registration | null = null
  if (route) {
    try {
      found = await askRegistry(route.base, domain, signal)
    } catch (error) {
      giveUpIfOver(error, signal)
      attempts.push(attempt(new URL(route.base).host, error))
    }
  }
  found ??= await askWhoisServer(domain, signal, attempts)
  found ??= await askRelays(domain, signal, attempts)
  if (found?.state === "registered") return { ...found, attempts }

  let dns: Delegation = { state: "unknown", nameservers: [] }
  try {
    dns = await delegation(domain, signal)
  } catch (error) {
    giveUpIfOver(error, signal)
    attempts.push(attempt("Public DNS", error))
  }

  // a name that is live in dns is taken, whatever a registration server says about it
  if (dns.state === "delegated") {
    return {
      ...empty(domain),
      state: "delegated",
      via: "dns",
      nameservers: dns.nameservers,
      attempts: found?.source
        ? [...attempts, { host: found.source.host, reason: "has no record of this name" }]
        : attempts,
      raw: found?.raw ?? [],
    }
  }
  if (dns.state === "no-such-tld") {
    return {
      ...empty(domain),
      state: "not-registered",
      via: "dns",
      attempts,
      note: `There is no .${tld} top-level domain`,
    }
  }
  if (found) {
    return { ...found, attempts, ...(dns.state === "unknown" ? { unconfirmed: true } : {}) }
  }
  return {
    ...empty(domain),
    state: dns.state === "not-delegated" ? "not-delegated" : "unknown",
    via: "dns",
    attempts,
  }
}

// no registration server gave an answer, so this is only what dns shows
export const isUnread = ({ state, attempts }: Registration): boolean =>
  state === "unknown" ||
  ((state === "delegated" || state === "not-delegated") && attempts.length > 0)

// carries an answer past the cache, so trying again really asks again
class Unsettled extends Error {
  constructor(readonly record: Registration) {
    super("no registration source answered")
  }
}

// one record per name, shared by the whois tool, the bulk check and the domain report
export async function lookupRegistration(
  host: string,
  signal?: AbortSignal
): Promise<Registration> {
  const domain = registrableDomain(host)
  try {
    return await cached(
      `registration:${domain}`,
      { ttlMs: 10 * 60_000 },
      async (inner) => {
        const record = await load(domain, inner)
        if (isUnread(record) || record.unconfirmed) throw new Unsettled(record)
        return record
      },
      signal
    )
  } catch (error) {
    if (error instanceof Unsettled) return error.record
    throw error
  }
}

// thin registries (com, net) name the registrar only; the registrar's own server knows the rest
export async function addRegistrarRecord(
  record: Registration,
  signal?: AbortSignal
): Promise<Registration> {
  const url = record.registrarUrl
  if (!url) return record
  const { host } = new URL(url)
  try {
    const data = await cached(
      `registrar:${url}`,
      { ttlMs: 10 * 60_000 },
      (inner) =>
        getJson<RDAPDomainResponse>(url, {
          signal: inner,
          timeoutMs: 8000,
          headers: { Accept: "application/rdap+json" },
        }),
      signal
    )
    const theirs = registrationFromRdap(record.domain, data, url)
    return {
      ...record,
      holder: record.holder ?? theirs.holder,
      contacts: [
        ...record.contacts,
        ...theirs.contacts.filter((contact) => !contact.roles.includes("registrar")),
      ],
      abuse: unique([...record.abuse, ...theirs.abuse]),
      withheld: record.withheld.length > 0 ? record.withheld : theirs.withheld,
      raw: [...record.raw, { host, text: pretty(data) }],
    }
  } catch (error) {
    signal?.throwIfAborted()
    return { ...record, attempts: [...record.attempts, attempt(host, error)] }
  }
}

export interface BulkRow {
  domain: string
  record?: Registration
  error?: unknown
}

// names behind one server go one after another, since a burst gets the whole network blocked
export async function lookupRegistrations(
  domains: readonly string[],
  signal: AbortSignal,
  onRow: (row: BulkRow) => void
): Promise<void> {
  const queues = new Map<string, string[]>()
  for (const domain of domains) {
    const backend = specialUse(tldOf(domain))
      ? "local"
      : backendOf(await rdapRoute(tldOf(domain), signal))
    queues.set(backend, [...(queues.get(backend) ?? []), domain])
  }
  await Promise.all(
    [...queues.values()].map(async (queue) => {
      for (const domain of queue) {
        try {
          onRow({ domain, record: await lookupRegistration(domain, signal) })
        } catch (error) {
          signal.throwIfAborted()
          onRow({ domain, error })
        }
      }
    })
  )
}
