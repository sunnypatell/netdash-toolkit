import { parsePolicies, sourcesFor } from "@/lib/csp-policy"
import {
  fieldValues,
  framingValues,
  longForChrome,
  parseHsts,
  type HeaderField,
  type ResponseBlock,
} from "@/lib/http-header-parse"
import { isKept, isRefused, originFault, parseCookie, sentAt, spanWords } from "@/lib/http-response"
import { isRedirect } from "@/lib/redirect-chain"
import { assessBlock, isNameless, type GradeContext } from "@/lib/security-header-grade"

export type HeaderGroup =
  "content" | "caching" | "security" | "cross-origin" | "server" | "network" | "other"

export const GROUP_LABEL: Record<HeaderGroup, string> = {
  content: "Content",
  caching: "Caching",
  security: "Security",
  "cross-origin": "Access from other sites",
  server: "Server and platform",
  network: "Connection",
  other: "Everything else",
}

const INFO: Record<string, [HeaderGroup, string]> = {
  "content-type": ["content", "What kind of file this is"],
  "content-length": ["content", "Size of the body as sent, in bytes"],
  "content-encoding": ["content", "How the body is compressed"],
  "content-language": ["content", "The language the page is written in"],
  "content-disposition": ["content", "Whether it opens in the browser or downloads"],
  "content-location": ["content", "The direct address of this version"],
  "content-range": ["content", "Which part of the file this is"],
  "accept-ranges": ["content", "Whether a download can be resumed partway"],
  location: ["content", "Where the browser is sent next"],
  refresh: ["content", "Reloads or moves on after a delay"],
  link: ["content", "Related files, often ones to load early"],
  "last-modified": ["caching", "When the page last changed"],
  "cache-control": ["caching", "Who may keep a copy and for how long"],
  expires: ["caching", "When a stored copy goes out of date"],
  etag: ["caching", "A version tag, used to ask whether anything changed"],
  age: ["caching", "Seconds a cache has held this copy"],
  vary: ["caching", "Which request headers lead to a different copy"],
  pragma: ["caching", "Old http/1.0 switch. With no-cache, browsers check before each use"],
  "cdn-cache-control": ["caching", "Caching rules only CDNs read"],
  "surrogate-control": ["caching", "Caching rules only CDNs read"],
  "surrogate-key": ["caching", "Tags a CDN uses to clear groups of pages"],
  "cache-tag": ["caching", "Tags a CDN uses to clear groups of pages"],
  "cache-status": ["caching", "What each cache on the way did"],
  "cf-cache-status": ["caching", "What Cloudflare's cache did with it"],
  "x-cache": ["caching", "Whether a CDN had a stored copy"],
  "x-cache-hits": ["caching", "How often that stored copy was used"],
  "x-vercel-cache": ["caching", "What Vercel's cache did with it"],
  "x-nextjs-cache": ["caching", "What the Next.js cache did with it"],
  "x-nextjs-prerender": ["caching", "The page was built ahead of time"],
  "clear-site-data": ["caching", "Tells the browser to delete what it stored for this site"],
  "strict-transport-security": ["security", "Browsers must use https for this site"],
  "content-security-policy": ["security", "Which scripts, styles and frames the page may load"],
  "content-security-policy-report-only": [
    "security",
    "A policy on trial: it reports and blocks nothing",
  ],
  "x-frame-options": ["security", "Whether other sites may show this page in a frame"],
  "x-content-type-options": ["security", "Browsers must trust the declared file type"],
  "x-xss-protection": ["security", "A filter browsers no longer have"],
  "referrer-policy": ["security", "How much of the address other sites get to see"],
  "permissions-policy": [
    "security",
    "Which browser features the page may use. Firefox and Safari ignore it",
  ],
  "feature-policy": ["security", "Old name of Permissions-Policy"],
  "expect-ct": ["security", "Certificate log check, no longer used by browsers"],
  "public-key-pins": ["security", "Key pinning, removed from browsers"],
  "origin-agent-cluster": ["security", "Asks for a process separate from its sibling sites"],
  "x-permitted-cross-domain-policies": ["security", "Rules for Flash and PDF readers"],
  "x-download-options": ["security", "Internet Explorer only"],
  "x-dns-prefetch-control": ["security", "Whether links are looked up in DNS ahead of time"],
  "reporting-endpoints": ["security", "Where the browser sends its reports"],
  "report-to": ["security", "Where the browser sends its reports, older form"],
  nel: ["security", "Asks the browser to report network errors"],
  "set-cookie": ["security", "Stores a cookie"],
  "www-authenticate": ["security", "How to sign in"],
  "cross-origin-opener-policy": ["cross-origin", "Cuts the tie to windows of other sites"],
  "cross-origin-embedder-policy": ["cross-origin", "Only loads files that agree to be embedded"],
  "cross-origin-resource-policy": ["cross-origin", "Which sites may embed this file"],
  "access-control-allow-origin": ["cross-origin", "Which sites may read this from a script"],
  "access-control-allow-credentials": ["cross-origin", "Whether they may do so with cookies"],
  "access-control-allow-methods": ["cross-origin", "Which methods they may use"],
  "access-control-allow-headers": ["cross-origin", "Which request headers they may send"],
  "access-control-expose-headers": ["cross-origin", "Which of these headers a script may read"],
  "access-control-max-age": ["cross-origin", "How long that permission is remembered"],
  "timing-allow-origin": ["cross-origin", "Which sites may measure how fast this loads"],
  server: ["server", "The software that answered, if it tells the truth"],
  "x-powered-by": ["server", "The framework behind the page"],
  "x-generator": ["server", "The software that built the page"],
  "x-aspnet-version": ["server", "The ASP.NET version in use"],
  "x-served-by": ["server", "Which cache servers handled it"],
  "x-amz-cf-pop": ["server", "The CloudFront location that answered"],
  "x-amz-cf-id": ["server", "Amazon's id for this request"],
  "x-vercel-id": ["server", "Vercel's region and id for this request"],
  "x-request-id": ["server", "The site's own id for this request, useful in a support ticket"],
  "x-github-request-id": ["server", "GitHub's id for this request"],
  "cf-ray": ["server", "Cloudflare's id for this request, ending in the location that answered"],
  "server-timing": ["server", "How long the server spent, by its own account"],
  "x-runtime": ["server", "Seconds the app spent on this page"],
  "x-robots-tag": ["other", "What search engines may do with this page"],
  "x-ua-compatible": ["other", "Internet Explorer mode, no longer used"],
  "retry-after": ["other", "How long to wait before asking again"],
  "accept-ch": ["other", "Details the site asks the browser to send next time"],
  "critical-ch": ["other", "Details the site needs before it can answer well"],
  date: ["network", "When the server created this answer"],
  connection: ["network", "Whether the connection stays open"],
  "keep-alive": ["network", "How long an idle connection stays open"],
  "transfer-encoding": ["network", "The body is sent in pieces, size unknown in advance"],
  "alt-svc": ["network", "Other ways to reach this site"],
  via: ["network", "Proxies the answer passed through"],
  upgrade: ["network", "Protocols the server can switch to"],
  allow: ["network", "Methods the server accepts here"],
}

