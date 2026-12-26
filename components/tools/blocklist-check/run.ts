import { desktopBridge } from "@/lib/desktop"
import {
  OWN_RESOLVER,
  PUBLIC_RESOLVERS,
  checkZone,
  looksDynamic,
  tally,
  zonesFor,
  type Verdict,
  type Zone,
} from "@/lib/net/dnsbl"
import { resolveDns } from "@/lib/net/doh"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { nonPublicReason, reverseName } from "@/lib/net/target"
import { compressIPv6 } from "@/lib/network-utils"
import type { RunContext } from "@/components/net/use-run"
import type { Asked } from "./input"
import { findSightings, type Sighting } from "./sightings"

export type Role = "input" | "name" | "web" | "mail"

export interface Check {
  zone: Zone
  // null while the answer is on its way
  verdict: Verdict | null
}

export interface Subject {
  value: string
  kind: "ip" | "domain"
  role: Role
  // where the address came from, such as the mail server's name
  from?: string
  checks: Check[]
}

export interface Report {
  input: string
  kind: "ip" | "domain"
  subjects: Subject[]
  // what could not be looked at, and what was left out
  notes: string[]
  // every list has had its say, though the reports from elsewhere may still be on their way
  settled: boolean
  // the host, when it does not exist in dns
  missing: string | null
  // null when there is none, left out when it could not be looked up
  reverse?: string | null
  dynamic: boolean
  sightings: Sighting[]
}

// a large mail provider alone brings ten, and every address costs a question per list
const MAX_ADDRESSES = 10

interface Found {
  value: string
  role: Role
  from?: string
}

async function lookUp(name: string, type: string, signal: AbortSignal) {
  try {
    const answer = await resolveDns(name, type, { signal })
    if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") return null
    return {
      missing: answer.status === "NXDOMAIN",
      values: answer.records.map((record) => record.data),
    }
  } catch {
    signal.throwIfAborted()
    return null
  }
}

async function addressesOf(name: string, signal: AbortSignal) {
  const [v4, v6] = await Promise.all([lookUp(name, "A", signal), lookUp(name, "AAAA", signal)])
  return {
    failed: v4 === null || v6 === null,
    missing: v4?.missing === true && v6?.missing === true,
    list: [...(v4?.values ?? []), ...(v6?.values ?? []).map((ip) => compressIPv6(ip))],
  }
}

const mailHosts = (records: readonly string[]): string[] =>
  records
    .map((record) => record.trim().split(/\s+/))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, host = ""]) => host.replace(/\.$/, "").toLowerCase())
    .filter(Boolean)

// neither kind may push the other out of the limit
export function shareLimit<T>(web: readonly T[], mail: readonly T[], limit: number): T[] {
  const keep = Math.max(Math.ceil(limit / 2), limit - mail.length)
  const first = web.slice(0, keep)
  return [...first, ...mail.slice(0, limit - first.length)]
}

