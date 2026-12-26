import type { Finding } from "@/lib/findings"
import {
  combinedFieldValue,
  fieldValues,
  firstFieldValue,
  hasField,
  type ResponseBlock,
} from "@/lib/http-header-parse"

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
    // fastly lists every layer; one hit anywhere means the site itself was not asked
    if (/\b(?:refresh)?hit\b|tcp_\w*hit|prerender|stale|revalidated/i.test(value)) {
      told.push({ hit: "hit", served: `Served from a shared cache ${evidence}.` })
    } else if (/\bbypass\b|\bpass\b|dynamic|no_?cache|no_?store/i.test(value)) {
      told.push({
        hit: "bypass",
        served: `The shared cache was told to skip this one ${evidence}.`,
      })
    } else if (/miss|expired|fwd=/i.test(value)) {
      told.push({
        hit: "miss",
        served: `The shared cache had no copy and asked the site ${evidence}.`,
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

function secondsBetween(later: string | undefined, earlier: string | undefined): number | null {
  if (!later || !earlier) return null
  const seconds = (Date.parse(later) - Date.parse(earlier)) / 1000
  return Number.isFinite(seconds) ? seconds : null
}

export function explainCache(block: ResponseBlock): CacheStory {
  const cc = cacheDirectives(block)
  const age = wholeSeconds(firstFieldValue(block, "age")) ?? 0
  const maxAge = wholeSeconds(cc.get("max-age"))
  const expires = firstFieldValue(block, "expires")
  const date = firstFieldValue(block, "date")
  const expiresIn =
    expires === undefined
      ? null
      : isHttpDate(expires)
        ? Math.max(0, secondsBetween(expires, date ?? new Date().toUTCString()) ?? 0)
        : 0
  const ttl = maxAge ?? expiresIn
  const sharedTtl = wholeSeconds(cc.get("s-maxage")) ?? ttl
  const validator = hasField(block, "etag") || hasField(block, "last-modified")
  const vary = (combinedFieldValue(block, "vary") ?? "").toLowerCase()
  const modified = firstFieldValue(block, "last-modified")

  const recheck = validator
    ? "Browsers keep a copy but ask the server before each use, and download it again only if it changed."
    : "Browsers ask the server before each use, and with no ETag or Last-Modified to compare they download all of it again."

  let browser: string
  if (cc.has("no-store")) {
    browser = "Browsers must not keep a copy, so every visit downloads it again."
  } else if (vary.split(/\s*,\s*/).includes("*")) {
    browser = "Vary: * means a stored copy never matches, so nothing is reused."
  } else if (cc.has("no-cache") || ttl === 0) {
    browser = recheck
  } else if (ttl !== null) {
    const left = ttl - age
    const fresh =
      left <= 0
        ? `It may be reused for ${spanWords(ttl)}, but this copy is already older than that, so browsers check first.`
        : `Browsers reuse it for ${spanWords(left)} without asking the server.`
    const spent =
      left > 0 && age > 0 ? ` It was allowed ${spanWords(ttl)} and is ${spanWords(age)} old.` : ""
    browser = `${fresh}${spent}${cc.has("immutable") ? " Not even a reload checks it, because it is marked immutable." : ""}`
  } else {
    const since = secondsBetween(date, modified)
    // rfc 9111 4.2.2 suggests a tenth of the time since the last change
    browser =
      since !== null && since > 0
        ? `No lifetime is given, so browsers guess from Last-Modified: often about ${spanWords(Math.round(since / 10))}.`
        : "No lifetime is given and there is nothing to guess from, so browsers decide for themselves."
  }

  // rfc 9213: this header replaces cache-control for cdns that know it
  const cdn = wholeSeconds(cacheDirectives(block, "cdn-cache-control").get("max-age"))
  let shared: string
  if (cdn !== null) shared = `CDNs may reuse it for ${spanWords(cdn)} (cdn-cache-control).`
  else if (cc.has("no-store")) shared = "CDNs and proxies must not keep a copy either."
  else if (cc.has("private")) shared = "It is marked private, so CDNs and proxies must not keep it."
  else if (cc.has("no-cache") || sharedTtl === 0)
    shared = "CDNs may store it but have to check with the site before reusing it."
  else if (sharedTtl !== null)
    shared = `CDNs may reuse it for ${spanWords(sharedTtl)}${cc.has("s-maxage") ? " (s-maxage)" : ""}.`
  else shared = "Nothing tells CDNs how long to keep it, so each follows its own default."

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
      if (TIMED_WORDS[name] && seconds !== null) return `${TIMED_WORDS[name]} ${spanWords(seconds)}`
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
        value.trim() === "*"
          ? "no stored copy ever matches"
          : `a separate copy is kept for each value of ${value}`,
    ],
    ["pragma", () => "an http/1.0 leftover that today's browsers ignore in answers"],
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
  const until = expires ? Date.parse(expires.replace(/(\d{2})-(\w{3})-(\d{4})/, "$1 $2 $3")) : NaN
  return {
    name,
    secure: attributes.has("secure"),
    httpOnly: attributes.has("httponly"),
    sameSite: attributes.get("samesite") ?? null,
    // rfc 6265 5.3: max-age wins over expires
    lifetime:
      maxAge && /^-?\d+$/.test(maxAge)
        ? Number(maxAge)
        : Number.isNaN(until)
          ? null
          : Math.round((until - now) / 1000),
    domain: attributes.get("domain")?.replace(/^\./, "") || null,
    path: attributes.get("path") || null,
    partitioned: attributes.has("partitioned"),
  }
}

export function cookiesOf(block: ResponseBlock, now = Date.now()): Cookie[] {
  return fieldValues(block, "set-cookie").flatMap((line) => parseCookie(line, now) ?? [])
}

// a server clears a cookie by sending it again already expired
export const isKept = (cookie: Cookie): boolean => cookie.lifetime === null || cookie.lifetime > 0

// the same name test mdn observatory uses, and like it, heroku's routing cookie does not count
export const isSessionCookie = (cookie: Cookie): boolean =>
  /login|sess/i.test(cookie.name) && cookie.name !== "heroku-session-affinity"

export function cookieFindings(
  sent: readonly Cookie[],
  // whether the site's own hsts already keeps browsers off plain http
  { httpsOnly = false }: { httpsOnly?: boolean } = {}
): Finding[] {
  const cookies = sent.filter(isKept)
  const list = (matches: readonly Cookie[]) => matches.map((cookie) => cookie.name).join(", ")
  const some = (matches: readonly Cookie[], finding: Omit<Finding, "evidence">): Finding[] =>
    matches.length > 0 ? [{ ...finding, evidence: list(matches) }] : []

  const known = (value: string) => /^(?:strict|lax|none)$/i.test(value)
  const rejected = cookies.filter(
    (cookie) =>
      (cookie.name.startsWith("__Host-") &&
        (!cookie.secure || cookie.domain !== null || cookie.path !== "/")) ||
      (cookie.name.startsWith("__Secure-") && !cookie.secure)
  )
  return [
    ...some(
      cookies.filter((cookie) => /^none$/i.test(cookie.sameSite ?? "") && !cookie.secure),
      {
        id: "cookie-none-insecure",
        severity: "broken",
        title: "Cookies with SameSite=None but no Secure are thrown away",
        why: "Browsers only accept SameSite=None together with Secure.",
        fix: "SameSite=None; Secure",
      }
    ),
    ...some(rejected, {
      id: "cookie-prefix",
      severity: "broken",
      title: "Cookies whose name promises more than they set are thrown away",
      why: "__Secure- needs Secure. __Host- also needs Path=/ and no Domain.",
    }),
    ...some(
      cookies.filter((cookie) => cookie.sameSite !== null && !known(cookie.sameSite)),
      {
        id: "cookie-samesite-invalid",
        severity: "improve",
        title: "Cookies have a SameSite value browsers do not know",
        why: "They fall back to Lax. Use Strict, Lax or None.",
      }
    ),
    ...some(
      cookies.filter((cookie) => isSessionCookie(cookie) && !cookie.httpOnly),
      {
        id: "cookie-session-script",
        severity: "risk",
        title: "Scripts can read what looks like a login cookie",
        why: "Without HttpOnly, one injected script is enough to steal the session.",
        fix: "HttpOnly",
      }
    ),
    ...some(
      cookies.filter((cookie) => !cookie.secure),
      {
        id: "cookie-insecure",
        severity: httpsOnly ? "improve" : "risk",
        title: httpsOnly
          ? "Only the https rule keeps these cookies private"
          : "Cookies are also sent over plain http",
        why: httpsOnly
          ? "Strict-Transport-Security protects them after a first visit. Secure protects them always."
          : "Without Secure, anyone on the path can read them when a page is opened over http.",
        fix: "Secure",
      }
    ),
  ]
}

// ---- things worth a look that no other section covers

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

  const cc = cacheDirectives(block)
  const shareable =
    !cc.has("no-store") &&
    !cc.has("private") &&
    (cc.has("public") || (wholeSeconds(cc.get("s-maxage") ?? cc.get("max-age")) ?? 0) > 0)
  if (shareable && cookiesOf(block).some(isKept)) {
    findings.push({
      id: "cached-cookie",
      severity: "risk",
      title: "Shared caches may keep an answer that sets cookies",
      evidence: `cache-control: ${combinedFieldValue(block, "cache-control")}`,
      why: "A cache that stores the cookie with the page can hand one visitor's cookie to the next.",
      fix: "Cache-Control: private",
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

  const origin = firstFieldValue(block, "access-control-allow-origin")?.trim()
  if (
    origin === "*" &&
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
