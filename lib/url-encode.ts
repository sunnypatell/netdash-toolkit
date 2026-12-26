import { holdsKey } from "@/lib/net/config-keys"
import { refang } from "@/lib/net/target"
import { unicodeHost } from "@/lib/punycode"
import { openWrapper, trackerOf } from "@/lib/url-links"

// four things called "url encoding" that are not interchangeable
export type UrlEncodeMode = "component" | "uri" | "form" | "rfc3986"

export interface UrlEncodeResult {
  output: string
  error: string | null
}

export const URL_MODE_LABELS: Record<UrlEncodeMode, string> = {
  component: "One value",
  form: "Form data",
  uri: "Whole URL",
  rfc3986: "Strict (RFC 3986)",
}

export const URL_MODE_HELP: Record<UrlEncodeMode, string> = {
  component:
    "encodeURIComponent. Percent-encodes : / ? # [ ] @ $ & + , ; = so the value stays in its place. Leaves - _ . ! ~ * ' ( ) alone.",
  form: "What a browser sends from a form: a space becomes + and a real + becomes %2B.",
  uri: "encodeURI, for a URL that is already put together. Leaves the reserved delimiters : / ? # @ & = + $ , ; intact and escapes [ ] even around an IPv6 host.",
  rfc3986: "One value, plus the five characters ! ' ( ) * that encodeURIComponent leaves alone.",
}