// platform ids nobody can read, named by their prefix
const PREFIXES: [RegExp, HeaderGroup, string][] = [
  [/^x-ratelimit-|^ratelimit/, "other", "How many requests are left before a limit"],
  [/^access-control-/, "cross-origin", "A rule for scripts on other sites"],
  [/^(?:x-)?[\w-]*cache(?:-status)?$/, "caching", "What a cache on the way did with it"],
  [/^cf-/, "server", "Set by Cloudflare"],
  [/^x-amz|^x-amzn/, "server", "Set by Amazon Web Services"],
  [/^x-vercel-/, "server", "Set by Vercel"],
  [/^x-(?:ms|azure)-/, "server", "Set by Microsoft Azure"],
  [/^x-goog-/, "server", "Set by Google Cloud"],
  [/^x-(?:akamai|check-cacheable)|^akamai-/, "server", "Set by Akamai"],
  [/^x-fastly-/, "server", "Set by Fastly"],
  [/^x-shopify-|^x-shop/, "server", "Set by Shopify"],
  [/^x-wp-|^x-pingback$/, "server", "Set by WordPress"],
  [/^x-github-/, "server", "Set by GitHub"],
]

export function headerInfo(name: string): { group: HeaderGroup; meaning: string | null } {
  const key = name.toLowerCase()
  const known = INFO[key]
  if (known) return { group: known[0], meaning: known[1] }
  const prefix = PREFIXES.find(([pattern]) => pattern.test(key))
  if (prefix) return { group: prefix[1], meaning: prefix[2] }
  return { group: "other", meaning: null }
}

