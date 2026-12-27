import {
  caaSentence,
  digLine,
  joinList,
  mailRoute,
  nsProvider,
  stripDot,
  ttlText,
  txtMeaning,
  type RecordType,
} from "@/lib/net/dns-records"
import { askServer, type DnsQuery, type DnsServer } from "@/lib/net/dns-query"
import type { DnsAnswerSet, DnsRecord, ExtendedError, ResolverReply } from "@/lib/net/doh"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { isLocalEnding, specialUse } from "@/lib/net/special-use"

export const ALL = "ALL"
export type LookupType = RecordType | typeof ALL

export const COMMON_TYPES: readonly RecordType[] = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "CAA",
  "HTTPS",
  "SOA",
]

// srv records live under names of their own, so the ones people really publish are asked for by name
const SERVICE_NAMES = [
  "_autodiscover._tcp",
  "_imaps._tcp",
  "_submission._tcp",
  "_submissions._tcp",
  "_caldavs._tcp",
  "_carddavs._tcp",
  "_sip._tls",
  "_sipfederationtls._tcp",
  "_xmpp-client._tcp",
  "_xmpp-server._tcp",
  "_matrix-fed._tcp",
  "_minecraft._tcp",
]

export interface TypeResult {
  type: string
  name: string
  reply: ResolverReply | null
  // the request itself failed, which says nothing about the record
  error: unknown
  // set when the answer only came with dnssec checking switched off
  bogus?: ExtendedError[]
}

// "This device's resolver" is a label, so it needs a small letter inside a sentence
const inSentence = ({ id, label }: DnsServer) => (id === "system" ? `t${label.slice(1)}` : label)

const answered = (reply: Pick<ResolverReply, "status">) =>
  reply.status === "NOERROR" || reply.status === "NXDOMAIN"

export const isAnswered = (result: TypeResult | undefined): boolean =>
  Boolean(result?.reply && answered(result.reply))

export type DnssecState =
  "validated" | "unsigned" | "unlinked" | "unconfirmed" | "broken" | "unknown"

export interface Dnssec {
  state: DnssecState
  zone: string
  ds: DnsRecord[]
  keys: DnsRecord[]
  // when the current signatures stop being valid
  expires: Date | null
  reasons: ExtendedError[]
  // an alias that leads out of the signed zone, through or into an unsigned one
  leaves: string | null
  // the check fails in the zone an alias leads to, which is not this zone's doing
  behindAlias: { target: string; reasons: ExtendedError[] } | null
}

export interface ReverseCheck {
  name: string
  // null when the name could not be looked up, which is not a mismatch
  matches: boolean | null
}

export interface Lookup {
  query: DnsQuery
  type: LookupType
  server: DnsServer
  results: TypeResult[]
  // null until the slower checks are in
  zone: string | null
  dnssec: Dnssec | null
  reverse: ReverseCheck[] | null
}

// rfc 8914 codes that mean validation failed, and codes that mean nobody was reached
const VALIDATION_CODES = new Set([1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 25, 27])
const REACH_CODES = new Set([14, 18, 20, 22, 23])
const isValidationError = (error: ExtendedError) => VALIDATION_CODES.has(error.code)
// blocked, censored, filtered: the resolver's policy, not the name's
const isBlock = ({ code }: ExtendedError) => code >= 15 && code <= 17

async function askType(
  server: DnsServer,
  name: string,
  type: string,
  signal: AbortSignal,
  dnssec = false
): Promise<TypeResult> {
  try {
    const reply = await askServer(server, name, type, { signal, dnssec })
    if (reply.status !== "SERVFAIL" || server.direct) return { type, name, reply, error: null }
    // the same question with checking off tells a bad signature from dead name servers
    const unchecked = await askServer(server, name, type, { signal, dnssec, cd: true }).catch(
      () => null
    )
    signal.throwIfAborted()
    return unchecked && answered(unchecked)
      ? { type, name, reply: unchecked, error: null, bogus: reply.ede }
      : { type, name, reply, error: null }
  } catch (error) {
    signal.throwIfAborted()
    return { type, name, reply: null, error }
  }
}

const soaOwner = (reply: Pick<ResolverReply, "records" | "authority">) =>
  [...reply.records, ...reply.authority].find((record) => record.type === "SOA")?.name ?? null

