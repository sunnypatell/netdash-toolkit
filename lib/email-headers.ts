import { nonPublicReason } from "@/lib/net/target"
import { compressIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"
import { filterOperator, isMailboxProvider, operatorOf, orgDomain, sameOrg } from "@/lib/mail-names"
import { asciiHost } from "@/lib/punycode"

// ---- rfc 5322: fields, folding, encoded words, addresses

export interface HeaderField {
  name: string
  // unfolded, as sent, up to VALUE_LIMIT
  value: string
  // whole, with encoded words turned into text
  text: string
}

// no real field that gets parsed is this long, and one made to be slow would freeze the page
const VALUE_LIMIT = 8192

export interface ParsedHeaders {
  fields: HeaderField[]
  // continuation lines that had lost their indent and were joined anyway
  repaired: number
  hasBody: boolean
}

const FIELD = /^([A-Za-z][A-Za-z0-9_.'-]*)[ \t]*:(.*)$/
const NOT_FIELDS = /^(?:https?|ftp|mailto|hxxps?)$/i
const FIRST_FIELDS =
  /^(?:Delivered-To|Received|Return-Path|X-Received|ARC-Seal|X-Gm-Message-State|Authentication-Results|X-Originating-IP|MIME-Version|DKIM-Signature)[ \t]*:/im

const isField = (line: string) => {
  const match = FIELD.exec(line)
  return match && !NOT_FIELDS.test(match[1]) ? match : null
}

export function parseHeaders(raw: string): ParsedHeaders {
  let text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
  // gmail's "show original" puts its own summary table above the real headers
  if (/^\s*Original Message\b/i.test(text)) {
    const at = text.search(FIRST_FIELDS)
    if (at > 0) text = text.slice(at)
  }
  const lines = text.split("\n")
  const fields: Array<{ name: string; value: string }> = []
  let repaired = 0
  let hasBody = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) {
      if (fields.length === 0) continue
      while (i + 1 < lines.length && !lines[i + 1].trim()) i++
      // a web page copy may leave gaps, so only stop once the sender is known
      const next = lines[i + 1]
      const known = fields.some((field) => /^from$/i.test(field.name))
      if (next !== undefined && !known && (isField(next) || /^\s/.test(next))) continue
      hasBody = next !== undefined
      break
    }
    const last = fields[fields.length - 1]
    if (/^[ \t]/.test(line) && last) {
      last.value += line
      continue
    }
    const field = isField(line.trimStart())
    if (field) fields.push({ name: field[1], value: field[2] })
    else if (last) {
      last.value += ` ${line}`
      repaired++
    }
  }
  return {
    fields: fields.map(({ name, value }) => ({
      name,
      value: value.trim().slice(0, VALUE_LIMIT),
      text: decodeWords(value.trim()),
    })),
    repaired,
    hasBody,
  }
}

const ENCODED_WORD = /=\?([^?*\s]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi

function wordBytes(encoding: string, text: string): number[] | null {
  if (encoding.toLowerCase() === "b") {
    try {
      // spam tools get the padding wrong, and mail programs read it anyway
      return [...atob(text.replace(/[\s=]/g, ""))].map((char) => char.charCodeAt(0))
    } catch {
      return null
    }
  }
  const plain = text.replaceAll("_", " ")
  const bytes: number[] = []
  for (let i = 0; i < plain.length; i++) {
    const hex = plain[i] === "=" ? /^[0-9a-f]{2}/i.exec(plain.slice(i + 1, i + 3))?.[0] : undefined
    if (hex) {
      bytes.push(parseInt(hex, 16))
      i += 2
    } else bytes.push(...new TextEncoder().encode(plain[i]))
  }
  return bytes
}

// rfc 2047: neighbours in the same charset are joined before decoding, since a letter may be split
export function decodeWords(value: string): string {
  const joined = value.replace(/(\?=)\s+(?==\?[^?\s]+\?[bq]\?)/gi, "$1")
  return joined.replace(/(?:=\?[^?\s]+\?[bq]\?[^?]*\?=)+/gi, (run) => {
    const parts: Array<{ charset: string; bytes: number[] }> = []
    for (const [, charset, encoding, text] of run.matchAll(ENCODED_WORD)) {
      const bytes = wordBytes(encoding, text)
      if (!bytes) return run
      const last = parts[parts.length - 1]
      // japanese words end by switching back to ascii, and browsers reject two switches in a row
      const closed = /2022/.test(charset) && last?.bytes.at(-3) === 0x1b
      if (last?.charset === charset.toLowerCase() && !closed) last.bytes.push(...bytes)
      else parts.push({ charset: charset.toLowerCase(), bytes })
    }
    try {
      return parts
        .map(({ charset, bytes }) => new TextDecoder(charset).decode(Uint8Array.from(bytes)))
        .join("")
    } catch {
      return run
    }
  })
}

export interface Mailbox {
  name: string
  address: string
  // null when the address has none, as in the empty return path of a bounce
  domain: string | null
}

// splits on a separator that is not inside quotes, comments or angle brackets
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = []
  let [current, quoted, depth, angle] = ["", false, 0, false]
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === "\\" && (quoted || depth > 0)) {
      current += char + (text[++i] ?? "")
      continue
    }
    if (char === '"' && depth === 0) quoted = !quoted
    else if (!quoted && char === "(") depth++
    else if (!quoted && char === ")") depth = Math.max(0, depth - 1)
    else if (!quoted && depth === 0 && char === "<") angle = true
    else if (!quoted && depth === 0 && char === ">") angle = false
    if (char === separator && !quoted && depth === 0 && !angle) {
      parts.push(current)
      current = ""
    } else current += char
  }
  return [...parts, current]
}

