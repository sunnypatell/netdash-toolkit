import { canonicalValues, joinList } from "@/lib/net/dns-records"
import { RESOLVERS, askResolver } from "@/lib/net/doh"
import { describeNetError } from "@/lib/net/request"

export interface AnswerGroup {
  // empty when these resolvers say there is no such record
  values: string[]
  from: { label: string; ttl: number | null; ms: number; authenticated: boolean }[]
}

export interface Comparison {
  type: string
  // most common answer first
  groups: AnswerGroup[]
  failed: { label: string; reason: string }[]
}

export async function compareResolvers(
  name: string,
  types: readonly string[],
  signal: AbortSignal
): Promise<Comparison[]> {
  return Promise.all(
    types.map(async (type) => {
      const groups = new Map<string, AnswerGroup>()
      const failed: Comparison["failed"] = []
      const replies = await Promise.allSettled(
        RESOLVERS.map((resolver) => askResolver(resolver.id, name, type, { signal }))
      )
      signal.throwIfAborted()
      replies.forEach((outcome, index) => {
        const { label } = RESOLVERS[index]
        if (outcome.status === "rejected") {
          failed.push({ label, reason: describeNetError(outcome.reason).title })
          return
        }
        const reply = outcome.value
        if (reply.status !== "NOERROR" && reply.status !== "NXDOMAIN") {
          failed.push({ label, reason: `Answered ${reply.status}` })
          return
        }
        const values = canonicalValues(type, reply.records)
        const key = values.join("\n")
        const group = groups.get(key) ?? { values, from: [] }
        group.from.push({
          label,
          ttl: reply.records.length > 0 ? Math.min(...reply.records.map((r) => r.ttl)) : null,
          ms: reply.ms,
          authenticated: reply.authenticated,
        })
        groups.set(key, group)
      })
      return {
        type,
        groups: [...groups.values()].sort((a, b) => b.from.length - a.from.length),
        failed,
      }
    })
  )
}

// answers that legitimately depend on where the resolver asks from
export const VARIES_BY_PLACE = new Set(["A", "AAAA", "HTTPS", "CNAME"])

export function comparisonSentence(rows: readonly Comparison[]): { text: string; note?: string } {
  const split = rows.filter((row) => row.groups.length > 1)
  const compared = rows.filter((row) => row.groups.length > 0)
  const gaps = rows.filter((row) => row.failed.length > 0)
  const silent = [...new Set(gaps.flatMap((row) => row.failed.map((entry) => entry.label)))]
  const missing =
    gaps.length > 0
      ? `${joinList(silent)} gave no answer for ${joinList(gaps.map((row) => row.type))}.`
      : undefined
  const asked = Math.max(
    0,
    ...rows.map((row) => row.groups.reduce((sum, group) => sum + group.from.length, 0))
  )
  if (asked === 0) return { text: "No resolver gave an answer.", note: missing }
  if (split.length === 0) {
    return {
      text: `${asked === 1 ? "The one resolver that answered gives" : `All ${asked} resolvers that answered agree on`} ${joinList(compared.map((row) => row.type))}.`,
      note: missing,
    }
  }
  const missingSome = split.some((row) => row.groups.some((group) => group.values.length === 0))
  const natural = !missingSome && split.every((row) => VARIES_BY_PLACE.has(row.type))
  return {
    text: `Resolvers disagree on ${joinList(split.map((row) => row.type))}.`,
    note: [
      natural
        ? "Large sites hand out different addresses by place and by turn, so this alone is no fault. The propagation checker compares with the domain's own name servers."
        : missingSome
          ? "Some have no record at all. Either they still remember that it was missing, or the others still hold one that was removed. Both clear when the TTL runs out."
          : "Some probably still hold an older copy, which clears when its TTL runs out.",
      missing,
    ]
      .filter(Boolean)
      .join(" "),
  }
}
