import { runDesktop } from "@/lib/desktop"
import { VARIES_BY_PLACE } from "@/lib/net/dns-compare"
import { findZone } from "@/lib/net/dns-lookup"
import type { DnsQuery } from "@/lib/net/dns-query"
import { canonicalValues, joinList, stripDot, ttlText } from "@/lib/net/dns-records"
import type { DnsRecord } from "@/lib/net/dns-wire"
import { RESOLVERS, askResolver, joinTxt, resolveDns, type ResolverId } from "@/lib/net/doh"
import { measure } from "@/lib/net/globalping/client"
import {
  missingPlaces,
  placeName,
  probeLabel,
  probeNetwork,
  toLocations,
} from "@/lib/net/globalping/locations"
import { probeRows } from "@/lib/net/globalping/results"
import type { DnsQueryType, GpLocation, Measurement, ProbeInfo } from "@/lib/net/globalping/types"
import { describeNetError } from "@/lib/net/request"
import { nonPublicReason } from "@/lib/net/target"
import { compressIPv6, isValidIPv6 } from "@/lib/network-utils"

export interface Answer {
  // canonical and sorted; empty means there is no such record
  values: string[]
  // where the name itself points when it is an alias
  alias: string | null
  exists: boolean
  ttl: number | null
}

export interface Vote {
  id: string
  kind: "place" | "resolver"
  label: string
  network: string
  // the resolver that answered, "private" when the network keeps its address to itself
  resolver: string
  country?: string
  latitude?: number
  longitude?: number
  answer: Answer | null
  failure?: string
  pending?: boolean
}

export interface Authority {
  server: string
  answer: Answer | null
  failure?: string
  serial?: string
  primary?: string
}

// what the domain's own server says when it is asked from a place that disagrees
export interface PlaceCheck {
  // the answer that place got from its resolver
  key: string
  place: string
  answer: Answer | null
}

export interface Propagation {
  query: DnsQuery
  type: DnsQueryType
  zone: string | null
  // how long the zone lets resolvers remember that a record is missing
  absenceTtl: number | null
  authorities: Authority[]
  checks: PlaceCheck[]
  votes: Vote[]
  missing: string[]
  // false until every question has been asked, so a stopped run is not read as a finished one
  complete: boolean
  measurementId?: string
  // the probes could not run; the public resolvers still can
  probeError: unknown
}

export type GroupState = "current" | "old" | "regional" | "filtered" | "unclear"

export interface Group {
  key: string
  letter: string
  values: string[]
  alias: string | null
  state: GroupState
  votes: Vote[]
  // seconds until the last of these copies runs out
  longestTtl: number | null
}

export type VerdictKind =
  "agree" | "absent" | "spreading" | "waiting" | "regional" | "out-of-sync" | "mixed" | "unanswered"

export interface Verdict {
  kind: VerdictKind
  groups: Group[]
  failed: Vote[]
  sentence: string
  notes: string[]
}

export function readAnswer(
  type: string,
  name: string,
  status: string,
  records: readonly DnsRecord[]
): Answer {
  const wanted = records.filter((record) => record.type === type)
  const alias =
    type === "CNAME"
      ? undefined
      : records.find((record) => record.type === "CNAME" && record.name === name)
  const relevant = wanted.length > 0 ? wanted : alias ? [alias] : []
  return {
    values: canonicalValues(type, wanted),
    alias: alias ? stripDot(alias.data).toLowerCase() : null,
    exists: status !== "NXDOMAIN",
    ttl: relevant.length > 0 ? Math.min(...relevant.map((record) => record.ttl)) : null,
  }
}

// an alias owned by the domain is what propagates; the addresses behind it are the target's business
const comparesAlias = (authorities: readonly Authority[]) => {
  const answers = authorities.flatMap((entry) => (entry.answer ? [entry.answer] : []))
  return answers.length > 0 && answers.every((a) => a.alias !== null && a.values.length === 0)
}

const keyOf = (answer: Answer, byAlias: boolean) =>
  byAlias && answer.alias ? `alias ${answer.alias}` : answer.values.join("\n")

// the spelling resolvers use, whatever way it was typed
const plainValue = (text: string) =>
  text.includes(":") && isValidIPv6(text) ? compressIPv6(text) : stripDot(text).toLowerCase()