// what this exact value says, where that is more useful than what the header is for
export function valueWords(
  name: string,
  value: string,
  now = Date.now(),
  host?: string | null
): string | null {
  switch (name.toLowerCase()) {
    case "strict-transport-security": {
      const hsts = parseHsts(value)
      if (typeof hsts === "string") return "Not valid, so browsers ignore it"
      if (hsts.maxAge === 0) return "Turns the https rule off"
      return `Browsers must use https for ${spanWords(hsts.maxAge)}${hsts.subdomains ? ", subdomains included" : ", on this name only"}${longForChrome(hsts) ? ". Chrome stops at 1 year" : ""}`
    }
    case "x-content-type-options":
      return /^\s*nosniff\s*(?:,|$)/i.test(value) ? null : "Not nosniff, so browsers ignore it"
    case "alt-svc":
      return /^clear$/i.test(value)
        ? "Forget the other ways to reach this site"
        : /\bh3\b/.test(value)
          ? "Also answers over HTTP/3"
          : null
    case "x-frame-options":
      return /^deny$/i.test(value)
        ? "No site may show this page in a frame"
        : /^sameorigin$/i.test(value)
          ? "Only this site may show the page in a frame"
          : null
    case "access-control-allow-origin":
      return value === "*"
        ? "Scripts on any site may read this"
        : value === "null"
          ? "Scripts without a site of their own may read this, such as those in a sandboxed frame"
          : `Scripts on ${value} may read this`
    case "set-cookie": {
      const cookie = parseCookie(value, now)
      if (!cookie) return null
      if (isRefused(cookie, host)) return "Browsers refuse this cookie"
      return isKept(cookie) ? null : "Deletes a cookie"
    }
    case "origin-agent-cluster":
      return /^\?0/.test(value) ? "Asks not to be kept apart from its sibling sites" : null
    case "content-disposition":
      return /^attachment/i.test(value) ? "Downloads instead of opening" : null
    case "x-robots-tag":
      return /noindex/i.test(value) ? "Asks search engines to leave this page out" : null
    case "accept-ranges":
      return /^none$/i.test(value) ? "Downloads cannot be resumed" : null
    case "x-xss-protection":
      return /^0/.test(value) ? "Turns off a filter browsers no longer have, as advised" : null
    default:
      return null
  }
}

export interface ExplainedField extends HeaderField {
  meaning: string | null
}

// why browsers do not act on this line, when the reason is not in the line itself
function overruled(
  field: HeaderField,
  block: ResponseBlock,
  connection: GradeContext
): string | null {
  const key = field.name.toLowerCase()
  if (key === "strict-transport-security") {
    if (connection.https === false) return "Sent over plain http, where browsers ignore it"
    if (isNameless(connection.host)) {
      return "Ignored, because this rule works for names only, not for a bare address"
    }
    if (connection.certificateOk === false) {
      return "Ignored, because browsers do not trust the certificate"
    }
  }
  if (key === "strict-transport-security" || key === "x-content-type-options") {
    const first = block.fields.find(({ name }) => name.toLowerCase() === key)
    return first === field ? null : "Ignored, because browsers read only the first of these"
  }
  if (/^cross-origin-(?:opener|embedder|resource)-policy$/.test(key)) {
    const found = assessBlock(block, connection).find((assessment) => assessment.key === key)
    return found?.verdict === "ineffective" ? found.detail.replace(/\.$/, "") : null
  }
  if (key === "access-control-allow-origin") {
    const fault = originFault(block)
    return fault && `${fault}, so browsers let no other site read this`
  }
  if (key === "location") {
    // a paste without a status line may still be a redirect
    return block.status === 0 || isRedirect(block.status)
      ? null
      : "Browsers do not follow it, because this answer is not a redirect"
  }
  if (key === "x-frame-options") {
    const policies = parsePolicies(fieldValues(block, "content-security-policy"))
    if (policies.some((policy) => sourcesFor(policy, "frame-ancestors"))) {
      return "Ignored, because the content policy has frame-ancestors"
    }
    return framingValues(fieldValues(block, key)).conflict
      ? "The values contradict each other, so browsers refuse every frame"
      : null
  }
  return null
}

export function groupFields(
  block: ResponseBlock,
  connection: GradeContext = {}
): { group: HeaderGroup; fields: ExplainedField[] }[] {
  const groups = new Map<HeaderGroup, ExplainedField[]>()
  for (const field of block.fields) {
    const { group, meaning } = headerInfo(field.name)
    const list = groups.get(group) ?? []
    list.push({
      ...field,
      meaning:
        overruled(field, block, connection) ??
        valueWords(field.name, field.value, sentAt(block), connection.host) ??
        meaning,
    })
    groups.set(group, list)
  }
  return (Object.keys(GROUP_LABEL) as HeaderGroup[]).flatMap((group) => {
    const fields = groups.get(group)
    return fields ? [{ group, fields }] : []
  })
}
