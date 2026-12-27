import type { Finding } from "@/lib/findings"
import {
  combinedFieldValue,
  fieldValues,
  firstFieldValue,
  hasField,
  type ResponseBlock,
} from "@/lib/http-header-parse"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { isAddress } from "@/lib/x509/names"

const STATUS: Record<number, [name: string, meaning: string]> = {
  200: ["OK", "the request worked"],
  201: ["Created", "something new was created"],
  202: ["Accepted", "the work was queued, not finished"],
  204: ["No Content", "it worked and there is nothing to show"],
  206: ["Partial Content", "only part of the file was sent"],
  300: ["Multiple Choices", "there are several versions to pick from"],
  301: ["Moved Permanently", "it moved for good"],
  302: ["Found", "it is somewhere else for now"],
  303: ["See Other", "the answer is at another address"],
  304: ["Not Modified", "the copy you already have is current"],
  307: ["Temporary Redirect", "it is somewhere else for now"],
  308: ["Permanent Redirect", "it moved for good"],
  400: ["Bad Request", "the server could not make sense of the request"],
  401: ["Unauthorized", "it asks for a sign-in"],
  403: ["Forbidden", "the server refuses to show it"],
  404: ["Not Found", "there is nothing at this address"],
  405: ["Method Not Allowed", "the server refuses this kind of request"],
  406: ["Not Acceptable", "the server has no version this client accepts"],
  408: ["Request Timeout", "the server gave up waiting"],
  410: ["Gone", "it was removed on purpose"],
  418: ["I'm a teapot", "the server is joking, or blocking bots politely"],
  421: ["Misdirected Request", "this server does not serve that name"],
  425: ["Too Early", "the server wants the request repeated"],
  429: ["Too Many Requests", "the server is rate limiting this client"],
  431: ["Request Header Fields Too Large", "the request headers were too big"],
  451: ["Unavailable For Legal Reasons", "it is blocked for legal reasons"],
  500: ["Internal Server Error", "the server failed"],
  501: ["Not Implemented", "the server does not support this request"],
  502: ["Bad Gateway", "the front server got no usable answer from the one behind it"],
  503: ["Service Unavailable", "the server is overloaded, down for work, or blocking bots"],
  504: ["Gateway Timeout", "the front server waited too long for the one behind it"],
  520: ["Unknown Error", "Cloudflare got an answer from the site's server it could not use"],
  521: ["Web Server Is Down", "the site's server refused Cloudflare's connection"],
  522: ["Connection Timed Out", "Cloudflare could not reach the site's server in time"],
  523: ["Origin Is Unreachable", "Cloudflare has no route to the site's server"],
  524: ["A Timeout Occurred", "the site's server took too long to answer Cloudflare"],
  525: ["SSL Handshake Failed", "Cloudflare and the site's server could not agree on TLS"],
  526: ["Invalid SSL Certificate", "Cloudflare does not trust the site server's certificate"],
}

export function statusWords(status: number, sent = ""): { name: string; meaning: string } {
  const known = STATUS[status]
  if (known) return { name: known[0], meaning: known[1] }
  const kinds = [
    "an interim answer",
    "a success",
    "a redirect",
    "an error on the asking side",
    "an error on the server",
  ]
  return { name: sent, meaning: kinds[Math.floor(status / 100) - 1] ?? "not a standard code" }
}

// "404 Not Found", also when http/2 left the words out
export const statusName = ({ status, statusText }: ResponseBlock): string =>
  `${status} ${statusWords(status, statusText).name}`.trim()

const UNITS: [seconds: number, name: string][] = [
  [31536000, "year"],
  [2592000, "month"],
  [86400, "day"],
  [3600, "hour"],
  [60, "minute"],
  [1, "second"],
]

export function spanWords(seconds: number): string {
  if (seconds <= 0) return "0 seconds"
  // 90 days reads better than 3 months
  const [size, name] =
    seconds % 86400 === 0 && seconds < 31536000
      ? ([86400, "day"] as const)
      : (UNITS.find(([unit]) => seconds >= unit) ?? UNITS[UNITS.length - 1])
  const count = Math.round((seconds / size) * 10) / 10
  const whole = Math.abs(count - Math.round(count)) < 0.05 ? Math.round(count) : count
  return `${whole} ${name}${whole === 1 ? "" : "s"}`
}

// ---- who answered

export type ServerRole = "CDN" | "Host" | "Server" | "App"

export interface ServerClue {
  name: string
  role: ServerRole
  // the header line it rests on
  evidence: string
  // a detail worth saying, such as the edge location
  note?: string
}

type Rule = [name: string, role: ServerRole, header: string, value?: RegExp]