// an alias answers with its target's zone, so the walk goes up until a name speaks for itself
export async function findZone(
  name: string,
  ask: (name: string, type: string) => Promise<DnsAnswerSet>
): Promise<string | null> {
  for (let at = name; at; at = at.split(".").slice(1).join(".")) {
    const reply = await ask(at, "SOA")
    // a zone that does not answer is still not its parent's
    if (!answered(reply)) return null
    if (reply.chain.length > 0) continue
    const owner = soaOwner(reply)
    if (owner) return owner
  }
  return null
}

function signatureEnd(reply: ResolverReply | null): Date | null {
  const signature = reply?.signatures.find((record) => record.data.startsWith("SOA "))
  const match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(signature?.data.split(" ")[4] ?? "")
  if (!match) return null
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second))
}

const failuresOf = (results: readonly TypeResult[]) =>
  results.flatMap((result) => (result.bogus ? [result.bogus] : []))

// servers that were slow for a moment are not a bad signature
export const failsCheck = (failures: readonly ExtendedError[][], signed: boolean) =>
  failures.flat().some(isValidationError) ||
  (signed && failures.some((errors) => !errors.some(({ code }) => REACH_CODES.has(code))))

const distinct = (errors: readonly ExtendedError[]) =>
  errors.filter((error, index) => errors.findIndex(({ code }) => code === error.code) === index)

const replyFrom =
  (server: DnsServer, signal: AbortSignal) =>
  async (name: string, type: string): Promise<ResolverReply> => {
    const { reply, error } = await askType(server, name, type, signal)
    if (!reply) throw error
    return reply
  }

async function checkAlias(
  server: DnsServer,
  zone: string,
  failing: readonly TypeResult[],
  signal: AbortSignal
): Promise<Dnssec["behindAlias"]> {
  const [first] = failing
  const targets = (first?.reply?.chain ?? []).map(({ data }) => stripDot(data).toLowerCase())
  if (targets.length === 0) return null
  const ask = replyFrom(server, signal)
  const [alias, ...hops] = await Promise.all([
    // the alias is a record of this zone, and its own signature can be the bad one
    askType(server, first.name, "CNAME", signal),
    ...targets.map(async (target) => {
      const theirs = await findZone(target, ask).catch(() => null)
      if (!theirs || theirs === zone) return { target, theirs }
      const [soa, ds] = await Promise.all([
        askType(server, theirs, "SOA", signal),
        askType(server, theirs, "DS", signal),
      ])
      return { target, theirs, broken: Boolean(soa.bogus), signed: ds.reply?.records.length }
    }),
  ])
  signal.throwIfAborted()
  // a chain can cross several zones, and the first broken one stops it
  const hop = hops.find(({ broken }) => broken) ?? hops.at(-1)
  if (alias.bogus || !hop || hop.theirs === zone) return null
  const failures = failuresOf(failing)
  return failsCheck(failures, Boolean(hop.signed))
    ? { target: hop.target, reasons: distinct(failures.flat()) }
    : null
}

async function checkDnssec(
  server: DnsServer,
  zone: string,
  results: readonly TypeResult[],
  signal: AbortSignal
): Promise<Dnssec> {
  const [soa, ds, keys] = await Promise.all([
    askType(server, zone, "SOA", signal, true),
    askType(server, zone, "DS", signal),
    askType(server, zone, "DNSKEY", signal),
  ])
  const links = ds.reply?.records ?? []
  const failing = [...results, soa].filter((result) => result.bogus)
  const aliased = failing.filter((result) => result.reply?.chain.length)
  const behindAlias =
    aliased.length === failing.length ? await checkAlias(server, zone, aliased, signal) : null
  const failures = behindAlias ? [] : failuresOf(failing)
  const state = ((): DnssecState => {
    if (failsCheck(failures, links.length > 0)) return "broken"
    if (!ds.reply || !answered(ds.reply)) return "unknown"
    if (links.length > 0) return soa.reply?.authenticated ? "validated" : "unconfirmed"
    if (!keys.reply || !answered(keys.reply)) return "unknown"
    return keys.reply.records.length > 0 ? "unlinked" : "unsigned"
  })()
  // a failed answer, or one fetched with checking off, says nothing about the way there
  const followed = results.find(
    (result) => isAnswered(result) && !result.bogus && result.reply!.chain.length > 0
  )?.reply
  const target = followed?.chain.at(-1)
  return {
    state,
    zone,
    ds: links,
    keys: keys.reply?.records ?? [],
    expires: signatureEnd(soa.reply),
    reasons: distinct(failures.flat()),
    leaves:
      state === "validated" && !behindAlias && followed && !followed.authenticated && target
        ? stripDot(target.data)
        : null,
    behindAlias,
  }
}

