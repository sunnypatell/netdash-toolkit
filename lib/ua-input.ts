import { parseUa, type UaClientHints } from "@/lib/ua-parse"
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
}

const HEADER = /^(user-agent|sec-ch-ua[\w-]*)\s*:\s*(.*)$/i
// how a browser's "copy as curl" writes a header
const CURL = /^-H\s+(['"])(.*)\1\s*\\?$/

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

const PRODUCT = /^[A-Za-z][\w.!-]*\/[\w.]+|^Mozilla\/|bot\b|crawler|spider/i
const REQUEST = /^(?:[A-Z]{3,10} \S|https?:|\/|HTTP\/)/

function inJson(line: string): string | null {
  try {
    const found = (value: unknown): string | null => {
      if (typeof value !== "object" || value === null) return null
      for (const [key, inner] of Object.entries(value)) {
        if (/^(?:http_|request_)?user[-_. ]?agent$/i.test(key) && typeof inner === "string")
          return inner
        const deeper = found(inner)
        if (deeper) return deeper
      }
      return null
    }
    return found(JSON.parse(line))
  } catch {
    return null
  }
}

/** the user agent in one line: a bare one, or one inside a web server, IIS or JSON log line */
export function userAgentIn(line: string): string | null {
  const text = line.trim().replace(/,$/, "")
  if (!text) return null
  if (text.startsWith("{")) return inJson(text)
  const quoted = [...text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1])
  const candidates = quoted.filter((value) => PRODUCT.test(value) && !REQUEST.test(value))
  if (candidates.length > 0)
    return candidates.find((value) => /^Mozilla/.test(value)) ?? candidates.at(-1)!
  // iis writes a plus for each space
  const plus = /(?:^|\s)((?:Mozilla|[A-Za-z][\w.-]*)\/[\w.]+\+\S+)/.exec(text)
  if (plus) return plus[1].replace(/\+/g, " ")
  if (PRODUCT.test(text) && !REQUEST.test(text)) return text
  const inside = /\bMozilla\/\d.*$/.exec(text)
  return inside ? inside[0] : null
}

export function readUaInput(text: string): UaInput {
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  const headers = new Map<string, string>()
  for (const line of lines.slice(0, 200)) {
    const match = HEADER.exec(CURL.exec(line.trim())?.[2] ?? line.trim())
    if (match) headers.set(match[1].toLowerCase(), match[2].trim())
  }
  if (headers.size > 0) {
    const ua = headers.get("user-agent")
    return { agents: ua ? [{ ua, count: 1 }] : [], hints: hintsFrom(headers), skipped: 0 }
  }
  // one line is taken at its word, whatever it looks like
  if (lines.length === 1)
    return {
      agents: [{ ua: userAgentIn(lines[0]) ?? lines[0].trim(), count: 1 }],
      hints: null,
      skipped: 0,
    }

  const counts = new Map<string, number>()
  let skipped = 0
  for (const line of lines) {
    const ua = userAgentIn(line)
    if (ua) counts.set(ua, (counts.get(ua) ?? 0) + 1)
    else skipped++
  }
  const agents = [...counts].map(([ua, count]) => ({ ua, count }))
  return { agents: agents.sort((a, b) => b.count - a.count), hints: null, skipped }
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
}

/** the answer in one sentence, split so the first part can stand out */
export function summarizeUa(ua: string, hints?: UaClientHints | null): UaSummary {
  const report = parseUa(ua, hints ?? undefined)
  const claim = botClaim(ua, report)
  if (claim) {
    const from = claim.operator ? ` from ${claim.operator}` : ""
    return {
      lead: `Claims to be ${claim.name}${claim.version ? ` ${shortVersion(claim.version)}` : ""}`,
      rest: `${from}${claim.does ? `, ${claim.does}` : ""}`,
    }
  }
  const { browser, os, device } = report
  if (browser.name === "Unknown" && os.name === "Unknown")
    return { lead: "Not a browser or crawler this tool knows", rest: "" }
  const named = `${browser.name} ${shortVersion(browser.version)}`.trim()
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