// rfc 3986 2.2 sub-delims that encodeURIComponent leaves alone
const RFC3986_EXTRA = /[!'()*]/g

const percent = (char: string) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`

export function encodeUrlText(text: string, mode: UrlEncodeMode): UrlEncodeResult {
  try {
    if (mode === "uri") return { output: encodeURI(text), error: null }
    // the platform's own serialiser, so it cannot drift from the spec
    if (mode === "form") {
      return { output: new URLSearchParams([["k", text]]).toString().slice(2), error: null }
    }
    const value = encodeURIComponent(text)
    return {
      output: mode === "rfc3986" ? value.replace(RFC3986_EXTRA, percent) : value,
      error: null,
    }
  } catch {
    return {
      output: "",
      error: "Holds half of an emoji (an unpaired surrogate), which cannot be encoded.",
    }
  }
}

export function decodeUrlText(text: string, mode: UrlEncodeMode): UrlEncodeResult {
  try {
    if (mode === "uri") return { output: decodeURI(text), error: null }
    // in form data a plus is a space, so it goes first
    const source = mode === "form" ? text.replace(/\+/g, " ") : text
    return { output: decodeURIComponent(source), error: null }
  } catch {
    return { output: "", error: explainBadPercent(text) }
  }
}

function explainBadPercent(text: string): string {
  const loose = /%(?![0-9a-f]{2})/i.exec(text)
  if (loose) {
    return `The % at character ${loose.index + 1} is not followed by two hex digits. A real percent sign is written %25.`
  }
  for (const run of text.matchAll(/(?:%[0-9a-f]{2})+/gi)) {
    try {
      decodeURIComponent(run[0])
    } catch {
      const latin1 = run[0].replace(/%(..)/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16))
      )
      return `${run[0]} at character ${run.index + 1} is not UTF-8. In the older Latin-1 it would be "${latin1}".`
    }
  }
  return "Not valid percent encoding."
}

export const hasPercent = (text: string) => /%[0-9a-f]{2}/i.test(text)

const MAX_LAYERS = 6

// each decoding of the one before, until nothing changes. more than one means encoded twice
export function decodeLayers(text: string): string[] {
  const layers: string[] = []
  let current = text
  while (layers.length < MAX_LAYERS && hasPercent(current)) {
    const next = decodeUrlText(current, "component")
    if (next.error || next.output === current) break
    layers.push(next.output)
    current = next.output
  }
  return layers
}

export interface QueryParam {
  key: string
  value: string
}

export interface UrlParam extends QueryParam {
  // null when the parameter has no equals sign
  hasValue: boolean
  error: string | null
  // the value once more decoded, when it was encoded twice
  again: string | null
  // who put it there
  tracker: string | null
}

export interface UrlParts {
  // as pasted, refanged and trimmed
  text: string
  kind: "url" | "path" | "query"
  // set when https:// had to be assumed
  assumed: boolean
  before: string
  query: string | null
  fragment: string | null
  scheme: string | null
  username: string | null
  password: string | null
  host: string | null
  // the readable form of a punycode host
  hostUnicode: string | null
  port: string | null
  path: string
  params: UrlParam[]
}

const BARE_HOST = /^(?:[\w-]+\.)+[a-z][a-z0-9-]+(?::\d+)?(?:[/?#]|$)/i
// a development server, where https would be the wrong guess
const BARE_LOCAL = /^(?:localhost(?::\d+|[/?#])|[\w-]+:\d{2,5}[/?#])/i
const NO_SLASHES = /^(?:mailto|sms|tel|sips?|magnet):/i
const BARE_IP = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?[/?#]/
const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "https:": "443",
  "ws:": "80",
  "wss:": "443",
  "ftp:": "21",
}

function split(text: string) {
  const hash = text.indexOf("#")
  const head = hash === -1 ? text : text.slice(0, hash)
  const mark = head.indexOf("?")
  return {
    before: mark === -1 ? head : head.slice(0, mark),
    query: mark === -1 ? null : head.slice(mark + 1),
    fragment: hash === -1 ? null : text.slice(hash + 1),
  }
}

export function joinUrl({
  before,
  query,
  fragment,
}: Pick<UrlParts, "before" | "query" | "fragment">): string {
  return `${before}${query === null ? "" : `?${query}`}${fragment === null ? "" : `#${fragment}`}`
}

const orRaw = (text: string, mode: UrlEncodeMode = "component") => {
  const decoded = decodeUrlText(text, mode)
  return decoded.error ? text : decoded.output
}

// one value written out in full; a link that only has codes of its own is not one
const ENCODED_VALUE = /^[\w\-.!~*'()+%]*$/
export const encodedTwice = (decoded: string) =>
  ENCODED_VALUE.test(decoded) ? (decodeLayers(decoded)[0] ?? null) : null

// a mail link writes a plus as itself
const spacesOf = (scheme: string | null): UrlEncodeMode =>
  scheme === "mailto" ? "component" : "form"

function readParams(
  query: string | null,
  host: string | null,
  mode: UrlEncodeMode = "form"
): UrlParam[] {
  if (query === null) return []
  return query.split("&").map((part) => {
    const equals = part.indexOf("=")
    const rawKey = equals === -1 ? part : part.slice(0, equals)
    const rawValue = equals === -1 ? "" : part.slice(equals + 1)
    const value = decodeUrlText(rawValue, mode)
    const key = orRaw(rawKey, mode)
    return {
      key,
      value: value.error ? rawValue : value.output,
      hasValue: equals !== -1,
      error: value.error,
      again: value.error ? null : encodedTwice(value.output),
      tracker: trackerOf(key, host),
    }
  })
}

// null when the text is not a url, a path with a query, or a query on its own
export function takeApart(input: string): UrlParts | null {
  const text = refang(input.trim())
  if (!text || /\s/.test(text)) return null
  const shared = { text, scheme: null, username: null, password: null, host: null }
  const none = { ...shared, hostUnicode: null, port: null, assumed: false }

  if (/^\/(?!\/)[^?#]*[?#]/.test(text)) {
    const parts = split(text)
    return {
      ...none,
      ...parts,
      kind: "path",
      path: orRaw(parts.before),
      params: readParams(parts.query, null),
    }
  }

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || NO_SLASHES.test(text)
  if (!hasScheme && BARE_LOCAL.test(text)) {
    const parts = takeApart(`http://${text}`)
    return parts && { ...parts, assumed: true }
  }
  if (!hasScheme && (BARE_HOST.test(text) || BARE_IP.test(text) || text.startsWith("//"))) {
    const parts = takeApart(`https:${text.startsWith("//") ? "" : "//"}${text}`)
    return parts && { ...parts, assumed: true }
  }
  if (!hasScheme) {
    // a form body, or a query copied without its url
    const query = text.startsWith("?") ? text.slice(1) : text
    const looks = /^[^=&?/:#]+=[^=&]*(?:&[^=&]+(?:=[^&]*)?)+$/.test(query)
    if (!looks && !(text.startsWith("?") && query.includes("="))) return null
    return {
      ...none,
      kind: "query",
      before: "",
      query,
      fragment: null,
      path: "",
      params: readParams(query, null),
    }
  }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const parts = split(text)
  const host = url.hostname || null
  const scheme = url.protocol.slice(0, -1)
  return {
    text,
    kind: "url",
    assumed: false,
    ...parts,
    scheme,
    username: url.username ? orRaw(url.username) : null,
    password: url.password ? orRaw(url.password) : null,
    host,
    hostUnicode: host?.includes("xn--") ? unicodeHost(host) : null,
    port: url.port || DEFAULT_PORTS[url.protocol] || null,
    path: orRaw(url.pathname),
    params: readParams(parts.query, host, spacesOf(scheme)),
  }
}

// a url writes its spaces one way, and an edit should not mix the two
function encodePart(text: string, query: string, scheme: string | null): string {
  const encoded = encodeUrlText(text, "component").output
  const plus = spacesOf(scheme) === "form" && query.includes("+") && !query.includes("%20")
  return plus ? encoded.replaceAll("%20", "+") : encoded
}

// only the edited half is written again, so the rest stays byte for byte what was pasted
export function editParam(parts: UrlParts, index: number, change: Partial<QueryParam>): string {
  const query = parts.query ?? ""
  const list = query.split("&")
  const equals = list[index].indexOf("=")
  const rawKey = equals === -1 ? list[index] : list[index].slice(0, equals)
  const rawValue = equals === -1 ? null : list[index].slice(equals + 1)
  const key = change.key === undefined ? rawKey : encodePart(change.key, query, parts.scheme)
  const value =
    change.value === undefined ? rawValue : encodePart(change.value, query, parts.scheme)
  list[index] = value === null ? key : `${key}=${value}`
  return joinUrl({ ...parts, query: list.join("&") })
}

