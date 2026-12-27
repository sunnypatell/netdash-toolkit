import { runDesktop } from "@/lib/desktop"
import { joinList, stripDot } from "@/lib/net/dns-records"
import type { DnsQuery } from "@/lib/net/dns-query"
import type { DnsRecord } from "@/lib/net/dns-wire"
import { joinTxt } from "@/lib/net/doh"
import { measure } from "@/lib/net/globalping/client"
import { probeLabel } from "@/lib/net/globalping/locations"
import type { DnsHop, DnsQueryType } from "@/lib/net/globalping/types"
import { NetError } from "@/lib/net/request"
import type { DnsReply } from "@/types/desktop"

// the walk from the root servers down to the answer

export interface TraceStep {
  // the zone whose server was asked, "." for the root
  zone: string
  server: string
  ms: number | null
  status: string
  // lame: named for this zone but points elsewhere. failed: an error, so it may still hold the zone
  kind: "referral" | "answer" | "empty" | "lame" | "failed"
  // a referral's child zone and the servers it names
  child: string | null
  servers: string[]
  // the parent vouches for the child's keys
  signed: boolean
  records: DnsRecord[]
}

export interface Trace {
  name: string
  type: string
  steps: TraceStep[]
  from: string
  raw: string
  measurementId?: string
}

export const GLOBALPING_TYPES: readonly DnsQueryType[] = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "PTR",
  "SRV",
  "HTTPS",
  "SVCB",
  "DS",
  "DNSKEY",
]

export const asGlobalpingType = (type: string): DnsQueryType =>
  GLOBALPING_TYPES.find((known) => known === type) ?? "A"

interface RawStep {
  server: string
  status: string
  ms: number | null
  records: DnsRecord[]
  authoritative?: boolean
}

const cleanName = (name: string) => (name === "." ? name : stripDot(name).toLowerCase())

const isWithin = (name: string, zone: string) =>
  zone === "." || name === zone || name.endsWith(`.${zone}`)

export function readTrace(raw: readonly RawStep[], name: string, type: string): TraceStep[] {
  const steps: TraceStep[] = []
  let zone = "."
  raw.forEach((hop, index) => {
    const nameServers = hop.records.filter((record) => record.type === "NS")
    // the first hop is the local resolver handing over the root servers
    if (index === 0 && nameServers.length > 0 && nameServers.every((r) => r.name === ".")) return
    const records = hop.records.filter(
      (record) => record.name === name && (record.type === type || record.type === "CNAME")
    )
    // only a zone below this one, and above the name, is a way forward
    const child =
      nameServers.find(
        (record) =>
          record.name !== zone && isWithin(record.name, zone) && isWithin(name, record.name)
      )?.name ?? null
    const base = {
      zone,
      server: cleanName(hop.server),
      ms: hop.ms,
      status: hop.status,
      signed: hop.records.some((record) => record.type === "DS"),
    }
    // a parent's referral looks like an answer to an ns question, except that it is not authoritative
    if (records.length > 0 && (type !== "NS" || zone === name || hop.authoritative)) {
      steps.push({ ...base, kind: "answer", child: null, servers: [], records })
    } else if (child) {
      steps.push({
        ...base,
        kind: "referral",
        child,
        servers: nameServers.map((record) => cleanName(record.data)).sort(),
        records: [],
      })
      zone = child
    } else {
      const failed = !["NOERROR", "NXDOMAIN"].includes(hop.status)
      const lame = nameServers.some((record) => record.name !== zone)
      const kind = failed ? "failed" : lame ? "lame" : "empty"
      steps.push({ ...base, kind, child: null, servers: [], records: [] })
    }
  })
  return steps
}

// globalping leaves the flags out of its parsed hops, but the raw output has one line per hop
function authoritativeHops(raw: string, count: number): boolean[] | null {
  const flags = [...raw.matchAll(/^;; flags: ([a-z ]*);/gm)].map((line) => line[1].split(" "))
  return flags.length === count ? flags.map((set) => set.includes("aa")) : null
}

const fromHop = (hop: DnsHop): RawStep => ({
  server: hop.resolver,
  status: hop.statusCodeName,
  ms: hop.timings.total,
  records: hop.answers.map((answer) => ({
    name: cleanName(answer.name),
    type: answer.type,
    ttl: answer.ttl,
    data: answer.type === "TXT" ? joinTxt(answer.value) : answer.value,
  })),
})

