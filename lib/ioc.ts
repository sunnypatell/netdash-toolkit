import { bigIntToAddress, blockAt, addressToBigInt } from "@/lib/net/cidr"
import { nonPublicReason } from "@/lib/net/target"
import { compressIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import {
  EMPTY_HASHES,
  RESOLVERS,
  hostNoise,
  looksLikeVersion,
  nameNoise,
  urlNoise,
} from "@/lib/ioc-noise"
import { asciiHost } from "@/lib/punycode"
import { TLDS } from "@/lib/tlds"
import { ethereumChecksum, isBitcoinAddress, isMoneroAddress } from "@/lib/wallet-checksum"

export const IOC_TYPES = [
  { type: "ipv4", title: "IPv4 addresses", one: "IPv4 address", many: "IPv4 addresses" },
  { type: "ipv6", title: "IPv6 addresses", one: "IPv6 address", many: "IPv6 addresses" },
  { type: "cidr", title: "Networks", one: "network", many: "networks" },
  { type: "domain", title: "Domains", one: "domain", many: "domains" },
  { type: "url", title: "URLs", one: "URL", many: "URLs" },
  { type: "email", title: "Email addresses", one: "email address", many: "email addresses" },
  { type: "md5", title: "MD5 hashes", one: "MD5 hash", many: "MD5 hashes" },
  { type: "sha1", title: "SHA-1 hashes", one: "SHA-1 hash", many: "SHA-1 hashes" },
  { type: "sha256", title: "SHA-256 hashes", one: "SHA-256 hash", many: "SHA-256 hashes" },
  { type: "sha512", title: "SHA-512 hashes", one: "SHA-512 hash", many: "SHA-512 hashes" },
  { type: "ssdeep", title: "ssdeep hashes", one: "ssdeep hash", many: "ssdeep hashes" },
  { type: "cve", title: "CVEs", one: "CVE", many: "CVEs" },
  { type: "attack", title: "ATT&CK ids", one: "ATT&CK id", many: "ATT&CK ids" },
  { type: "asn", title: "AS numbers", one: "AS number", many: "AS numbers" },
  { type: "mac", title: "MAC addresses", one: "MAC address", many: "MAC addresses" },
  { type: "registry", title: "Registry keys", one: "registry key", many: "registry keys" },
  { type: "path", title: "File paths", one: "file path", many: "file paths" },
  { type: "file", title: "File names", one: "file name", many: "file names" },
  { type: "btc", title: "Bitcoin addresses", one: "Bitcoin address", many: "Bitcoin addresses" },
  { type: "eth", title: "Ethereum addresses", one: "Ethereum address", many: "Ethereum addresses" },
  { type: "xmr", title: "Monero addresses", one: "Monero address", many: "Monero addresses" },
] as const

export type IocType = (typeof IOC_TYPES)[number]["type"]

export interface Indicator {
  type: IocType
  value: string
  count: number
  // private, documentation, loopback: real, but meaningless outside its own network
  scope?: string
  // why this is probably not an indicator at all
  noise?: string
  // someone wrote it so that nobody would click it, which says they thought it was bad
  defanged: boolean
  ports: number[]
  notes: string[]
}

interface Hit {
  type: IocType
  value: string
  // same key, same indicator; the value shown is the first way it was written
  key?: string
  start: number
  end: number
  // read out of another hit, such as the host of a url, so it has no text of its own
  derived?: boolean
  scope?: string
  noise?: string
  port?: number
  note?: string
}

// ---- undoing the ways text hides an indicator

const SOFT = "\uE000"

// json and source code write a line break as "\n", which is not the first letter of what follows
const AFTER_ESCAPE = "(?<=\\\\(?:[nrt]|u00[0-9a-f]{2}))"
const startsAfter = (chars: string) =>
  `(?:(?<![${chars}])(?<!\\\\(?=[nrt]|u00[0-9a-f]{2}))|${AFTER_ESCAPE})`
const SLASHES = "(?:\\/\\/|\\\\\\/\\\\\\/)"

const DEFANG = new RegExp(
  [
    `(?<scheme>${startsAfter("a-z0-9")}(?:h[tx*_]{2}ps?|f[tx]ps?|sftp|wss?|ldaps?) ?(?:\\[:\\/\\/\\]|[\\[(]?:[\\])]?(?:${SLASHES}|\\[\\/\\/\\]|\\[\\/\\]\\[\\/\\])))`,
    "(?<dot>(?<=\\S)(?: ?(?:\\[ ?(?:\\.|dot) ?\\]|[({] ?dot ?[)}]) ?|[({]\\.[)}])(?=\\S)|(?<=[\\w-])(?:\\[\\.|\\.\\])(?=[\\w-]))",
    "(?<at>(?<=\\S) ?(?:\\[ ?(?:@|at) ?\\]|[({] ?(?:@|at) ?[)}]) ?(?=\\S))",
    "(?<colon>\\[:\\])",
    "(?<slash>\\[\\/\\])",
    `(?<soft>${SOFT})`,
    "(?<hidden>[\\u200b-\\u200d\\u2060\\ufeff\\u00ad])",
  ].join("|"),
  "gi"
)

interface Clean {
  text: string
  // offsets in the clean text where something was put back
  defanged: number[]
  joined: number[]
}

function clean(raw: string, scanning: boolean): Clean {
  const defanged: number[] = []
  const joined: number[] = []
  let text = ""
  let from = 0
  DEFANG.lastIndex = 0
  for (let match = DEFANG.exec(raw); match; match = DEFANG.exec(raw)) {
    const { scheme, dot, at, colon, slash, soft } = match.groups!
    let put = ""
    // "https:\/\/" in json is an ordinary link
    if (scheme) put = isPlainScheme(scheme) ? scheme : plainScheme(scheme)
    else if (dot) put = "."
    else if (at) put = "@"
    else if (colon) put = ":"
    else if (slash) put = "/"
    else if (!scanning) continue
    text += raw.slice(from, match.index)
    from = match.index + match[0].length
    if (soft) joined.push(text.length)
    else if (put && put !== match[0]) defanged.push(text.length)
    text += put
  }
  return { text: text + raw.slice(from), defanged, joined }
}

const isPlainScheme = (written: string) =>
  /^(?:https?|ftps?|sftp|wss?|ldaps?):\/\/$/i.test(written.replaceAll("\\/", "/"))

function plainScheme(written: string): string {
  const name = written.replace(/[^a-z*_].*$/i, "").toLowerCase()
  const plain = name.replace(/^h[tx*_]{2}p/, "http").replace(/^f[tx]p/, "ftp")
  return `${plain}:${written.includes("\\/") ? "\\/\\/" : "//"}`
}

export function refangText(text: string): string {
  return clean(text, false).text
}

const PRINTABLE_ESCAPE = /=([2-7][0-9A-F])/g

// soft line breaks and =3D, from the source of an email
function decodeQuotedPrintable(raw: string): string {
  if (!/=\r?\n/.test(raw) || !/=(?:3D|20|2E|3A|2F)/.test(raw)) return raw
  return raw
    .replace(/=\r?\n/g, "")
    .replace(PRINTABLE_ESCAPE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

const URL_AT_LINE_END =
  /(<?)((?:h[tx*_]{2}ps?|f[tx]ps?)[[(]?:[\])]?\/\/[^\s<>"'`]{4,})(\r?\n)(?=[ \t]{0,8}([^\s<>"'`]+))/gi
const OWN_START = /^(?:[a-z][a-z0-9+.-]*[[(]?:|[[({*#•|-]|\d{1,4}[-/:.]\d|\w+=)/i

// a url cut by a line break keeps only half its path; put it back where the wrap is clear
function joinWrappedUrls(raw: string): string {
  if (!raw.includes("\n") || !raw.includes("//")) return raw
  const breaks: Array<[number, number]> = []
  URL_AT_LINE_END.lastIndex = 0
  for (let match = URL_AT_LINE_END.exec(raw); match; match = URL_AT_LINE_END.exec(raw)) {
    const at = match.index + match[1].length + match[2].length
    if (match[1]) {
      const inside = /^[^\s<>]*(?:\r?\n[ \t]*[^\s<>]+){1,12}>/.exec(raw.slice(at, at + 2000))
      if (!inside) continue
      for (const newline of inside[0].matchAll(/\r?\n[ \t]*/g)) {
        breaks.push([at + newline.index, at + newline.index + newline[0].length])
      }
      continue
    }
    let end = at
    let url = match[2]
    for (let line = 0; line < 8; line++) {
      const gap = /^\r?\n[ \t]*/.exec(raw.slice(end, end + 24))
      const lineStart = raw.lastIndexOf("\n", end - 1) + 1
      if (!gap) break
      const next = end + gap[0].length
      const nextEnd = raw.indexOf("\n", next)
      const nextLine = raw.slice(next, nextEnd < 0 ? next + 400 : Math.min(nextEnd, next + 400))
      const token = /^[^\s<>"'`]+/.exec(nextLine)?.[0]
      if (!token || !continues(raw.slice(lineStart, end), url, token, nextLine)) break
      breaks.push([end, next])
      url += token
      end = next + token.length
      if (!/^\r?\n/.test(raw.slice(end, end + 2))) break
    }
  }
  if (breaks.length === 0) return raw
  let text = ""
  let from = 0
  for (const [start, end] of breaks) {
    if (start < from) continue
    text += raw.slice(from, start) + SOFT
    from = end
  }
  return text + raw.slice(from)
}

function continues(line: string, url: string, token: string, nextLine: string): boolean {
  // mail and documents wrap somewhere from 60 to 130 columns; a log line does not
  if (line.length < 60 || line.length > 130 || nextLine.trimEnd().length > line.length) return false
  if (OWN_START.test(token) || startsWithHost(token)) return false
  // rows of the same shape are records, not a paragraph
  if (line.slice(0, 5) === nextLine.slice(0, 5)) return false
  const plainWord = /^[a-z]+[.,;:!?)]*$/i.test(token)
  if (plainWord) {
    return /[/\-=&?%_+]$/.test(url) && token === nextLine.trim() && /^[a-z]+$/.test(token)
  }
  return /[/\-=&?%_+]$/.test(url) || /[/=&%?_]/.test(token)
}

function startsWithHost(token: string): boolean {
  const host = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[/:]|$)/i.exec(token)?.[1].toLowerCase()
  if (!host) return false
  return isValidIPv4(host) || (TLDS.has(host.slice(host.lastIndexOf(".") + 1)) && !nameNoise(host))
}

// ---- one pattern, one pass: the leftmost match wins, then the order below

// latin, greek, cyrillic, armenian, hebrew and arabic letters; other scripts run on without spaces
const CHAR = "a-z0-9_\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f\\u0370-\\u06ff"
const LABEL = `[${CHAR}](?:[${CHAR}-]{0,61}[${CHAR}])?`
const ENDING = "(?:xn--[a-z0-9-]{2,59}|[a-z\\u00c0-\\u024f\\u0370-\\u06ff]{2,63})"
const NAME = `(?:${LABEL}\\.)+${ENDING}(?![${CHAR}-])`
const URL_CHAR = "[^\\s<>\"'`{}|\\\\^\\u201c\\u201d\\u2026\\u3000-\\u303f\\uff00-\\uffef]"
// a slash or an ampersand may be escaped inside json
const URL_TEXT = `(?:${URL_CHAR}|\\\\\\/|\\\\u00(?:2[3-6f]|3[df]))+`
const DEEP = '[^\\\\/:*?"<>|\\r\\n\\t]{1,100}(?=\\\\)'
const LAUNCHERS = "cmd|powershell|pwsh|rundll32|regsvr32|mshta|[wc]script|msiexec|certutil|start"
const ROOTS =
  "etc|usr|var|tmp|home|opt|root|bin|sbin|dev|proc|mnt|srv|lib|lib64|boot|run|media|Users|Library|Applications|private|System|Volumes|data|storage|sdcard"
const EXECUTABLES =
  "exe|dll|sys|scr|bat|cmd|ps1|vbs|vbe|jse|wsf|hta|lnk|iso|msi|docm|xlsm|pptm|jar|apk|dmg"
// a last part may hold spaces when it ends like a program, unless it is a program and its argument
const SPACED = `(?!(?:${LAUNCHERS}) )[^\\\\/:*?"<>|\\r\\n\\t,;]{1,80}?\\.(?:${EXECUTABLES}|zip|rar|7z|pdf|docx?|xlsx?|txt|js)(?![\\w-]|\\.\\w)`
const SEGMENTS = `(?:\\\\{1,2}(?:${DEEP}|${SPACED}|[^\\\\/:*?"<>|\\s,;)\\]]+))+`

const PATTERN = new RegExp(
  [
    `(?<url>${startsAfter("a-z0-9")}(?:https?|ftps?|sftp|wss?|ldaps?|rmi|tcp|udp|smb|ssh|telnet|rtsp):${SLASHES}${URL_TEXT})`,
    `(?<encoded>${startsAfter("a-z0-9")}https?%(?:25)?3a%(?:25)?2f%(?:25)?2f[^\\s&"'<>]+)`,
    `(?<email>${startsAfter("\\w.+%-")}[a-z0-9_](?:[\\w.+%'=-]{0,62}[\\w+=-])?@${NAME})`,
    `(?<registry>${startsAfter("\\w")}(?:HKEY_(?:LOCAL_MACHINE|CURRENT_USER|CLASSES_ROOT|USERS|CURRENT_CONFIG)|HK(?:LM|CU|CR|CC|U)):?${SEGMENTS})`,
    `(?<winpath>(?<![a-z0-9])[a-z]:(?:\\/[^\\s"'<>|*?:,;)\\]\\\\]+)+|(?:${startsAfter("a-z0-9")}[a-z]:|%[a-z_()0-9]{2,40}%|(?<![\\\\:\\w])\\\\{2}[\\w.$-]+)${SEGMENTS})`,
    `(?<unixpath>${startsAfter("\\w.:/~-")}(?:\\/(?:${ROOTS})(?:\\/[\\w.@%+~-]+)+|~(?:\\/[\\w.@%+-]+)+))`,
    `(?<ssdeep>${startsAfter("\\w:")}\\d{1,9}:[a-z0-9/+]{6,64}:[a-z0-9/+]{3,64}(?![\\w:+/]))`,
    `(?<eth>${startsAfter("a-z0-9")}0x[a-f0-9]{40}(?![a-z0-9]))`,
    `(?<hash>${startsAfter("a-z0-9")}(?:[a-f0-9]{128}|[a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{32})(?![a-z0-9]))`,
    `(?<btc>${startsAfter("a-z0-9")}(?:bc1[a-z0-9]{11,71}|[13][a-z1-9]{25,34})(?![a-z0-9]))`,
    `(?<xmr>${startsAfter("a-z0-9")}[48][0-9ab][a-z1-9]{93}(?:[a-z1-9]{11})?(?![a-z0-9]))`,
    `(?<cve>${startsAfter("a-z0-9")}cve[-_ \\u2010-\\u2014]?\\d{4}[-_\\u2010-\\u2014]\\d{4,19}(?!\\d))`,
    `(?<attack>${startsAfter("\\w.-")}(?:T1\\d{3}(?:\\.\\d{3})?|TA\\d{4}|[GSM][01]\\d{3}|C00\\d{2})(?![\\w-]))`,
    `(?<asn>${startsAfter("\\w.-")}asn?[ :#]{0,2}\\d{1,10}(?!\\w|\\.\\d))`,
    `(?<mac>${startsAfter("\\w:.-")}(?:[0-9a-f]{2}(?<sep>[:-])(?:[0-9a-f]{2}\\k<sep>){4}[0-9a-f]{2}|[0-9a-f]{4}\\.[0-9a-f]{4}\\.[0-9a-f]{4})(?![\\w:-]))`,
    `(?<ipv6>${startsAfter("\\w:.")}(?:[0-9a-f]{0,4}:){2,7}(?:(?:\\d{1,3}\\.){3}\\d{1,3}|[0-9a-f]{0,4})(?:\\/\\d{1,3})?(?![\\w:]))`,
    `(?<ipv4>${startsAfter("\\w.")}(?:\\d{1,3}\\.){3}\\d{1,3}(?:\\/\\d{1,2}(?!\\w|\\/|\\.\\d))?(?!\\w|\\.\\d))`,
    `(?<file>(?<![\\w@./\\\\%-])\\w[\\w.-]{0,100}\\.(?:${EXECUTABLES})(?![\\w-]|\\.\\w))`,
    `(?<domain>${startsAfter(`${CHAR}@.%-`)}${NAME})`,
  ].join("|"),
  "gi"
)

const REVERSE_NAME = ".in-addr.arpa"
const NAME_HERE = new RegExp(NAME, "iy")
const PORT_HERE = /:(\d{1,5})(?![\w:])/y
const TAIL_HERE = new RegExp(`(?::\\d{1,5})?(?:\\/|\\\\\\/)${URL_TEXT}`, "iy")

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(text)
}

const LONG_URL = 1000

// where the next field of a list starts: another link, an address, a hash or a date
const NEXT_FIELD =
  /[,;](?=[a-z]{2,6}:\/\/|(?:\d{1,3}\.){3}\d{1,3}(?!\d)|[a-f0-9]{32,128}(?![a-z0-9])|\d{4}-\d\d-\d\d)/i
const HTML_BORDER = /&(?:quot|[lg]t|apos|nbsp|#(?:3[49]|6[02]|x2[27]|x3[ce]));/i

// what follows a link without a space: markdown, html, the next column of a csv row
function trimUrl(url: string, before: string | undefined): string {
  let end = url.length
  const cut = (at: number) => {
    if (at > 0 && at < end) end = at
  }
  cut(url.indexOf("]("))
  cut(url.search(HTML_BORDER))
  cut(url.search(/[,;](?=[a-z]{2,6}:\/\/)/i))
  const query = url.indexOf("?")
  const field = url.search(NEXT_FIELD)
  if (query < 0 || field < query) cut(field)
  if (before === ",") cut(url.indexOf(","))
  const depth = { ")": 0, "]": 0 }
  for (let at = 0; at < end; at++) {
    if (url[at] === "(") depth[")"]--
    else if (url[at] === "[") depth["]"]--
    else if (url[at] === ")" || url[at] === "]") depth[url[at] as ")" | "]"]++
  }
  for (; end > 0; end--) {
    const last = url[end - 1]
    if (last === ")" || last === "]") {
      if (depth[last] <= 0) break
      depth[last]--
    } else if (!/[.,;:!?*]/.test(last)) break
  }
  return url.slice(0, end)
}

const plainUrl = (written: string) =>
  written
    .replaceAll("\\/", "/")
    .replace(/\\u00([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replaceAll("&amp;", "&")

interface UrlParts {
  scheme: string | null
  host: string
  port: string | null
  rest: string
}

function splitUrl(url: string): UrlParts {
  const match =
    /^(?:([a-z][a-z0-9+.-]*):\/\/)?(?:[^/?#]*@)?(\[[^\]]*\]|[^/?#:]*)(?::(\d+))?(.*)$/is.exec(url)
  if (!match) return { scheme: null, host: url, port: null, rest: "" }
  return { scheme: match[1] ?? null, host: match[2], port: match[3] ?? null, rest: match[4] }
}

// punycode and lower case, the form dns sees
function asciiName(name: string): string | null {
  if (/^[\x21-\x7e]+$/.test(name)) return name.toLowerCase()
  return asciiHost(name)
}

const INTERNAL_ENDINGS = new Set(["local", "lan", "corp", "internal", "localdomain", "home"])
// rfc 2606 and 6761: no such name can be registered, but reports use them in examples
const EXAMPLE_ENDINGS = new Set(["example", "test", "invalid", "localhost"])

type HostKind =
  | { kind: "ip"; ip: string; version: 4 | 6; note?: string }
  | { kind: "domain"; name: string; note?: string }
  | { kind: "internal"; name: string }

function readHost(written: string): HostKind | null {
  const host = written.replace(/\.$/, "")
  if (isValidIPv4(host)) return { kind: "ip", ip: host, version: 4 }
  if (host.startsWith("[")) {
    const ip = host.slice(1, -1)
    return isValidIPv6(ip) ? { kind: "ip", ip: compressIPv6(ip), version: 6 } : null
  }
  // http://3232235777/ and http://0x7f.1/ are addresses to a browser
  if (/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}$/i.test(host)) {
    const ip = asciiHost(host)
    return ip && isValidIPv4(ip) ? { kind: "ip", ip, version: 4, note: `written as ${host}` } : null
  }
  const name = asciiName(host)
  if (!name || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(name)) return null
  const ending = name.slice(name.lastIndexOf(".") + 1)
  if (!name.includes(".") || INTERNAL_ENDINGS.has(ending) || name.endsWith(".home.arpa")) {
    return { kind: "internal", name }
  }
  if (ending === "onion") return { kind: "domain", name, note: "Tor service" }
  if (!TLDS.has(ending) && !EXAMPLE_ENDINGS.has(ending)) return null
  return {
    kind: "domain",
    name,
    ...(name !== host.toLowerCase() ? { note: `written ${host}` } : {}),
  }
}

const safeDecode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const RUN_LENGTHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

// proofpoint swaps characters out of the link and keeps them, base64 encoded, after the last "__;"
function proofpointV3(url: string): string | null {
  const match = /\/v3\/__(.+?)__;(.*?)!/.exec(url)
  if (!match) return null
  let kept: string[]
  try {
    const binary = atob(match[2].replaceAll("-", "+").replaceAll("_", "/"))
    kept = [...new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))]
  } catch {
    return null
  }
  let at = 0
  const take = (count: number) => kept.slice(at, (at += count)).join("")
  return safeDecode(match[1])
    .replace(/\*(?:\*(.))?/g, (_, run?: string) => take(run ? RUN_LENGTHS.indexOf(run) + 2 : 1))
    .replace(/^([a-z0-9+.-]+:\/)(?=[^/])/i, "$1/")
}

// the link a wrapper, redirector or archive carries inside itself
export function innerUrl(url: string): string | null {
  const { host } = splitUrl(url)
  if (/^urldefense\.com$/i.test(host)) return proofpointV3(url)
  if (/^urldefense\.proofpoint\.com$/i.test(host)) {
    const value = /[?&]u=([^&]+)/.exec(url)?.[1]
    if (value && url.includes("/v2/")) {
      return safeDecode(value.replaceAll("-", "%").replaceAll("_", "/"))
    }
    return value ? safeDecode(value) : null
  }
  const encoded = /https?%(?:25)?3a%(?:25)?2f%(?:25)?2f[^&\s]+/i.exec(url)?.[0]
  if (encoded) {
    const once = safeDecode(encoded)
    return /^https?%3a/i.test(once) ? safeDecode(once) : once
  }
  const plain = /(.)(https?:\/\/.+)$/i.exec(url.slice(8))
  if (!plain || !/[=/?*]/.test(plain[1])) return null
  return plain[1] === "=" ? plain[2].replace(/&.*$/, "") : plain[2]
}

// "::ffff:192.0.2.1" is how a server with one socket for both versions logs an ipv4 client
function mappedIpv4(ip: string): string | null {
  const value = addressToBigInt(ip)?.value
  return value !== undefined && value >> 32n === 0xffffn
    ? bigIntToAddress(value & 0xffffffffn, 4)
    : null
}

const HASH_TYPES: Record<number, IocType> = { 32: "md5", 40: "sha1", 64: "sha256", 128: "sha512" }

function isBlockSize(text: string): boolean {
  const blocks = Number(text) / 3
  return Number.isInteger(blocks) && blocks > 0 && Number.isInteger(Math.log2(blocks))
}

// a header that lists message ids may run over several lines
const MESSAGE_ID_BEFORE =
  /(?:\b(?:message-id|id)\s*[:=]?\s*<?|(?:^|\n)(?:references|in-reply-to):(?:[^\n]|\n[ \t])*)$/i

// every match in the clean text, in order; returns nothing for text that only looks the part
function scan(text: string, emit: (hit: Hit) => void) {
  const addressHit = (
    ip: string,
    version: 4 | 6,
    span: Pick<Hit, "start" | "end" | "derived">,
    extra: Partial<Hit> = {}
  ) => {
    const inner = version === 6 ? mappedIpv4(ip) : null
    if (inner) return addressHit(inner, 4, span, { ...extra, note: `written as ${ip}` })
    const scope = nonPublicReason(ip) ?? undefined
    const noise = RESOLVERS.has(ip) ? "public DNS resolver" : undefined
    emit({ type: version === 4 ? "ipv4" : "ipv6", value: ip, scope, noise, ...span, ...extra })
  }

  const blockHit = (
    ip: string,
    version: 4 | 6,
    length: number,
    span: Pick<Hit, "start" | "end">
  ): boolean => {
    if (length > (version === 4 ? 32 : 128)) return false
    const base = bigIntToAddress(blockAt(addressToBigInt(ip)!.value, length, version).base, version)
    const scope = length === 0 ? "every address" : (nonPublicReason(base) ?? undefined)
    emit({ type: "cidr", value: `${base}/${length}`, scope, ...span })
    if (base !== ip) addressHit(ip, version, { ...span, derived: true })
    return true
  }

  const nameHit = (host: HostKind, span: Pick<Hit, "start" | "end" | "derived">, port?: number) => {
    if (host.kind === "ip") {
      addressHit(host.ip, host.version, span, { port, note: host.note })
    } else if (host.kind === "domain") {
      const noise = hostNoise(host.name) ?? undefined
      emit({ type: "domain", value: host.name, noise, port, note: host.note, ...span })
    } else if (host.name.includes(".")) {
      emit({ type: "domain", value: host.name, scope: "internal name", port, ...span })
    }
  }

  const urlHit = (raw: string, start: number, depth = 0, note?: string): number => {
    const before = depth ? undefined : text[start - 1]
    // a long run with no host at its start is not worth reading to its end
    if (raw.length > LONG_URL) {
      const head = plainUrl(trimUrl(raw.slice(0, LONG_URL), before))
      if (!readHost(splitUrl(head).host)) return 0
    }
    const found = trimUrl(raw, before)
    const value = plainUrl(found)
    const parts = splitUrl(value)
    const host = readHost(parts.host)
    if (!host) return 0
    const end = start + found.length
    const derived = depth > 0
    const port = parts.port ? Number(parts.port) : undefined
    const hostName = host.kind === "ip" ? host.ip : host.name
    const scope =
      host.kind === "ip"
        ? (nonPublicReason(host.ip) ?? undefined)
        : host.kind === "internal" && hostName !== "localhost"
          ? "internal name"
          : undefined
    const written = parts.scheme
      ? `${parts.scheme.toLowerCase()}://${value.slice(parts.scheme.length + 3)}`
      : value
    const shown = written.replace(parts.host, parts.host.toLowerCase())
    emit({
      type: "url",
      value: shown,
      key: parts.rest === "/" ? shown.slice(0, -1) : shown,
      start,
      end,
      derived,
      scope,
      noise: host.kind === "ip" ? undefined : (urlNoise(hostName) ?? undefined),
      note,
    })
    nameHit(host, { start, end, derived: true }, port)
    const inner = depth < 3 ? innerUrl(value) : null
    if (inner) urlHit(inner, start, depth + 1, `found inside a link at ${hostName}`)
    else if (host.kind === "domain" && urlNoise(hostName)) citedHits(parts.rest, { start, end })
    return found.length
  }

  // a report links the sample or the cve it is about
  const citedHits = (path: string, at: Pick<Hit, "start" | "end">) => {
    const span = { ...at, derived: true }
    const hash = /(?<![a-z0-9])(?:[a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{32})(?![a-z0-9])/i.exec(path)
    if (hash) {
      emit({ type: HASH_TYPES[hash[0].length], value: hash[0].toLowerCase(), ...span })
    }
    const cve = /cve-\d{4}-\d{4,19}/i.exec(path)
    if (cve) emit({ type: "cve", value: cve[0].toUpperCase(), ...span })
    const technique = /\/techniques\/(T1\d{3})(?:\/(\d{3}))?/.exec(path)
    if (technique) {
      emit({ type: "attack", value: technique.slice(1).filter(Boolean).join("."), ...span })
    }
  }

  // a name or address with a path after it is a link without its scheme
  const withPath = (start: number, end: number): number => {
    const tail = matchAt(TAIL_HERE, text, end)
    return tail ? urlHit(text.slice(start, end + tail[0].length), start) : 0
  }

  const portAfter = (start: number, end: number): number | undefined => {
    const at = text[start - 1] === "[" && text[end] === "]" ? end + 1 : end
    const port = matchAt(PORT_HERE, text, at)
    return port ? Number(port[1]) : undefined
  }

  const domainHit = (written: string, start: number): number => {
    let name = written
    let host = readHost(name)
    // "evil.com.The next sentence": drop a last word that is not an ending
    while (!host && /\.[A-Z][a-z]*$/.test(name) && name.split(".").length > 2) {
      name = name.slice(0, name.lastIndexOf("."))
      host = readHost(name)
    }
    if (!host) return 0
    const end = start + name.length
    const linked = withPath(start, end)
    if (linked) return linked
    const noise = nameNoise(name)
    if (noise && host.kind === "domain") {
      emit({ type: "domain", value: host.name, noise, start, end })
    } else {
      nameHit(host, { start, end }, portAfter(start, end))
    }
    return name.length
  }

  PATTERN.lastIndex = 0
  for (let match = PATTERN.exec(text); match; match = PATTERN.exec(text)) {
    const used = readMatch(match)
    PATTERN.lastIndex = match.index + (used || 1)
  }

  function readMatch(match: RegExpExecArray): number {
    const raw = match[0]
    const start = match.index
    const end = start + raw.length
    const groups = match.groups!
    const span = { start, end }

    if (groups.url) return urlHit(raw, start)
    if (groups.encoded) {
      const once = safeDecode(raw)
      const url = /^https?%3a/i.test(once) ? safeDecode(once) : once
      return urlHit(url, start, 1, "decoded from percent-encoding") ? raw.length : 0
    }
    if (groups.email) {
      const at = raw.lastIndexOf("@")
      const host = readHost(raw.slice(at + 1))
      if (!host || host.kind === "ip") return 0
      const local = raw.slice(0, at)
      const messageId =
        MESSAGE_ID_BEFORE.test(text.slice(Math.max(0, start - 400), start)) ||
        (local.length > 28 && /\d{4}/.test(local))
      const noise = messageId
        ? "message id, not a mailbox"
        : hostNoise(host.name) === "documentation name"
          ? "documentation name"
          : undefined
      const value = `${local}@${host.name}`
      emit({ type: "email", value, key: value.toLowerCase(), noise, ...span })
      if (!messageId) nameHit(host, { ...span, derived: true })
      return raw.length
    }
    if (groups.registry || groups.winpath) {
      const before = text[start - 1]
      const closing = before === '"' ? '"' : before === "[" && groups.registry ? "]" : null
      const close = closing ? text.indexOf(closing, start) : -1
      const whole =
        close > start && close - start < 400 && !text.slice(start, close).includes("\n")
          ? text.slice(start, close)
          : cutPath(raw)
      const value = whole
        .replaceAll("\\\\", "\\")
        .replace(/^\\(?=[^\\])/, "\\\\")
        .replace(/^(HK\w+):/i, "$1")
        .replace(/[\s.,;:)\]'\\]+$/, "")
      const type = groups.registry ? "registry" : "path"
      emit({ type, value, key: shortHive(value).toLowerCase(), start, end: start + whole.length })
      return whole.length
    }
    if (groups.unixpath) {
      const value = raw.replace(/[.,;:]+$/, "")
      emit({ type: "path", value, start, end: start + value.length })
      return raw.length
    }
    if (groups.ssdeep) {
      if (!isBlockSize(raw.slice(0, raw.indexOf(":")))) return 0
      emit({ type: "ssdeep", value: raw, ...span })
      return raw.length
    }
    if (groups.hash) {
      if (text[end] === ".") {
        const name = matchAt(NAME_HERE, text, start)?.[0]
        const used = name && name.length > raw.length + 4 ? domainHit(name, start) : 0
        if (used) return used
      }
      const value = raw.toLowerCase()
      const noise = EMPTY_HASHES.has(value)
        ? "hash of an empty file"
        : /^(.)\1+$/.test(value) || /^\d+$/.test(value)
          ? "digits only, unlikely to be a hash"
          : undefined
      emit({ type: HASH_TYPES[raw.length], value, noise, ...span })
      return raw.length
    }
    if (groups.eth) {
      const sum = ethereumChecksum(raw)
      const empty = /^0x(.)\1+$/i.test(raw)
      emit({
        type: "eth",
        value: raw,
        key: raw.toLowerCase(),
        noise: sum === "invalid" ? "checksum does not match" : empty ? "null address" : undefined,
        note: sum === "none" ? "written without a checksum" : undefined,
        ...span,
      })
      return raw.length
    }
    if (groups.btc) {
      const valid = isBitcoinAddress(raw)
      // the short format is only letters and digits, so a failed checksum means it is something else
      if (!valid && (!/^bc1[qp]/i.test(raw) || raw.length < 38)) return 0
      const noise = valid ? undefined : "checksum does not match"
      emit({ type: "btc", value: /^bc1/i.test(raw) ? raw.toLowerCase() : raw, noise, ...span })
      return raw.length
    }
    if (groups.xmr) {
      if (!isMoneroAddress(raw)) return 0
      emit({ type: "xmr", value: raw, ...span })
      return raw.length
    }
    if (groups.cve) {
      const [year, number] = raw.match(/\d+/g)!
      if (Number(year) < 1999 || Number(year) > 2099) return 0
      emit({ type: "cve", value: `CVE-${year}-${number}`, ...span })
      return raw.length
    }
    if (groups.attack) {
      if (raw !== raw.toUpperCase()) return 0
      emit({ type: "attack", value: raw, ...span })
      return raw.length
    }
    if (groups.asn) {
      const asn = Number(/\d+$/.exec(raw)![0])
      if (!/^(?:AS\d|ASN)/i.test(raw) || !/^AS/.test(raw) || asn < 1 || asn > 4294967295) return 0
      const reserved =
        (asn >= 64512 && asn <= 65534) || (asn >= 4200000000 && asn <= 4294967294)
          ? "private use"
          : asn === 23456 || asn === 65535 || (asn >= 64496 && asn <= 64511)
            ? "reserved"
            : undefined
      emit({ type: "asn", value: `AS${asn}`, scope: reserved, ...span })
      return raw.length
    }
    if (groups.mac) {
      const hex = raw.replace(/[^0-9a-f]/gi, "").toLowerCase()
      const value = hex.match(/../g)!.join(":")
      const noise = /^(?:0+|f+)$/.test(hex) ? "broadcast or empty address" : undefined
      emit({ type: "mac", value, noise, ...span })
      return raw.length
    }
    if (groups.ipv6) {
      const [address, length] = raw.split("/")
      // eight pairs is a wwn or a clipped fingerprint, and "::" alone is punctuation
      if (address === "::" || /^(?:[0-9a-f]{2}:){7}[0-9a-f]{2}$/i.test(address)) return 0
      if (!isValidIPv6(address)) return 0
      const ip = compressIPv6(address)
      if (length !== undefined && blockHit(ip, 6, Number(length), span)) return raw.length
      addressHit(ip, 6, span, { port: portAfter(start, end) })
      return raw.length
    }
    if (groups.ipv4) {
      const [address, length] = raw.split("/")
      if (!isValidIPv4(address)) return 0
      if (length !== undefined && blockHit(address, 4, Number(length), span)) return raw.length
      if (text.slice(end, end + REVERSE_NAME.length).toLowerCase() === REVERSE_NAME) {
        const ip = address.split(".").reverse().join(".")
        addressHit(ip, 4, span, { note: "read from its reverse DNS name" })
        return raw.length + REVERSE_NAME.length
      }
      // "7.0.0.10.static.isp.net" is a host, whatever it starts with
      const name = text[end] === "." ? matchAt(NAME_HERE, text, start)?.[0] : undefined
      const used = name && name.length > raw.length ? domainHit(name, start) : 0
      if (used) return used
      const [before, after] = [
        text.slice(Math.max(0, start - 24), start),
        text.slice(end, end + 12),
      ]
      if (looksLikeVersion(before, address, after)) {
        emit({ type: "ipv4", value: address, noise: "looks like a version number", ...span })
        return raw.length
      }
      const linked = withPath(start, end)
      if (linked) return linked
      addressHit(address, 4, span, { port: portAfter(start, end) })
      return raw.length
    }
    if (groups.file) {
      emit({ type: "file", value: raw, key: raw.toLowerCase(), ...span })
      return raw.length
    }
    return domainHit(raw, start)
  }
}

// "C:\Windows\a.exe and \\server\b" reads as one path because folder names may hold spaces
function cutPath(path: string): string {
  const cut =
    /\.(?!net\s)[a-z][a-z0-9]{1,4}(?=\s)|\s+(?=HK[A-Z_]+:?\\|[a-z]:\\|(?:and|or|to|was|is)\s)/i
  const match = cut.exec(path)
  if (!match) return path
  return path.slice(0, match.index + (match[0].startsWith(".") ? match[0].length : 0))
}

const HIVES: Record<string, string> = {
  HKEY_LOCAL_MACHINE: "HKLM",
  HKEY_CURRENT_USER: "HKCU",
  HKEY_CLASSES_ROOT: "HKCR",
  HKEY_USERS: "HKU",
  HKEY_CURRENT_CONFIG: "HKCC",
}

const shortHive = (key: string) =>
  key.replace(/^HKEY_[A-Z_]+/i, (hive) => HIVES[hive.toUpperCase()] ?? hive)

export const longHive = (key: string) =>
  key.replace(/^HK[A-Z_]+/i, (hive) => {
    const long = Object.entries(HIVES).find(([, short]) => short === hive.toUpperCase())
    return long ? long[0] : hive.toUpperCase()
  })

// ---- collecting

const ATTACK_CONTEXT = /att&ck|mitre|\bT1\d{3}\b|\bTA00\d\d\b/i

export class IocCollector {
  private readonly found = new Map<string, Indicator>()
  private aboutAttack = false

  add(chunk: string) {
    this.aboutAttack ||= ATTACK_CONTEXT.test(chunk)
    const { text, defanged, joined } = clean(joinWrappedUrls(decodeQuotedPrintable(chunk)), true)
    let nextDefanged = 0
    let nextJoined = 0
    scan(text, (hit) => {
      while (defanged[nextDefanged] < hit.start) nextDefanged++
      while (joined[nextJoined] < hit.start) nextJoined++
      this.count(
        hit,
        defanged[nextDefanged] <= hit.end,
        hit.type === "url" && joined[nextJoined] <= hit.end
      )
    })
  }

  private count(hit: Hit, defanged: boolean, joined: boolean) {
    const key = `${hit.type} ${hit.key ?? hit.value}`
    let item = this.found.get(key)
    if (!item) {
      item = { type: hit.type, value: hit.value, count: 0, defanged: false, ports: [], notes: [] }
      if (hit.scope) item.scope = hit.scope
      if (hit.noise) item.noise = hit.noise
      this.found.set(key, item)
    }
    item.count++
    if (defanged) item.defanged = true
    // one clear sighting outweighs any number of doubtful ones
    if (!hit.noise || (item.defanged && hit.noise !== "checksum does not match")) delete item.noise
    if (hit.port && hit.port <= 65535 && !item.ports.includes(hit.port) && item.ports.length < 8) {
      item.ports.push(hit.port)
    }
    const notes = [hit.note, joined ? "joined across a line break" : undefined]
    for (const note of notes) if (note && !item.notes.includes(note)) item.notes.push(note)
  }

  // within a type: what someone defanged, then what appears most, then as written
  finish(): Indicator[] {
    const order = new Map(IOC_TYPES.map(({ type }, index) => [type as IocType, index]))
    for (const item of this.found.values()) {
      if (item.type === "attack" && !this.aboutAttack && !/^TA?1?\d/.test(item.value)) {
        item.noise = "only an ATT&CK id if the text is about ATT&CK"
      }
    }
    return [...this.found.values()].sort(
      (a, b) =>
        order.get(a.type)! - order.get(b.type)! ||
        Number(b.defanged) - Number(a.defanged) ||
        b.count - a.count
    )
  }
}

const CHUNK = 32 * 1024

// ends a chunk on a line break that is not in the middle of a wrapped url
function chunkEnd(text: string, from: number, limit: number): number {
  let cut = text.lastIndexOf("\n", limit)
  const first = cut
  for (let tries = 0; tries < 20 && cut > from; tries++) {
    const lineStart = text.lastIndexOf("\n", cut - 1) + 1
    if (lineStart <= from || !text.slice(lineStart, cut).includes("//")) return cut + 1
    cut = lineStart - 1
  }
  if (first > from) return first + 1
  for (let at = limit; at > limit - 4096 && at > from; at--) {
    if (/[\s,;"']/.test(text[at])) return at + 1
  }
  return limit
}

export function* textChunks(text: string, size = CHUNK): Generator<string> {
  let at = 0
  while (text.length - at > size) {
    const end = chunkEnd(text, at, at + size)
    yield text.slice(at, end)
    at = end
  }
  yield text.slice(at)
}

export function extractIndicators(text: string): Indicator[] {
  const collector = new IocCollector()
  for (const chunk of textChunks(text)) collector.add(chunk)
  return collector.finish()
}

export interface WorkOptions {
  signal?: AbortSignal
  onProgress?: (share: number) => void
}

// a few milliseconds of work, then the page gets a turn; resolves to false when stopped
export async function inSlices(
  text: string,
  work: (chunk: string) => void,
  { signal, onProgress }: WorkOptions = {}
): Promise<boolean> {
  let done = 0
  let started = performance.now()
  for (const chunk of textChunks(text)) {
    if (signal?.aborted) return false
    work(chunk)
    done += chunk.length
    if (performance.now() - started > 12) {
      onProgress?.(done / text.length)
      await new Promise((resolve) => setTimeout(resolve))
      started = performance.now()
    }
  }
  return !signal?.aborted
}

// ---- writing indicators so that nothing can be clicked

const breakDots = (name: string) => name.replaceAll(".", "[.]")

export function defangValue(type: IocType, value: string): string {
  switch (type) {
    case "ipv4":
    case "domain":
      return breakDots(value)
    case "ipv6":
      return value.replaceAll(":", "[:]")
    case "cidr": {
      const [address, length] = value.split("/")
      return `${defangValue(address.includes(":") ? "ipv6" : "ipv4", address)}/${length}`
    }
    case "email": {
      const at = value.lastIndexOf("@")
      return `${value.slice(0, at)}[@]${breakDots(value.slice(at + 1))}`
    }
    case "url": {
      const { scheme, host } = splitUrl(value)
      const hostAt = value.indexOf(host, scheme ? scheme.length + 3 : 0)
      const safe = host.startsWith("[") ? host.replaceAll(":", "[:]") : breakDots(host)
      const head = value.slice(0, hostAt).replace(/^http/i, "hxxp").replace(/^ftp/i, "fxp")
      return head + safe + value.slice(hostAt + host.length)
    }
    default:
      return value
  }
}

const KEEP_AS_WRITTEN = /^looks like/

// json text has to stay valid json
function defangWritten(type: IocType, written: string): string {
  if (!written.includes("\\/")) return defangValue(type, written)
  return defangValue(type, written.replaceAll("\\/", "/")).replaceAll("/", "\\/")
}

// every address, name, link and mailbox in the text, and nothing else
export function defangText(raw: string): string {
  const { text } = clean(raw, false)
  let out = ""
  let from = 0
  scan(text, (hit) => {
    if (hit.derived || hit.start < from) return
    if (hit.noise && KEEP_AS_WRITTEN.test(hit.noise)) return
    out += text.slice(from, hit.start) + defangWritten(hit.type, text.slice(hit.start, hit.end))
    from = hit.end
  })
  return out + text.slice(from)
}
