import { cspFindings, type CspPolicy } from "@/lib/csp-policy"
import type { Finding } from "@/lib/findings"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import {
  cookieFindings,
  cookiesOf,
  detectServers,
  responseFindings,
  statusName,
} from "@/lib/http-response"
import {
  certificateFindings,
  chainFindings,
  type HttpExchange,
  type HttpTrace,
} from "@/lib/redirect-chain"
import {
  gradeBlock,
  gradeFindings,
  hstsReach,
  policiesOf,
  preloadChecks,
  type HeaderGrade,
  type HttpEntry,
  type Preload,
} from "@/lib/security-header-grade"
import {
  likelyServer,
  parseHeaderLine,
  type HeaderLine,
  type ServerKind,
} from "@/lib/server-config"

export interface SecurityCheck {
  trace: HttpTrace
  httpEntry?: HttpEntry
}

export interface SecurityReview {
  host: string | null
  trace: HttpTrace
  hop: HttpExchange
  grade: HeaderGrade
  findings: Finding[]
  policies: CspPolicy[]
  preload: Preload
  // lines worth adding, in the order the checks run
  missing: HeaderLine[]
  server: ServerKind
}

// each of these says why the policy lost its points
const SAYS_WHY = new Set([
  "csp-http",
  "csp-inline-handlers",
  "csp-no-script",
  "csp-object",
  "csp-repeated",
  "csp-strict-dynamic",
  "csp-unsafe-eval",
  "csp-unsafe-inline",
  "csp-wildcard",
])

// only the bare domain can join the preload list, and it often answers with a redirect to www
function preloadOf({ trace, httpEntry }: SecurityCheck, https: boolean): Preload {
  const { hops } = trace
  const names = hops.map(({ url }) => (url ? new URL(url) : null))
  const last = names[names.length - 1]
  const base = last && registrableDomain(last.hostname)
  const at = names.findIndex((url) => url?.protocol === "https:" && url.hostname === base)
  const hop = hops[at] ?? hops[hops.length - 1]
  const own = at === -1 || last?.hostname === base
  const before = names[at - 1]
  const cameFromHttp = before?.protocol === "http:" && before.hostname === base
  return {
    host: at === -1 ? (last?.hostname ?? null) : base,
    checks: preloadChecks(hop.block, {
      https,
      certificateOk: hop.tls?.trusted,
      httpEntry: own ? httpEntry : cameFromHttp ? "upgrades" : undefined,
    }),
  }
}

export function reviewSecurity({ trace, httpEntry }: SecurityCheck): SecurityReview {
  // the page at the end is the one visitors see, so that is the one graded
  const hop = trace.hops[trace.hops.length - 1]
  const { block, url } = hop
  // a paste without an address is taken for https, or hsts could not be judged at all
  const https = url === null || url.startsWith("https:")
  const context = {
    https,
    certificateOk: hop.tls?.trusted,
    host: url && new URL(url).hostname,
    html: hop.body ?? "",
    httpEntry,
  }
  const grade = gradeBlock(block, context)
  const policies = policiesOf(block, context.html)
  const holes = cspFindings(policies, https)
  const explained = holes.some(({ id }) => SAYS_WHY.has(id))

  const findings: Finding[] = [
    ...certificateFindings(trace.hops),
    ...chainFindings(trace).filter(({ id }) => ["listed", "loop", "plain-http"].includes(id)),
    ...gradeFindings(grade).filter(({ id }) => id !== "content-security-policy" || !explained),
    ...holes,
    ...cookieFindings(cookiesOf(block), hstsReach(block, context), context.host),
    // an origin that lets nobody in is a fault, and no danger
    ...responseFindings(block, { askedCompressed: false }).filter(({ id }) => id !== "cors-origin"),
  ]
  if (trace.end === "failed" || trace.end === "private") {
    findings.push({
      id: "stopped",
      severity: "unknown",
      title: `The address goes on to ${trace.next}, which could not be checked`,
      why: trace.error,
    })
  }
  if (block.status >= 300) {
    findings.push({
      id: "not-the-page",
      severity: "unknown",
      title: `This grades a ${statusName(block)} answer, not a normal page`,
      why: "Sites often send different headers with errors and redirects. Grade a page that opens.",
    })
  }

  return {
    host: url ? new URL(url).host : null,
    trace,
    hop,
    grade,
    findings,
    policies,
    preload: preloadOf({ trace, httpEntry }, https),
    missing: grade.assessments.flatMap(({ fix, replaces }) =>
      fix ? [{ ...parseHeaderLine(fix), ...(replaces ? { replaces } : {}) }] : []
    ),
    server: likelyServer(detectServers(block)),
  }
}
