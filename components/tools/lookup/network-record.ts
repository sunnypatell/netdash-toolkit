import { lookupNetwork, type NetworkRecord, type NetworkTarget } from "@/lib/net/rdap/network"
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