async function checkReverse(
  server: DnsServer,
  address: string,
  names: readonly string[],
  signal: AbortSignal
): Promise<ReverseCheck[]> {
  const type = address.includes(":") ? "AAAA" : "A"
  return Promise.all(
    names.slice(0, 5).map(async (name) => {
      const result = await askType(server, name, type, signal)
      const matches = isAnswered(result)
        ? result.reply!.records.some((record) => record.data === address)
        : null
      return { name, matches }
    })
  )
}

export async function runLookup(
  server: DnsServer,
  query: DnsQuery,
  type: LookupType,
  signal: AbortSignal,
  update: (partial: Lookup) => void
): Promise<Lookup> {
  const { name } = query
  const main = await Promise.all(
    (type === ALL ? COMMON_TYPES : [type]).map((each) => askType(server, name, each, signal))
  )
  if (main.every((result) => result.reply === null)) throw main[0].error

  let lookup: Lookup = {
    query,
    type,
    server,
    results: main,
    zone: null,
    dnssec: null,
    reverse: null,
  }
  update(lookup)
  const publish = (part: Partial<Lookup>) => {
    lookup = { ...lookup, ...part }
    update(lookup)
  }

  const exists = main.some((result) => result.reply?.status === "NOERROR")
  await Promise.all([
    (async () => {
      const zone = await findZone(name, replyFrom(server, signal)).catch(() => null)
      signal.throwIfAborted()
      // a registry's own signatures say nothing about a name it does not hold
      const registry = zone !== name && !zone?.includes(".")
      if (!zone || zone === "." || registry) return publish({ zone })
      const dnssec = await checkDnssec(server, zone, main, signal)
      publish({
        zone,
        dnssec,
        results:
          dnssec.state === "broken" || dnssec.behindAlias
            ? lookup.results
            : lookup.results.map((result) => ({ ...result, bogus: undefined })),
      })
    })(),
    (async () => {
      if (type !== ALL || !exists || /^[_*.]/.test(name)) return
      const extra = await Promise.all([
        askType(server, `_dmarc.${name}`, "TXT", signal),
        ...SERVICE_NAMES.map((service) => askType(server, `${service}.${name}`, "SRV", signal)),
      ])
      const found = extra.filter((result) => (result.reply?.records.length ?? 0) > 0)
      publish({ results: [...lookup.results, ...found] })
    })(),
    (async () => {
      const names = main[0].reply?.records.map((record) => stripDot(record.data).toLowerCase())
      if (!query.address || !names?.length) return
      publish({ reverse: await checkReverse(server, query.address, names, signal) })
    })(),
  ])
  signal.throwIfAborted()
  return lookup
}

export const resultOf = (lookup: Lookup, type: string) =>
  lookup.results.find((result) => result.type === type && result.name === lookup.query.name)

const values = (lookup: Lookup, type: string) =>
  resultOf(lookup, type)?.reply?.records.map((record) => record.data) ?? []

// the alias this name is, however it was found
export function aliasChain(lookup: Lookup): DnsRecord[] {
  const chains = lookup.results
    .filter((result) => result.name === lookup.query.name && result.reply)
    .map(({ reply }) =>
      [...reply!.chain, ...reply!.records].filter((record) => record.type === "CNAME")
    )
  return chains.reduce((longest, chain) => (chain.length > longest.length ? chain : longest), [])
}

export interface RecordGroup {
  type: string
  records: DnsRecord[]
}

// mail policy matters most, and a big domain buries it under dozens of ownership proofs
function txtRank({ name, data }: DnsRecord): number {
  const meaning = txtMeaning(name, data)
  if (!meaning) return 1
  return meaning.proof ? 2 : 0
}

