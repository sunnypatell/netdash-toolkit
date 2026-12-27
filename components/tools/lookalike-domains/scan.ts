import {
  lookalikes,
  parkingOperator,
  relationTo,
  type Candidate,
  type DomainParts,
  type Infrastructure,
  type Relation,
} from "@/lib/lookalike"
import { resolveDns, type DnsAnswerSet } from "@/lib/net/doh"
import { limiter } from "@/lib/net/providers/shared"
import { describeNetError, type ErrorText } from "@/lib/net/request"
import { compressIPv6 } from "@/lib/network-utils"
import type { RunContext } from "@/components/net/use-run"

export interface Registered extends Candidate, Infrastructure {
  // a null mx record: the owner says no mail is accepted
  refusesMail: boolean
  parked: string | null
  relation: Relation | null
  // some of the records did not come back, so blanks here are not facts
  partial: boolean
}

// whether dns shows that the name was handed to somebody
export type Delegation = "yes" | "no" | "unclear"

export interface ScanReport {
  domain: string
  // of the real domain, since without it ownership cannot be compared
  known: Delegation
  generated: number
  total: number
  checked: number
  registered: Registered[]
  // no delegation in dns
  absent: Candidate[]
  // inside a domain somebody else holds, and that exact name does not exist
  unused: Candidate[]
  unclear: Candidate[]
  // why the scan gave up asking part way
  trouble: ErrorText | null
}

const MAX_NAMES = 1000

// failures in a row that mean the network or a rate limit, not the names
const GIVE_UP_AFTER = 20

const host = (text: string) => text.replace(/\.$/, "").toLowerCase()

export function readMail(answer: DnsAnswerSet | null) {
  const hosts = (answer?.records ?? []).map((record) =>
    host(record.data.trim().split(/\s+/)[1] ?? "")
  )
  // people also park mail on "localhost" and other names that lead nowhere
  const mail = [...new Set(hosts.filter((name) => name.includes(".")))].sort()
  const refuses = hosts.length > 0 && hosts.every((name) => name === "" || name === "localhost")
  return { mail, refusesMail: refuses }
}

// a resolver that names the broken delegation has seen that there is one
const BROKEN_AT = /(?:at delegation|rrs of|ds found for) ([\w.-]*\w)/i

export function delegation(name: string, answer: DnsAnswerSet): Delegation {
  const given =
    answer.records.length > 0 ||
    answer.chain.some((record) => record.name === name) ||
    answer.authority.some((record) => record.type === "SOA" && record.name === name) ||
    (answer.ede ?? []).some(({ text }) => BROKEN_AT.exec(text)?.[1].toLowerCase() === name)
  if (given) return "yes"
  if (answer.status === "NXDOMAIN") return "no"
  // an empty answer means a free name only when the ending itself signs it
  const signed = answer.authority.some((record) => record.type === "SOA")
  return answer.status === "NOERROR" && signed ? "no" : "unclear"
}

const answered = (answer: DnsAnswerSet) =>
  answer.status === "NOERROR" || answer.status === "NXDOMAIN"

async function recordsOf(name: string, signal: AbortSignal) {
  const ask = async (type: string) => {
    try {
      const answer = await resolveDns(name, type, { signal })
      return answered(answer) ? answer : null
    } catch {
      signal.throwIfAborted()
      return null
    }
  }
  const [v4, v6, mx] = await Promise.all([ask("A"), ask("AAAA"), ask("MX")])
  return {
    addresses: [
      ...(v4?.records ?? []).map((record) => record.data),
      ...(v6?.records ?? []).map((record) => compressIPv6(record.data)),
    ],
    ...readMail(mx),
    partial: v4 === null || v6 === null || mx === null,
  }
}

const nameserversOf = (answer: DnsAnswerSet) =>
  [...new Set(answer.records.map((record) => host(record.data)))].sort()

export async function scanLookalikes(
  { signal, update }: RunContext<ScanReport>,
  parts: DomainParts
): Promise<ScanReport> {
  const everything = lookalikes(parts)
  const names = everything.slice(0, MAX_NAMES)
  const slot = limiter(24)
  const report: ScanReport = {
    domain: parts.registrable,
    known: "unclear",
    generated: everything.length,
    total: names.length,
    checked: 0,
    registered: [],
    absent: [],
    unused: [],
    unclear: [],
    trouble: null,
  }
  const snapshot = (): ScanReport => ({
    ...report,
    registered: ranked(report.registered),
    absent: [...report.absent],
    unused: [...report.unused],
    unclear: [...report.unclear],
  })

  update(snapshot())
  const [realServers, realRecords] = await Promise.all([
    resolveDns(parts.registrable, "NS", { signal }),
    recordsOf(parts.registrable, signal),
  ])
  const real = { ...realRecords, nameservers: nameserversOf(realServers) }
  const itself = delegation(parts.registrable, realServers)
  // owners are told apart by name servers and mail servers, so both have to be known
  const readable = real.nameservers.length > 0 && (real.mail.length > 0 || !real.partial)
  report.known = itself === "yes" && !readable ? "unclear" : itself

  let painted = Date.now()
  let anyAnswer = false
  let failures = 0
  let lastError: unknown

  const check = async (candidate: Candidate) => {
    const servers = await resolveDns(candidate.registrable, "NS", { signal })
    const taken = delegation(candidate.registrable, servers)
    if (taken !== "yes") return report[taken === "no" ? "absent" : "unclear"].push(candidate)
    const records = await recordsOf(candidate.domain, signal)
    const exists = records.addresses.length > 0 || records.mail.length > 0
    if (candidate.registrable !== candidate.domain && !exists) {
      return (records.partial ? report.unclear : report.unused).push(candidate)
    }
    const nameservers = nameserversOf(servers)
    const found = { ...records, nameservers }
    report.registered.push({
      ...candidate,
      ...found,
      parked: parkingOperator(nameservers),
      relation: report.known === "yes" ? relationTo(parts.registrable, real, found) : null,
    })
  }

  await Promise.all(
    names.map((candidate) =>
      slot(async () => {
        signal.throwIfAborted()
        try {
          if (report.trouble === null) {
            await check(candidate)
            anyAnswer = true
            failures = 0
          } else report.unclear.push(candidate)
        } catch (error) {
          signal.throwIfAborted()
          lastError = error
          if (++failures >= GIVE_UP_AFTER) report.trouble = describeNetError(error)
          report.unclear.push(candidate)
        }
        report.checked++
        if (Date.now() - painted > 200) {
          painted = Date.now()
          update(snapshot())
        }
      }, signal)
    )
  )
  if (report.total > 0 && !anyAnswer) throw lastError
  return snapshot()
}

// other people's names first, the closest on top
function ranked(list: readonly Registered[]): Registered[] {
  return [...list].sort(
    (a, b) =>
      Number(a.relation?.sameOwner ?? false) - Number(b.relation?.sameOwner ?? false) ||
      b.similarity - a.similarity ||
      a.domain.localeCompare(b.domain)
  )
}
