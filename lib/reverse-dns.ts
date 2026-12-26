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

export function looksLikeIpAddress(input: string): boolean {
  const address = input.trim()
  return isValidIPv4(address) || isValidIPv6(address)
}

// what to ask the resolver, plus what it was rewritten from, so the ui can say what was asked
export function resolveQueryName(
  input: string,
  recordType: string
): { name: string; rewrittenFrom?: string } {
  const name = input.trim()
  const reverse = recordType.toUpperCase() === "PTR" ? reverseDnsName(name) : null
  return reverse ? { name: reverse, rewrittenFrom: name } : { name }
}

export interface PtrName {
  name: string
  // the name resolves back to the address; null when that could not be checked
  confirmed: boolean | null
}

const MAX_NAMES = 8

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
    names.slice(0, MAX_NAMES).map(async (name) => {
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