// everything found, by type; the alias comes first, since the rest is really its target's
export function recordGroups(lookup: Lookup): RecordGroup[] {
  const chain = aliasChain(lookup)
  const groups = new Map<string, DnsRecord[]>()
  if (chain.length > 0) groups.set("CNAME", chain)
  for (const { type, reply } of lookup.results) {
    if (!reply?.records.length || (type === "CNAME" && chain.length > 0)) continue
    groups.set(type, [...(groups.get(type) ?? []), ...reply.records])
  }
  return [...groups].map(([type, records]) => ({
    type,
    records: type === "TXT" ? [...records].sort((a, b) => txtRank(a) - txtRank(b)) : records,
  }))
}

const unique = (items: readonly (string | null)[]) => [
  ...new Set(items.filter((item): item is string => item !== null)),
]

function addressPhrase(v4: readonly string[], v6: readonly string[]): string {
  const all = [...v4, ...v6]
  if (all.length <= 2) return joinList(all)
  if (v4.length === 0) return `${v6.length} IPv6 addresses`
  const rest = [
    v4.length > 1 && `${v4.length - 1} more IPv4`,
    v6.length > 0 && `${v6.length} IPv6`,
  ].filter((part): part is string => Boolean(part))
  return `${v4[0]}, with ${joinList(rest)} address${all.length - 1 === 1 ? "" : "es"}`
}

function mailPhrase(records: readonly string[]): string {
  if (records.length === 0) return "It has no MX record."
  const { who } = mailRoute(records)
  return who ? `Mail goes to ${who}.` : "It accepts no mail."
}

// dangling is an alias whose target does not exist
export type Outcome = "found" | "empty" | "missing" | "dangling" | "blocked" | "failed"

export function outcomeOf(lookup: Lookup): Outcome {
  const replies = lookup.results.flatMap((result) => (result.reply ? [result.reply] : []))
  if (replies.some((reply) => reply.ede.some(isBlock))) return "blocked"
  if (replies.some((reply) => reply.status === "NXDOMAIN" && reply.chain.length > 0)) {
    return "dangling"
  }
  if (replies.some((reply) => reply.records.length > 0)) return "found"
  if (replies.some((reply) => reply.status === "NXDOMAIN")) return "missing"
  return replies.some((reply) => reply.status === "NOERROR") ? "empty" : "failed"
}

// follows the name in the sentence on the page
export function lookupSentence(lookup: Lookup): string {
  const sentence = plainSentence(lookup)
  const alias = lookup.dnssec?.behindAlias
  if (alias) {
    return `leads to ${alias.target}, which fails its DNSSEC check, so many resolvers refuse to answer. It ${sentence}`
  }
  return lookup.dnssec?.state === "broken"
    ? `fails its DNSSEC check, so many resolvers refuse to answer for it. It ${sentence}`
    : sentence
}

function reversePhrase(names: readonly string[], reverse: readonly ReverseCheck[] | null): string {
  if (!reverse) return ""
  const match = reverse.find((check) => check.matches)
  if (match) {
    return names.length === 1
      ? ", and that name points back to it"
      : `, and ${match.name} points back to it`
  }
  const failed = reverse.filter((check) => check.matches === null).length
  if (names.length === 1) {
    return `, but that name ${failed > 0 ? "could not be checked" : "does not point back to it"}`
  }
  const asked = reverse.length < names.length ? `the first ${reverse.length}` : "them"
  if (failed === reverse.length) return `, but none of ${asked} could be checked`
  return failed > 0
    ? `, but none of ${asked} is known to point back to it, and ${failed} could not be checked`
    : `, but none of ${asked} points back to it`
}

// a server can fail on one record type and answer the rest (rfc 8906 3.1.2)
const speaksForName = (type: LookupType) => type === ALL || type === "A"

