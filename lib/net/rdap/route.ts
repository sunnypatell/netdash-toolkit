import { cached } from "@/lib/net/cache"
import { getJson } from "@/lib/net/request"

// which server answers for a tld. rdap.org is skipped on purpose: its 404 means "no server known",
// so it cannot tell an unregistered name from an unsupported tld

interface Bootstrap {
  published: string
  // base url to the tlds behind it, {tld} standing for the one asked about
  bases: Record<string, string>
}

export interface RdapRoute {
  base: string
  // listed by iana, as opposed to run by the registry without being announced
  listed: boolean
}

const OVERRIDES: Record<string, string> = {
  "https://rdap.identitydigital.services/rdap/": "ac ag bz gi io lc me mn sh vc",
  "https://rdap.registry.co/co/": "co",
  "https://rdap.nic.{tld}/": "ch ga kz li so us",
  "https://rdap.registry.qa/": "qa",
}

const IANA_BOOTSTRAP_ENDPOINT = "https://data.iana.org/rdap/dns.json"

// every gtld must run rdap, so one that is missing here is newer than the bundled list
const NO_RDAP = new Set(["arpa", "edu", "mil"])

export function expandBases(bases: Record<string, string>): Map<string, string> {
  const table = new Map<string, string>()
  for (const [base, tlds] of Object.entries(bases)) {
    for (const tld of tlds.split(" ")) table.set(tld, base.replaceAll("{tld}", tld))
  }
  return table
}

let bundled: Promise<{ published: string; table: Map<string, string> }> | undefined

export function bundledRoutes() {
  bundled ??= import("./bootstrap.json").then((file) => {
    const { published, bases } = file.default as Bootstrap
    return { published, table: expandBases(bases) }
  })
  return bundled
}

const overrides = expandBases(OVERRIDES)

export const tldOf = (domain: string) => domain.slice(domain.lastIndexOf(".") + 1)

async function newerRoute(tld: string, signal?: AbortSignal): Promise<string | undefined> {
  const file = await cached(
    "rdap:bootstrap",
    { ttlMs: 24 * 60 * 60_000 },
    (inner) =>
      getJson<{ services: [string[], string[]][] }>(IANA_BOOTSTRAP_ENDPOINT, {
        signal: inner,
        timeoutMs: 8000,
      }),
    signal
  )
  const urls = file.services.find(([tlds]) => tlds.includes(tld))?.[1]
  return urls?.find((url) => url.startsWith("https://"))?.replace(/\/?$/, "/")
}

// null when the registry runs no rdap server a page can read
export async function rdapRoute(tld: string, signal?: AbortSignal): Promise<RdapRoute | null> {
  const listed = (await bundledRoutes()).table.get(tld)
  if (listed) return { base: listed, listed: true }
  const known = overrides.get(tld)
  if (known) return { base: known, listed: false }
  if (tld.length === 2 || NO_RDAP.has(tld)) return null
  try {
    const newer = await newerRoute(tld, signal)
    return newer ? { base: newer, listed: true } : null
  } catch {
    signal?.throwIfAborted()
    return null
  }
}

// hundreds of rdap.nic.* names are one operator's server, which blocks a page after about 100 quick calls
export function backendOf(route: RdapRoute | null): string {
  if (!route) return "relay"
  const { host } = new URL(route.base)
  return host.startsWith("rdap.nic.") ? "rdap.nic" : host
}