const RULES: Rule[] = [
  ["Cloudflare", "CDN", "cf-ray"],
  ["Cloudflare", "CDN", "server", /^cloudflare/i],
  ["Amazon CloudFront", "CDN", "x-amz-cf-id"],
  ["Amazon CloudFront", "CDN", "via", /cloudfront/i],
  ["Fastly", "CDN", "x-fastly-request-id"],
  ["Fastly", "CDN", "x-served-by", /^cache-/i],
  ["Akamai", "CDN", "server", /akamai/i],
  ["Akamai", "CDN", "akamai-grn"],
  ["Akamai", "CDN", "x-akamai-transformed"],
  ["Akamai", "CDN", "x-akamai-request-id"],
  ["Azure Front Door", "CDN", "x-azure-ref"],
  ["Bunny CDN", "CDN", "server", /^bunnycdn/i],
  ["Bunny CDN", "CDN", "cdn-pullzone"],
  ["KeyCDN", "CDN", "server", /^keycdn/i],
  ["Imperva", "CDN", "x-iinfo"],
  ["Sucuri", "CDN", "x-sucuri-id"],
  ["Google Cloud", "CDN", "via", /\b1\.1 google\b/i],
  ["Vercel", "Host", "x-vercel-id"],
  ["Vercel", "Host", "server", /^vercel/i],
  ["Netlify", "Host", "x-nf-request-id"],
  ["Netlify", "Host", "server", /^netlify/i],
  // pages spells its own name in capitals, and the site and its api do not
  ["GitHub Pages", "Host", "server", /^GitHub\.com$/],
  ["GitHub", "Host", "server", /^github\.com$/],
  ["GitHub", "Host", "x-github-request-id"],
  ["GitLab Pages", "Host", "gitlab-lb"],
  ["Firebase Hosting", "Host", "x-served-by", /firebase/i],
  ["Fly.io", "Host", "fly-request-id"],
  ["Render", "Host", "x-render-origin-server"],
  ["Heroku", "Host", "via", /vegur|heroku/i],
  ["Railway", "Host", "x-railway-request-id"],
  ["Amazon S3", "Host", "server", /^amazons3/i],
  ["AWS load balancer", "Host", "server", /^awselb/i],
  ["Amazon API Gateway", "Host", "x-amzn-requestid"],
  ["Google", "Host", "server", /^(?:gws|esf|google frontend|sffe|gse)$/i],
  ["Shopify", "Host", "x-shopify-stage"],
  ["Shopify", "Host", "powered-by", /shopify/i],
  ["Wix", "Host", "x-wix-request-id"],
  ["Squarespace", "Host", "server", /^squarespace/i],
  ["WP Engine", "Host", "x-powered-by", /wp engine/i],
  ["WordPress", "App", "link", /api\.w\.org/i],
  ["WordPress", "App", "x-pingback"],
  ["Drupal", "App", "x-generator", /drupal/i],
  ["Drupal", "App", "x-drupal-cache"],
  ["Next.js", "App", "x-powered-by", /next\.js/i],
  ["Next.js", "App", "x-nextjs-cache"],
  ["Nuxt", "App", "x-powered-by", /nuxt/i],
  ["PHP", "App", "x-powered-by", /php/i],
  ["ASP.NET", "App", "x-aspnet-version"],
  ["ASP.NET", "App", "x-powered-by", /asp\.net/i],
  ["Express", "App", "x-powered-by", /express/i],
  ["Varnish", "Server", "via", /varnish/i],
  ["Varnish", "Server", "x-varnish"],
  ["nginx", "Server", "server", /^nginx/i],
  ["OpenResty", "Server", "server", /^openresty/i],
  ["Apache Traffic Server", "Server", "server", /^ATS\b/],
  ["Apache", "Server", "server", /^apache/i],
  ["Caddy", "Server", "server", /^caddy/i],
  ["Caddy", "Server", "via", /\bcaddy\b/i],
  ["Microsoft IIS", "Server", "server", /microsoft-iis/i],
  ["LiteSpeed", "Server", "server", /litespeed/i],
  ["Envoy", "Server", "server", /envoy/i],
  ["Traefik", "Server", "server", /traefik/i],
  ["gunicorn", "Server", "server", /gunicorn/i],
  ["Kestrel", "Server", "server", /kestrel/i],
  ["Jetty", "Server", "server", /jetty/i],
  ["Tomcat", "Server", "server", /tomcat|coyote/i],
]

const ROLE_ORDER: ServerRole[] = ["CDN", "Host", "Server", "App"]

export function detectServers(block: ResponseBlock): ServerClue[] {
  const found = new Map<string, ServerClue>()
  for (const [name, role, header, value] of RULES) {
    const line = fieldValues(block, header).find((entry) => !value || value.test(entry))
    if (line === undefined || found.has(name)) continue
    found.set(name, { name, role, evidence: `${header}: ${line.slice(0, 120)}` })
  }
  if (found.has("GitHub Pages")) found.delete("GitHub")

  const edge =
    /-([A-Z]{3})$/.exec(firstFieldValue(block, "cf-ray") ?? "")?.[1] ??
    /^([A-Z]{3})\d/.exec(firstFieldValue(block, "x-amz-cf-pop") ?? "")?.[1]
  const cdn = found.get("Cloudflare") ?? found.get("Amazon CloudFront")
  if (cdn && edge) cdn.note = `answered from its ${edge} location`

  if (found.size === 0) {
    const server = firstFieldValue(block, "server")
    if (server) found.set(server, { name: server, role: "Server", evidence: `server: ${server}` })
  }
  return [...found.values()].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role))
}

// ---- caching, rfc 9111

export type CacheHit = "hit" | "miss" | "bypass" | "unknown"

export interface CacheStory {
  hit: CacheHit
  // whether this answer came out of a shared cache, and how we know
  served: string
  // what browsers and shared caches may do with it
  browser: string
  shared: string
  rows: { header: string; value: string; meaning: string }[]
}

