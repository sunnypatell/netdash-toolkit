import { resolveDns } from "@/lib/net/doh"
import { cymruAs, cymruOrigin, lengthOf } from "@/lib/net/providers/cymru"
import { countryName } from "@/lib/net/providers/geo"
import { routeOf, splitHolder } from "@/lib/net/providers/ripestat"
import { limiter } from "@/lib/net/providers/shared"
import { endSentence } from "@/lib/net/rdap/describe"
import { NetError, describeNetError } from "@/lib/net/request"
import { targetText, type Target } from "@/lib/net/target"
import { asnOwner } from "./network-record"
import { specialAsn, specialSpace } from "./request"

export interface BulkRow {
  text: string
  // the address a domain resolved to, or the one an ipv6 tunnel address carries
  address: string | null
  asns: number[]
  holder: string | null
  country: string | null
  prefix: string | null
  // why there is no network: private space, no route, or a source that failed
  note: string | null
  state: "waiting" | "done" | "failed"
}

const blank = (text: string): BulkRow => ({
  text,
  address: null,
  asns: [],
  holder: null,
  country: null,
  prefix: null,
  note: null,
  state: "waiting",
})

async function holderOf(asn: number, signal: AbortSignal): Promise<string | null> {
  const known = await cymruAs(asn, signal).catch(() => null)
  signal.throwIfAborted()
  return splitHolder(known?.holder)?.name ?? null
}

async function addressRow(row: BulkRow, address: string, signal: AbortSignal): Promise<BulkRow> {
  const special = specialSpace(address)
  if (special?.embedded) {
    return addressRow({ ...row, address: special.embedded }, special.embedded, signal)
  }
  if (special) return { ...row, state: "done", note: `${special.registryName ?? "Reserved"} space` }
  const [first, length] = address.split("/")
  const origin = await cymruOrigin(first, signal)
  // cymru answers for one address, and a narrower route at the start says nothing about the block
  if (length && (!origin || lengthOf(origin.prefix) > Number(length))) {
    return blockRow(row, address, signal)
  }
  if (!origin) return { ...row, state: "done", note: "Not announced" }
  return {
    ...row,
    state: "done",
    asns: origin.asns,
    prefix: origin.prefix,
    country: origin.country && countryName(origin.country),
    holder: await holderOf(origin.asns[0], signal),
  }
}

async function blockRow(row: BulkRow, prefix: string, signal: AbortSignal): Promise<BulkRow> {
  const route = await routeOf(prefix, signal)
  if (!route.prefix) return { ...row, state: "done", note: "Not announced as a whole" }
  return {
    ...row,
    state: "done",
    asns: route.origins.map((origin) => origin.asn),
    prefix: route.prefix,
    holder: route.origins[0]?.holder?.name ?? null,
  }
}

async function hostAddress(host: string, signal: AbortSignal): Promise<string | null> {
  for (const type of ["A", "AAAA"]) {
    const answer = await resolveDns(host, type, { signal })
    if (answer.records.length > 0) return answer.records[0].data
    if (answer.status === "NXDOMAIN") return null
    if (answer.status !== "NOERROR") {
      throw new NetError("bad-response", answer.resolver, `DNS answered ${answer.status}`)
    }
  }
  return null
}

async function lookUp(target: Target, signal: AbortSignal): Promise<BulkRow> {
  const row = blank(targetText(target))
  switch (target.kind) {
    case "asn": {
      const special = specialAsn(target.asn)
      if (special) return { ...row, state: "done", note: "Reserved number" }
      const [{ assigned, holder }, known] = await Promise.all([
        asnOwner(target.asn, signal),
        cymruAs(target.asn, signal).catch(() => null),
      ])
      if (!assigned) return { ...row, state: "done", note: "Not assigned" }
      return {
        ...row,
        state: "done",
        asns: [target.asn],
        holder: holder?.name ?? null,
        country: known?.country ? countryName(known.country) : null,
      }
    }
    case "domain": {
      const address = await hostAddress(target.host, signal)
      if (!address) return { ...row, state: "done", note: "No address in DNS" }
      return addressRow({ ...row, address }, address, signal)
    }
    default:
      return addressRow(row, targetText(target), signal)
  }
}

// a few at a time, in the order they were pasted, each row filled in as its answer lands
export async function lookUpAll(
  targets: readonly Target[],
  signal: AbortSignal,
  update: (rows: BulkRow[]) => void
): Promise<BulkRow[]> {
  const slot = limiter(8)
  let rows = targets.map((target) => blank(targetText(target)))
  update(rows)
  await Promise.all(
    targets.map(async (target, index) => {
      let row: BulkRow
      try {
        row = await slot(() => lookUp(target, signal), signal)
      } catch (error) {
        signal.throwIfAborted()
        row = { ...blank(targetText(target)), state: "failed", note: describeNetError(error).title }
      }
      rows = rows.map((entry, at) => (at === index ? row : entry))
      update(rows)
    })
  )
  return rows
}

export function bulkVerdict(rows: readonly BulkRow[], busy: boolean): string {
  const total = rows.length
  const waiting = rows.filter((row) => row.state === "waiting").length
  if (busy) return `Looking up ${total} entries, ${total - waiting} done.`
  const failed = rows.filter((row) => row.state === "failed").length
  if (failed === total) return `Could not check any of the ${total} entries.`

  const byNetwork = new Map<string, number>()
  for (const { asns, holder } of rows) {
    if (asns.length === 0) continue
    const name = holder ?? `AS${asns[0]}`
    byNetwork.set(name, (byNetwork.get(name) ?? 0) + 1)
  }
  const top = [...byNetwork].sort((a, b) => b[1] - a[1])
  const placed = top.reduce((sum, [, count]) => sum + count, 0)
  const share = placed === total ? `${total} entries` : `${placed} of ${total} entries`
  const leaders = top.slice(0, 3).map(([name, count]) => `${name} (${count})`)
  return [
    top.length > 1
      ? `${share} across ${top.length} networks. Most common: ${leaders.join(", ")}.`
      : top.length === 1
        ? endSentence(`${share} on one network: ${top[0][0]}`)
        : total > waiting + failed && "None of the entries checked is on a public network.",
    failed > 0 && `${failed} could not be checked.`,
    waiting > 0 && `Stopped with ${waiting} left to check.`,
  ]
    .filter(Boolean)
    .join(" ")
}
