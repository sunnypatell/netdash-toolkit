import {
  hasField,
  looksLikeHeaders,
  parsePaste,
  urlFromPaste,
  urlInCommand,
  type ResponseBlock,
} from "@/lib/http-header-parse"
import { hiddenReason } from "@/lib/net/special-use"
import { parseHost, refang } from "@/lib/net/target"

export type HttpInput =
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | {
      kind: "url"
      url: string
      // why nothing on the internet can reach it
      hidden: string | null
      // a sign-in name that stood in front of the host and was left out
      user: string | null
    }
  // url is null when neither the paste nor the field said which address answered
  | { kind: "headers"; blocks: ResponseBlock[]; url: string | null }

const EXAMPLE = "Enter a web address, such as example.com or https://example.com/page."

// the address inside a curl command or a sentence around it
function findUrl(text: string): string {
  if (!/\s/.test(text)) return text
  const words = text.split(/\s+/).map((word) => word.replace(/^["'<(]+|["'>),;]+$/g, ""))
  return (
    urlInCommand(text) ??
    words.find((word) => /^h(?:tt|xx)ps?:\/\//i.test(word)) ??
    words.find((word) => /\.[a-z]{2,}(?:[/:?#]|$)/i.test(word) && parseHost(word)) ??
    text
  )
}

const isHostName = (host: string) =>
  host.startsWith("[") ||
  host
    .replace(/\.$/, "")
    .split(".")
    .every((label) => /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/.test(label))

export function readUrl(text: string, scheme: "http" | "https"): HttpInput {
  const found = refang(findUrl(text.trim().replace(/^["'<]+|["'>,;]+$/g, "")))
    // http//example.com and https:/example.com
    .replace(/^(https?):?\/{1,2}(?=[^/])/i, "$1://")
  const bare = parseHost(found)
  const typed =
    bare?.kind === "ip" && bare.version === 6 && !/[[/]/.test(found) ? `[${bare.ip}]` : found
  if (!typed) return { kind: "empty" }
  const other = /^([a-z][a-z\d+-]*):(?!\d)/i.exec(typed)
  if (other && !/^https?$/i.test(other[1])) {
    return { kind: "error", message: `Only http and https addresses work here, not ${other[1]}:.` }
  }
  let url: URL
  try {
    const guessed = /^[^/]*:443(?:\/|$)/.test(typed)
      ? "https"
      : /^[^/]*:80(?:\/|$)/.test(typed)
        ? "http"
        : scheme
    url = new URL(other ? typed : `${guessed}://${typed}`)
  } catch {
    return { kind: "error", message: EXAMPLE }
  }
  if (!isHostName(url.hostname)) return { kind: "error", message: EXAMPLE }
  const user = url.username || null
  // a password or a fragment never belongs in a request made on someone's behalf
  url.username = ""
  url.password = ""
  url.hash = ""
  return { kind: "url", url: url.href, hidden: hiddenReason(url.hostname), user }
}

export function readHttpInput(
  text: string,
  scheme: "http" | "https",
  // what the field held before a paste replaced it
  asked: string | null = null
): HttpInput {
  if (!text.trim()) return { kind: "empty" }
  if (!looksLikeHeaders(text)) return readUrl(text, scheme)
  const blocks = parsePaste(text)
  const [first] = blocks
  const request = first
    ? first.status === 0 && (hasField(first, "host") || hasField(first, "user-agent"))
    : /^[A-Z]+ \S+ HTTP\/\d/m.test(text)
  if (request) {
    return {
      kind: "error",
      message: "Those are the headers a browser sends. Paste the ones the server answered with.",
    }
  }
  if (blocks.length === 0) {
    return {
      kind: "error",
      message: 'No headers in that paste. Expected lines such as "content-type: text/html".',
    }
  }
  const source = urlFromPaste(text) ?? asked
  const target = source ? readUrl(source, scheme) : null
  return { kind: "headers", blocks, url: target?.kind === "url" ? target.url : null }
}

// quoted, with every character a shell would expand left percent-encoded
export function curlCommand(url: string, windows: boolean): string {
  const safe = url.replace(
    /['$`!\\]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return windows
    ? `curl.exe -sSL --compressed -D - -o NUL "${safe}"`
    : `curl -sSL --compressed -D - -o /dev/null "${safe}"`
}