export function cacheDirectives(
  block: ResponseBlock,
  header = "cache-control"
): Map<string, string> {
  const directives = new Map<string, string>()
  const text = combinedFieldValue(block, header) ?? ""
  for (const match of text.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|([^\s,;]+)))?/g)) {
    const name = match[1].toLowerCase()
    if (!directives.has(name)) directives.set(name, match[2] ?? match[3] ?? "")
  }
  return directives
}

// rfc 9111 5.2.2.4 and 5.2.2.7: with header names as a value, the rule is about those headers only
const appliesToAll = (rules: Map<string, string>, name: "no-cache" | "private") =>
  rules.get(name) === ""

const wholeSeconds = (text: string | undefined): number | null =>
  text !== undefined && /^\d+$/.test(text.trim()) ? Number(text) : null

const CLOUDFLARE_STATUS: Record<string, [CacheHit, string]> = {
  HIT: ["hit", "Cloudflare served its stored copy"],
  STALE: ["hit", "Cloudflare served an expired copy because it could not reach the site"],
  UPDATING: ["hit", "Cloudflare served an expired copy while it fetches a new one"],
  REVALIDATED: ["hit", "Cloudflare checked its copy with the site and it was still current"],
  MISS: ["miss", "Cloudflare had no copy yet and fetched it from the site"],
  EXPIRED: ["miss", "Cloudflare's copy had expired, so it fetched a new one"],
  BYPASS: ["bypass", "the site told Cloudflare not to cache this"],
  DYNAMIC: ["bypass", "Cloudflare does not cache this kind of page unless a rule tells it to"],
  NONE: ["bypass", "Cloudflare did not consider this answer for its cache"],
}

const CACHE_HEADERS = [
  "x-vercel-cache",
  "cache-status",
  "cdn-cache",
  "x-nextjs-cache",
  "x-proxy-cache",
  "x-cache-status",
  "x-drupal-cache",
  "x-litespeed-cache",
  "x-cache",
]

function servedFrom(block: ResponseBlock): { hit: CacheHit; served: string } {
  const told: { hit: CacheHit; served: string }[] = []
  const cloudflare = firstFieldValue(block, "cf-cache-status")?.toUpperCase()
  const known = cloudflare && CLOUDFLARE_STATUS[cloudflare]
  if (known) told.push({ hit: known[0], served: `${known[1]} (cf-cache-status: ${cloudflare}).` })
  for (const header of CACHE_HEADERS) {
    const value = combinedFieldValue(block, header)
    if (!value) continue
    const evidence = `(${header}: ${value.slice(0, 80)})`
    // rfc 9211 2.2: fwd means the site was asked, whatever the reason after it
    const forwarded = /;\s*fwd=/i.test(value) && !/;\s*hit\b/i.test(value)
    // for vercel and next.js this word means the page was built again, for nginx a copy still good
    const rebuilt = /^x-(?:vercel|nextjs)-cache$/.test(header) && /^revalidated$/i.test(value)
    // fastly lists every layer; one hit anywhere means the site itself was not asked
    if (
      !forwarded &&
      !rebuilt &&
      /\b(?:refresh)?hit\b|tcp_\w*hit|prerender|stale|revalidated|updating/i.test(value)
    ) {
      told.push({ hit: "hit", served: `Served from a shared cache ${evidence}.` })
    } else if (/\bbypass\b|\bpass\b|dynamic|no_?cache|no_?store/i.test(value)) {
      told.push({
        hit: "bypass",
        served: `The shared cache was told to skip this one ${evidence}.`,
      })
    } else if (rebuilt || /miss|expired|fwd=/i.test(value)) {
      told.push({
        hit: "miss",
        served: `The shared cache had no copy it could use and asked the site ${evidence}.`,
      })
    }
  }
  const age = wholeSeconds(firstFieldValue(block, "age"))
  if (age !== null && age > 0) {
    told.push({ hit: "hit", served: `Served from a cache that has held it for ${spanWords(age)}.` })
  }
  // caches stand in a row, so the front one may pass on what another had stored
  return (
    told.find(({ hit }) => hit === "hit") ??
    told[0] ?? {
      hit: "unknown",
      served: "Nothing in the headers says whether a shared cache was involved.",
    }
  )
}

// rfc 9111 5.3: anything that is not a date, usually "0" or "-1", means already expired
const isHttpDate = (text: string) => /[a-z]{3}/i.test(text) && !Number.isNaN(Date.parse(text))

// chrome and firefox read an expiry date by the server's own clock, and a paste may be days old
export function sentAt(block: ResponseBlock): number {
  const date = firstFieldValue(block, "date") ?? ""
  return isHttpDate(date) ? Date.parse(date) : Date.now()
}

// run in chromium, firefox and webkit: what each does with a status that names no lifetime
const GUESSED = new Set([0, 200, 203, 204, 206, 304])
const REMEMBERED = new Set([300, 301, 308, 410])

