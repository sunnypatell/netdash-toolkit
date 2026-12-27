export interface HeaderField {
  name: string
  value: string
}

export interface ResponseBlock {
  // 0 when the paste carried header lines with no status line above them
  status: number
  statusText: string
  // "" when the status line was absent; "2" for h2, which prints no minor version
  httpVersion: string
  fields: HeaderField[]
}

// rfc 9112 4; the minor version is optional because h2/h3 print "HTTP/2 200"
const STATUS_LINE = /^HTTP\/(\d+(?:\.\d+)?)\s+(\d{3})(?:\s+(.*))?$/i

// rfc 9110 5.6.2: token = 1*tchar
const FIELD_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const FIELD_LINE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+:[ \t]+\S/
// devtools' general section, which does not name the version
const DEVTOOLS_STATUS = /^Status Code:\s*(\d{3})\b\s*([^(]*)/i
const REQUEST_LINE = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) \S+ HTTP\/\d/

export function isValidFieldName(name: string): boolean {
  return FIELD_NAME.test(name)
}

export function parseResponseBlocks(raw: string): ResponseBlock[] {
  const blocks: ResponseBlock[] = []
  let current: ResponseBlock | null = null
  // rfc 9112 2.1: an empty line ends the header section, everything after it is body
  let inBody = false

  for (const line of raw.split(/\r?\n/)) {
    const devtools = DEVTOOLS_STATUS.exec(line.trim())
    const status = devtools ? ["", "", ...devtools.slice(1)] : STATUS_LINE.exec(line.trim())
    if (status) {
      current = {
        status: Number(status[2]),
        statusText: (status[3] ?? "").trim(),
        // globalping and some proxies write h2 as "2.0"
        httpVersion: status[1].replace(/^([23])\.0$/, "$1"),
        fields: [],
      }
      blocks.push(current)
      inBody = false
      continue
    }
    // what follows was sent by the browser, not the server
    if (REQUEST_LINE.test(line.trim())) inBody = true

    if (!line.trim()) {
      if (current && current.fields.length > 0) inBody = true
      continue
    }
    if (inBody) continue

    if (!current) {
      current = { status: 0, statusText: "", httpVersion: "", fields: [] }
      blocks.push(current)
    }

    // rfc 9112 5.2: a folded line continues the value above it
    if (/^[ \t]/.test(line) && current.fields.length > 0) {
      current.fields[current.fields.length - 1].value += ` ${line.trim()}`
      continue
    }

    const split = line.indexOf(":")
    if (split <= 0) continue
    // rfc 9110 5.1: no space before the colon, so prose like "Note : see below" is not a field
    const name = line.slice(0, split)
    if (!isValidFieldName(name)) continue
    current.fields.push({ name, value: line.slice(split + 1).trim() })
  }

  return blocks.filter((block) => block.fields.length > 0 || block.status > 0)
}

const COMMON_NAMES = new Set([
  "cache-control",
  "connection",
  "content-encoding",
  "content-length",
  "content-security-policy",
  "content-type",
  "date",
  "etag",
  "last-modified",
  "server",
  "set-cookie",
  "strict-transport-security",
  "vary",
  "via",
])

const GENERAL_NAME =
  /^(?::\w+|Request URL|Request Method|Status Code|Remote Address|Referrer Policy)$/

// newer devtools copy names and values on alternating lines, with no colon at all
function pairedLines(lines: string[]): string[] | null {
  const filled = lines.map((line) => line.trim()).filter(Boolean)
  if (filled.length < 4 || filled.length % 2 !== 0) return null
  const names = filled.filter((_, index) => index % 2 === 0)
  if (!names.every((name) => isValidFieldName(name) || GENERAL_NAME.test(name))) return null
  if (names.filter((name) => COMMON_NAMES.has(name.toLowerCase())).length < 2) return null
  return names.map((name, index) => `${name}: ${filled[index * 2 + 1]}`)
}

