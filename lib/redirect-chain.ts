import type { Finding } from "@/lib/findings"
import {
  blockText,
  firstFieldValue,
  hasField,
  metaContent,
  parseHsts,
  type ResponseBlock,
} from "@/lib/http-header-parse"
import { statusName } from "@/lib/http-response"
import { tlsErrorText } from "@/lib/net/globalping/results"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { hiddenReason } from "@/lib/net/special-use"
import { unicodeHost } from "@/lib/punycode"
import { isShortener } from "@/lib/url-links"

export interface HttpTimings {
  dns?: number | null
  tcp?: number | null
  tls?: number | null
  firstByte?: number | null
  download?: number | null
  total?: number | null
}

export interface HttpExchange {
  // null when a paste did not say which address answered
  url: string | null
  method: "HEAD" | "GET"
  via: "probe" | "device" | "relay" | "paste"
  block: ResponseBlock
  raw: string
  body?: string | null
  ip?: string | null
  timings?: HttpTimings
  tls?: { trusted: boolean; protocol: string; error?: string }
  probe?: { place: string; network: string }
  measurementId?: string
  // host of the service that fetched it
  relay?: string
}

export type ChainEnd =
  | "arrived"
  | "loop"
  | "limit"
  // a paste that stops on a redirect
  | "unfinished"
  // the next address exists on a private network only
  | "private"
  // the next address opens an app, not a page
  | "app"
  | "unreadable"
  | "failed"

export interface HttpTrace {
  start: string | null
  hops: HttpExchange[]
  end: ChainEnd
  // where it was heading when it could not go on
  next?: string
  error?: string
  // globalping tests spent
  tests: number
  // names globalping refuses because they are on a phishing or malware list
  listed: string[]
  // why a relay answered instead of a probe
  relayReason?: string
}

// the redirect statuses of the fetch standard. a 300 page is shown, even with a location
const REDIRECTS = new Set([301, 302, 303, 307, 308])
export const isRedirect = (status: number): boolean => REDIRECTS.has(status)

export type Step =
  | { kind: "stay" }
  | { kind: "go"; url: string; by: "location" | "page" }
  | { kind: "app"; url: string }
  | { kind: "unreadable"; location: string }

function toStep(target: string, base: string | null, by: "location" | "page"): Step {
  try {
    // rfc 9110 10.2.2: relative addresses are allowed, and a paste may lack the base to resolve them
    const url = base ? new URL(target, base) : new URL(target)
    return /^https?:$/.test(url.protocol)
      ? { kind: "go", url: url.href, by }
      : { kind: "app", url: url.href }
  } catch {
    return { kind: "unreadable", location: target }
  }
}

// http clients hand over header bytes one by one, and a raw utf-8 address needs them together
function joined(text: string): string {
  if (/[^ -\xff]/.test(text)) return text
  try {
    const bytes = Uint8Array.from(text, (char) => char.charCodeAt(0))
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return text
  }
}

export function nextStep(block: ResponseBlock, url: string | null): Step {
  const location = firstFieldValue(block, "location")
  if (!location || !isRedirect(block.status)) return { kind: "stay" }
  return toStep(joined(location), url, "location")
}

// html, shared declarative refresh steps: a fraction, the word url and the quotes are all optional
const REFRESH =
  /^\s*(?=[\d.])(\d*)[\d.]*(?=[\s;,]|$)\s*[;,]?\s*(?:url\s*=\s*)?(?:"([^"]*)|'([^']*)|(.*))/is