function unnamedLifetime(block: ResponseBlock, age: number, mustRevalidate: boolean): string {
  const { status } = block
  if (REMEMBERED.has(status)) {
    return `No lifetime is given, but some browsers keep a ${status} answer and do not ask again.`
  }
  const modified = firstFieldValue(block, "last-modified") ?? ""
  // rfc 9111 4.2.2 suggests a tenth of the time since the last change
  const guess = isHttpDate(modified)
    ? Math.round((sentAt(block) - Date.parse(modified)) / 10000)
    : 0
  if (guess <= 0) {
    return "No lifetime is given and there is nothing to guess from, so browsers ask the server each time."
  }
  if (!GUESSED.has(status)) {
    return `No lifetime is given, and most browsers do not guess one for a ${status} answer, so they ask the server each time.`
  }
  const guessed = `No lifetime is given, so browsers guess from Last-Modified: often about ${spanWords(guess)}`
  if (guess <= age) return `${guessed}. This copy is already older than that, so they check first.`
  const week = guess > 7 * 86400 ? " Firefox stops at 7 days." : ""
  return `${guessed}.${week}${mustRevalidate ? " Chrome does not guess for a page marked must-revalidate." : ""}`
}

// rfc 9111 4.1: with * in the list, no stored copy ever matches a request
const variesOnAll = (vary: string) => vary.split(/\s*,\s*/).includes("*")
const ALWAYS_ASK = "CDNs that follow the standard have to ask the site each time."

// rfc 5861 3, and rfc 9111 4.2.4 for the rules that forbid it
function staleSeconds(rules: Map<string, string>, shared = false): number {
  const forbidden =
    appliesToAll(rules, "no-cache") ||
    rules.has("must-revalidate") ||
    (shared && (rules.has("proxy-revalidate") || rules.has("s-maxage")))
  return forbidden ? 0 : (wholeSeconds(rules.get("stale-while-revalidate")) ?? 0)
}

// what cdns do with an answer that is never fresh
function neverFresh(rules: Map<string, string>): string {
  const stale = staleSeconds(rules, true)
  return stale > 0
    ? `may store it, and for ${spanWords(stale)} they may hand out the old copy while they fetch a new one. Some check with the site first.`
    : "may store it but have to check with the site before reusing it."
}

// rfc 9213 and the older edge architecture note: these replace cache-control for cdns that know them
function cdnRules(block: ResponseBlock, neverMatches: boolean): string | null {
  for (const header of ["cdn-cache-control", "surrogate-control"]) {
    const rules = cacheDirectives(block, header)
    // surrogate-control may name processing only, and then it says nothing about storing
    const speaks =
      header === "cdn-cache-control"
        ? rules.size > 0
        : rules.has("no-store") || rules.has("max-age")
    if (!speaks) continue
    // surrogate-control: max-age=30+60 is 30 seconds fresh, then 60 stale
    const ttl =
      wholeSeconds(rules.get("s-maxage")) ?? wholeSeconds(rules.get("max-age")?.split("+")[0])
    if (rules.has("no-store") || appliesToAll(rules, "private")) {
      return `CDNs that read ${header} must not keep a copy.`
    }
    if (neverMatches) return ALWAYS_ASK
    if (appliesToAll(rules, "no-cache") || ttl === 0) {
      return `CDNs that read ${header} ${neverFresh(rules)}`
    }
    return ttl === null
      ? `${header} gives CDNs no lifetime, so each follows its own default.`
      : `CDNs may reuse it for ${spanWords(ttl)} (${header}).`
  }
  return null
}

// who does not go by the lifetime, run in chromium, firefox and webkit
function exceptions(block: ResponseBlock, immutable: boolean): string {
  const { status } = block
  if (status >= 400 && status !== 410) {
    const who = status === 401 ? "Chrome and Firefox ask" : "Firefox asks"
    return ` ${who} again each time, because the answer is an error.`
  }
  // reloading the page itself asks the server all the same, except in firefox
  const page = /html/i.test(firstFieldValue(block, "content-type") ?? "")
  return immutable && !page
    ? " Reloading a page that uses it does not check it either, because it is marked immutable."
    : ""
}