// wget -S, quoted mail and markdown put the same few characters before every line
function unindent(lines: string[]): string[] {
  const filled = lines.filter((line) => line.trim())
  const first = filled.find((line) => /^[\s>]*HTTP\/\d/.test(line))
  const leads = (first ? [first] : filled).map((line) =>
    line.slice(0, line.search(first ? /H/ : /\S/))
  )
  const lead = leads.reduce((least, next) => (next.length < least.length ? next : least), leads[0])
  if (!lead) return lines
  // wget writes notes of its own in between, without the indent
  return lines.flatMap((line) =>
    line.startsWith(lead) ? [line.slice(lead.length)] : line.trim() === lead.trim() ? [""] : []
  )
}

// text that went through a word processor or a chat has an empty line after every line
function singleSpaced(lines: string[]): string[] {
  const from = lines.findIndex((line) => line.trim())
  const doubled = lines.slice(from).every((line, index) => index % 2 === 0 || !line.trim())
  return doubled ? lines.filter((line) => line.trim()) : lines
}

// curl -v output, devtools copies and terminal prompts, reduced to plain header lines
export function tidyPaste(raw: string): string {
  let lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/)
  if (lines.some((line) => /^< (?:HTTP\/\d|[\w-]+:)/.test(line))) {
    lines = lines.filter((line) => line.startsWith("<")).map((line) => line.replace(/^< ?/, ""))
  }
  lines = singleSpaced(unindent(lines)).filter((line) => !/^curl: \(\d+\)/.test(line))
  if (!lines.some((line) => /^:?[\w-]+:(?:\s|$)/.test(line) || STATUS_LINE.test(line.trim()))) {
    lines = pairedLines(lines) ?? lines
  }

  const out: string[] = []
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index]
    const next = lines[index + 1]?.trim()
    if (/^:?[\w-]+:$/.test(line.trim()) && next && !FIELD_LINE.test(next) && !/:$/.test(next)) {
      line = `${line.trim()} ${next}`
      index++
    }
    const pseudo = /^:(\w+):\s*(.*)$/.exec(line.trim())
    if (!pseudo) out.push(line)
    else if (pseudo[1] === "status") out.unshift(`HTTP/2 ${pseudo[2]}`)
    // devtools lists the request after the answer, and :method and the like open it
    else if (out.some((before) => FIELD_LINE.test(before))) break
  }
  return out.join("\n")
}

export function parsePaste(raw: string): ResponseBlock[] {
  return parseResponseBlocks(tidyPaste(raw)).filter(
    (block) =>
      // interim responses and a proxy's own tunnel reply are not the server's answer
      !(block.status >= 100 && block.status < 200) &&
      !/^connection established$/i.test(block.statusText)
  )
}

// "Link: https://..." out of a message is an address, unless the name is one that holds addresses
const LABELLED_LINK =
  /^(?!(?:content-|location|refresh|report|nel|access-control-|x-)[\w-]*:)[\w-]+:\s[^\n]*\bh(?:tt|xx)ps?:\/\/[^\n]*$/i

export function looksLikeHeaders(text: string): boolean {
  if (!text.trim() || LABELLED_LINK.test(text.trim())) return false
  const lines = tidyPaste(text).split("\n")
  return lines.some((line) => STATUS_LINE.test(line.trim()) || FIELD_LINE.test(line))
}

