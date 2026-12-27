import { cymruAs } from "@/lib/net/providers/cymru"
import { asOverview, splitHolder, type AsOverview } from "@/lib/net/providers/ripestat"
import {
  lookupNetwork,
  organizationOf,
  type NetworkRecord,
  type NetworkTarget,
} from "@/lib/net/rdap/network"
import { NetError } from "@/lib/net/request"

// null when no registry holds a record, which is an answer rather than a failure
export async function networkRecord(
  target: NetworkTarget,
  signal?: AbortSignal
): Promise<NetworkRecord | null> {
  try {
    return await lookupNetwork(target, signal)
  } catch (error) {
    if (error instanceof NetError && error.kind === "not-found") return null
    throw error
  }
}

export interface AsnOwner extends AsOverview {
  // a registry has handed it out, even when nobody names the holder
  assigned: boolean
}

// ripestat learns who got a new number a week late, so the registry is asked before it is called free
export async function asnOwner(asn: number, signal?: AbortSignal): Promise<AsnOwner> {
  const overview = await asOverview(asn, signal)
  if (overview.holder) return { ...overview, assigned: true }
  const record = await networkRecord({ kind: "asn", asn }, signal)
  const name = organizationOf(record) ?? record?.name
  if (name) {
    return { ...overview, holder: { handle: record?.name ?? name, name }, assigned: true }
  }
  const listed = await cymruAs(asn, signal)
  return { ...overview, holder: splitHolder(listed?.holder), assigned: listed !== null }
}