export function explainCache(block: ResponseBlock): CacheStory {
  const cc = cacheDirectives(block)
  const age = wholeSeconds(firstFieldValue(block, "age")) ?? 0
  const maxAge = wholeSeconds(cc.get("max-age"))
  const expires = firstFieldValue(block, "expires")
  const expiresIn =
    expires === undefined
      ? null
      : isHttpDate(expires)
        ? Math.max(0, (Date.parse(expires) - sentAt(block)) / 1000)
        : 0
  const ttl = maxAge ?? expiresIn
  const sharedTtl = wholeSeconds(cc.get("s-maxage")) ?? ttl
  const validator = hasField(block, "etag") || hasField(block, "last-modified")
  const neverMatches = variesOnAll(combinedFieldValue(block, "vary") ?? "")
  const inPart = (name: "no-cache" | "private") =>
    cc.get(name) ? `${name}="${cc.get(name)}"` : null
  // chromium, firefox and webkit all obey it, whatever lifetime stands beside it
  const pragma = cacheDirectives(block, "pragma").has("no-cache")

  const recheck = validator
    ? "Browsers keep a copy but ask the server before each use, and download it again only if it changed."
    : "Browsers ask the server before each use, and with no ETag or Last-Modified to compare they download all of it again."

  const stale = staleSeconds(cc)
  let browser: string
  if (cc.has("no-store")) {
    browser = "Browsers must not keep a copy, so every visit downloads it again."
  } else if (neverMatches) {
    browser = "Vary: * means a stored copy never matches, so browsers ask the server every time."
  } else if (ttl === 0 && stale > 0 && !pragma) {
    // firefox does this, chrome only for files inside a page, safari never
    browser = `For ${spanWords(stale)}, some browsers show their copy at once and load a new one behind it. Others ask the server before each use.`
  } else if (appliesToAll(cc, "no-cache") || ttl === 0) {
    browser = recheck
  } else if (pragma) {
    browser = `${recheck} That is because of pragma: no-cache.${cc.has("immutable") && ttl !== null && ttl > age ? " Firefox does not ask, because the answer is marked immutable." : ""}`
  } else if (ttl !== null) {
    const left = ttl - age
    const fresh =
      left <= 0
        ? `It may be reused for ${spanWords(ttl)}, but this copy is already older than that${stale > 0 ? ". Some browsers still show it and load a new one behind it, others check first." : ", so browsers check first."}`
        : `Browsers reuse it for ${spanWords(left)} without asking the server.`
    const spent =
      left > 0 && age > 0 ? ` It was allowed ${spanWords(ttl)} and is ${spanWords(age)} old.` : ""
    browser = `${fresh}${spent}${left > 0 ? exceptions(block, cc.has("immutable")) : ""}`
  } else if (cc.has("max-age")) {
    // -1 is a guess to firefox and expired to the others, and all three take 600.5
    browser =
      "max-age is not a whole number of seconds, so browsers do not agree on how long to keep it."
  } else {
    browser = unnamedLifetime(block, age, cc.has("must-revalidate"))
  }
  const reused = !cc.has("no-store") && !neverMatches && !pragma && ttl !== 0
  if (inPart("no-cache") && reused && !/each time|check first/.test(browser)) {
    browser += ` Some check every time all the same, because of ${inPart("no-cache")}.`
  }

  let shared: string
  const forCdns = cdnRules(block, neverMatches)
  if (forCdns) shared = forCdns
  else if (cc.has("no-store")) shared = "CDNs and proxies must not keep a copy either."
  else if (appliesToAll(cc, "private"))
    shared = "It is marked private, so CDNs and proxies must not keep it."
  else if (neverMatches) shared = ALWAYS_ASK
  else if (appliesToAll(cc, "no-cache") || sharedTtl === 0) shared = `CDNs ${neverFresh(cc)}`
  else {
    shared =
      sharedTtl === null
        ? "Nothing tells CDNs how long to keep it, so each follows its own default."
        : `CDNs may reuse it for ${spanWords(sharedTtl)}${cc.has("s-maxage") ? " (s-maxage)" : ""}.`
    const read = inPart("private") ?? inPart("no-cache")
    if (read) {
      shared += ` Many read ${read} as a rule for the whole answer and ${inPart("private") ? "keep no copy" : "check with the site each time"}.`
    }
  }

  return { ...servedFrom(block), browser, shared, rows: cacheRows(block, maxAge !== null) }
}

const DIRECTIVE_WORDS: Record<string, string> = {
  "no-store": "nobody may keep a copy",
  "no-cache": "a copy must be checked before every use",
  private: "only the visitor's own browser may keep it",
  public: "any cache may keep it",
  "must-revalidate": "an expired copy may not be used without checking",
  "proxy-revalidate": "shared caches may not use an expired copy without checking",
  "no-transform": "proxies may not recompress or change it",
  immutable: "it will never change at this address",
  "must-understand": "caches that do not know the status code may not store it",
}

const PARTIAL_WORDS: Record<string, (headers: string) => string> = {
  "no-cache": (headers) => `a copy may be used, but not its ${headers} without checking first`,
  private: (headers) => `shared caches may not keep its ${headers}`,
}

const TIMED_WORDS: Record<string, string> = {
  "max-age": "fresh for",
  "s-maxage": "fresh in shared caches for",
  "stale-while-revalidate": "an expired copy may be shown while a new one loads, for",
  "stale-if-error": "an expired copy may be used when the server fails, for",
}

export function cacheControlWords(block: ResponseBlock): string {
  return [...cacheDirectives(block)]
    .map(([name, value]) => {
      const seconds = wholeSeconds(value)
      if (TIMED_WORDS[name]) {
        return seconds === null
          ? `${name} has no valid number of seconds`
          : `${TIMED_WORDS[name]} ${spanWords(seconds)}`
      }
      if (value && PARTIAL_WORDS[name]) return PARTIAL_WORDS[name](value.toLowerCase())
      return DIRECTIVE_WORDS[name] ?? `${name} is not a standard directive`
    })
    .join("; ")
}