function stripComments(text: string): { text: string; comments: string[] } {
  const comments: string[] = []
  let [out, comment, quoted, depth] = ["", "", false, 0]
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === "\\" && (quoted || depth > 0)) {
      const pair = char + (text[++i] ?? "")
      if (depth > 0) comment += pair
      else out += pair
      continue
    }
    if (char === '"' && depth === 0) quoted = !quoted
    if (!quoted && char === "(") {
      if (depth++ > 0) comment += char
      continue
    }
    if (!quoted && char === ")" && depth > 0) {
      if (--depth === 0) {
        comments.push(comment.trim())
        comment = ""
        out += " "
      } else comment += char
      continue
    }
    if (depth > 0) comment += char
    else out += char
  }
  if (comment) comments.push(comment.trim())
  return { text: out, comments }
}

export function parseMailboxes(value: string): Mailbox[] {
  // "group: a@b, c@d;" lists its members like any other
  const grouped = /;\s*(?:,|$)/.test(value)
  const boxes: Mailbox[] = []
  // a comma outside quotes splits a name in two; mail programs show both halves as one
  let lead = ""
  for (const item of splitTop(value, ",")) {
    const part = grouped
      ? item.replace(/^\s*(?:"[^"]*"|[^"<@:(]*)\s*:/, "").replace(/;\s*$/, "")
      : item
    if (!part.trim()) continue
    const { text, comments } = stripComments(part)
    const angle = /^(.*?)<([^<>]*)>[^<>]*$/s.exec(text)
    if (!angle && (/^\s*"[^"]*"\s*$/.test(text) || !text.includes("@"))) {
      lead += `${plainPhrase(text)}, `
      continue
    }
    const address = (angle ? angle[2] : text)
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .replace(/\.$/, "")
    const written = lead + plainPhrase(angle ? angle[1] : (comments[0] ?? ""))
    lead = ""
    boxes.push({ name: written.replace(/,\s*$/, ""), address, domain: domainOf(address) })
  }
  const rest = lead.replace(/,\s*$/, "")
  return rest ? [...boxes, { name: "", address: rest, domain: null }] : boxes
}

const plainPhrase = (text: string) =>
  decodeWords(
    text
      .trim()
      .replace(/^"([\s\S]*)"$/, "$1")
      .replace(/\\(.)/g, "$1")
  ).trim()

function domainOf(address: string): string | null {
  const domain = address
    .slice(address.lastIndexOf("@") + 1)
    .trim()
    .toLowerCase()
  return address.includes("@") && domain ? asciiDomain(domain) : null
}

const asciiDomain = (domain: string): string =>
  /^[\x21-\x7e]+$/.test(domain) ? domain : (asciiHost(domain) ?? domain)

// ---- dates

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")
const ZONES: Record<string, number> = {
  UT: 0,
  UTC: 0,
  GMT: 0,
  Z: 0,
  EST: -5,
  EDT: -4,
  CST: -6,
  CDT: -5,
  MST: -7,
  MDT: -6,
  PST: -8,
  PDT: -7,
}

export interface MailDate {
  time: number
  // the line gave no usable zone, so utc was assumed
  assumedUtc: boolean
}

