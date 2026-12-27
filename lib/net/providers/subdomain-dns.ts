import { resolveDns } from "@/lib/net/doh"
import { limiter } from "@/lib/net/providers/shared"
import { registrableDomain } from "@/lib/net/rdap/registrable"

export type HostState =
  | "resolves"
  // answers, but so does every name nobody ever created
  | "catch-all"
  // answers, and the test for a wildcard got no reply
  | "untested"
  // the name exists and has no address
  | "no-address"
  | "missing"
  // an alias to a name that does not exist
  | "dangling"
  | "unknown"

export interface HostCheck {
  state: HostState
  addresses: string[]
  // where the alias chain ends
  cname?: string
  // a reason to look at a dangling alias by hand
  worthChecking?: string
}

// the last answer, if any, left something open
export const needsCheck = (check: HostCheck | undefined) =>
  !check || check.state === "unknown" || check.state === "untested"

// hosting names the customer picks, which go back into the pool when the customer leaves
const CLAIMABLE: [suffix: string, service: string][] = [
  ["azurewebsites.net", "Azure App Service"],
  ["cloudapp.net", "Azure Cloud Services"],
  ["cloudapp.azure.com", "an Azure virtual machine"],
  ["trafficmanager.net", "Azure Traffic Manager"],
  ["azureedge.net", "Azure CDN"],
  ["azure-api.net", "Azure API Management"],
  ["azurecontainer.io", "Azure Container Instances"],
  ["azurecr.io", "Azure Container Registry"],
  ["azurehdinsight.net", "Azure HDInsight"],
  ["core.windows.net", "Azure Storage"],
  ["database.windows.net", "Azure SQL"],
  ["redis.cache.windows.net", "Azure Cache"],
  ["servicebus.windows.net", "Azure Service Bus"],
  ["search.windows.net", "Azure AI Search"],
  ["elasticbeanstalk.com", "AWS Elastic Beanstalk"],
  ["herokuapp.com", "Heroku"],
  ["github.io", "GitHub Pages"],
  ["gitlab.io", "GitLab Pages"],
  ["bitbucket.io", "Bitbucket"],
  ["netlify.app", "Netlify"],
  ["vercel.app", "Vercel"],
  ["pages.dev", "Cloudflare Pages"],
  ["workers.dev", "Cloudflare Workers"],
  ["web.app", "Firebase Hosting"],
  ["firebaseapp.com", "Firebase Hosting"],
  ["onrender.com", "Render"],
  ["fly.dev", "Fly.io"],
  ["surge.sh", "Surge"],
  ["readthedocs.io", "Read the Docs"],
  ["readme.io", "ReadMe"],
  ["ghost.io", "Ghost"],
  ["pantheonsite.io", "Pantheon"],
  ["myshopify.com", "Shopify"],
  ["zendesk.com", "Zendesk"],
  ["freshdesk.com", "Freshdesk"],
  ["statuspage.io", "Statuspage"],
  ["unbouncepages.com", "Unbounce"],
  ["wpengine.com", "WP Engine"],
  ["trydiscourse.com", "Discourse"],
  ["helpscoutdocs.com", "Help Scout"],
]

export function claimableService(target: string): string | undefined {
  return CLAIMABLE.find(([suffix]) => target === suffix || target.endsWith(`.${suffix}`))?.[1]
}

const clean = (name: string) => name.toLowerCase().replace(/\.$/, "")

const isAnswer = (status: string) => status === "NOERROR" || status === "NXDOMAIN"

async function lookup(name: string, signal: AbortSignal) {
  const [v4, v6] = await Promise.all([
    resolveDns(name, "A", { signal }),
    resolveDns(name, "AAAA", { signal }),
  ])
  const last = (v4.chain.length > 0 ? v4 : v6).chain.findLast((record) => record.type === "CNAME")
  return {
    // half an answer cannot say that there is no address, but one nxdomain covers every type
    status: v4.status === "NOERROR" && !isAnswer(v6.status) ? v6.status : v4.status,
    addresses: [...v4.records, ...v6.records].map((record) => record.data),
    cname: last && clean(last.data),
  }
}

export interface Wildcard {
  addresses: string[]
  cname?: string
}

// what the zone answers for a name nobody made, or null when it says there is none
export type WildcardProbe = (name: string) => Promise<Wildcard | null>

const randomLabel = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) =>
    String.fromCharCode(97 + (byte % 26))
  ).join("")

// one probe per level, since *.dev.example.com says nothing about example.com
export function wildcardProbe(domain: string): WildcardProbe {
  const levels = new Map<string, Promise<Wildcard | null>>()
  // not tied to a page of rows, because the next page asks about the same levels
  const { signal } = new AbortController()
  return async (name) => {
    // a wildcard covers the names below the domain, never the domain itself
    if (name === domain) return null
    const parent = name.slice(name.indexOf(".") + 1)
    let probe = levels.get(parent)
    if (!probe) {
      probe = lookup(`${randomLabel()}.${parent}`, signal).then(({ status, addresses, cname }) => {
        if (addresses.length > 0) return { addresses, cname }
        if (!isAnswer(status)) throw new Error(`DNS answered ${status}`)
        return null
      })
      levels.set(parent, probe)
    }
    try {
      return await probe
    } catch (error) {
      if (levels.get(parent) === probe) levels.delete(parent)
      throw error
    }
  }
}

// a balancer hands out different addresses each time, but behind the same alias
const sameAnswer = (addresses: readonly string[], cname: string | undefined, any: Wildcard) =>
  (cname !== undefined && cname === any.cname) ||
  addresses.every((address) => any.addresses.includes(address))

async function reasonToLook(cname: string, signal: AbortSignal): Promise<string | undefined> {
  const service = claimableService(cname)
  if (service) return `points at ${service}, where the name may be free to claim`
  const parent = registrableDomain(cname)
  const answer = await resolveDns(parent, "NS", { signal })
  return answer.status === "NXDOMAIN"
    ? `points into ${parent}, which is not in DNS and may be open to register`
    : undefined
}

export async function checkHost(
  name: string,
  wildcard: WildcardProbe,
  signal: AbortSignal
): Promise<HostCheck> {
  try {
    const { status, addresses, cname } = await lookup(name, signal)
    if (addresses.length > 0) {
      const state = await wildcard(name).then(
        (any) => (any && sameAnswer(addresses, cname, any) ? "catch-all" : "resolves"),
        () => "untested" as const
      )
      signal.throwIfAborted()
      return { state, addresses, cname }
    }
    if (status === "NXDOMAIN") {
      if (!cname) return { state: "missing", addresses }
      const worthChecking = await reasonToLook(cname, signal).catch(() => {
        signal.throwIfAborted()
        return undefined
      })
      return { state: "dangling", addresses, cname, worthChecking }
    }
    return { state: status === "NOERROR" ? "no-address" : "unknown", addresses, cname }
  } catch {
    signal.throwIfAborted()
    return { state: "unknown", addresses: [] }
  }
}

export async function checkHosts(
  names: readonly string[],
  wildcard: WildcardProbe,
  signal: AbortSignal,
  onRow: (name: string, check: HostCheck) => void
): Promise<void> {
  const slot = limiter(8)
  await Promise.all(
    names.map(async (name) => {
      onRow(name, await slot(() => checkHost(name, wildcard, signal), signal))
    })
  )
}