function cacheRows(block: ResponseBlock, hasMaxAge: boolean): CacheStory["rows"] {
  const meanings: [string, (value: string) => string][] = [
    ["cache-control", () => cacheControlWords(block)],
    [
      "expires",
      (value) =>
        hasMaxAge
          ? "ignored, because max-age wins"
          : isHttpDate(value)
            ? "the moment a copy stops being fresh"
            : "not a date, which counts as already expired",
    ],
    ["age", (value) => `held by a cache for ${spanWords(wholeSeconds(value) ?? 0)}`],
    [
      "etag",
      (value) =>
        value.startsWith("W/")
          ? "a weak version tag: equal in meaning, maybe not byte for byte"
          : "a version tag, so an unchanged page costs almost nothing to check",
    ],
    [
      "last-modified",
      () => "when it last changed; browsers send it back to ask if it changed since",
    ],
    [
      "vary",
      (value) =>
        variesOnAll(value)
          ? "no stored copy ever matches"
          : `a separate copy is kept for each value of ${value}`,
    ],
    [
      "pragma",
      (value) =>
        /no-cache/i.test(value)
          ? "an old http/1.0 switch that still makes browsers check before each use"
          : "an old http/1.0 switch, and browsers know only no-cache in it",
    ],
    ["cdn-cache-control", () => "caching rules only CDNs read"],
    ["surrogate-control", () => "caching rules only CDNs read"],
  ]
  return meanings.flatMap(([header, meaning]) => {
    const value = combinedFieldValue(block, header)
    return value === undefined ? [] : [{ header, value, meaning: meaning(value) }]
  })
}

// ---- compression

const ENCODINGS: Record<string, string> = {
  br: "Brotli",
  gzip: "gzip",
  "x-gzip": "gzip",
  deflate: "deflate",
  zstd: "Zstandard",
  dcb: "Brotli with a shared dictionary",
  dcz: "Zstandard with a shared dictionary",
}

const COMPRESSIBLE =
  /^(?:text\/|application\/(?:json|javascript|xml|[\w.]+\+(?:json|xml))|image\/svg)/i

export type Compression =
  | { state: "on"; name: string }
  | { state: "off" }
  // images, video and archives are compressed already
  | { state: "pointless" }
  | { state: "unknown" }

export function compressionOf(block: ResponseBlock): Compression {
  const encoding = firstFieldValue(block, "content-encoding")?.trim().toLowerCase()
  if (encoding && encoding !== "identity") {
    return { state: "on", name: ENCODINGS[encoding] ?? encoding }
  }
  const type = firstFieldValue(block, "content-type")
  if (!type || block.status < 200 || block.status >= 300) return { state: "unknown" }
  if (!COMPRESSIBLE.test(type)) return { state: "pointless" }
  const length = wholeSeconds(firstFieldValue(block, "content-length"))
  // under one packet there is nothing to win
  return length !== null && length < 1400 ? { state: "pointless" } : { state: "off" }
}

// ---- cookies, rfc 6265bis