export function removeParams(parts: UrlParts, drop: (param: UrlParam, index: number) => boolean) {
  const list = (parts.query ?? "").split("&").filter((_, i) => !drop(parts.params[i], i))
  return joinUrl({ ...parts, query: list.length > 0 ? list.join("&") : null })
}

export function addParam(parts: UrlParts): string {
  return joinUrl({ ...parts, query: parts.query === null ? "=" : `${parts.query}&=` })
}

export interface HiddenLink {
  url: string
  // the parameter it came from, or the service that wrapped it
  from: string
}

const LINK = /^(?:https?|ftp):\/\/[^\s/]+\.[^\s/]+/i

// "aHR0c" is http in base64, and bing puts a1 in front of it
function linkIn(value: string): string | null {
  const packed = /^(?:a1)?(aHR0c[\w+/-]+)=*$/.exec(value)
  const layers = packed ? [fromBase64Url(packed[1])] : [value, ...decodeLayers(value)]
  // the first layer that is a link: decoding that one again would change its own parameters
  return layers.find((layer) => LINK.test(layer) && takeApart(layer)) ?? null
}

function fromBase64Url(text: string): string {
  try {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"))
    return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
  } catch {
    return ""
  }
}

// where the link really goes: mail filters, redirects and share links carry the target inside
export function hiddenLinks(parts: UrlParts): HiddenLink[] {
  const wrapper = openWrapper(parts.text)
  const inside = wrapper && takeApart(wrapper.url) ? wrapper.url : null
  const found = new Map<string, string>()
  for (const { key, value } of parts.params) {
    const url = linkIn(value)
    if (url && !found.has(url)) found.set(url, wrapper && url === inside ? wrapper.by : key)
  }
  // proofpoint and cisco write the target so that no parameter holds it whole
  if (wrapper && inside && !found.has(inside)) return [{ url: inside, from: wrapper.by }]
  return Array.from(found, ([url, from]) => ({ url, from }))
}

const SECRET_KEY = new RegExp(
  [
    "(?:.*[_-])?(?:token|secret|password|passwd|pwd|auth|signature|session|session_?id|jwt|assertion|credential|otp|api_?key)",
    "(?:(?:auth|authorization|access|verification|verify|reset|confirm|confirmation|invite|login)[_-])?(?:code|key|sig|ticket|sid)",
    "(?:secret|private|subscription|shared|account)[_-]key",
    "SAMLRe(?:sponse|quest)",
  ]
    .map((name) => `^${name}$`)
    .join("|"),
  "i"
)
const TOKEN = /eyJ[\w-]+\.[\w-]+/
// links where the path itself is the key
const SECRET_PATH =
  /^https?:\/\/(?:hooks\.slack\.com\/services\/|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/|[\w.-]+\.webhook\.office\.com\/|api\.telegram\.org\/bot)|\/(?:reset|verify|confirm|invite|activate|magic)[\w-]*\/[\w-]{16,}/i

const isSecret = ({ key, value }: UrlParam) =>
  value !== "" && SECRET_KEY.test(key.replace(/([a-z\d])([A-Z])/g, "$1_$2"))

// a sign-in or reset link must not end up in the address bar, history or a shared link
export function carriesSecret(parts: UrlParts): boolean {
  const fragment = parts.fragment?.includes("=") ? readParams(parts.fragment, null) : []
  return (
    parts.password !== null ||
    TOKEN.test(parts.text) ||
    SECRET_PATH.test(parts.text) ||
    [...parts.params, ...fragment].some(isSecret) ||
    hiddenLinks(parts).some((link) => holdsSecret(link.url))
  )
}

export function holdsSecret(text: string): boolean {
  const parts = takeApart(text)
  return parts ? carriesSecret(parts) : TOKEN.test(text)
}

// a tool page keeps its input in the address, so any parameter can be a sign-in link or a config
export const searchHoldsSecret = (search: string): boolean =>
  [...new URLSearchParams(search).values()].some(
    (value) => holdsKey(value) || value.split(/\s+/).some(holdsSecret)
  )

export interface UrlReferenceRow extends Record<UrlEncodeMode, string> {
  char: string
}

// run through the encoders, because a typed out table once claimed ! encodes to %21
export const URL_ENCODING_REFERENCE: UrlReferenceRow[] = Array.from(
  " !\"#$%&'()*+,-./:;=?@[]_~é",
  (char) => ({
    char,
    component: encodeUrlText(char, "component").output,
    uri: encodeUrlText(char, "uri").output,
    form: encodeUrlText(char, "form").output,
    rfc3986: encodeUrlText(char, "rfc3986").output,
  })
)

// links saved by the old builder tab kept the address and its parameters apart
export function urlFromBuilder(base: string, params: string): string {
  if (!params) return base
  // reading the link once already turned its pluses into spaces
  return `${base}${base.includes("?") ? "&" : "?"}${params.replaceAll(" ", "+")}`
}