function plainSentence(lookup: Lookup): string {
  const { type, reverse, query } = lookup
  const outcome = outcomeOf(lookup)
  if (outcome === "dangling") {
    const target = stripDot(aliasChain(lookup).at(-1)?.data ?? "")
    return `is an alias for ${target}, which does not exist.`
  }
  if (outcome === "blocked") return `is blocked by ${inSentence(lookup.server)}.`
  if (outcome === "missing") return query.address ? "has no reverse name." : "does not exist."
  if (outcome === "failed") {
    if (speaksForName(type)) return "could not be resolved."
    return `could not be checked for ${type === "PTR" ? "a reverse name" : `${type} records`}.`
  }

  if (type === "PTR") {
    const names = values(lookup, "PTR").map(stripDot)
    if (names.length === 0) return "has no reverse name."
    const base = `is ${names.length > 3 ? `${names[0]} and ${names.length - 1} more names` : joinList(names)}`
    return `${base}${reversePhrase(names, reverse)}.`
  }

  if (type !== ALL) {
    const count = values(lookup, type).length
    if (count === 0) return `exists, but has no ${type} record.`
    if (type === "A" || type === "AAAA") {
      const found = values(lookup, type)
      return `points to ${found.length > 3 ? `${found[0]} and ${found.length - 1} more addresses` : joinList(found)}.`
    }
    if (type === "CNAME") return `is an alias for ${joinList(values(lookup, type).map(stripDot))}.`
    const base = `has ${count === 1 ? "one" : count} ${type} record${count === 1 ? "" : "s"}.`
    if (type === "MX") return `${base} ${mailPhrase(values(lookup, "MX"))}`
    if (type === "CAA") {
      return `${base} ${caaSentence(resultOf(lookup, "CAA")!.reply!.records) ?? ""}`.trim()
    }
    return base
  }

  const v4 = values(lookup, "A")
  const v6 = values(lookup, "AAAA")
  const alias = aliasChain(lookup).at(-1)
  const parts: string[] = []
  const where = v4.length + v6.length > 0 ? addressPhrase(v4, v6) : null
  const checked = isAnswered(resultOf(lookup, "A")) && isAnswered(resultOf(lookup, "AAAA"))
  if (alias) {
    parts.push(`is an alias for ${stripDot(alias.data)}${where ? `, at ${where}` : ""}.`)
  } else if (where) parts.push(`points to ${where}.`)
  else
    parts.push(
      checked ? "has no address of its own." : "exists, but its addresses could not be checked."
    )
  const ns = values(lookup, "NS")
  // mail and name servers belong to the zone, so a plain host is not faulted for lacking them
  if (!alias && (ns.length > 0 || values(lookup, "MX").length > 0)) {
    if (isAnswered(resultOf(lookup, "MX"))) parts.push(mailPhrase(values(lookup, "MX")))
    const providers = unique(ns.map(nsProvider))
    if (providers.length > 0) parts.push(`DNS runs on ${joinList(providers)}.`)
  }
  return parts.join(" ")
}

const EDE_TEXT: Record<number, string> = {
  1: "the zone uses a signing algorithm the resolver does not support",
  2: "the parent's DS record uses a digest the resolver does not support",
  3: "this is an old answer, served because the name servers did not respond",
  4: "the resolver made this answer up on purpose",
  5: "the resolver could not tell whether the signatures hold",
  6: "the signatures do not check out",
  7: "the signatures have expired",
  8: "the signatures are not valid yet",
  9: "no key in the zone matches the parent's DS record",
  10: "signatures are missing",
  11: "the key is not marked as a zone key",
  12: "the proof that the record does not exist is missing",
  13: "the resolver remembered an earlier failure",
  15: "the resolver blocks this name",
  16: "the resolver was told to censor this name",
  17: "the resolver filters this name for its users",
  18: "a server refuses to answer this client",
  19: "this is an old answer that the name is missing, served because the name servers did not respond",
  20: "the server asked does not hold this zone",
  22: "none of the domain's name servers responded",
  23: "the resolver could not reach the name servers over the network",
  24: "the name servers sent data that makes no sense",
  25: "the signatures expire before they start",
  27: "the zone's NSEC3 iteration count is too high",
}

export function edeText({ code, text }: ExtendedError): string {
  const meaning = EDE_TEXT[code]
  if (!meaning) return text || `extended error ${code}`
  return text ? `${meaning} (${text.replace(/\.$/, "")})` : meaning
}