export interface Cookie {
  name: string
  secure: boolean
  httpOnly: boolean
  // as sent, so a typo stays visible; null when absent
  sameSite: string | null
  // null ends with the browser session
  lifetime: number | null
  domain: string | null
  path: string | null
  partitioned: boolean
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")

// rfc 6265 5.1.1: in any order, but a date without a day, month, year and time of day is ignored
function cookieDate(text: string): number | null {
  let time: number[] | undefined
  let day: number | undefined
  let month: number | undefined
  let year: number | undefined
  for (const token of text.split(/[\t -/;-@[-`{-~]+/)) {
    const clock = time ? null : /^(\d{1,2}):(\d{1,2}):(\d{1,2})(?!\d)/.exec(token)
    const digits = Number(/^\d{1,4}(?!\d)/.exec(token)?.[0] ?? NaN)
    const named = MONTHS.indexOf(token.slice(0, 3).toLowerCase())
    if (clock) time = clock.slice(1).map(Number)
    else if (day === undefined && /^\d{1,2}(?!\d)/.test(token)) day = digits
    else if (month === undefined && named >= 0) month = named
    else if (year === undefined && /^\d{2,4}(?!\d)/.test(token)) {
      year = digits + (digits < 70 ? 2000 : digits < 100 ? 1900 : 0)
    }
  }
  if (!time || !day || day > 31 || month === undefined || year === undefined || year < 1601) {
    return null
  }
  const [hours, minutes, seconds] = time
  if (hours > 23 || minutes > 59 || seconds > 59) return null
  return Date.UTC(year, month, day, hours, minutes, seconds)
}

export function parseCookie(line: string, now = Date.now()): Cookie | null {
  const [pair, ...rest] = line.split(";")
  const name = pair.split("=")[0].trim()
  if (!name || !pair.includes("=")) return null
  const attributes = new Map(
    rest.map((part) => {
      const [key, ...value] = part.split("=")
      return [key.trim().toLowerCase(), value.join("=").trim()] as const
    })
  )
  const maxAge = attributes.get("max-age")
  const expires = attributes.get("expires")
  const until = expires ? cookieDate(expires) : null
  return {
    name,
    secure: attributes.has("secure"),
    httpOnly: attributes.has("httponly"),
    sameSite: attributes.get("samesite") ?? null,
    // rfc 6265 5.3: max-age wins over expires
    lifetime:
      maxAge && /^-?\d+$/.test(maxAge)
        ? Number(maxAge)
        : until === null
          ? null
          : Math.round((until - now) / 1000),
    domain: attributes.get("domain")?.replace(/^\./, "") || null,
    path: attributes.get("path") || null,
    partitioned: attributes.has("partitioned"),
  }
}

export function cookiesOf(block: ResponseBlock, now = sentAt(block)): Cookie[] {
  return fieldValues(block, "set-cookie").flatMap((line) => parseCookie(line, now) ?? [])
}

// a server clears a cookie by sending it again already expired
export const isKept = (cookie: Cookie): boolean => cookie.lifetime === null || cookie.lifetime > 0

// rfc 6265bis 5.7: a name can demand flags, in any case, and without them the cookie is not stored
const breaksPrefix = ({ name, secure, domain, path }: Cookie): boolean =>
  /^__(?:host|secure)-/i.test(name) &&
  (!secure || (/^__host-/i.test(name) && (domain !== null || path !== "/")))

// the widest name a cookie from this host can be for; an address has none above it
const widest = (host: string): string =>
  isAddress(host.replace(/^\[|\]$/g, "")) ? host : registrableDomain(host)

// rfc 6265 5.3, steps 5 and 6: the host itself, or a parent of it that is no public suffix
function isForeign({ domain }: Cookie, host: string | null | undefined): boolean {
  if (!domain || !host) return false
  const [wanted, own] = [domain.toLowerCase(), host.toLowerCase()]
  if (wanted === own) return false
  return !own.endsWith(`.${wanted}`) || !`.${wanted}`.endsWith(`.${widest(own)}`)
}

export const isRefused = (cookie: Cookie, host: string | null | undefined): boolean =>
  breaksPrefix(cookie) || isForeign(cookie, host)

// the same name test mdn observatory uses, and like it, heroku's routing cookie does not count
export const isSessionCookie = (cookie: Cookie): boolean =>
  /login|sess/i.test(cookie.name) && cookie.name !== "heroku-session-affinity"

// how many of the names a cookie goes to are kept off plain http by the site's own hsts
export type HstsReach = "all" | "some" | "none"

export function cookieFindings(
  sent: readonly Cookie[],
  reach: (cookie: Cookie) => HstsReach = () => "none",
  host?: string | null
): Finding[] {
  const cookies = sent.filter(isKept)
  const list = (matches: readonly Cookie[]) => matches.map((cookie) => cookie.name).join(", ")
  const some = (matches: readonly Cookie[], finding: Omit<Finding, "evidence">): Finding[] =>
    matches.length > 0 ? [{ ...finding, evidence: list(matches) }] : []

  const known = (value: string) => /^(?:strict|lax|none)$/i.test(value)
  const stored = cookies.filter((cookie) => !isRefused(cookie, host))
  const bare = (wanted: HstsReach) =>
    stored.filter((cookie) => !cookie.secure && reach(cookie) === wanted)
  return [
    ...some(
      stored.filter((cookie) => /^none$/i.test(cookie.sameSite ?? "") && !cookie.secure),
      {
        id: "cookie-none-insecure",
        severity: "broken",
        title: "Chrome and Firefox throw away cookies with SameSite=None but no Secure",
        why: "They only accept SameSite=None together with Secure. Safari may keep such a cookie.",
        fix: "SameSite=None; Secure",
      }
    ),
    ...some(cookies.filter(breaksPrefix), {
      id: "cookie-prefix",
      severity: "broken",
      title: "Cookies whose name promises more than they set are thrown away",
      why: "__Secure- needs Secure. __Host- also needs Path=/ and no Domain.",
    }),
    ...(host
      ? some(
          cookies.filter((cookie) => isForeign(cookie, host)),
          {
            id: "cookie-domain",
            severity: "broken",
            title: "Cookies for another domain are thrown away",
            why: `From ${host}, browsers accept only a Domain of ${host}${widest(host) === host ? "" : ` or a parent up to ${widest(host)}`}. Leave Domain out to keep the cookie on this name.`,
          }
        )
      : []),
    ...some(
      stored.filter((cookie) => cookie.sameSite !== null && !known(cookie.sameSite)),
      {
        id: "cookie-samesite-invalid",
        severity: "improve",
        title: "Cookies have a SameSite value browsers do not know",
        why: "Chrome treats them as Lax. Firefox and Safari also send them with requests from other sites. Use Strict, Lax or None.",
      }
    ),
    ...some(
      stored.filter((cookie) => isSessionCookie(cookie) && !cookie.httpOnly),
      {
        id: "cookie-session-script",
        severity: "risk",
        title: "Scripts can read what looks like a login cookie",
        why: "Without HttpOnly, one injected script is enough to steal the session.",
        fix: "HttpOnly",
      }
    ),
    ...some(bare("none"), {
      id: "cookie-insecure",
      severity: "risk",
      title: "Cookies are also sent over plain http",
      why: "Without Secure, anyone on the path can read them when a page is opened over http.",
      fix: "Secure",
    }),
    ...some(bare("some"), {
      id: "cookie-https-gap",
      severity: "risk",
      title: "The https rule does not cover every name these cookies go to",
      why: "Their Domain sends them to other names as well, and this site's Strict-Transport-Security does not reach those. Secure protects them always.",
      fix: "Secure",
    }),
    ...some(bare("all"), {
      id: "cookie-https-rule",
      severity: "improve",
      title: "Only the https rule keeps these cookies private",
      why: "Strict-Transport-Security protects them after a first visit. Secure protects them always.",
      fix: "Secure",
    }),
  ]
}

// ---- things worth a look that no other section covers

function isOrigin(text: string): boolean {
  // apps and browser extensions have schemes of their own
  if (!/^https?:/i.test(text)) return /^[a-z][a-z\d+.-]*:\/\/[^\s/?#@*]*$/.test(text)
  try {
    return new URL(text).origin === text && !text.includes("*")
  } catch {
    return false
  }
}

// fetch, "cors check": all lines joined have to be *, or the asking origin letter for letter
export function originFault(block: ResponseBlock): string | null {
  const origin = combinedFieldValue(block, "access-control-allow-origin")
  if (origin === undefined || ["*", "null"].includes(origin)) return null
  if (origin.includes(",")) return "More than one value"
  return isOrigin(origin) ? null : "Not an exact origin such as https://example.com"
}

export interface ResponseContext {
  // whether whoever asked offered to accept compression; curl does not by default
  askedCompressed: boolean
}

export function responseFindings(
  block: ResponseBlock,
  { askedCompressed }: ResponseContext
): Finding[] {
  const findings: Finding[] = []
  if (/^challenge$/i.test(firstFieldValue(block, "cf-mitigated") ?? "")) {
    findings.push({
      id: "challenge",
      severity: "unknown",
      title: "Cloudflare answered with a bot check, not the page",
      evidence: "cf-mitigated: challenge",
      why: "These headers describe the check. Open the site and copy the headers from the browser's network panel to see the real ones.",
    })
  }

  const shareable = ["Cache-Control", "CDN-Cache-Control"].find((header) => {
    const rules = cacheDirectives(block, header)
    const spared = (name: "no-cache" | "private") =>
      /(?:^|[\s,])set-cookie(?:$|[\s,])/i.test(rules.get(name) ?? "")
    return (
      !rules.has("no-store") &&
      !appliesToAll(rules, "private") &&
      !spared("private") &&
      !spared("no-cache") &&
      (rules.has("public") ||
        (wholeSeconds(rules.get("s-maxage") ?? rules.get("max-age")) ?? 0) > 0)
    )
  })
  if (shareable && cookiesOf(block).some(isKept)) {
    findings.push({
      id: "cached-cookie",
      severity: "risk",
      title: "Shared caches may keep an answer that sets cookies",
      evidence: `${shareable.toLowerCase()}: ${combinedFieldValue(block, shareable)}`,
      why: "A cache that stores the cookie with the page can hand one visitor's cookie to the next.",
      fix: `${shareable}: private`,
    })
  }

  if (compressionOf(block).state === "off" && askedCompressed) {
    findings.push({
      id: "uncompressed",
      severity: "improve",
      title: "Text is sent without compression",
      evidence: `content-type: ${firstFieldValue(block, "content-type")}`,
      why: "HTML, CSS, scripts and JSON shrink to a fraction of their size with Brotli or gzip.",
    })
  }

  const fault = originFault(block)
  if (fault) {
    findings.push({
      id: "cors-origin",
      severity: "broken",
      title: "Scripts on other sites cannot read this",
      evidence: `access-control-allow-origin: ${combinedFieldValue(block, "access-control-allow-origin")}`,
      why: `${fault}. Browsers accept a single *, or the exact origin that asks, without a slash at the end.`,
    })
  }

  if (
    combinedFieldValue(block, "access-control-allow-origin") === "*" &&
    /^true$/i.test(firstFieldValue(block, "access-control-allow-credentials") ?? "")
  ) {
    findings.push({
      id: "cors-credentials",
      severity: "broken",
      title: "Cross-origin requests with cookies will fail",
      evidence: "access-control-allow-origin: * with access-control-allow-credentials: true",
      why: "Browsers refuse the * wildcard on requests that carry cookies. Name the one origin that needs it.",
    })
  }

  const versions = ["server", "x-powered-by", "x-aspnet-version", "x-generator"].flatMap((name) => {
    const value = firstFieldValue(block, name)
    return value && /\d+\.\d+/.test(value) ? [`${name}: ${value}`] : []
  })
  if (versions.length > 0) {
    findings.push({
      id: "versions",
      severity: "improve",
      title: "The headers name exact software versions",
      evidence: versions.join("; "),
      why: "It tells an attacker which known flaws to try. Hiding it does not fix an old version, so update first.",
    })
  }
  return findings
}

const HIT_WORDS: Record<CacheHit, string> = {
  hit: "from a cache",
  miss: "straight from the site, not from a cache",
  bypass: "straight from the site, because this page is not cached",
  unknown: "",
}

// the whole answer in one or two sentences
export function answerText(host: string | null, block: ResponseBlock): string {
  const who = host ?? "The server"
  const { meaning } = statusWords(block.status)
  const front = detectServers(block)[0]
  const how = [
    front && `${front.role === "App" ? "by" : "through"} ${front.name}`,
    HIT_WORDS[explainCache(block).hit],
  ].filter(Boolean)
  const version = block.httpVersion ? ` over HTTP/${block.httpVersion}` : ""
  const first =
    block.status === 0
      ? `${who} sent ${block.fields.length} ${block.fields.length === 1 ? "header" : "headers"}; the paste has no status line.`
      : `${who} answered ${statusName(block)}${version}: ${meaning}.`
  return how.length > 0 ? `${first} It came ${how.join(", ")}.` : first
}
