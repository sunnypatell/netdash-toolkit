import { isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import { nonPublicReason } from "@/lib/net/target"
import { bareName, type Ask } from "./dns"
import { providerOfMx } from "./providers"

export interface MxHost {
  host: string
  preference: number
  provider: string | null
  alias: string | null
  addresses: string[]
  state: "ok" | "missing" | "no-address" | "literal" | "private" | "failed"
}

export interface MxReport {
  // none: no mx record at all, null: the domain says it takes no mail (rfc 7505)
  state: "ok" | "none" | "null" | "failed" | "no-domain"
  hosts: MxHost[]
  // null mx next to real servers, which receivers may read either way
  mixedNull: boolean
  // with no mx record, mail goes to the domain's own address; null when that could not be read
  fallback: string[] | null
  signed: boolean
}

export async function checkMx(domain: string, ask: Ask): Promise<MxReport> {
  const answer = await ask(domain, "MX")
  const report: MxReport = {
    state: "ok",
    hosts: [],
    mixedNull: false,
    fallback: [],
    signed: answer.ok && answer.signed,
  }
  if (!answer.ok) return { ...report, state: "failed" }
  if (!answer.exists) return { ...report, state: "no-domain" }

  const records = answer.values
    .map((value) => {
      const [preference, host = ""] = value.trim().split(/\s+/)
      return { preference: Number(preference), host: bareName(host) }
    })
    .sort((a, b) => a.preference - b.preference || a.host.localeCompare(b.host))
  const real = records.filter((record) => record.host !== "")
  if (records.length === 0) {
    const own = await Promise.all([ask(domain, "A"), ask(domain, "AAAA")])
    const fallback = own.flatMap((entry) => (entry.ok ? entry.values : []))
    const unread = fallback.length === 0 && own.some((entry) => !entry.ok)
    return { ...report, state: "none", fallback: unread ? null : fallback }
  }
  if (real.length === 0) return { ...report, state: "null" }

  const hosts = await Promise.all(
    real.map(async ({ host, preference }): Promise<MxHost> => {
      const entry = { host, preference, provider: null, alias: null, addresses: [] }
      if (isValidIPv4(host) || isValidIPv6(host)) return { ...entry, state: "literal" }
      const [v4, v6] = await Promise.all([ask(host, "A"), ask(host, "AAAA")])
      const provider = providerOfMx(host)?.name ?? null
      const addresses = [...(v4.ok ? v4.values : []), ...(v6.ok ? v6.values : [])]
      const alias = v4.ok ? v4.alias : null
      const found = { ...entry, provider, addresses, alias }
      if (addresses.length > 0) {
        const hidden = addresses.every((address) => nonPublicReason(address) !== null)
        return { ...found, state: hidden ? "private" : "ok" }
      }
      if (!v4.ok || !v6.ok) return { ...found, state: "failed" }
      return { ...found, state: v4.exists ? "no-address" : "missing" }
    })
  )
  return { ...report, hosts, mixedNull: real.length !== records.length }
}

export const mxProviders = (report: MxReport) => [
  ...new Set(report.hosts.flatMap((host) => host.provider ?? [])),
]