export function parseMailDate(text: string): MailDate | null {
  const plain = stripComments(text).text
  const standard =
    /(\d{1,2})[ -]+([a-z]{3})[a-z]*[ -]+(\d{2,4})[ ,]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:[.,]\d+)?)?\s*([+-]\d{3,4}\b|[a-z]{1,4}\b)?/i.exec(
      plain
    )
  // "Mon Jan  1 10:00:00 2024", the way unix prints a date
  const unix =
    /([a-z]{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(?:([a-z]{3,4})\s+)?(\d{4})(?:\s+([+-]\d{4}))?/i.exec(
      plain
    )
  const [day, month, year, hour, minute, second, zone] = standard
    ? standard.slice(1)
    : unix
      ? [unix[2], unix[1], unix[7], unix[3], unix[4], unix[5], unix[8] ?? unix[6]]
      : []
  const monthIndex = month ? MONTHS.indexOf(month.toLowerCase()) : -1
  if (monthIndex < 0) return null
  const short = Number(year)
  const full =
    year.length <= 2 ? short + (short < 50 ? 2000 : 1900) : year.length === 3 ? short + 1900 : short
  let offset: number | null = null
  const numeric = /^([+-])(\d{1,2})(\d{2})$/.exec(zone ?? "")
  if (numeric)
    offset = (Number(numeric[2]) * 60 + Number(numeric[3])) * (numeric[1] === "-" ? -1 : 1)
  else if (zone && zone.toUpperCase() in ZONES) offset = ZONES[zone.toUpperCase()] * 60
  const time =
    Date.UTC(full, monthIndex, Number(day), Number(hour), Number(minute), Number(second ?? 0)) -
    (offset ?? 0) * 60_000
  return Number.isNaN(time) ? null : { time, assumedUtc: offset === null }
}

// ---- received lines

export type HopTrust = "yours" | "fits" | "unproven"

export interface Hop {
  raw: string
  from: {
    helo: string | null
    reverse: string | null
    ip: string | null
    scope: string | null
  } | null
  by: { host: string; software: string | null } | null
  protocol: string | null
  id: string | null
  recipient: string | null
  date: MailDate | null
  // null when the line says nothing either way
  tls: { version: string | null; cipher: string | null } | null
  // since the hop before; negative when the two clocks disagree
  delay: number | null
  trust: HopTrust
}

const CLAUSES = new Set(["from", "by", "via", "with", "id", "for", "tls"])

interface Clause {
  text: string
  comments: string[]
}

function readClauses(line: string): Partial<Record<string, Clause>> {
  const clauses: Partial<Record<string, Clause>> = {}
  let current: Clause = { text: "", comments: [] }
  let expectValue = false
  const tokens =
    line.match(/\((?:[^()\\]|\\.|\((?:[^()\\]|\\.|\([^()]*\))*\))*\)|"[^"]*"|[^\s()]+/g) ?? []
  for (const token of tokens) {
    if (token.startsWith("(")) {
      current.comments.push(token.slice(1, -1).trim())
      expectValue = false
      continue
    }
    const word = token.toLowerCase()
    if (CLAUSES.has(word) && !expectValue && !clauses[word]) {
      current = { text: "", comments: [] }
      clauses[word] = current
      expectValue = true
      continue
    }
    expectValue = false
    current.text += (current.text ? " " : "") + token
  }
  return clauses
}

function readIp(text: string): string | null {
  const bare = text.replace(/^IPv6:/i, "").replace(/%.*$/, "")
  if (isValidIPv4(bare)) return bare
  if (!bare.includes(":") || !isValidIPv6(bare)) return null
  // a server that listens on ipv6 writes an ipv4 peer as ::ffff:a.b.c.d
  return compressIPv6(bare).replace(/^::ffff:(?=\d+\.)/, "")
}

const IP_TEXT = /(?:IPv6:)?[0-9a-f]*[:.][0-9a-f:.]+/gi

function findIp(text: string): string | null {
  const bracketed = /\[((?:IPv6:)?[0-9a-f:.]+)\]/i.exec(text)
  const inside = bracketed && readIp(bracketed[1])
  if (inside) return inside
  for (const [candidate] of text.matchAll(IP_TEXT)) {
    // exim and exchange may add a port
    const ip = readIp(candidate) ?? readIp(candidate.replace(/:\d+$/, ""))
    if (ip) return ip
  }
  return null
}

const HOST_NAME = /^(?=.*[a-z])[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?$/i
const cleanHost = (host: string) => host.replace(/[.,;]+$/, "").toLowerCase()

function readFrom(clause: Clause): Hop["from"] {
  const word = clause.text.split(" ")[0] ?? ""
  let helo = word ? word.replace(/^\[(.*)\]$/, "$1") : null
  let reverse: string | null = null
  let ip: string | null = null
  for (const comment of clause.comments) {
    const named = /\b(?:helo|ehlo)[ =]([^\s)]+)/i.exec(comment)
    if (named) helo = named[1].replace(/^\[(.*)\]$/, "$1")
    const found = findIp(comment.replace(/\b(?:helo|ehlo)[ =]\S+/gi, " "))
    if (found && !ip) {
      ip = found
      const first = comment.split(/[\s[]/)[0]
      if (HOST_NAME.test(first) && first.includes(".") && !readIp(first)) reverse = cleanHost(first)
    }
  }
  // exim writes the connecting address as the name itself; others put the helo there
  ip ??= findIp(clause.text)
  if (/^unknown$/i.test(word) && helo === word) helo = null
  // qmail and exim lead with the verified name when the helo sits in the comment
  if (!reverse && HOST_NAME.test(word) && word.includes(".") && helo !== word) {
    reverse = cleanHost(word)
  }
  const shown = helo && !readIp(helo) ? cleanHost(helo) : helo
  return { helo: shown || null, reverse, ip, scope: ip ? nonPublicReason(ip) : null }
}

function readTls(line: string, protocol: string | null): Hop["tls"] {
  const version = /\b(TLS|SSL)[v_]?(\d)(?:[._](\d))?\b/i.exec(line)
  const cipher =
    /cipher[= ]([A-Za-z0-9_-]+)/i.exec(line)?.[1] ??
    /\btls ([A-Z][A-Z0-9_-]{8,})/.exec(line)?.[1] ??
    /\b(TLS_[A-Z0-9_]{8,})\b/.exec(line)?.[1] ??
    null
  // rfc 3848: the s in esmtps and esmtpsa is the tls
  const encrypted =
    /^(?:e?smtps|esmtpsa|utf8smtpsa?|lmtpsa?|https)$/i.test(protocol ?? "") ||
    /Google Transport Security/i.test(line)
  if (!version && !cipher && !encrypted) return null
  const number = version ? `${version[2]}${version[3] ? `.${version[3]}` : ""}` : null
  return {
    version: version ? `${version[1].toUpperCase()} ${number === "1" ? "1.0" : number}` : null,
    cipher,
  }
}

export function parseReceived(value: string): Omit<Hop, "delay" | "trust"> {
  const parts = splitTop(value, ";")
  const last = parts.length > 1 ? parts[parts.length - 1] : ""
  const date = parseMailDate(last || value)
  const line = parts.length > 1 ? parts.slice(0, -1).join(";") : value
  const clauses = readClauses(line)
  const byWord = clauses.by?.text.split(" ")[0]?.replace(/^\[(?:IPv6:)?(.*)\]$/i, "$1")
  const protocol = clauses.with?.text || null
  const recipient = clauses.for?.text.replace(/^<|>$/g, "").split(" ")[0] || null
  return {
    raw: value,
    from: clauses.from ? readFrom(clauses.from) : null,
    by: byWord
      ? { host: readIp(byWord) ?? cleanHost(byWord), software: clauses.by?.comments[0] ?? null }
      : null,
    protocol: protocol?.replace(/\s+/g, " ") ?? null,
    id: clauses.id?.text.split(" ")[0] ?? null,
    recipient: recipient?.replace(/>$/, "") ?? null,
    date,
    tls: readTls(line, protocol),
  }
}

type Line = Omit<Hop, "delay" | "trust">

const MICROSOFT_INSIDE = /^(?:2603:10|2a01:111:)/
// how servers that take mail from other customers of the same service name the sending side
const MICROSOFT_OUTBOUND = /\.outbound\.protection\.outlook\.com$/i

// a customer's line is often named after its address, under the provider's own domain
const namedAfterAddress = (name: string, ip: string) =>
  ip.split(".").every((octet) => new RegExp(`(?:^|\\D)0*${octet}(?:\\D|$)`).test(name))

// whether the sender on this line is a machine of the system that wrote it
function isInside(from: NonNullable<Hop["from"]>, receiver: string): boolean {
  if (!from.ip) {
    const sender = from.reverse ?? from.helo
    return (
      sender !== null &&
      (!sender.includes(".") || (receiver !== "" && orgDomain(sender) === orgDomain(receiver)))
    )
  }
  if (from.scope) return true
  switch (operatorOf(receiver)) {
    case null:
      return (
        from.reverse !== null &&
        orgDomain(from.reverse) === orgDomain(receiver) &&
        !namedAfterAddress(from.reverse, from.ip)
      )
    case "Microsoft":
      return (
        MICROSOFT_INSIDE.test(from.ip) &&
        operatorOf(from.helo ?? "") === "Microsoft" &&
        !MICROSOFT_OUTBOUND.test(from.helo!)
      )
    case "Apple":
      return from.ip.startsWith("17.")
    // a shared service: its other customers come from its own addresses too
    default:
      return false
  }
}

// an older line must come from a server the newer one could have seen
function carriesOn(older: Line, newer: Line): boolean {
  if (!older.by || !newer.by) return true
  if (!newer.from) return !operatorOf(newer.by.host) || sameOrg(older.by.host, newer.by.host)
  return (
    newer.from.scope !== null ||
    !newer.from.ip ||
    sameOrg(older.by.host, newer.by.host) ||
    hostsMatch(older.by.host, newer.from)
  )
}

// the newest line where a stranger handed the message over; -1 when nobody outside appears
function findHandoff(hops: readonly Line[], ownFilter: string | null): number {
  for (let index = 0; index < hops.length; index++) {
    const { from, by } = hops[index]
    if (index > 0 && !carriesOn(hops[index], hops[index - 1])) return index - 1
    if (!from) continue
    const receiver = by?.host ?? ""
    const sender = operatorOf(from.reverse ?? from.helo ?? "")
    if (ownFilter && sender === ownFilter && operatorOf(receiver) !== ownFilter) continue
    if (!isInside(from, receiver)) return index
  }
  return -1
}

function hostsMatch(older: string | undefined, newer: Hop["from"] | undefined): boolean {
  if (!older || !newer) return false
  return [newer.helo, newer.reverse, newer.ip].some(
    (name) => name !== null && (name === older || (name.includes(".") && sameOrg(name, older)))
  )
}

// a line that names no sender was written inside the server, so its own name has to match
const ties = (older: Line, newer: Line) =>
  newer.from
    ? hostsMatch(older.by?.host, newer.from)
    : Boolean(older.by && newer.by && sameOrg(older.by.host, newer.by.host))

export interface Origin {
  ip: string
  // from reverse dns, as the server that wrote the line looked it up
  host: string | null
  // what the machine called itself, when nobody looked it up
  helo: string | null
  hop: number | null
  why: string
}

export interface Route {
  // oldest first, the way the message travelled
  hops: Hop[]
  // index into hops of the line that took the message from outside
  handoff: number
  // where the oldest usable public address appears
  origin: Origin | null
  // first dated hop to last, null when fewer than two carry a date
  total: number | null
  // the handoff came from a filtering service that may be the reader's own
  filter: { operator: string; host: string; ip: string | null } | null
}

const ORIGIN_FIELDS = [
  "X-Originating-IP",
  "X-Original-SenderIP",
  "X-Sender-IP",
  "X-Source-IP",
  "X-Client-IP",
  "X-Originating-Client-IP",
]

function readRoute(fields: readonly HeaderField[], ownFilter: string | null): Route {
  const lines = fields.filter((field) => /^received$/i.test(field.name))
  const newestFirst = lines.map((field) => parseReceived(field.value))
  const firstHandoff = findHandoff(newestFirst, null)
  const handoffFromTop = ownFilter ? findHandoff(newestFirst, ownFilter) : firstHandoff
  const trusted = handoffFromTop === -1 ? newestFirst.length : handoffFromTop + 1

  const hops = newestFirst.map((hop, index): Hop => {
    const trust: HopTrust =
      index < trusted ? "yours" : ties(hop, newestFirst[index - 1]) ? "fits" : "unproven"
    return { ...hop, delay: null, trust }
  })
  hops.reverse()

  let previous: number | null = null
  for (const hop of hops) {
    if (!hop.date) continue
    if (previous !== null) hop.delay = hop.date.time - previous
    previous = hop.date.time
  }
  const times = hops.flatMap((hop) => (hop.date ? [hop.date.time] : []))
  const handoff = handoffFromTop === -1 ? -1 : hops.length - 1 - handoffFromTop
  const outside = newestFirst[firstHandoff]?.from
  const host = outside?.reverse ?? outside?.helo ?? ""
  const operator = filterOperator(host)

  return {
    hops,
    handoff,
    origin: findOrigin(
      fields,
      hops,
      handoff,
      handoff === -1 ? -1 : fields.indexOf(lines[handoffFromTop])
    ),
    filter: operator ? { operator, host, ip: outside?.ip ?? null } : null,
    total: times.length > 1 ? times[times.length - 1] - times[0] : null,
  }
}

function findOrigin(
  fields: readonly HeaderField[],
  hops: readonly Hop[],
  handoff: number,
  handoffLine: number
): Route["origin"] {
  const onRoute = originOnRoute(hops, handoff)
  const claim = claimedOrigin(fields, hops)
  if (!claim) return onRoute
  const { ip, name, at } = claim
  const taken = hops[handoff]?.from
  // only a looked-up name counts here, a machine can call itself anything
  const operator = operatorOf(taken?.reverse ?? "")
  const why =
    at < handoffLine
      ? `Your mail system recorded it in ${name}.`
      : operator && isMailboxProvider(operator)
        ? `${operator} handed the message over, and ${name} names this address as the one it was written from.`
        : null
  if (why) return { ip, host: null, helo: null, hop: null, why }
  const unbacked = `${name}, a line anyone could have written`
  return onRoute
    ? { ...onRoute, why: `${onRoute.why} The message also names ${ip} in ${unbacked}.` }
    : { ip, host: null, helo: null, hop: null, why: `It only appears in ${unbacked}.` }
}

// microsoft and others also use these names for the address that connected to them
function claimedOrigin(fields: readonly HeaderField[], hops: readonly Hop[]) {
  for (const name of ORIGIN_FIELDS) {
    const at = fields.findIndex((item) => item.name.toLowerCase() === name.toLowerCase())
    const ip = at === -1 ? null : findIp(fields[at].value)
    if (!ip || nonPublicReason(ip)) continue
    if (hops.some((hop) => hop.trust === "yours" && hop.from?.ip === ip)) continue
    return { ip, name: fields[at].name, at }
  }
  return null
}

function originOnRoute(hops: readonly Hop[], handoff: number): Route["origin"] {
  // follow the lines back only as far as each names the server the next one saw
  let oldest = handoff === -1 ? 0 : handoff
  while (handoff !== -1 && oldest > 0 && hops[oldest - 1].trust === "fits") oldest--
  const index = hops.findIndex(
    ({ from }, at) =>
      at >= oldest && from?.ip && !from.scope && (at === handoff || !MICROSOFT_INSIDE.test(from.ip))
  )
  if (index === -1) return null
  const from = hops[index].from!
  const name = from.reverse ?? from.helo ?? ""
  // a rented server is the sender's own, a mail service is not
  const operator = orgDomain(name) === "amazonaws.com" ? null : operatorOf(name)
  const why = [
    index === handoff
      ? "It connected to your mail system, which recorded the address itself."
      : handoff === -1
        ? "It is the first public address on the route."
        : "It is the first public address on the route, in a line the sending side wrote.",
    hops.slice(oldest, index).some((hop) => hop.from?.scope) &&
      "Hops before it only show private addresses.",
    oldest > 0 && "Older lines are left out, because nothing backs them up.",
    operator &&
      isMailboxProvider(operator) &&
      (from.reverse
        ? `The name points to ${operator}, whose servers do not say where the writer was.`
        : `If that name is true, the writer was elsewhere: ${operator} does not say where.`),
  ]
  return {
    ip: from.ip!,
    host: from.reverse,
    helo: from.reverse ? null : from.helo,
    hop: index,
    why: why.filter(Boolean).join(" "),
  }
}

// ---- authentication results

export interface AuthResult {
  method: string
  result: string
  comment: string | null
  reason: string | null
  props: Record<string, string>
}

export interface AuthReport {
  field: string
  // who says so; microsoft leaves it out
  server: string | null
  instance: number | null
  results: AuthResult[]
  // written by the side that received the message, so the sender could not have made it up
  trusted: boolean
}

export function parseAuthResults(
  value: string
): Pick<AuthReport, "server" | "instance" | "results"> {
  let server: string | null = null
  let instance: number | null = null
  const results: AuthResult[] = []
  splitTop(value, ";").forEach((part, index) => {
    const { text, comments } = stripComments(part)
    const words: string[] = text.trim().match(/[^\s="]+\s*=\s*(?:"[^"]*"|\S+)|\S+/g) ?? []
    if (words.length === 0) return
    const pairs = words.flatMap((word): Array<[string, string]> => {
      const at = word.indexOf("=")
      if (at < 1) return []
      return [
        [
          word.slice(0, at).trim().toLowerCase(),
          word
            .slice(at + 1)
            .trim()
            .replace(/^"|"$/g, ""),
        ],
      ]
    })
    if (pairs[0]?.[0] === "i" && pairs.length === 1 && /^\d+$/.test(pairs[0][1])) {
      instance = Number(pairs[0][1])
      return
    }
    if (pairs.length === 0 || !words[0].includes("=")) {
      if (server === null && index <= 1 && !/^none$/i.test(words[0]))
        server = words[0].toLowerCase()
      if (pairs.length === 0) return
    }
    const [first, ...rest] = pairs
    const props = Object.fromEntries(rest.filter(([name]) => name !== "reason"))
    results.push({
      method: first[0].replace(/\/\d+$/, ""),
      result: first[1].toLowerCase(),
      comment: comments.join(" ").trim() || null,
      reason: rest.find(([name]) => name === "reason")?.[1] ?? null,
      props,
    })
  })
  return { server, instance, results }
}

function parseReceivedSpf(value: string): AuthResult | null {
  const result = /^\s*([a-z]+)/i.exec(value)?.[1].toLowerCase()
  if (!result) return null
  const { text, comments } = stripComments(value)
  const props = Object.fromEntries(
    [...text.matchAll(/([a-z-]+)=("[^"]*"|[^;\s]+)/gi)].map(([, name, content]) => [
      name.toLowerCase(),
      content.replace(/^"|"$/g, "").replace(/;$/, ""),
    ])
  )
  return { method: "spf", result, comment: comments[0] ?? null, reason: null, props }
}

export interface DkimSignature {
  domain: string
  selector: string | null
  algorithm: string | null
  // signed only up to a length, so text can be added under it
  partial: boolean
  signsFrom: boolean
  expires: number | null
}

function parseTags(value: string): Record<string, string> {
  return Object.fromEntries(
    value.split(";").flatMap((part) => {
      const at = part.indexOf("=")
      return at < 1 ? [] : [[part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()]]
    })
  )
}

function parseDkim(value: string): DkimSignature | null {
  const tags = parseTags(value)
  if (!tags.d) return null
  return {
    domain: tags.d.toLowerCase(),
    selector: tags.s ?? null,
    algorithm: tags.a?.toLowerCase() ?? null,
    partial: "l" in tags,
    signsFrom: (tags.h ?? "from")
      .toLowerCase()
      .split(/\s*:\s*/)
      .includes("from"),
    expires: /^\d+$/.test(tags.x ?? "") ? Number(tags.x) * 1000 : null,
  }
}

export interface AuthLine {
  method: "SPF" | "DKIM" | "DMARC"
  // null: the receiving side recorded nothing
  result: string | null
  // the name the check is about
  domain: string | null
  aligned: boolean | null
  detail: string
  server: string | null
}

export interface Authentication {
  reports: AuthReport[]
  spf: AuthLine
  dkim: AuthLine[]
  dmarc: AuthLine
  signatures: DkimSignature[]
  // relays that sealed what they saw; the receiver's own seal is not one of them
  arc: { result: string | null; sealers: string[] } | null
  // what the domain asks receivers to do with failures, when a result mentions it
  policy: string | null
}

const domainPart = (value: string | undefined): string | null => {
  if (!value) return null
  const name = value.replace(/^<|>$/g, "").split("@").pop()?.toLowerCase().replace(/\.$/, "")
  return name && name.includes(".") ? name : null
}

// relaxed alignment, the dmarc default: the organisation has to match, not the exact host
const aligns = (domain: string | null, from: string | null) =>
  domain && from ? orgDomain(domain) === orgDomain(from) : null

const SPF_WORDS: Record<string, string> = {
  fail: "says this server may not send for it",
  softfail: "does not list this server, and asks receivers to treat that as suspicious",
  neutral: "makes no claim about this server",
  none: "publishes no SPF record",
  permerror: "publishes an SPF record that cannot be read",
  temperror: "could not be checked, because DNS did not answer",
}

function readSpf(result: AuthResult | null, server: string | null, from: string | null): AuthLine {
  if (!result) {
    return {
      method: "SPF",
      result: null,
      domain: null,
      aligned: null,
      server,
      detail: "No SPF result is known to come from your mail system.",
    }
  }
  const props = result.props
  const domain =
    domainPart(props["smtp.mailfrom"] ?? props["smtp.mail"] ?? props["envelope-from"]) ??
    domainPart(props["smtp.helo"] ?? props.helo) ??
    domainPart(/domain of (?:transitioning )?(\S+)/i.exec(result.comment ?? "")?.[1])
  const ip =
    findIp(props["client-ip"] ?? "") ?? findIp(result.comment ?? "") ?? "The sending server"
  const aligned = aligns(domain, from)
  const name = domain ?? "The envelope sender"
  const detail =
    result.result === "pass"
      ? `${ip} may send for ${domain ?? "the envelope sender"}${
          aligned === false ? `, which is not the domain in From` : ""
        }.`
      : `${name} ${SPF_WORDS[result.result] ?? `returned ${result.result}`}.`
  return { method: "SPF", result: result.result, domain, aligned, server, detail }
}

// reasons that are about the key or the date, not about the message
const NOT_COMPARED =
  /\bno key\b|\bkey (?:not found|query|unavailable|revoked)|\bexpired\b|\btime(?:d )?out\b/i

function readDkim(result: AuthResult, server: string | null, from: string | null): AuthLine {
  const domain = domainPart(result.props["header.d"] ?? result.props["header.i"])
  const aligned = aligns(domain, from)
  const why = result.reason ?? result.comment
  const name = domain ?? "the signer"
  let detail = `The result was ${result.result}.`
  if (result.result === "pass") {
    detail = `Signed by ${name} and unchanged since${
      aligned === false ? ", but that is not the domain in From" : ""
    }.`
  } else if (result.result === "none") detail = "The message is not signed."
  else if (result.result === "policy") {
    detail = `${domain ?? "Someone"} signed the message, but the receiver does not accept that signature${why ? ` (${why})` : ""}.`
  } else if (/^(?:hard)?fail$/.test(result.result)) {
    detail = NOT_COMPARED.test(why ?? "")
      ? `The signature of ${name} could not be confirmed (${why}). That does not show that the message changed on the way.`
      : `The signature of ${name} does not hold${why ? ` (${why})` : ""}: the message changed on the way, or the signature is forged.`
  } else if (result.result === "neutral" || result.result === "permerror") {
    detail = `The signature of ${name} could not be used${why ? ` (${why})` : ""}.`
  } else if (result.result === "temperror") {
    detail = `The key of ${name} could not be fetched, so the signature was not checked.`
  }
  return { method: "DKIM", result: result.result, domain, aligned, server, detail }
}

function readDmarc(
  result: AuthResult | null,
  server: string | null,
  from: string | null
): AuthLine {
  const line = { method: "DMARC" as const, domain: from, aligned: null, server }
  if (!result) {
    return {
      ...line,
      result: null,
      detail: "No DMARC result is known to come from your mail system.",
    }
  }
  const domain = domainPart(result.props["header.from"]) ?? from
  const name = domain ?? "The From domain"
  const words: Record<string, string> = {
    pass: `SPF or DKIM passed for ${name}, the domain in From.`,
    fail: `Neither SPF nor DKIM passed for ${name}, the domain in From.`,
    none: `${name} publishes no DMARC policy, so nothing ties From to the checks above.`,
    bestguesspass: `${name} publishes no DMARC policy, but the message would have passed one.`,
    permerror: `${name} publishes a DMARC record that cannot be read.`,
    temperror: `The policy of ${name} could not be fetched.`,
  }
  return {
    ...line,
    domain,
    result: result.result,
    detail: words[result.result] ?? `The result was ${result.result}.`,
  }
}

const PASS_ORDER = (line: AuthLine) => (line.result === "pass" ? 0 : 2) + (line.aligned ? 0 : 1)

function readAuthentication(
  fields: readonly HeaderField[],
  route: Route,
  from: string | null,
  ownFilter: string | null
): Authentication {
  const received = fields.flatMap((field, at) => (/^received$/i.test(field.name) ? [at] : []))
  const handoffLine = route.handoff === -1 ? null : received[received.length - 1 - route.handoff]
  const receivers = route.hops.flatMap((hop) =>
    hop.trust === "yours" && hop.by ? [hop.by.host] : []
  )
  const nextLine = received.find((at) => handoffLine !== null && at > handoffLine) ?? fields.length

  // headers stack on top, so all above the handoff is the receiver's; gmail also writes just below
  const above = (at: number) => at < (handoffLine ?? received[received.length - 1] ?? 0)
  const isTrusted = (at: number, server: string | null): boolean =>
    above(at) ||
    (at < nextLine &&
      server !== null &&
      received.length > 0 &&
      receivers.some((host) => sameOrg(host, server)))

  const isResults = /^(?:arc-)?authentication-results$/i
  const writtenAbove = fields.some(
    (field, at) => /^authentication-results$/i.test(field.name) && above(at)
  )
  const reports = fields.flatMap((field, at): Array<AuthReport & { at: number }> => {
    if (!isResults.test(field.name)) return []
    const parsed = parseAuthResults(field.value)
    // a receiver writes in one place, so a second set under its name below the handoff is suspect
    const trusted = isTrusted(at, parsed.server) && (above(at) || !writtenAbove)
    return [{ field: field.name, ...parsed, trusted, at }]
  })
  const own = reports.filter((report) => report.trusted && !/^arc-/i.test(report.field))
  // gmail repeats its verdict in arc form; other receivers sometimes write only that one
  const usable = own.length > 0 ? own : reports.filter((report) => report.trusted)
  // the server nearest the outside met the sender, but a hosted mailbox writes only the top set
  const receiver = operatorOf(route.hops[route.hops.length - 1]?.by?.host ?? "")
  const newestCounts = !ownFilter && receiver !== null && isMailboxProvider(receiver)
  if (writtenAbove && !newestCounts) usable.reverse()
  const pick = (method: string) => {
    for (const report of usable) {
      const result = report.results.find((item) => item.method === method)
      if (result) return { result, server: report.server }
    }
    return null
  }

  let spf = pick("spf")
  if (!spf) {
    const at = fields.findIndex((field) => /^received-spf$/i.test(field.name))
    const result = at >= 0 ? parseReceivedSpf(fields[at].value) : null
    const server = result?.props.receiver ?? /^([\w.-]+):/.exec(result?.comment ?? "")?.[1] ?? null
    if (result && isTrusted(at, server)) spf = { result, server }
  }
  const dmarc = pick("dmarc")
  const signed = usable.find((report) => report.results.some((item) => item.method === "dkim"))
  const dkim = (signed?.results ?? [])
    .filter((item) => item.method === "dkim")
    .map((item) => readDkim(item, signed!.server, from))
    .filter(
      (line, index, all) =>
        all.findIndex((other) => other.domain === line.domain && other.result === line.result) ===
        index
    )
    .sort((a, b) => PASS_ORDER(a) - PASS_ORDER(b))

  const seals = fields.flatMap((field, at) =>
    /^arc-seal$/i.test(field.name) ? [{ own: above(at), tags: parseTags(field.value) }] : []
  )
  const relays = seals
    .filter((seal) => !seal.own)
    .map((seal) => seal.tags)
    .sort((a, b) => Number(a.i) - Number(b.i))
  const policy =
    /\bp=([a-z]+)/i.exec(dmarc?.result.comment ?? "")?.[1].toLowerCase() ??
    dmarc?.result.props["policy.published-domain-policy"]?.toLowerCase() ??
    null

  return {
    reports: reports.map(({ at: _, ...report }) => report),
    spf: readSpf(spf?.result ?? null, spf?.server ?? null, from),
    dkim: dkim.length
      ? dkim
      : [
          {
            method: "DKIM",
            result: null,
            domain: null,
            aligned: null,
            server: null,
            detail: "No DKIM result is known to come from your mail system.",
          },
        ],
    dmarc: readDmarc(dmarc?.result ?? null, dmarc?.server ?? null, from),
    signatures: fields.flatMap((field) => {
      const signature = /^dkim-signature$/i.test(field.name) ? parseDkim(field.value) : null
      return signature ? [signature] : []
    }),
    arc: relays.length
      ? {
          result: pick("arc")?.result.result ?? seals.find((seal) => seal.own)?.tags.cv ?? null,
          sealers: relays.map((tags) => tags.d?.toLowerCase() ?? "an unnamed relay"),
        }
      : null,
    policy,
  }
}

// ---- the whole message

export interface MailReport {
  headers: ParsedHeaders
  from: Mailbox[]
  replyTo: Mailbox[]
  returnPath: Mailbox | null
  to: Mailbox[]
  // everyone the message says it was delivered to
  recipients: string[]
  subject: string | null
  date: MailDate | null
  dateText: string | null
  messageId: string | null
  route: Route
  auth: Authentication
}

export interface ReadOptions {
  // a filtering service the reader says is theirs, so its lines count as their own
  ownFilter?: string | null
}

// null when nothing in the text is a mail header
export function readMessage(
  raw: string,
  { ownFilter = null }: ReadOptions = {}
): MailReport | null {
  const headers = parseHeaders(raw)
  const { fields } = headers
  const first = (name: string) =>
    fields.find((field) => field.name.toLowerCase() === name.toLowerCase()) ?? null
  const boxes = (name: string) =>
    fields
      .filter((field) => field.name.toLowerCase() === name.toLowerCase())
      .flatMap((field) => parseMailboxes(field.value))
  const known =
    /^(?:from|to|received|subject|date|message-id|return-path|dkim-signature|(?:arc-)?authentication-results|received-spf)$/i
  if (!fields.some((field) => known.test(field.name))) return null

  const from = [
    ...new Map(
      boxes("From")
        .reverse()
        .map((box) => [box.address.toLowerCase(), box])
    ).values(),
  ].reverse()
  const to = boxes("To")
  const route = readRoute(fields, ownFilter)
  const recipients = [...boxes("Delivered-To"), ...boxes("X-Original-To"), ...to]
  return {
    headers,
    from,
    replyTo: boxes("Reply-To"),
    returnPath: boxes("Return-Path")[0] ?? null,
    to,
    recipients: [...new Set(recipients.flatMap((box) => (box.domain ? [box.domain] : [])))],
    subject: first("Subject")?.text ?? null,
    date: first("Date") ? parseMailDate(first("Date")!.value) : null,
    dateText: first("Date")?.text ?? null,
    messageId: first("Message-ID")?.value ?? null,
    route,
    auth: readAuthentication(fields, route, from[0]?.domain ?? null, ownFilter),
  }
}