// curl options whose next word is a value, which can look like an address itself
const TAKES_VALUE =
  /^(?:-[fgiIjklLnNOqsSvZ046#]*[AbcCdDeEFHKmoPQrtTuUwxXyYz]|--(?:proxy|preproxy|referer|header|output|user|user-agent|data[\w-]*|request|cookie|cookie-jar|cacert|cert|key|resolve|connect-to|dump-header|form|interface|config|write-out|max-time))$/

// the address a curl command asks for
export function urlInCommand(text: string): string | null {
  const start = /(?:^|[\s>$#%])curl(?:\.exe)?\s/i.exec(text)
  if (!start) return null
  const [command] = text
    .slice(start.index + start[0].length, start.index + 8192)
    .replace(/[\\^`]\r?\n/g, " ")
    // cmd.exe escapes its quotes
    .replaceAll('^"', '"')
    .split(/\r?\n/, 1)
  const words = [...command.matchAll(/"([^"]*)"|'([^']*)'|[^\s"']+/g)]
    .map((match) => match[1] ?? match[2] ?? match[0])
    .filter((word, index, all) => !word.startsWith("-") && !TAKES_VALUE.test(all[index - 1] ?? ""))
  return (
    words.find((word) => /^h(?:tt|xx)ps?:\/\//i.test(word)) ??
    words.find((word) => /^[\w.-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(word)) ??
    // at the start of the text it is a command and not talk about one
    (/^\s*(?:\$\s*)?curl/i.test(text) ? words[0] : undefined) ??
    null
  )
}

// the address a paste answers for: a command above it, curl -v's request lines, wget or devtools
export function urlFromPaste(raw: string): string | null {
  const lines = raw.split(/\r?\n/)
  const answer = lines.findIndex((line) => /^[\s<>]*HTTP\/\d/.test(line) || FIELD_LINE.test(line))
  const above = lines.slice(0, Math.max(0, answer)).join("\n")
  const wget = /^--[\d-]+ [\d:]+--\s+(https?:\/\/\S+)/m.exec(above)
  if (wget) return wget[1]
  const devtools = /^Request URL:?\s*(https?:\/\/\S+)/im.exec(raw)
  if (devtools) return devtools[1]
  const path = /^> (?:GET|HEAD|POST|OPTIONS) (\S+) HTTP\//m.exec(raw)?.[1]
  const host = /^> Host: (\S+)/im.exec(raw)?.[1]
  if (!path || !host) return urlInCommand(above)
  return `${/\b(?:SSL|TLS)\b/.test(raw) ? "https" : "http"}://${host}${path}`
}

// rfc 9110 5.1: field names are case-insensitive
export function fieldValues(block: ResponseBlock, name: string): string[] {
  const key = name.toLowerCase()
  return block.fields.filter((field) => field.name.toLowerCase() === key).map((f) => f.value)
}

// for fields where the spec says to process only the first, such as rfc 6797 8.1 for hsts
export function firstFieldValue(block: ResponseBlock, name: string): string | undefined {
  return fieldValues(block, name)[0]
}

// rfc 9110 5.3: repeated list-based fields combine in order, separated by a comma
export function combinedFieldValue(block: ResponseBlock, name: string): string | undefined {
  const values = fieldValues(block, name)
  return values.length > 0 ? values.join(", ") : undefined
}

// a semicolon inside quotes does not end a directive
const DIRECTIVE = /(?:"(?:[^"\\]|\\.)*"|[^;])+/g
const QUOTED = /^"((?:[^"\\]|\\.)*)"$/

// rfc 6797 6.1: a name, alone or with a value, both tokens, and only the value may be quoted
function parseDirectives(header: string) {
  return (header.match(DIRECTIVE) ?? [])
    .map((part) => part.trim())
    .filter(Boolean)
    .map((text) => {
      const [name, ...rest] = text.split("=")
      const raw = rest.length > 0 ? rest.join("=").trim() : undefined
      const quoted = raw === undefined ? null : QUOTED.exec(raw)
      return {
        text,
        name: name.trim().toLowerCase(),
        value: quoted ? quoted[1] : raw,
        valid:
          isValidFieldName(name.trim()) && (raw === undefined || !!quoted || isValidFieldName(raw)),
      }
    })
}

export interface Hsts {
  maxAge: number
  subdomains: boolean
  preload: boolean
}

// chromium's kMaxHSTSAgeSecs is 365 days, and firefox keeps the full time. a leap year is no news
export const longForChrome = ({ maxAge }: Hsts): boolean => maxAge > 366 * 86400

// parts that make sense on their own, with only a space or a comma between them
const READABLE = String.raw`(?:max-age\s*=\s*(?:\d+|"\d+")|includeSubDomains|preload)`
const UNSEPARATED = new RegExp(String.raw`^${READABLE}(?:[\s,]+${READABLE})+$`, "i")

function repairHint(value: string, broken: string): string {
  if (/^"|^[^"]*"$/.test(broken)) return " Remove the quotes."
  if (/,.*max-age/i.test(broken) && (value.match(/max-age/gi)?.length ?? 0) > 1) {
    return " It looks like two copies joined into one line. Send it once."
  }
  return UNSEPARATED.test(broken) ? " Put a semicolon between its parts." : ""
}

// a string says why browsers ignore the whole header
export function parseHsts(value: string): Hsts | string {
  const directives = parseDirectives(value)
  const named = (wanted: string) => directives.filter(({ name }) => name === wanted)
  const [maxAge, secondAge] = named("max-age")
  const [subdomains, secondSubdomains] = named("includesubdomains")
  // chrome and firefox let any other directive repeat
  const twice = (secondAge && "max-age") ?? (secondSubdomains && "includeSubDomains")
  if (twice) return `"${twice}" appears more than once, so browsers ignore the whole header.`
  const broken = directives.find(({ valid }) => !valid)
  if (broken) {
    return `"${broken.text}" is not a part browsers can read, so they ignore the whole header.${repairHint(value, broken.text)}`
  }
  if (subdomains?.value !== undefined) {
    return "includeSubDomains takes no value, so browsers ignore the whole header."
  }
  if (!maxAge) return "There is no max-age, which is required, so browsers ignore the whole header."
  if (!/^\d+$/.test(maxAge.value ?? "")) {
    return `max-age="${maxAge.value ?? ""}" is not a number of seconds, so browsers ignore the whole header.`
  }
  return {
    maxAge: Number(maxAge.value),
    subdomains: subdomains !== undefined,
    preload: named("preload").some((directive) => directive.value === undefined),
  }
}

// html, "x-frame-options": the values form a set, and a conflicting set blocks every frame
export function framingValues(lines: readonly string[]): { values: string[]; conflict: boolean } {
  const values = [
    ...new Set(lines.flatMap((line) => line.split(",")).map((value) => value.trim().toLowerCase())),
  ]
  const known = values.some((value) => ["deny", "allowall", "sameorigin"].includes(value))
  return { values, conflict: values.length > 1 && known }
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'" }

// what a meta tag that stands in for a header says
export function metaContent(tag: string): string | undefined {
  const [, double, single, bare] =
    /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag) ?? []
  return (double ?? single ?? bare)?.replace(
    /&(?:#(\d{1,6})|#x([\da-f]{1,5})|(amp|quot|apos));/gi,
    (_, decimal?: string, hex?: string, name?: string) =>
      name
        ? ENTITIES[name.toLowerCase()]
        : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex ?? "", 16))
  )
}

export function hasField(block: ResponseBlock, name: string): boolean {
  return fieldValues(block, name).length > 0
}

// h2 and h3 send no reason phrase, so the number may stand alone
export function describeStatus(block: ResponseBlock): string {
  if (block.status === 0) return "no status line"
  return block.statusText ? `${block.status} ${block.statusText}` : String(block.status)
}

export function blockText(block: ResponseBlock): string {
  const lines = block.fields.map((field) => `${field.name}: ${field.value}`)
  if (block.status === 0) return lines.join("\n")
  const version = block.httpVersion ? `HTTP/${block.httpVersion}` : "HTTP"
  const line = `${version} ${block.status} ${block.statusText}`.trim()
  return [line, ...lines].join("\n")
}