export function matchesExpected(type: string, group: Group, expected: string): boolean {
  const text = expected.trim()
  if (!text) return false
  const have = [...group.values, ...(group.alias ? [group.alias] : [])]
  // with or without the quotes a zone file puts around it
  if (type === "TXT") return have.includes(text) || have.includes(joinTxt(text))
  const parts = new Set(have.flatMap((value) => [value, ...value.split(/\s+/)]))
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .every((part) => parts.has(part) || parts.has(plainValue(part)))
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

function whoAnswered(votes: readonly Vote[]): string {
  const places = votes.filter((vote) => vote.kind === "place").length
  const resolvers = votes.length - places
  return joinList(
    [
      places > 0 && plural(places, "place"),
      resolvers > 0 && plural(resolvers, "public resolver"),
    ].filter((part): part is string => Boolean(part))
  )
}

export function describeValues(group: Pick<Group, "values" | "alias" | "key">): string {
  if (group.key.startsWith("alias ")) return `an alias for ${group.alias}`
  const { values } = group
  if (values.length === 0) return "no such record"
  const text = values.slice(0, 2).join(" and ")
  if (values.length <= 2 && text.length <= 90) return text
  return values.length === 1 ? `"${text.slice(0, 80)}..."` : `a set of ${values.length} records`
}

const have = (count: number) => (count === 1 ? "has" : "have")

// a change under way leaves two answers around, three at the very most
const POOL_SIZE = 4
// a copy this short cannot show whether it is old or one of several handed out in turn
const SHORT_TTL = 120
// the domain's servers say the same thing from this many countries when the answer has no geography
const STEADY_COUNTRIES = 3

const leadsNowhere = (answer: Answer) =>
  answer.values.length > 0 && answer.values.every((value) => nonPublicReason(value) !== null)
const isRouted = (answer: Answer) => answer.values.some((value) => nonPublicReason(value) === null)

export function judge(run: Propagation, busy = false): Verdict {
  const { votes, authorities, checks, query, type } = run
  const byAlias = comparesAlias(authorities)
  const addresses = !byAlias && (type === "A" || type === "AAAA")
  const everyVote = votes.filter((vote) => vote.answer !== null)
  const ownAnswers = authorities.flatMap((entry) => entry.answer ?? [])
  const reference = ownAnswers.length > 0 ? ownAnswers : everyVote.map((vote) => vote.answer!)
  // these public resolvers do not filter, so an address they pass on was really published
  const published = new Set(
    everyVote.flatMap((vote) => (vote.kind === "resolver" ? keyOf(vote.answer!, byAlias) : []))
  )
  // an ad blocker or a censor swaps the address for one that leads nowhere
  const isFiltered = (answer: Answer) =>
    addresses &&
    leadsNowhere(answer) &&
    reference.some(isRouted) &&
    !ownAnswers.some(leadsNowhere) &&
    !published.has(keyOf(answer, byAlias))
  const answered = everyVote.filter((vote) => !isFiltered(vote.answer!))
  const failed = votes.filter((vote) => vote.answer === null && !vote.pending)
  const truth = new Set(ownAnswers.map((answer) => keyOf(answer, byAlias)))

  const byKey = new Map<string, Vote[]>()
  for (const vote of everyVote) {
    const key = keyOf(vote.answer!, byAlias)
    byKey.set(key, [...(byKey.get(key) ?? []), vote])
  }
  const strangers = [...byKey].filter(
    ([key, [vote]]) => !truth.has(key) && !isFiltered(vote.answer!)
  )
  const pool = strangers.length >= POOL_SIZE
  const varies = checks.some((entry) => entry.answer && !truth.has(keyOf(entry.answer, byAlias)))
  const agreeing = answered.filter(
    (vote) => vote.country && truth.has(keyOf(vote.answer!, byAlias))
  )
  const steady = !varies && new Set(agreeing.map((vote) => vote.country)).size >= STEADY_COUNTRIES

  const stateOf = (key: string, members: readonly Vote[]): GroupState => {
    if (isFiltered(members[0].answer!)) return "filtered"
    if (truth.has(key)) return "current"
    if (truth.size === 0 || busy) return "unclear"
    const check = checks.find((entry) => entry.key === key)
    if (check?.answer) {
      const there = keyOf(check.answer, byAlias)
      if (there === key || !truth.has(there) || pool) return "regional"
      // where a public resolver asks from is unknown, so its odd answer may still be a regional one
      return steady || members.some((vote) => vote.kind === "place") ? "old" : "unclear"
    }
    return pool ? "regional" : "unclear"
  }

  const order: GroupState[] = ["current", "regional", "unclear", "old", "filtered"]
  const groups = [...byKey.entries()]
    .map(([key, members]): Omit<Group, "letter"> => {
      const ttls = members.flatMap((vote) => (vote.answer!.ttl === null ? [] : [vote.answer!.ttl]))
      const longestTtl = ttls.length > 0 ? Math.max(...ttls) : null
      const state = stateOf(key, members)
      const brief = state === "old" && addresses && longestTtl !== null && longestTtl <= SHORT_TTL
      return {
        key,
        values: members[0].answer!.values,
        alias: members[0].answer!.alias,
        state: brief ? "unclear" : state,
        votes: members,
        longestTtl,
      }
    })
    .sort(
      (a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.votes.length - a.votes.length
    )
    .map((group, index) => ({ ...group, letter: String.fromCharCode(65 + Math.min(index, 25)) }))

  const notes: string[] = []
  const counted = groups.filter((group) => group.state !== "filtered")
  const old = counted.filter((group) => group.state === "old")
  const base = { groups, failed, notes }
  const stopped = !run.complete && !busy
  if (stopped) notes.push("Stopped before everyone was asked, so this is only part of the picture.")
  if (answered.length === 0) {
    const sentence =
      everyVote.length > 0
        ? "Every answer that came back is an address that leads nowhere, unlike the one the domain gives out."
        : "Nobody could give an answer."
    return { ...base, kind: "unanswered", sentence }
  }

  const everyone = whoAnswered(answered)
  const one = answered.length === 1
  const agreed = one
    ? `The one ${answered[0].kind === "place" ? "place" : "public resolver"} that answered says`
    : failed.length > 0
      ? `The ${everyone} that answered agree`
      : `All ${everyone} agree`
  if (failed.length > 0) notes.push(`${whoAnswered(failed)} gave no answer.`)
  if (everyVote.length > answered.length) {
    const blocked = everyVote.filter((vote) => isFiltered(vote.answer!))
    notes.push(
      `${whoAnswered(blocked)} ${blocked.length === 1 ? "gets" : "get"} an address that leads nowhere, as a network that blocks the name hands out. That says nothing about the change, so it is left out of the count.`
    )
  }
  if (truth.size === 0 && !busy && !stopped) {
    notes.push(
      "The domain's own name servers could not be asked, so this shows whether resolvers agree, not whether they have the newest answer."
    )
  }
  if (byAlias) {
    notes.push(
      "The alias is what the domain controls, so that is what is compared. Addresses behind it are chosen by the target and may differ by place."
    )
  }

  const serials = new Set(authorities.flatMap((entry) => entry.serial ?? []))
  const primaries = new Set(authorities.flatMap((entry) => entry.primary ?? []))
  if (truth.size > 1 && serials.size > 1 && primaries.size === 1) {
    return {
      ...base,
      kind: "out-of-sync",
      sentence: `The domain's own name servers disagree: ${authorities
        .filter((entry) => entry.answer && entry.serial)
        .map((entry) => `${entry.server} has version ${entry.serial}`)
        .join(", ")}. Until they match, visitors get either answer.`,
    }
  }
  // both were asked from one place, and two providers each keep an soa record of their own
  if (truth.size > 1 && !byAlias && !VARIES_BY_PLACE.has(type) && type !== "SOA") {
    return {
      ...base,
      kind: "out-of-sync",
      sentence: `The domain's own name servers disagree: ${authorities
        .flatMap(({ server, answer }) =>
          answer ? `${server} has ${describeValues({ ...answer, key: keyOf(answer, false) })}` : []
        )
        .join(", ")}. Until they match, visitors get either answer.`,
    }
  }

  if (counted.length === 1) {
    const [only] = counted
    if (only.state === "old") {
      return {
        ...base,
        kind: "waiting",
        sentence: `No place has the new answer yet: ${everyone} still ${have(answered.length)} ${describeValues(only)}.${clearing([only], run.absenceTtl)}`,
      }
    }
    const differs = only.state === "unclear" && truth.size > 0 && !busy
    if (only.values.length === 0 && !only.alias && !differs) {
      const gone = only.votes.every((vote) => !vote.answer!.exists)
      return {
        ...base,
        kind: "absent",
        sentence: gone
          ? `${agreed} that ${query.address ?? query.name} does not exist.`
          : `${agreed} that there is no ${type} record for ${query.address ?? query.name}.`,
      }
    }
    return {
      ...base,
      kind: differs ? "mixed" : "agree",
      sentence: differs
        ? `${agreed}: ${describeValues(only)}. The domain's own name servers answer something else.`
        : `${agreed}: ${describeValues(only)}.`,
    }
  }

  if (old.length > 0) {
    const holding = old.flatMap((group) => group.votes)
    const sentence =
      holding.length === answered.length
        ? `No place has the new answer yet. ${everyone} still ${have(answered.length)} an old one.${clearing(old, run.absenceTtl)}`
        : `${holding.length} of ${answered.length} still ${have(holding.length)} the old answer.${clearing(old, run.absenceTtl)}`
    return {
      ...base,
      kind: holding.length === answered.length ? "waiting" : "spreading",
      sentence,
    }
  }
  if (counted.every((group) => group.state === "current" || group.state === "regional")) {
    notes.push(
      pool
        ? "So many different answers mean a pool that is handed out in turn or by place, as large sites and CDNs do."
        : "The domain's own name servers give different answers in different places, as a CDN or geo DNS does."
    )
    return {
      ...base,
      kind: "regional",
      sentence: `Answers differ by place, and that is by design: ${counted.length} answers, none of them out of date.`,
    }
  }
  const unsure = counted.filter((group) => group.state === "unclear")
  const left = Math.max(...unsure.map((group) => group.longestTtl ?? Infinity))
  if (addresses && truth.size > 0 && !busy && left <= SHORT_TTL) {
    notes.push(
      "A change made minutes ago looks like this, and so do servers that hand out addresses in turn. Run it again in a moment to tell them apart."
    )
    const count = unsure.reduce((sum, group) => sum + group.votes.length, 0)
    return {
      ...base,
      kind: "mixed",
      sentence: `${count} of ${answered.length} ${have(count)} a different answer, and no copy of it lasts longer than ${ttlText(left)}.`,
    }
  }
  const most = counted[0].votes.length
  const rest = answered.length - most
  return {
    ...base,
    kind: "mixed",
    sentence: `${most} of ${answered.length} ${most === 1 ? "says" : "say"} ${describeValues(counted[0])}, and ${rest} ${rest === 1 ? "says" : "say"} something else.`,
  }
}

function clearing(groups: readonly Group[], absenceTtl: number | null): string {
  const longest = Math.max(...groups.map((group) => group.longestTtl ?? 0))
  const copies =
    longest > 0
      ? ` The longest copy has ${ttlText(longest)} left on its TTL, so expect it to clear within that time.`
      : ""
  return absenceTtl && groups.some((group) => group.longestTtl === null)
    ? `${copies} Resolvers may remember that a record is missing for up to ${ttlText(absenceTtl)}.`
    : copies
}

const recordsOf = (
  answers: readonly { name: string; type: string; ttl: number; value: string }[]
) =>
  answers.map((answer): DnsRecord => ({
    name: stripDot(answer.name).toLowerCase(),
    type: answer.type,
    ttl: answer.ttl,
    data: answer.type === "TXT" ? joinTxt(answer.value) : answer.value,
  }))

type DnsResult = Extract<Measurement, { type: "dns" }>["results"][number]["result"]

function readResult(
  result: DnsResult,
  type: string,
  name: string
): Pick<Vote, "answer" | "failure" | "pending"> {
  if (result.status === "in-progress") return { answer: null, pending: true }
  if (result.status === "finished" && "answers" in result) {
    const status = result.statusCodeName
    if (status !== "NOERROR" && status !== "NXDOMAIN") {
      return { answer: null, failure: `The resolver answered ${status}` }
    }
    return { answer: readAnswer(type, name, status, recordsOf(result.answers)) }
  }
  if (result.status === "offline") return { answer: null, failure: "The probe went offline" }
  return { answer: null, failure: "The resolver did not answer" }
}

export function votesOf(
  measurement: Extract<Measurement, { type: "dns" }>,
  type: string,
  name: string
): Vote[] {
  return probeRows(measurement).map(({ key, probe, result }) => ({
    id: key,
    kind: "place",
    label: probeLabel(probe),
    network: probeNetwork(probe),
    resolver: ("resolver" in result && result.resolver) || probe.resolvers[0] || "private",
    country: probe.country,
    latitude: probe.latitude,
    longitude: probe.longitude,
    ...readResult(result, type, name),
  }))
}

async function askThroughProbes(
  server: string,
  query: DnsQuery,
  type: DnsQueryType,
  locations: GpLocation[],
  signal: AbortSignal
): Promise<Pick<Authority, "answer" | "failure">[]> {
  try {
    const measurement = await measure(
      {
        type: "dns",
        target: query.address ?? query.name,
        locations,
        timeout: 10,
        measurementOptions: { query: { type }, resolver: server },
      },
      { signal }
    )
    return measurement.results.map(({ result }) => readResult(result, type, query.name))
  } catch (error) {
    signal.throwIfAborted()
    return [{ answer: null, failure: describeNetError(error).title }]
  }
}

async function askAuthority(
  server: string,
  query: DnsQuery,
  type: DnsQueryType,
  location: GpLocation,
  signal: AbortSignal
): Promise<Authority> {
  const [first] = await askThroughProbes(server, query, type, [location], signal)
  return { server, ...(first ?? { answer: null, failure: "No probe was free" }) }
}

async function askAuthorityFromHere(
  server: string,
  query: DnsQuery,
  type: string,
  signal: AbortSignal
): Promise<Authority> {
  try {
    const reply = await runDesktop("dns", { name: query.name, type, server }, { signal })
    if (reply.status !== "NOERROR" && reply.status !== "NXDOMAIN") {
      return { server, answer: null, failure: `Answered ${reply.status}` }
    }
    const records = recordsOf(reply.answers.map((record) => ({ ...record, value: record.data })))
    return { server, answer: readAnswer(type, query.name, reply.status, records) }
  } catch (error) {
    signal.throwIfAborted()
    return { server, answer: null, failure: describeNetError(error).detail }
  }
}

const soaFields = (answer: Answer | null) => answer?.values[0]?.split(" ") ?? []

async function withSerial(
  entry: Authority,
  zone: string,
  location: GpLocation,
  signal: AbortSignal
) {
  const soa = await askAuthority(entry.server, { name: zone }, "SOA", location, signal)
  const [primary, , serial] = soaFields(soa.answer)
  return { ...entry, primary, serial }
}

const near = (probe: Pick<ProbeInfo, "country" | "asn">): GpLocation => ({
  country: probe.country,
  asn: probe.asn,
  limit: 1,
})

export const AUTHORITY_TESTS = 2
// two of the public resolvers run in one part of the world; the others answer from nearby
const RESOLVER_COUNTRY: Partial<Record<ResolverId, string>> = { iij: "JP", dns4eu: "DE" }

export async function runPropagation(
  query: DnsQuery,
  type: DnsQueryType,
  codes: readonly string[],
  { signal, update }: { signal: AbortSignal; update: (partial: Propagation) => void },
  desktop: boolean
): Promise<Propagation> {
  let run: Propagation = {
    query,
    type,
    zone: null,
    absenceTtl: null,
    authorities: [],
    checks: [],
    votes: [],
    missing: [],
    complete: false,
    probeError: null,
  }
  const publish = (part: Partial<Propagation>) => {
    run = { ...run, ...part }
    update(run)
  }
  // one place for both servers, so geo dns cannot make them look out of step
  const homeCountry = codes.includes("US") ? "US" : codes[0]
  const home: GpLocation = { country: homeCountry, limit: 1 }
  let places: Vote[] = []
  let resolvers: Vote[] = []
  const probes = new Map<string, ProbeInfo>()

  const askPlaces = async () => {
    const read = (measurement: Extract<Measurement, { type: "dns" }>) => {
      for (const row of probeRows(measurement)) probes.set(row.key, row.probe)
      places = votesOf(measurement, type, query.name)
      publish({ votes: [...places, ...resolvers], measurementId: measurement.id })
    }
    try {
      const measurement = await measure(
        {
          type: "dns",
          target: query.address ?? query.name,
          // home networks use their provider's resolver, which is what visitors get
          locations: toLocations(codes, { eyeball: true }),
          inProgressUpdates: true,
          measurementOptions: { query: { type } },
        },
        { signal, onUpdate: (partial) => partial.type === "dns" && read(partial) }
      )
      read(measurement)
      publish({ missing: missingPlaces(codes, measurement.results) })
    } catch (error) {
      signal.throwIfAborted()
      publish({ probeError: error })
    }
  }

  const askPublicResolvers = async () => {
    resolvers = await Promise.all(
      RESOLVERS.map(async ({ id, label, url, address }): Promise<Vote> => {
        const vote = {
          id,
          kind: "resolver" as const,
          label,
          network: "Public resolver, asked from your connection",
          resolver: address ?? new URL(url).host,
        }
        try {
          const reply = await askResolver(id, query.name, type, { signal, fresh: true })
          return reply.status === "NOERROR" || reply.status === "NXDOMAIN"
            ? {
                ...vote,
                answer: readAnswer(type, query.name, reply.status, [
                  ...reply.chain,
                  ...reply.records,
                ]),
              }
            : { ...vote, answer: null, failure: `Answered ${reply.status}` }
        } catch (error) {
          signal.throwIfAborted()
          return { ...vote, answer: null, failure: describeNetError(error).title }
        }
      })
    )
    publish({ votes: [...places, ...resolvers] })
  }

  const askOwnServers = async () => {
    // a ds record belongs to the zone above the one it signs
    const inside = type === "DS" ? query.name.split(".").slice(1).join(".") : query.name
    // checking off, since a broken signature does not hide who runs the zone
    const zone = await findZone(inside, (name, each) =>
      resolveDns(name, each, { signal, cd: true })
    ).catch(() => null)
    signal.throwIfAborted()
    if (!zone || zone === ".") return
    const [servers, soa] = await Promise.all(
      ["NS", "SOA"].map((each) =>
        resolveDns(zone, each, { signal, cd: true }).then(
          (reply) => reply.records.map((record) => stripDot(record.data).toLowerCase()).sort(),
          () => []
        )
      )
    )
    signal.throwIfAborted()
    // rfc 2308: the last number of the soa
    publish({ zone, absenceTtl: Number(soa[0]?.split(/\s+/)[6]) || null })
    if (desktop) {
      const authorities = await Promise.all(
        servers.slice(0, 8).map((server) => askAuthorityFromHere(server, query, type, signal))
      )
      return publish({ authorities })
    }
    const authorities = await Promise.all(
      servers
        .slice(0, AUTHORITY_TESTS)
        .map((server) => askAuthority(server, query, type, home, signal))
    )
    publish({ authorities })
  }

  await Promise.all([askPlaces(), askPublicResolvers(), askOwnServers()])
  if (run.votes.every((vote) => vote.answer === null) && run.probeError) throw run.probeError

  // a second look only where something disagrees, so an agreeing run stays cheap
  const byAlias = comparesAlias(run.authorities)
  const answering = run.authorities.filter((entry) => entry.answer)
  const truth = new Set(answering.map((entry) => keyOf(entry.answer!, byAlias)))
  const { zone } = run
  if (truth.size > 1 && zone && run.probeError === null) {
    const authorities = await Promise.all(
      answering.slice(0, 2).map((entry) => withSerial(entry, zone, home, signal))
    )
    publish({
      authorities: run.authorities.map(
        (entry) => authorities.find((other) => other.server === entry.server) ?? entry
      ),
    })
  }
  const first = judge(run)
  if (truth.size > 0 && run.probeError === null && first.kind !== "out-of-sync") {
    const open = first.groups.filter((group) => group.state === "unclear")
    if (open.length > 0) {
      const checks = await Promise.all(
        open.map(async ({ key, votes: [vote] }): Promise<PlaceCheck> => {
          const probe = probes.get(vote.id)
          const country = vote.country ?? RESOLVER_COUNTRY[vote.id as ResolverId] ?? homeCountry
          // asked twice, since a server that hands answers out in turn can match by chance
          const replies = await askThroughProbes(
            answering[0].server,
            query,
            type,
            probe ? [near(probe), { country, limit: 1 }] : [{ country, limit: 2 }],
            signal
          )
          const answers = replies.flatMap((reply) => reply.answer ?? [])
          const other = answers.find((answer) => !truth.has(keyOf(answer, byAlias)))
          return { key, place: placeName(country), answer: other ?? answers[0] ?? null }
        })
      )
      publish({ checks })
    }
  }
  if (zone && judge(run).groups.some(({ state, longestTtl }) => state === "old" && !longestTtl)) {
    const [{ server }] = answering
    const { answer } = desktop
      ? await askAuthorityFromHere(server, { name: zone }, "SOA", signal)
      : await askAuthority(server, { name: zone }, "SOA", home, signal)
    const minimum = Number(soaFields(answer)[6])
    // rfc 2308 5: the smaller of the two, from the zone itself because a resolver's copy counts down
    if (answer?.ttl && minimum) publish({ absenceTtl: Math.min(answer.ttl, minimum) })
  }
  return { ...run, complete: true }
}