// a page can also move visitors on by itself, which some short links rely on
export function pageStep(block: ResponseBlock, html: string | null | undefined, url: string): Step {
  // most sites keep a page for old browsers in noscript, but short links put the real one there
  const hidden = isShortener(new URL(url).hostname)
    ? /<!--[\s\S]*?-->/g
    : /<!--[\s\S]*?-->|<noscript\b[\s\S]*?<\/noscript>/gi
  const tag = [...(html ?? "").replace(hidden, "").matchAll(/<meta\b[^>]*>/gi)].find(([text]) =>
    /http-equiv\s*=\s*["']?refresh/i.test(text)
  )?.[0]
  const refresh = firstFieldValue(block, "refresh") ?? (tag && metaContent(tag))
  const match = REFRESH.exec(refresh ?? "")
  // a longer delay is a page reloading itself, not a redirect
  if (!match || Number(match[1]) > 5) return { kind: "stay" }
  // no address means the page's own
  const step = toStep(match[2] ?? match[3] ?? match[4], url, "page")
  const stays =
    (step.kind === "go" && sameAddress(step.url, url)) ||
    // a refresh never runs script, and browsers refuse to open data: this way
    (step.kind === "app" && /^(?:javascript|vbscript|data):/i.test(step.url))
  return stays ? { kind: "stay" } : step
}

export const addressKey = (href: string): string => href.replace(/#.*$/, "")
const sameAddress = (a: string, b: string) => addressKey(a) === addressKey(b)

// each answer in a list belongs to the address the one before it pointed at
export function followBlocks(
  blocks: readonly ResponseBlock[],
  start: string | null,
  rest: Omit<HttpExchange, "url" | "block" | "raw">
): Pick<HttpTrace, "hops" | "end" | "next"> {
  const hops: HttpExchange[] = []
  const seen = new Set<string>()
  let url = start
  let end: ChainEnd = "arrived"
  let next: string | undefined
  for (const [index, block] of blocks.entries()) {
    hops.push({ ...rest, url, block, raw: blockText(block) })
    if (url) seen.add(addressKey(url))
    // curl goes on after a 300, where browsers stay, and then the paste has one more answer
    const followed = block.status === 300 && index < blocks.length - 1
    const step = nextStep(followed ? { ...block, status: 302 } : block, url)
    next = undefined
    end = "arrived"
    if (step.kind === "stay") continue
    if (step.kind !== "go") {
      next = step.kind === "app" ? step.url : step.location
      end = step.kind
      if (step.kind === "app") break
      url = null
      continue
    }
    next = step.url
    end = "unfinished"
    // a cookie can let the second visit through, and then a later answer shows it
    const gotOut = blocks
      .slice(index + 1)
      .some((later) => nextStep(later, step.url).kind === "stay")
    if (seen.has(addressKey(step.url)) && !gotOut) {
      end = "loop"
      break
    }
    url = step.url
  }
  return { hops, end, next }
}

export function traceFromPaste(blocks: readonly ResponseBlock[], start: string | null): HttpTrace {
  const chain = followBlocks(blocks, start, { method: "GET", via: "paste" })
  return { start, tests: 0, listed: [], ...chain }
}

export const REDIRECT_WORDS: Record<number, string> = {
  301: "Moved for good. Browsers may remember it, and a form sent here arrives empty",
  302: "Moved for now. A form sent here arrives empty",
  303: "The answer is at another address, always fetched with GET",
  307: "Moved for now. A form sent here is sent on in full",
  308: "Moved for good. Browsers may remember it, and a form sent here is sent on in full",
}

// browsers write this 307 themselves, for an https rule they know, and never ask the site
export const isOwnStep = (block: ResponseBlock): boolean =>
  hasField(block, "non-authoritative-reason")

const hostOf = (href: string) => new URL(href).hostname
const isAddress = (host: string) => /^[\d.]+$/.test(host) || host.startsWith("[")

export function siteOf(href: string): string {
  const host = hostOf(href)
  return isAddress(host) ? host : registrableDomain(host)
}

const scheme = (href: string) => new URL(href).protocol

export type HopMark = "upgrade" | "downgrade" | "other-site" | "same-site"

// what changed between one address and the next
export function hopMark(from: string, to: string): HopMark {
  if (scheme(from) === "https:" && scheme(to) === "http:") return "downgrade"
  if (siteOf(from) !== siteOf(to)) return "other-site"
  return scheme(from) === "http:" && scheme(to) === "https:" ? "upgrade" : "same-site"
}

// rfc 6797 8.3: with a rule from an answer on the way, a browser asks for https instead
export function staysOnHttps(way: readonly HttpExchange[], to: string): boolean {
  const target = hostOf(to)
  return way.some(({ url, block, tls }) => {
    const host = url && scheme(url) === "https:" ? hostOf(url) : null
    if (!host || isAddress(host) || tls?.trusted === false) return false
    const hsts = parseHsts(firstFieldValue(block, "strict-transport-security") ?? "")
    if (typeof hsts === "string" || hsts.maxAge === 0) return false
    return target === host || (hsts.subdomains && target.endsWith(`.${host}`))
  })
}

export const finalUrl = ({ hops, start }: HttpTrace): string | null => hops.at(-1)?.url ?? start

// statuses sites use to turn away anything that is not a person's browser
const TURNED_AWAY = new Set([401, 403, 405, 406, 429, 503, 999])

export function totalTime(hops: readonly HttpExchange[]): number | null {
  const times = hops.map((hop) => hop.timings?.total)
  return times.length > 0 && times.every((time) => typeof time === "number")
    ? times.reduce((sum, time) => sum + time, 0)
    : null
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

// the step a browser does not get past by itself
export function certificateStop({ url, tls }: HttpExchange) {
  // pastes and relays say nothing about the certificate, which is not a bad sign
  if (!url || tls?.trusted !== false) return null
  // some browsers fetch a missing intermediate, and none knows a private issuer. the error is the same
  const may = tls.error === "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
  return {
    host: new URL(url).host,
    may,
    reason: may
      ? "An intermediate certificate is missing, or the issuer is not a public one"
      : (tlsErrorText(tls.error) ?? "The certificate is not trusted"),
  }
}

export function certificateFindings(hops: readonly HttpExchange[]): Finding[] {
  const stops = hops.map(certificateStop).filter((stop) => stop !== null)
  return [...new Map(stops.map((stop) => [stop.host, stop])).values()].map(
    ({ host, may, reason }) => ({
      id: `certificate-${host}`,
      severity: "broken",
      title: `Browsers ${may ? "can show" : "show"} a warning instead of ${host}`,
      evidence: reason,
      why: "This check went on anyway, but a visitor meets the warning first. The SSL/TLS Checker shows what to fix.",
    })
  )
}

// what the answers say, behind the warning a visitor meets first
export function pastWarning(hops: readonly HttpExchange[], sentence: string): string {
  const stop = hops.map(certificateStop).find((found) => found !== null)
  if (!stop) return sentence
  const { host, may, reason } = stop
  return `Browsers ${may ? "can stop" : "stop"} at ${host} with a certificate warning: ${lowerFirst(reason)}. Past that, ${lowerFirst(sentence)}`
}

export function chainFindings(trace: HttpTrace): Finding[] {
  const { hops, end, next, listed } = trace
  const last = hops.at(-1)
  if (!last) return []
  const findings: Finding[] = []
  const add = (finding: Finding) => findings.push(finding)
  const pairs = hops.flatMap((hop, index) => {
    const step = nextStep(hop.block, hop.url)
    const to = step.kind === "go" ? step.url : hops[index + 1]?.url
    const way = hops.slice(0, index + 1)
    return hop.url && to ? [{ from: hop.url, to, block: hop.block, way }] : []
  })
  const line = ({ from, to }: { from: string; to: string }) => `${from} → ${to}`

  if (listed.length > 0) {
    add({
      id: "listed",
      severity: "risk",
      title: `${listed.join(" and ")} is on a phishing or malware list`,
      why: "Globalping refuses to connect to it for that reason. Do not open this link to check it.",
      source: "Globalping",
    })
  }

  findings.push(...certificateFindings(hops))

  if (end === "loop" && next) {
    const cookies = hops.some((hop) => hasField(hop.block, "set-cookie"))
    const flips =
      pairs.some(({ from, to }) => scheme(from) === "https:" && scheme(to) === "http:") &&
      pairs.some(({ from, to }) => scheme(from) === "http:" && scheme(to) === "https:")
    add({
      id: "loop",
      severity: cookies ? "unknown" : "broken",
      title: cookies
        ? "The chain comes back to an address it already visited"
        : "The redirects go in a circle, so the page never opens",
      evidence: next,
      why: cookies
        ? "The site also sets a cookie. A browser keeps it and may get through, but this check does not."
        : flips
          ? "http and https send visitors to each other. This happens when a proxy talks http to a server that insists on https, such as Cloudflare in Flexible mode."
          : undefined,
    })
  }
  if (end === "limit") {
    add({
      id: "limit",
      severity: "improve",
      title: `Still redirecting after ${hops.length} answers`,
      evidence: next,
      why: "The check stops here. Browsers give up after about 20.",
    })
  }
  if (end === "unreadable" && next) {
    add({
      id: "location",
      severity: "broken",
      title: "The Location header is not an address browsers can follow",
      evidence: `location: ${next}`,
      ...(last.url
        ? {}
        : { why: "A relative address needs the page it came from. Paste the curl command too." }),
    })
  }

  const downgrades = pairs.filter(({ from, to }) => hopMark(from, to) === "downgrade")
  const exposed = downgrades.find(({ way, to }) => !staysOnHttps(way, to))
  const downgrade = exposed ?? downgrades[0]
  const secure = downgrade?.to.replace(/^http:/, "https:")
  if (downgrade && !exposed) {
    const been = downgrade.way.some(({ url }) => url && sameAddress(url, secure))
    const cookies = downgrade.way.some(({ block }) => hasField(block, "set-cookie"))
    // chromium ends this with ERR_TOO_MANY_REDIRECTS, where curl and a probe get through
    const circle = been && !cookies && end !== "loop"
    add({
      id: "downgrade",
      severity: circle ? "broken" : "improve",
      title: circle
        ? "Browsers go in a circle here, so the page never opens"
        : "One step points to plain http, but browsers stay on https",
      evidence: line(downgrade),
      why: circle
        ? "The redirect points to plain http, and the site's Strict-Transport-Security rule sends browsers back to https. Programs without that rule, such as curl, get through."
        : "The site's Strict-Transport-Security rule makes them ask for https instead. Programs without that rule, such as curl, do go through plain http.",
      fix: circle ? undefined : secure,
    })
  } else if (downgrade) {
    add({
      id: "downgrade",
      severity: "risk",
      title: "One step leaves https for plain http",
      evidence: line(downgrade),
      why: "From there on, anyone on the path can read the address and send the visitor elsewhere.",
      fix: secure,
    })
  }
  const final = end === "arrived" ? last.url : null
  if (final && scheme(final) === "http:" && !downgrade) {
    add({
      id: "plain-http",
      severity: "risk",
      title: "The page is served over plain http",
      evidence: final,
      why: "Nothing moves visitors to https, so the page can be read and changed on the way.",
    })
  }

  if (last.block.status >= 400) {
    const status = statusName(last.block)
    const turnedAway = TURNED_AWAY.has(last.block.status) && last.via !== "paste"
    add({
      id: "ends-on-error",
      severity: turnedAway ? "unknown" : "broken",
      title: turnedAway
        ? `The last site answered ${status}, perhaps only to automated visits`
        : `The link ends on an error: ${status}`,
      evidence: last.url ?? undefined,
      ...(turnedAway
        ? { why: "Many sites refuse checks like this one but open in a browser." }
        : {}),
    })
  }

  const moves = pairs.length
  if (moves > 2 && end !== "loop" && end !== "limit") {
    add({
      id: "long",
      severity: "improve",
      title: `${moves} redirects before the page`,
      why: "Each one adds a round trip, more on a phone. Point the first address straight at the last.",
    })
  }
  const soft = pairs.find(
    ({ from, to, block }) =>
      [302, 303, 307].includes(block.status) &&
      !isOwnStep(block) &&
      scheme(from) === "http:" &&
      scheme(to) === "https:" &&
      hostOf(from) === hostOf(to)
  )
  if (soft) {
    add({
      id: "soft-upgrade",
      severity: "improve",
      title: "The move to https is marked as temporary",
      evidence: `${statusName(soft.block)}, ${line(soft)}`,
      why: staysOnHttps(hops, soft.from)
        ? "Search engines keep going back to the http address, and so do browsers that have not been here yet. Use 301 or 308."
        : "Browsers and search engines keep going back to the http address. Use 301 or 308.",
    })
  }

  const odd = hops.find((hop) => hop.block.status === 304 && hasField(hop.block, "location"))
  if (odd) {
    add({
      id: "not-modified",
      severity: "info",
      title: "A 304 answer carries a Location, which browsers ignore",
      evidence: `location: ${firstFieldValue(odd.block, "location")}`,
      why: "304 answers a cache check. It is not a redirect.",
      source: "RFC 9110 §15.4.5",
    })
  }

  const disguised = pairs.find(({ to }) => new URL(to).username !== "")
  if (disguised) {
    const { username, hostname } = new URL(disguised.to)
    add({
      id: "userinfo",
      severity: "risk",
      title: `An address starts with ${username} but really leads to ${hostname}`,
      evidence: disguised.to,
      why: "Everything before the @ is a user name. It is a common way to disguise a link.",
    })
  }
  const target = final ?? (end === "failed" || end === "private" ? next : undefined)
  if (target) {
    const host = hostOf(target)
    if (isAddress(host) && !hiddenReason(host)) {
      add({
        id: "bare-address",
        severity: "risk",
        title: "The link leads to a bare IP address",
        evidence: host,
        why: "Public sites use names. Links in phishing and malware mail often do not.",
      })
    }
    if (/(?:^|\.)xn--/.test(host)) {
      add({
        id: "punycode",
        severity: "unknown",
        title: `The final name is written ${unicodeHost(host)}`,
        evidence: host,
        why: "Letters outside a to z can imitate another name. Compare it with the one you expect.",
      })
    }
  }
  return findings
}