export async function traceFromProbe(
  { name, address }: DnsQuery,
  type: string,
  signal: AbortSignal
): Promise<Trace> {
  const asked = asGlobalpingType(type)
  const measurement = await measure(
    {
      type: "dns",
      // a reverse lookup is asked for by address
      target: address ?? name,
      limit: 1,
      measurementOptions: { trace: true, query: { type: asked } },
    },
    { signal }
  )
  const entry = measurement.results[0]
  const result = entry?.result
  const hops = result && "hops" in result ? (result.hops ?? []) : []
  if (!entry || hops.length === 0) {
    throw new NetError(
      "bad-response",
      "api.globalping.io",
      "The probe could not walk the delegation. Run the trace again to use another one."
    )
  }
  const authoritative = authoritativeHops(result.rawOutput, hops.length)
  return {
    name,
    type: asked,
    steps: readTrace(
      hops.map((hop, index) => ({ ...fromHop(hop), authoritative: authoritative?.[index] })),
      name,
      asked
    ),
    from: probeLabel(entry.probe),
    raw: result.rawOutput,
    measurementId: measurement.id,
  }
}

export async function traceFromDesktop(
  { name }: DnsQuery,
  type: string,
  signal: AbortSignal
): Promise<Trace> {
  const seen: DnsReply[] = []
  const { steps } = await runDesktop(
    "dnsTrace",
    { name, type },
    { signal, onEvent: (step) => void seen.push(step) }
  ).catch((error: unknown) => {
    // the steps before a dead server show where the walk stops
    if (signal.aborted || seen.length === 0) throw error
    return { steps: seen }
  })
  const raw = steps.map((step) => ({
    server: step.server,
    status: step.status,
    ms: step.ms,
    authoritative: step.authoritative,
    records: [...step.answers, ...step.authority].map((record) => ({
      ...record,
      name: cleanName(record.name),
    })),
  }))
  return {
    name,
    type,
    steps: readTrace(raw, name, type),
    from: "this device",
    raw: steps
      .map((step) =>
        [
          `;; ${step.server}, ${step.status}, ${Math.round(step.ms)} msec`,
          ...[...step.answers, ...step.authority].map(
            (r) => `${r.name}\t${r.ttl}\tIN\t${r.type}\t${r.data}`
          ),
        ].join("\n")
      )
      .join("\n\n"),
  }
}

export function traceSentence({ steps, name, type }: Trace): string {
  const last = steps.at(-1)
  if (!last) return `The walk to ${name} returned nothing.`
  if (last.kind === "answer") {
    const zones = steps.slice(1).map((step) => step.zone)
    return zones.length > 0
      ? `The delegation works: the root leads to ${zones.join(", then ")}.`
      : "The root servers answer this one themselves."
  }
  const at = last.zone === "." ? "the root" : last.zone
  if (last.kind === "referral") {
    const dead =
      last.servers.length === 1
        ? `${last.servers[0]} for ${last.child}, which gave no answer`
        : `${last.servers.length} servers for ${last.child}, and none of them gave an answer`
    return `The walk stops after ${at}: it names ${dead}.`
  }
  if (last.kind === "lame" || last.kind === "failed") {
    const lame = last.kind === "lame"
    const reply = lame ? "only points back up the tree" : `answers ${last.status}`
    // a server can refuse or fail one record type and answer the rest (rfc 8906 3.1.2)
    const meaning = lame
      ? `That server is listed for ${at} but does not answer for it.`
      : last.status === "REFUSED"
        ? `A refusal can mean that the server does not hold ${at}, or only that it will not answer this record type or this asker.`
        : "That server failed on this question, but may answer for other record types."
    return [
      `The walk stops at ${at}: ${last.server} ${reply}, so nothing is known about the ${type} record for ${name}.`,
      last.zone !== "." && meaning,
    ]
      .filter(Boolean)
      .join(" ")
  }
  return `The delegation works down to ${at}, which has no ${type} record for ${name} (${last.status}).`
}

export interface DelegationCheck {
  zone: string
  onlyParent: string[]
  onlyZone: string[]
}

// the parent's list decides who gets asked, so a mismatch sends people to servers the owner forgot
export function checkDelegation(
  steps: readonly TraceStep[],
  zoneServers: { zone: string; servers: readonly string[] }
): DelegationCheck | null {
  const referral = steps.findLast((step) => step.child === zoneServers.zone)
  if (!referral || zoneServers.servers.length === 0) return null
  const own = zoneServers.servers.map(cleanName)
  return {
    zone: zoneServers.zone,
    onlyParent: referral.servers.filter((server) => !own.includes(server)),
    onlyZone: own.filter((server) => !referral.servers.includes(server)),
  }
}

export function delegationSentence(check: DelegationCheck): string {
  const { zone, onlyParent, onlyZone } = check
  if (onlyParent.length + onlyZone.length === 0) {
    return `The parent zone and ${zone} itself list the same name servers.`
  }
  return [
    onlyParent.length > 0 &&
      `The parent also sends people to ${joinList(onlyParent)}, which ${zone} does not list.`,
    onlyZone.length > 0 && `${zone} lists ${joinList(onlyZone)}, which the parent does not know.`,
    "Make the two lists match, usually at the registrar.",
  ]
    .filter(Boolean)
    .join(" ")
}
