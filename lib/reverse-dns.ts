import { resolveDns } from "@/lib/net/doh"
import { NetError } from "@/lib/net/request"
import { reverseName } from "@/lib/net/target"
import { compressIPv6, expandIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"

// the PTR owner name of an address, null for anything else
export function reverseDnsName(input: string): string | null {
  const address = input.trim()
  if (isValidIPv4(address)) return reverseName(address)
  if (!isValidIPv6(address) || address.includes("%")) return null
  return reverseName(expandIPv6(address)).toLowerCase()
}

export interface PtrName {
  name: string
  // the name resolves back to the address; null when that was not or could not be checked
  confirmed: boolean | null
}

const MAX_CHECKED = 8

const canonical = (ip: string) => (ip.includes(":") ? compressIPv6(ip) : ip)

// anyone can put any name on their own address, so each one is looked up again the other way
export async function reverseNames(ip: string, signal?: AbortSignal): Promise<PtrName[]> {
  const answer = await resolveDns(reverseDnsName(ip) ?? ip, "PTR", { signal })
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    throw new NetError(
      "bad-response",
      answer.resolver,
      `The reverse zone of ${ip} answered ${answer.status}`
    )
  }
  const names = [...new Set(answer.records.map((record) => record.data.replace(/\.$/, "")))]
  return Promise.all(
    names.map(async (name, index) => {
      if (index >= MAX_CHECKED) return { name, confirmed: null }
      try {
        const forward = await resolveDns(name, ip.includes(":") ? "AAAA" : "A", { signal })
        const answered = forward.status === "NOERROR" || forward.status === "NXDOMAIN"
        const matches = forward.records.some((record) => canonical(record.data) === canonical(ip))
        return { name, confirmed: answered ? matches : null }
      } catch {
        signal?.throwIfAborted()
        return { name, confirmed: null }
      }
    })
  )
}