function negativeTtl(reply: ResolverReply): number | null {
  const soa = reply.authority.find((record) => record.type === "SOA")
  const minimum = Number(soa?.data.split(/\s+/)[6])
  // rfc 2308 5: the smaller of the two
  return soa && Number.isFinite(minimum) ? Math.min(soa.ttl, minimum) : null
}

function noTldText(tld: string): string {
  if (isLocalEnding(tld) && tld !== "localhost") {
    return `Names under .${tld} belong to one private network, so public DNS does not know them (NXDOMAIN). Only that network's own resolver can answer.`
  }
  const special = specialUse(tld)
  return special
    ? `.${tld} is ${special}, so public DNS has no names under it (NXDOMAIN).`
    : `There is no top-level domain called ${tld} (NXDOMAIN).`
}

// what a missing or failed answer means and what to do about it
export function explainOutcome(lookup: Lookup): string | null {
  const outcome = outcomeOf(lookup)
  if (outcome === "found") {
    const stale = lookup.results.some((result) => result.reply?.ede.some(({ code }) => code === 3))
    return stale
      ? `${lookup.server.label} served an old copy, because the domain's name servers did not respond.`
      : null
  }
  const { name, address } = lookup.query
  const reply =
    lookup.results.find((result) => result.reply?.status !== "NOERROR" && result.reply)?.reply ??
    lookup.results.find((result) => result.reply)?.reply
  if (!reply) return null
  const { label, direct } = lookup.server
  const reasons = reply.ede.map(edeText)
  const reason = reasons.length > 0 ? ` ${label} says: ${joinList(reasons)}.` : ""

  if (outcome === "blocked") {
    const block = lookup.results.flatMap((result) => result.reply?.ede ?? []).find(isBlock)!
    return `${label} says: ${edeText(block)}. That says nothing about the name itself, so ask another resolver as well.`
  }
  if (outcome === "failed") {
    if (reply.status === "REFUSED") {
      return `${label} refused the question (REFUSED).${reason} Try another resolver.`
    }
    if (reply.ede.some(isValidationError)) {
      return `${label} will not pass the answer on, because its DNSSEC check fails (${reply.status}).${reason}`
    }
    // a direct query cannot ask again with checking off, so both causes stay open
    const cause = direct
      ? "the servers are down or misconfigured, or DNSSEC is broken. Ask Cloudflare to tell the two apart, or run a trace to see where it stops."
      : `the servers are down, unreachable or misconfigured${speaksForName(lookup.type) ? "" : ", or cannot handle this record type"}. Run a trace to see where it stops.`
    return `${label} got no usable answer from the domain's name servers (${reply.status}).${reason} The record may well exist: ${cause}`
  }
  if (outcome === "empty") {
    if (address)
      return "The network that owns the address decides its reverse name, and has set none."
    if (lookup.type === ALL) return "The name exists, usually because something sits below it."
    return lookup.type === "CAA"
      ? "Without one, any certificate authority may issue for the name, unless a parent domain says otherwise."
      : null
  }
  if (address) {
    return "The network that owns the address decides its reverse name, and has set none (NXDOMAIN)."
  }
  if (outcome === "dangling") {
    return "Remove the alias or bring its target back (NXDOMAIN): whoever can create the target controls what this name serves, which is how abandoned subdomains get taken over."
  }
  const owner = soaOwner(reply)
  const wait = negativeTtl(reply)
  const remembered = wait
    ? ` Resolvers remember the absence for ${ttlText(wait)}, so a record added now can take that long to show.`
    : ""
  if (owner === ".") return noTldText(name.split(".").at(-1)!)
  // a registry's zone answers for names nobody has delegated
  if (owner && !owner.includes(".")) {
    return `The .${owner} registry has no entry for ${registrableDomain(name)} (NXDOMAIN): it is not registered, or the registration has lapsed or is on hold.${remembered}`
  }
  return owner
    ? `The zone ${owner} answers, but holds nothing by this name (NXDOMAIN).${remembered}`
    : `${label} says there is no such name (NXDOMAIN) but does not name the zone that says so. Resolvers that filter answer like this for names they block, so ask another one as well.`
}

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" })

const DNSSEC_LABEL: Record<DnssecState, string> = {
  validated: "Signed and valid",
  unsigned: "Not signed",
  unlinked: "Signed, but not linked",
  unconfirmed: "Signed, not confirmed",
  broken: "Broken",
  unknown: "Could not check",
}