async function findAddresses(host: string, signal: AbortSignal) {
  const registrable = registrableDomain(host)
  const [web, ownMail] = await Promise.all([addressesOf(host, signal), lookUp(host, "MX", signal)])
  // mail for www.example.com goes to example.com
  const mail =
    ownMail?.values.length === 0 && host !== registrable
      ? await lookUp(registrable, "MX", signal)
      : ownMail
  const hosts = mailHosts(mail?.values ?? [])
  const perHost = await Promise.all(
    hosts.map(async (name) => ({ name, ...(await addressesOf(name, signal)) }))
  )

  const found: Found[] = [
    ...web.list.map((value) => ({ value, role: "web" as const, from: host })),
    ...perHost.flatMap(({ name, list }) =>
      list.map((value) => ({ value, role: "mail" as const, from: name }))
    ),
  ]
  const notes: string[] = []
  if (web.failed) notes.push(`The addresses of ${host} could not all be looked up.`)
  else if (web.list.length === 0 && !web.missing) {
    notes.push(`${host} has no A or AAAA record.`)
  }
  if (mail === null) notes.push(`The mail servers of ${registrable} could not be looked up.`)
  else if (hosts.length === 0 && !web.missing) notes.push(`${registrable} names no mail server.`)
  const named = (servers: typeof perHost) => servers.map((server) => server.name).join(", ")
  const failed = perHost.filter((server) => server.failed)
  if (failed.length > 0) {
    notes.push(`The addresses of mail server ${named(failed)} could not all be looked up.`)
  }
  const without = perHost.filter((server) => !server.failed && server.list.length === 0)
  if (without.length > 0) notes.push(`Mail server ${named(without)} has no address.`)

  const publicOnes = found.filter((item) => nonPublicReason(item.value) === null)
  if (publicOnes.length < found.length) {
    notes.push("Private and reserved addresses were skipped. Blocklists only hold public ones.")
  }
  const unique = [
    ...new Map(publicOnes.map((item) => [`${item.role} ${item.value}`, item])).values(),
  ]
  const kept = shareLimit(
    unique.filter((item) => item.role === "web"),
    unique.filter((item) => item.role === "mail"),
    MAX_ADDRESSES
  )
  if (kept.length < unique.length) {
    const left = unique.filter((item) => !kept.includes(item)).map((item) => item.value)
    notes.push(
      `Checked ${kept.length} of ${unique.length} addresses. Not checked: ${left.slice(0, 20).join(", ")}${left.length > 20 ? " and more" : ""}.`
    )
  }
  return { found: kept, notes, missing: web.missing ? host : null }
}

// no list at all could be asked, which is the network's news and not the lists'
function throwIfUnreachable(subjects: readonly Subject[]) {
  const verdicts = subjects.flatMap((subject) => subject.checks.map((one) => one.verdict))
  const blocked = verdicts.find((one) => one?.state === "unchecked" && one.why === "network")
  if (tally(verdicts).checked === 0 && blocked?.state === "unchecked") throw blocked.error
}

export async function runBlocklistCheck(
  { signal, update }: RunContext<Report>,
  asked: Asked
): Promise<Report> {
  const { kind, value: input } = asked
  const own = desktopBridge() !== null
  const resolvers = own ? [...PUBLIC_RESOLVERS, OWN_RESOLVER] : PUBLIC_RESOLVERS
  const subjects: Subject[] = []
  let report: Report = {
    input,
    kind,
    subjects,
    notes: [],
    settled: false,
    missing: null,
    dynamic: false,
    sightings: [],
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const publish = (more: Partial<Report> = {}) => {
    report = { ...report, ...more }
    // a burst of answers paints once
    timer ??= setTimeout(() => {
      timer = undefined
      update({ ...report, subjects: subjects.map((subject) => ({ ...subject })) })
    }, 80)
  }

  const check = async (item: Found) => {
    const held = item.role === "name" ? "domain" : "ip"
    const checks: Check[] = zonesFor(held, own).map((zone) => ({ zone, verdict: null }))
    const subject: Subject = { ...item, kind: held, checks }
    subjects.push(subject)
    publish()
    await Promise.all(
      checks.map(async ({ zone }, index) => {
        const verdict = await checkZone(zone, item.value, resolvers, signal)
        subject.checks = subject.checks.map((one, at) => (at === index ? { zone, verdict } : one))
        publish()
      })
    )
  }

  if (asked.kind === "ip") {
    // the verdict does not wait for the slower extras
    await Promise.all([
      check({ value: input, role: "input" }).then(() => {
        throwIfUnreachable(subjects)
        publish({ settled: true })
      }),
      lookUp(reverseName(input), "PTR", signal).then((answer) => {
        if (!answer) return
        const reverse = answer.values[0]?.replace(/\.$/, "") ?? null
        publish({ reverse, dynamic: reverse !== null && looksDynamic(reverse) })
      }),
      findSightings(input, signal).then((sightings) => publish({ sightings })),
    ])
  } else {
    const names = [...new Set([input, registrableDomain(input)])]
    await Promise.all([
      ...names.map((value) => check({ value, role: "name" })),
      findAddresses(asked.host, signal).then(async ({ found, ...rest }) => {
        publish(rest)
        await Promise.all(found.map(check))
      }),
    ])
    throwIfUnreachable(subjects)
  }

  clearTimeout(timer)
  return { ...report, settled: true, subjects: subjects.map((subject) => ({ ...subject })) }
}
