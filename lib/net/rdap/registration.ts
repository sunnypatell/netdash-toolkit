import { desktopBridge, runDesktop } from "@/lib/desktop"
import { cached } from "@/lib/net/cache"
import { resolveDns } from "@/lib/net/doh"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { backendOf, rdapRoute, tldOf } from "@/lib/net/rdap/route"
import { NetError, describeNetError, getJson, getText, requestRaw } from "@/lib/net/request"
import { specialUse } from "@/lib/net/special-use"
import { unicodeHost } from "@/lib/punycode"
import {
  abuseEmails,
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

const hostName = (name: string) => name.trim().toLowerCase().replace(/\.$/, "")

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
  redacted?: boolean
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
}

const PLACEHOLDER = /redacted|not disclosed/i

function whoDatContact(role: string, contact: WhoDatContact | undefined): ParsedContact[] {
  if (!contact) return []
  const keep = (value: string | null) => (value && !PLACEHOLDER.test(value) ? value : undefined)
  const address = Object.values(contact.address ?? {}).filter(Boolean)
  const parsed: ParsedContact = {
    roles: [role],
    name: keep(contact.name),
    organization: keep(contact.organization),
    emails: [keep(contact.email)].filter((value) => value !== undefined),
    phones: [keep(contact.phone)].filter((value) => value !== undefined),
    address: address.length > 0 ? address.join(", ") : undefined,
    withheld: Boolean(contact.redacted) || PLACEHOLDER.test(pretty(contact)),
    depth: 0,
  }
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
    holder: findHolder(contacts),
    contacts,
    abuse: registrar.abuseEmail ? [registrar.abuseEmail] : [],
    created: validDate(data.dates.created),
    updated: validDate(data.dates.updated),
    expires: validDate(data.dates.expires),
    status: unique(data.status.map(normalizeStatus)),
    nameservers: unique(data.nameservers.map((ns) => hostName(ns.name))),
    signed: data.isRegistered ? data.dnssec.signed : null,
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

const FIELD = {
  registrar: /^\s*(?:registrar|sponsoring registrar|registrar name)\s*:[ \t]*(\S.*)$/im,
  created:
    /^\s*(?:(?:record )?created(?: on)?|登録年月日|creation date|registered(?: on)?|registration (?:date|time)|domain registered)\s*:[ \t]*(\S.*)$/im,
  updated:
    /^\s*(?:changed|最終更新|last[ -]?update[d]?|updated date|modified|last modified)\s*:[ \t]*(\S.*)$/im,
  expires:
    /^\s*(?:expires?(?: on)?|有効期限|expire date|expiry date|expiration (?:date|time)|paid-till|registry expiry date|valid until)\s*:[ \t]*(\S.*)$/im,
}

function whoisDate(text: string | undefined): string | undefined {
  // date parsers happily turn "before Aug-1996" into the first of that month
  if (!text || /^(?:before|after|n\/a)\b/i.test(text)) return undefined
  const iso = text
    .trim()
    .replace(/^(\d{4})(\d{2})(\d{2})(?!\d)/, "$1-$2-$3")
    .replace(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/, "$3-$2-$1")
    .replace(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/, (_, y: string, m: string, d: string) =>
      [y, m.padStart(2, "0"), d.padStart(2, "0")].join("-")
    )
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\b.*$/, "$1T$2Z")
  // "Tue Dec 12 2000" would otherwise be midnight in the visitor's own zone
  const at = Date.parse(/^\d{4}-|[+-]\d{4}$|\b(?:GMT|UTC|Z)\b/.test(iso) ? iso : `${iso} UTC`)
  return Number.isNaN(at) ? undefined : new Date(at).toISOString()
}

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

// no two registries lay whois out alike, so this only reads the labels most of them share
export function registrationFromWhois(
  domain: string,
  answer: string,
  server?: string
): Registration | null {
  if (WRONG_DATABASE.test(answer)) return null
  // jprs writes "[Label]   value"
  const text = repairUtf8(answer).replace(/^\[([^\]\n]+)\][ \t]+(?=\S)/gm, "$1: ")
  const pick = (field: RegExp) => field.exec(text)?.[1].trim()
  const host = server ?? new URL(DA_GD_ENDPOINT).host
  const base = {
    ...empty(domain),
    via: server ? ("registry" as const) : ("relay" as const),
    source: { host, url: server ? undefined : `${DA_GD_ENDPOINT}/${domain}` },
    raw: [{ host, text: text.trim() }],
  }
  const inline = [
    ...text.matchAll(
      /^\s*\[?(?:nserver|name ?servers?|nameservers?)\]?\s*:?[ \t]+([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gim
    ),
  ].map((match) => match[1])
  const block = /^\s*name ?servers?:?\s*\n((?:[ \t]+\S.*\n?)+)/im.exec(text)?.[1] ?? ""
  const listed = [...block.matchAll(/^[ \t]+([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gim)].map((m) => m[1])
  const nameservers = unique([...inline, ...listed].map(hostName))
  const registrar =
    pick(FIELD.registrar) ??
    /^\s*registrar:?\s*\n\s*(?:name|organization):[ \t]*(\S.*)$/im.exec(text)?.[1]
  const created = whoisDate(pick(FIELD.created))
  if (nameservers.length === 0 && !registrar && !created) {
    return FREE_TEXT.test(text) ? { ...base, state: "not-registered" } : null
  }
  return {
    ...base,
    state: "registered",
    // nic.at puts its own page about the registrar behind the name
    registrar: registrar ? { name: registrar.replace(/\(\s*https?:.*/, "").trim() } : undefined,
    created,
    updated: whoisDate(pick(FIELD.updated)),
    expires: whoisDate(pick(FIELD.expires)),
    nameservers,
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
    for (const { server, text } of own) {
      const parsed = registrationFromWhois(domain, text, server)
      if (parsed) return { ...parsed, raw: own.map((a) => ({ host: a.server, text: a.text })) }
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
