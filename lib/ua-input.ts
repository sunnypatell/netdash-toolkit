import { isKnownClientName, parseUa, unescaped, type UaClientHints } from "@/lib/ua-parse"
import { botClaim } from "@/lib/ua-bots"

export interface UaCount {
  ua: string
  count: number
}

export interface UaInput {
  // most frequent first
  agents: UaCount[]
  // client hints that came with a pasted request
  hints: UaClientHints | null
  // lines with nothing in them that looks like a user agent
  skipped: number
  // a json document holds entries, whatever its line breaks
  unit: "line" | "entry"
}

const HEADER = /^(user-agent|sec-ch-ua[\w-]*)\s*:\s*(.*)$/i
// how a browser's "copy as curl" writes a header
const CURL = /^-H\s+(['"])(.*)\1\s*[\\^]?$/

function bareHeader(line: string): string {
  const text = line.trim()
  // the windows form has a caret before every special character, and writes a quote as \" or as ""
  if (!/^-H \^"/.test(text)) return CURL.exec(text)?.[2] ?? text
  const header = CURL.exec(text.replace(/\^(.)/g, "$1"))?.[2]
  return header?.replace(/[\\"](["\\])/g, "$1") ?? text
}

const unquote = (value: string) => value.replace(/^"(.*)"$/, "$1")

function brandList(value: string): UaClientHints["brands"] {
  return [...value.matchAll(/"((?:[^"\\]|\\.)*)"\s*;\s*v="([^"]*)"/g)].map((match) => ({
    brand: match[1],
    version: match[2],
  }))
}

function hintsFrom(headers: Map<string, string>): UaClientHints | null {
  const text = (name: string) => {
    const value = headers.get(name)
    return value === undefined ? undefined : unquote(value) || undefined
  }
  const brands = headers.get("sec-ch-ua")
  const full = headers.get("sec-ch-ua-full-version-list")
  const mobile = headers.get("sec-ch-ua-mobile")
  const hints: UaClientHints = {
    ...(brands && { brands: brandList(brands) }),
    ...(full && { fullVersionList: brandList(full) }),
    ...(mobile && { mobile: mobile === "?1" }),
    platform: text("sec-ch-ua-platform"),
    platformVersion: text("sec-ch-ua-platform-version"),
    model: text("sec-ch-ua-model"),
    architecture: text("sec-ch-ua-arch"),
    bitness: text("sec-ch-ua-bitness"),
  }
  return Object.values(hints).some((value) => value !== undefined) ? hints : null
}

const PRODUCT = /^[A-Za-z][\w.!-]*\/[\w.]+|^Mozilla\/|bot\b|crawler|spider|fetcher\b/i
// apps write "Instagram 415.0 Android (33/13; ...)" and "Pinterest for Android/11.2 (a52q; 13)"
const APP = /^[A-Za-z][\w.!-]*(?: [\w.-]+){0,3}[ /]\d[\w.]*(?: \w+)? ?\([^)]*;/
// apache and nginx: status, size, referrer, user agent
const COMBINED = /" \d{3} (?:\d+|-) "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)"/
const MEDIA_TYPE = /^(?:application|audio|font|image|message|model|multipart|text|video)\/[a-z]/i
// "Europe/Berlin" and "api/v1" have the shape of a program with its version
const TWO_WORDS = /^[\w.!-]+\/(?!\d)[\w.+/-]+$/
// user_agent="...", 'User-Agent': '...' and user_agent=curl/8.5.0, but not a parameter of a link
const LABELLED =
  /(?<![?&\w.-])[\w.-]*user[-_. ]?agent["']?[\])]*\s*(?:=>|[=:])\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(?<==)(?!>|[[<(]?Mozilla)([^\s"',;&]+))/i
// a request, a link, a path or a bare host name
const REQUEST = /^(?:[A-Z]{3,10} \S|https?:|\/|HTTP\/|[\w-]+:\s|[\w-]+(?:\.[\w-]+)+(?::\d+)?$)/
// the line of a log, which starts with a time or an address or quotes the request
const LOG_LINE =
  /^\[?(?:\d{4}[-/]\d\d[-/]\d\d[T ]|(?:\d{1,3}\.){3}\d{1,3}[ :]|\{)|\[\d\d\/[A-Z][a-z]{2}\/\d{4}:|"[A-Z]{3,10} \S+ HTTP\/\d/

// iis and cloudfront: date, time, a request, then the user agent with its spaces written as + or %20
const W3C =
  /^\d{4}-\d\d-\d\d\s\d\d:\d\d:\d\d\s.*?\s[A-Z]{3,10}\s(?:\S+\s)?\/\S*\s.*?\s((?!HTTP\/)[A-Za-z][\w.+%-]*\/\d\S*)/

// the same without the date, or encoded whole as akamai does
const JOINED = /(?:^|\s)([A-Za-z][\w.-]*(?:\/\d[\w.]*\+(?:\(|[A-Za-z][\w.-]*\/)|%2F\d)\S+)/

const given = (value: string) => (value === "" || value === "-" ? null : value)

const isNamed = (value: string) =>
  (PRODUCT.test(value) || APP.test(value)) && !REQUEST.test(value) && !MEDIA_TYPE.test(value)

// a log that cannot hold spaces writes them as %20 or as a plus sign, and akamai encodes the rest too
function spaced(value: string): string {
  if (value.includes(" ")) return value
  if (/^[\w.-]+%2F/i.test(value)) return unescaped(value.replace(/\+/g, " "))
  if (value.includes("%20") && !/\+[A-Z]/.test(value)) return unescaped(value)
  return value.replace(/\+(\+?)/g, " $1")
}

// ClientRequestUserAgent, http.user_agent, user_agent.original, cs(User-Agent)
const AGENT_KEY = /user[-_. ]?agents?(?:[._]original)?\)?$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

type Names = (label: string, ua: string) => boolean

function ownAgents(value: Record<string, unknown>, names: Names): string[] {
  // har and aws waf write a header as name and value, postman and opentelemetry as key and value
  const { name, key, value: content } = value
  for (const [label, inner] of [[name ?? key, content], ...Object.entries(value)]) {
    if (typeof label !== "string") continue
    // caddy lists every value of a header, and elastic keeps the text one level down
    const texts = Array.isArray(inner)
      ? inner.slice(0, /s$/i.test(label) ? undefined : 1)
      : [isRecord(inner) ? (inner.original ?? inner.stringValue) : inner]
    const agents = texts
      .filter((text) => typeof text === "string")
      .map((text) => given(unquote(/%2[0F]/i.test(text) ? spaced(text) : text)))
      .filter((ua) => ua !== null && names(label, ua))
    if (agents.length > 0) return agents as string[]
  }
  return []
}

function agentsIn(value: unknown, names: Names, inText: (text: string) => string | null) {
  const search = (inner: unknown): string[] => {
    if (typeof inner === "string") return [inText(inner) ?? []].flat()
    if (!isRecord(inner)) return []
    const own = Array.isArray(inner) ? [] : ownAgents(inner, names)
    if (own.length > 0) return own
    const found = Object.values(inner)
      .map(search)
      .filter((agents) => agents.length > 0)
    // one request can repeat its headers in several places
    return Array.isArray(inner) || found.some((agents) => agents.length > 1)
      ? found.flat()
      : [...new Set(found.flat())]
  }
  return search(value)
}

function agentsInJson(value: unknown): string[] {
  const known = agentsIn(
    value,
    (label) => AGENT_KEY.test(label),
    () => null
  )
  if (known.length > 0) return known
  // else a known client under any name, or a log line kept as a message
  return agentsIn(
    value,
    (label, ua) => /^(?:ua|agent)s?$/i.test(label) && isNamed(ua),
    (text) =>
      isNamed(text) && (/^Mozilla\//.test(text) || isKnownClientName(text))
        ? text
        : LOG_LINE.test(text)
          ? userAgentIn(text)
          : null
  )
}

/** the values of a json document, or of a json log with one on every line */
function jsonValues(text: string): unknown[] | null {
  if (!/^\s*[[{]/.test(text)) return null
  try {
    return JSON.parse(`[${text.trim().replace(/\}\s*\n\s*\{/g, "},{")}]`) as unknown[]
  } catch {
    return null
  }
}

/** the user agent in one line: a bare one, or one inside a web server, IIS or JSON log line */
export function userAgentIn(line: string): string | null {
  const text = line.trim().replace(/,$/, "")
  if (!text) return null
  const values = text.startsWith("{") ? jsonValues(text) : null
  if (values) return agentsInJson(values)[0] ?? null
  const combined = COMBINED.exec(text)
  if (combined) return given(combined[1])
  const labelled = LABELLED.exec(text)
  if (labelled) return given(labelled[1] ?? labelled[2] ?? labelled[3])
  // an escaped quote opens nothing, and trying each one is slow on a long line
  const quoted = [...text.matchAll(/(?<!\\)"((?:[^"\\]|\\.)*)"|(?<![\w\\])'([^']*)'(?!\w)/g)].map(
    (match) => match[1] ?? match[2]
  )
  const candidates = quoted.filter(
    (value) => isNamed(value) && (value === unquote(text) || !TWO_WORDS.test(value))
  )
  if (candidates.length > 0)
    return candidates.find((value) => /^Mozilla/.test(value)) ?? candidates.at(-1)!
  const bare = !LOG_LINE.test(text) && (isNamed(text) || isKnownClientName(text))
  // with real spaces after the first name, any plus sign is part of a version: "AppleWebKit/528.5+"
  if (bare && /^[A-Za-z][\w.!-]*\/[\w.+-]+ /.test(text)) return text
  const w3c = W3C.exec(text)?.[1]
  if (w3c?.includes("%20")) return spaced(w3c)
  const plus = w3c ?? JOINED.exec(text)?.[1]
  // one that ends inside a parenthesis has real spaces, so its plus signs are its own
  if (plus && !/\([^)]*$/.test(plus)) return spaced(plus)
  // a header found by a search, with the file or line number in front of it, or in a curl command
  const header = /'user-agent:\s*([^']+)'|\buser-agent:\s*([^"]+)/i.exec(text)
  if (header) return (header[1] ?? header[2]).trim()
  if (bare) return text
  // haproxy writes the headers it keeps as {host|user agent}
  const inside = /(?:\bMozilla|(?<=[{|])[A-Za-z][\w.-]*)\/\d[^"|}\t]*/.exec(text)
  return inside ? inside[0].trim() : null
}

interface Row {
  text: string
  count: number
}

// "sort | uniq -c" puts how often a line occurred in front of it; a line number is followed by a tab
function countedRows(lines: readonly string[]): Row[] | null {
  const rows = lines.map((line) => {
    const match = /^(\s*)(\d{1,9})(?: (.*))?$/.exec(line)
    return match && { padded: match[1] !== "", count: Number(match[2]), text: match[3] ?? "" }
  })
  if (!rows.every((row) => row !== null)) return null
  let sure = false
  // a line that holds more than its user agent comes from a log, where the number is something else
  let balance = 0
  for (const { padded, text } of rows) {
    const ua = userAgentIn(text)
    if (ua) balance += ua === unquote(text.trim()) ? 1 : -1
    // "4 Pics 1 Word/3.9" is an app
    sure ||= ua !== null && (padded || /^Mozilla\//.test(ua) || isKnownClientName(ua))
  }
  return sure && balance > 0 ? rows : null
}

// a request, a link, a header or a heading, among lines that are otherwise user agents
const NOT_LISTED =
  /^(?:[A-Z]{3,10} (?:[/*]|https?:)|https?:|\/|[\w-]+:\s)|:$|^\W*(?:http[-_ ])?user[-_ ]?agents?\W*$/i

// once most lines are nothing but a user agent, the odd ones are too: "HTC-3100", "Sectigo DCV"
function listedRows(rows: readonly Row[]): Found[] {
  const found = rows.map(({ text, count }): Found => [userAgentIn(text), count])
  const wordy = rows.filter(({ text }) => /[a-z]/i.test(text)).length
  const bare = rows.filter(({ text }, i) => found[i][0] === text.trim()).length
  if (bare <= wordy / 2) return found
  return found.map(([ua, count], i) => {
    const text = rows[i].text.trim()
    const isAgent = /[a-z]/i.test(text) && !NOT_LISTED.test(text) && !LOG_LINE.test(text)
    return [ua ?? (isAgent ? text : null), count]
  })
}

type Found = [ua: string | null, count: number]

function tally(found: Found[], unit: UaInput["unit"]): UaInput {
  const counts = new Map<string, number>()
  let skipped = 0
  for (const [ua, count] of found) {
    if (ua) counts.set(ua, (counts.get(ua) ?? 0) + count)
    else skipped += count
  }
  const agents = [...counts].map(([ua, count]) => ({ ua, count }))
  return { agents: agents.sort((a, b) => b.count - a.count), hints: null, skipped, unit }
}

// iis, cloudfront and zeek name their columns in a line that starts with #
function columnRows(lines: readonly string[]): Found[] | null {
  const found: Found[] = []
  let columns: string[] = []
  for (const line of lines) {
    const header = /^#fields:?\s+(.+)/i.exec(line)
    if (header) columns = header[1].trim().split(/\s+/)
    if (line.startsWith("#")) continue
    const cells = line.trim().split(line.includes("\t") ? "\t" : / +/)
    const at = columns.findIndex((name) => AGENT_KEY.test(name))
    const ua = at >= 0 && cells.length === columns.length && given(spaced(cells[at]))
    found.push([ua === false ? userAgentIn(line) : ua, 1])
  }
  return columns.length > 0 ? found : null
}

function hintsInJson(value: unknown): UaClientHints | null {
  if (!isRecord(value)) return null
  const headers = new Map<string, string>()
  for (const [name, inner] of Object.entries(value))
    if (/^sec-ch-ua/i.test(name) && typeof inner === "string")
      headers.set(name.toLowerCase(), inner)
  if (headers.size > 0) return hintsFrom(headers)
  return Object.values(value).map(hintsInJson).find(Boolean) ?? null
}

function jsonAgents(text: string, lines: number): UaInput | null {
  const values = jsonValues(text)
  if (!values) return null
  const entries = values.flatMap((value) => value)
  if (entries.length > 0 && entries.every((entry) => typeof entry === "string"))
    return { ...readUaInput(entries.join("\n")), unit: "entry" }
  const found = entries.flatMap((entry): Found[] => {
    const agents = agentsInJson(entry)
    return agents.length > 0 ? agents.map((ua) => [ua, 1]) : [[null, 1]]
  })
  const perLine = values.length === lines && found.length === lines
  return {
    ...tally(found, perLine ? "line" : "entry"),
    hints: found.length === 1 ? hintsInJson(entries[0]) : null,
  }
}

export function readUaInput(text: string): UaInput {
  const all = text.split(/\r?\n/).filter((line) => line.trim())
  // w3c logs describe themselves in lines that start with #
  const lines = all.filter((line) => !line.startsWith("#"))
  const headers = new Map<string, string>()
  let requests = 0
  for (const line of lines.slice(0, 200)) {
    const match = HEADER.exec(bareHeader(line))
    if (!match) continue
    headers.set(match[1].toLowerCase(), match[2].trim())
    if (/^user-agent$/i.test(match[1])) requests++
  }
  // several requests are read like a log, since one set of hints cannot speak for all of them
  if (headers.size > 0 && requests < 2) {
    const ua = headers.get("user-agent")
    return {
      agents: ua ? [{ ua, count: 1 }] : [],
      hints: hintsFrom(headers),
      skipped: 0,
      unit: "line",
    }
  }

  const structured = jsonAgents(text, lines.length)
  if (structured) return structured
  const columns = columnRows(all)
  if (columns) return tally(columns, "line")

  const counted = countedRows(lines)
  // one line is taken at its word, whatever it looks like, unless it is from a log
  if (!counted && lines.length === 1 && !LOG_LINE.test(lines[0].trim()))
    return tally([[userAgentIn(lines[0]) ?? lines[0].trim(), 1]], "line")

  const rows = counted ?? lines.map((line) => ({ text: bareHeader(line), count: 1 }))
  return tally(listedRows(rows), "line")
}

/** 125.0.0.0 says no more than 125 */
export function shortVersion(version: string): string {
  const parts = version.split(".")
  if (parts.length > 3) return parts[0]
  // a tool's 8.5.0 is its real version, a browser's 17.0 is padding
  if (parts.length === 3) return version
  while (parts.length > 1 && parts.at(-1) === "0") parts.pop()
  return parts.join(".")
}

/** how much of a log names a bot or a script, without rounding a few down to none */
export function automatedShare(automated: number, total: number): string {
  if (automated === 0) return "none"
  if (automated === total) return "all"
  const percent = (automated / total) * 100
  if (percent < 1) return "under 1%"
  return percent > 99 ? "over 99%" : `${Math.round(percent)}%`
}

export interface UaSummary {
  lead: string
  rest: string
}

const DEVICE: Record<string, string> = {
  desktop: "a computer",
  mobile: "a phone",
  tablet: "a tablet",
  tv: "a TV",
  headset: "a VR headset",
  console: "a games console",
}

/** the answer in one sentence, split so the first part can stand out */
export function summarizeUa(ua: string, hints?: UaClientHints | null): UaSummary {
  const report = parseUa(ua, hints ?? undefined)
  const claim = botClaim(ua, report)
  if (claim) {
    const from = claim.operator && claim.operator !== claim.name ? ` from ${claim.operator}` : ""
    return {
      lead: `Claims to be ${claim.name}${claim.version ? ` ${shortVersion(claim.version)}` : ""}`,
      rest: `${from}${claim.does ? `, ${claim.does}` : ""}`,
    }
  }
  const { browser, os, device } = report
  if (browser.name === "Unknown" && os.name === "Unknown")
    return { lead: "Not a browser or crawler this tool knows", rest: "" }
  const named =
    browser.name === "Unknown"
      ? "An unknown program"
      : `${browser.name} ${shortVersion(browser.version)}`.trim()
  const system = os.name === "Unknown" ? "" : ` on ${os.name} ${os.version}`.trimEnd()
  const kind = DEVICE[device.type]
  const model = device.model ? `, ${[device.vendor, device.model].filter(Boolean).join(" ")}` : ""
  return { lead: `${named}${system}`, rest: kind ? `, ${kind}${model}` : model }
}

export interface HintRow {
  header: string
  value: string
  says: string
  // sent to every https site without being asked for
  always: boolean
}

export function hintRows(hints: UaClientHints): HintRow[] {
  const list = (brands?: UaClientHints["brands"]) =>
    brands?.map(({ brand, version }) => `${brand} ${version}`).join(", ")
  const rows: Array<[string, string | undefined, string, boolean]> = [
    [
      "Sec-CH-UA",
      list(hints.brands),
      "Browser names and main versions. One name is made up on purpose, so sites do not rely on a fixed list.",
      true,
    ],
    [
      "Sec-CH-UA-Mobile",
      hints.mobile === undefined ? undefined : hints.mobile ? "?1" : "?0",
      "?1 asks for the mobile layout, ?0 for the desktop one.",
      true,
    ],
    ["Sec-CH-UA-Platform", hints.platform, "The operating system.", true],
    [
      "Sec-CH-UA-Platform-Version",
      hints.platformVersion,
      "The system version. On Windows, 13 or higher means Windows 11.",
      false,
    ],
    [
      "Sec-CH-UA-Full-Version-List",
      list(hints.fullVersionList),
      "The same names with their full versions.",
      false,
    ],
    ["Sec-CH-UA-Model", hints.model, "The phone or tablet model. Empty on a computer.", false],
    [
      "Sec-CH-UA-Arch",
      [hints.architecture, hints.bitness && `${hints.bitness}-bit`].filter(Boolean).join(", "),
      "The kind of processor.",
      false,
    ],
  ]
  return rows
    .filter(([, value]) => value)
    .map(([header, value, says, always]) => ({ header, value: value!, says, always }))
}
