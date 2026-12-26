import { resolveDns } from "@/lib/net/doh"
import { describeNetError } from "@/lib/net/request"

export type LookupType = "A" | "AAAA" | "MX" | "TXT" | "TLSA"

export interface FoundLookup {
  ok: true
  // false when the name itself does not exist (NXDOMAIN)
  exists: boolean
  values: string[]
  ttl: number | null
  // where a cname on the way led
  alias: string | null
  // the resolver validated the dnssec chain
  signed: boolean
}

// a lookup that failed says nothing about the domain, so it never turns into "missing"
export interface FailedLookup {
  ok: false
  reason: string
  // set when a resolver did answer, with a dns failure such as SERVFAIL
  status?: string
  // what the resolver said about it
  detail?: string
  error?: unknown
}

export type Lookup = FoundLookup | FailedLookup
export type Ask = (name: string, type: LookupType) => Promise<Lookup>

export const bareName = (name: string) => name.trim().toLowerCase().replace(/\.$/, "")

export function dohAsk(signal?: AbortSignal): Ask {
  return async (name, type) => {
    try {
      const answer = await resolveDns(name, type, { signal })
      if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
        return {
          ok: false,
          reason: `the name servers answered ${answer.status}`,
          status: answer.status,
          detail: answer.ede?.find((entry) => entry.text)?.text,
        }
      }
      const alias = answer.chain.filter((record) => record.type === "CNAME").at(-1)
      return {
        ok: true,
        exists: answer.status === "NOERROR",
        values: answer.records.map((record) => record.data),
        ttl: answer.records[0]?.ttl ?? null,
        alias: alias ? bareName(alias.data) : null,
        signed: answer.authenticated,
      }
    } catch (error) {
      if (signal?.aborted) throw error
      return { ok: false, reason: describeNetError(error).title, error }
    }
  }
}