export const dnssecLabel = ({ state, behindAlias }: Dnssec): string =>
  behindAlias ? "Broken behind the alias" : DNSSEC_LABEL[state]

const reasonText = (reasons: readonly ExtendedError[]) =>
  reasons.length > 0 ? `: ${joinList(reasons.map(edeText))}` : ""

const REFUSED_BY =
  "Resolvers that validate, such as 1.1.1.1 and 8.8.8.8, refuse to answer, so the name is down for many people. The records shown here were fetched with checking off."

type Answers = Pick<Lookup, "server" | "results">

export function dnssecSentence(dnssec: Dnssec, answers: Answers): string {
  const { zone, behindAlias } = dnssec
  const own = zoneSentence(dnssec, answers)
  if (!behindAlias) return own
  const { target, reasons } = behindAlias
  // a delegated subdomain gets its ds record from the domain above, which may be this one
  const fix =
    registrableDomain(target) === registrableDomain(zone)
      ? "The fault is in the zone that name belongs to, or in the DS record for it in the zone above."
      : `Only the owner of that zone can fix it, not the owner of ${zone}.`
  return `The alias leads to ${target}, and the check fails there${reasonText(reasons)}. ${REFUSED_BY} ${fix} ${own}`
}

function zoneSentence(dnssec: Dnssec, { server, results }: Answers): string {
  const { zone, expires, reasons, leaves } = dnssec
  const by = inSentence(server)
  const until = expires ? ` The current signatures run until ${day.format(expires)}.` : ""
  switch (dnssec.state) {
    case "validated": {
      if (leaves) {
        return `${zone} is signed and ${by} validated it, but the alias leads to ${leaves}, and not every zone on the way there is signed, so the final address is not protected.${until}`
      }
      const given = results.filter(isAnswered)
      const open = given.filter(({ reply }) => !reply!.authenticated)
      if (open.length > 0) {
        const which =
          open.length <= 3
            ? ` Not covered: ${joinList(open.map(({ name, type }) => `${type} of ${name}`))}.`
            : ""
        return `${zone} is signed and ${by} validated it, but did not vouch for every answer shown here.${which}${until}`
      }
      const proof = given.length > 0 ? ", so the answer was not altered on the way" : ""
      return `${server.label} checked the signatures from the root down to ${zone}${proof}.${until}`
    }
    case "unsigned":
      return `${zone} is not signed. That is common and nothing is wrong, but a forged answer could not be detected.`
    case "unlinked":
      return `${zone} publishes keys, but its parent has no DS record for it, so nobody checks them. Add the DS record at the registrar to finish the setup.`
    case "unconfirmed":
      return `${zone} is signed, but ${by} did not say that it checked the signatures.`
    case "broken":
      return `${zone} is signed and the check fails${reasonText(reasons)}. ${REFUSED_BY}`
    case "unknown":
      return `${server.label} could not fetch the DNSSEC records for ${zone}.`
  }
}

// dig's layout, so it can go into a ticket as it is
export function digOutput(lookup: Lookup): string {
  return lookup.results
    .flatMap(({ reply, type, name, bogus }) => {
      if (!reply) return [`; ${name} ${type}: no answer from ${inSentence(lookup.server)}`]
      const answers = [...reply.chain, ...reply.records]
      const flags = ["qr", "rd", "ra", reply.authenticated && "ad", bogus && "cd"].filter(Boolean)
      const section = (title: string, records: readonly DnsRecord[]) =>
        records.length > 0 ? [`;; ${title} SECTION:`, ...records.map(digLine)] : []
      return [
        [
          `; ${name} ${type}`,
          `;; status: ${reply.status}, flags: ${flags.join(" ")}`,
          ...reply.ede.map(
            (error) => `; EDE: ${error.code}${error.text ? ` (${error.text})` : ""}`
          ),
          ...section("ANSWER", answers),
          ...(answers.length === 0
            ? section(
                "AUTHORITY",
                reply.authority.filter((record) => record.type === "SOA")
              )
            : []),
          `;; SERVER: ${reply.resolver}, ${Math.round(reply.ms)} msec`,
        ].join("\n"),
      ]
    })
    .join("\n\n")
}
