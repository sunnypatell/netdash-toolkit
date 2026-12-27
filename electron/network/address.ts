import { Resolver, lookup } from "dns/promises"
import { BlockList, isIP } from "net"
import { networkInterfaces } from "os"
import type { Family, NetworkAddress } from "@/types/desktop"
import { Failure, abortable, errnosOf, toFailure } from "./failure"

const blocks = (ranges: [string, number][]) => {
  const list = new BlockList()
  for (const [network, prefix] of ranges) {
    list.addSubnet(network, prefix, network.includes(":") ? "ipv6" : "ipv4")
  }
  return list
}

const LOOPBACK = blocks([
  ["127.0.0.0", 8],
  ["::1", 128],
])
const LINK_LOCAL = blocks([
  ["169.254.0.0", 16],
  ["fe80::", 10],
])
const PRIVATE = blocks([
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["100.64.0.0", 10],
  ["fc00::", 7],
])

export function scopeOf(address: string): NetworkAddress["scope"] {
  const plain = address.replace(/%.*$/, "")
  const type = isIP(plain) === 6 ? "ipv6" : "ipv4"
  if (LOOPBACK.check(plain, type)) return "loopback"
  if (LINK_LOCAL.check(plain, type)) return "link-local"
  return PRIVATE.check(plain, type) ? "private" : "global"
}

export interface Resolved {
  ip: string
  family: Family
}

export const literal = (text: string): Resolved | null => {
  const family = isIP(text)
  return family === 0 ? null : { ip: text, family: family as Family }
}

const hasFamily = (family: "IPv4" | "IPv6") =>
  Object.values(networkInterfaces()).some((list) =>
    list?.some((entry) => entry.family === family && /private|global/.test(scopeOf(entry.address)))
  )

const lookupFailed = (host: string, code: string) =>
  new Failure("unresolved", `The DNS lookup for ${host} failed (${code}).`)

// what the dns servers themselves say; null when none of them could tell
async function askServers(
  host: string,
  signal: AbortSignal
): Promise<Record<Family, boolean | null>> {
  const dns = new Resolver({ timeout: 2000, tries: 1 })
  const answers = await abortable(
    Promise.allSettled([dns.resolve4(host), dns.resolve6(host)]),
    signal
  )
  const [v4, v6] = answers.map((answer) => {
    if (answer.status === "fulfilled") return answer.value.length > 0
    return /^(?:ENOTFOUND|ENODATA)$/.test(errnosOf(answer.reason)[0]) ? false : null
  })
  return { 4: v4, 6: v6 }
}

// windows also says "unknown name" just after a failed lookup, and for an address it cannot use
export async function whyUnknown(
  host: string,
  signal: AbortSignal,
  family?: Family
): Promise<Failure> {
  if (family && !hasFamily(`IPv${family}`)) {
    return new Failure("unreachable", `This device has no IPv${family}.`)
  }
  const has = await askServers(host, signal)
  if (has[family ?? 4] === false && has[family ?? 6] === false) {
    const kind = family ? `IPv${family} address` : "address"
    return new Failure("unresolved", `${host} has no ${kind} in DNS (ENOTFOUND).`)
  }
  const only = has[4] === false ? 6 : has[6] === false ? 4 : null
  if (!family && only && has[only] && !hasFamily(`IPv${only}`)) {
    return new Failure(
      "unreachable",
      `${host} has only an IPv${only} address, and this device has no IPv${only}.`
    )
  }
  // the code the system gives such a lookup the first time
  return lookupFailed(host, "EAI_AGAIN")
}

// in the order the system would try them
export async function resolveAll(
  host: string,
  signal: AbortSignal,
  family?: Family
): Promise<Resolved[]> {
  const known = literal(host)
  if (known) {
    if (family && known.family !== family) {
      throw new Failure("invalid", `${host} is not an IPv${family} address.`)
    }
    return [known]
  }
  try {
    const found = await abortable(lookup(host, { all: true, family: family ?? 0 }), signal)
    return found.map((entry) => ({ ip: entry.address, family: entry.family as Family }))
  } catch (error) {
    if (signal.aborted) throw toFailure(error)
    const [code] = errnosOf(error)
    throw code?.startsWith("EAI_")
      ? lookupFailed(host, code)
      : await whyUnknown(host, signal, family)
  }
}

// ipv4 where this device has it: more routers answer ping there, and more services listen
export async function resolveOne(
  host: string,
  signal: AbortSignal,
  family?: Family
): Promise<Resolved> {
  const all = await resolveAll(host, signal, family)
  const preferred =
    !family && hasFamily("IPv4") ? all.find((entry) => entry.family === 4) : undefined
  return preferred ?? all[0]
}
