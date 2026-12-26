import { detectFirstLayer } from "./detect"

export interface Dump {
  packets: Uint8Array[]
  // what the text turned out to be, for example "a tcpdump or xxd dump"
  format: string
  notes: string[]
}

export type ParsedDump = ({ ok: true } & Dump) | { ok: false; error: string }

// a paste this long is a whole capture, and the file reader handles those far better
const MAX_TEXT = 8_000_000
const MAX_FILL = 1_000_000
// `xxd -c 256` is the widest row a tool prints; the row patterns are slow on anything longer
const MAX_ROW = 1200

const fail = (error: string): ParsedDump => ({ ok: false, error })
const pairs = (digits: string) => (digits.match(/../g) ?? []).map((pair) => parseInt(pair, 16))

// turns a paste into bytes, whatever tool it came from; several packets come back as several
export function parseDump(text: string): ParsedDump {
  if (text.length > MAX_TEXT) {
    return fail("That is too much text to read as one paste. Open the capture file instead.")
  }
  const eve = readEve(text)
  if (eve) return eve
  // hexyl draws a table around its columns
  const lines = text.replace(/[│┊┆]/g, " ").split(/\r?\n/)
  const rows = readOffsets(lines)
  if (rows) return rows
  if (/\\x[0-9a-f]{2}/i.test(text)) return readEscaped(text)
  // comments in a c array hold the text column, which can look like hex
  const code = /0x[0-9a-f]/i.test(text)
    ? text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "")
    : text
  const blocks = [...code.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1])
  if (blocks.length > 0) {
    const packets = blocks.map(readList).filter((bytes) => bytes !== null && bytes.length > 0)
    if (packets.length > 0) {
      return {
        ok: true,
        packets: packets.map((b) => Uint8Array.from(b!)),
        format: "a code array",
        notes: [],
      }
    }
  }
  const list = readList(code)
  if (list && list.length > 0) {
    return { ok: true, packets: [Uint8Array.from(list)], format: "a list of bytes", notes: [] }
  }
  return readHex(code) ?? readColumns(lines) ?? readBase64(text) ?? fail(whyNot(lines))
}

interface Row {
  offset: string
  bytes: number[]
  repeat: boolean
}

const hexTokens = (text: string): number[] | null => {
  const tokens = text
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
  if (!tokens.every((token) => /^(0x)?([0-9a-f]{2}){1,8}$/i.test(token))) return null
  return tokens.flatMap((token) => pairs(token.replace(/^0x/i, "")))
}

// a quoted message, or the time and host a system log puts before a kernel dump
const PREFIX = /^(?:[>\s]+(?=[0-9a-f])|.*[^0-9a-f\s]\s+(?=[0-9a-f]{8}: ))/i

// splits "45 00 00 3c  E..<" without mistaking the text column for more bytes
function rowBytes(body: string): number[] {
  const text = body.replace(/\s+\|.*$/, "")
  const words = text.trim().split(/\s+/)
  // plain `od` prints little-endian words in octal
  if (words.every((word) => /^[01][0-7]{5}$/.test(word))) {
    return words.flatMap((word) => [parseInt(word, 8) & 0xff, parseInt(word, 8) >> 8])
  }
  for (const gap of text.matchAll(/\s{2,}/g)) {
    const bytes = hexTokens(text.slice(0, gap.index))
    if (!bytes) break
    const tail = text.slice(gap.index + gap[0].length)
    if (tail.length > bytes.length) continue
    const moreHex = /^([0-9a-f]{2} )+[0-9a-f]{2}$/i.test(tail)
    if ((tail.length === bytes.length && !moreHex) || !hexTokens(tail)) return bytes
  }
  const all = hexTokens(text)
  if (all) return all
  // the gap was lost on the way here, so stop at the first word that is not hex
  const bytes: number[] = []
  for (const token of text.trim().split(/\s+/)) {
    const next = hexTokens(token)
    if (!next || bytes.length >= 16) break
    bytes.push(...next)
  }
  return bytes
}

function readOffsets(lines: string[]): ParsedDump | null {
  const rows: Row[] = []
  let marked = false
  let words = true
  let repeat = false
  for (const line of lines) {
    if (line.trim() === "*") repeat = rows.length > 0
    if (line.length > MAX_ROW) continue
    const match = /^\s*(0x)?([0-9a-f]{3,16})(:\s*|\s+)(\S.*)$/i.exec(line.replace(PREFIX, ""))
    if (!match) continue
    const [, prefix, offset, separator, body] = match
    const bytes = rowBytes(body)
    if (bytes.length === 0) continue
    const first = /^\S+/.exec(body)![0].replace(/^0x/i, "")
    // an offset stands out by its colon, its 0x, or by being wider than the bytes after it
    if (
      separator.includes(":") ||
      prefix ||
      separator.length > 1 ||
      offset.length !== first.length
    ) {
      marked = true
    }
    words &&= offset.length === 7 && !separator.includes(":") && first.length === 4
    rows.push({ offset, bytes, repeat })
    repeat = false
  }
  if (rows.length === 0) return null

  // od prints octal offsets and everything else prints hex
  const follows = (base: number) =>
    rows.filter((row, i) => {
      if (i === 0) return false
      const at = parseInt(row.offset, base)
      const step = at - parseInt(rows[i - 1].offset, base)
      return at === 0 || row.repeat || (step > 0 && step <= rows[i - 1].bytes.length)
    }).length
  const base = [16, 8, 10].reduce((best, next) => (follows(next) > follows(best) ? next : best))
  const others = rows.length - 1
  // a first column that looks like the rest may be data, so it has to count from zero all the way
  const isDump = marked
    ? others > 0
      ? follows(base) >= others / 2
      : parseInt(rows[0].offset, 16) === 0
    : others > 0 && parseInt(rows[0].offset, 16) === 0 && follows(base) === others
  if (!isDump) return null

  const packets: number[][] = []
  const notes: string[] = []
  let start = 0
  rows.forEach((row, i) => {
    const at = parseInt(row.offset, base)
    const current = packets[packets.length - 1]
    const previous = rows[i - 1]
    const step = previous ? at - parseInt(previous.offset, base) : 0
    if (!current || at === 0 || step <= 0 || (step > previous.bytes.length && !row.repeat)) {
      if (current && at !== 0 && step > previous.bytes.length) {
        notes.push(`Bytes are missing before offset ${row.offset}.`)
      }
      packets.push([...row.bytes])
      start = at
      return
    }
    // the next offset says how many bytes the row before it really had
    current.length = Math.min(current.length, at - start)
    if (row.repeat) {
      const fill = previous.bytes
      const target = Math.min(at - start, MAX_FILL)
      while (fill.length > 0 && current.length < target)
        current.push(fill[current.length % fill.length])
    }
    current.push(...row.bytes)
  })
  if (words) {
    notes.push("Read as little-endian words, the way hexdump and od -x print them.")
    for (const packet of packets) {
      for (let i = 0; i + 1 < packet.length; i += 2) {
        ;[packet[i], packet[i + 1]] = [packet[i + 1], packet[i]]
      }
    }
  }
  // hexdump and od end on a bare offset, which gives away a last word that was only half real
  const total = /^\s*([0-9a-f]{7,8})\s*$/i.exec(lines.findLast((line) => line.trim()) ?? "")
  const last = packets[packets.length - 1]
  if (total && last.length === parseInt(total[1], base) - start + 1) last.pop()
  return {
    ok: true,
    packets: packets.map((packet) => Uint8Array.from(packet)),
    format: "a hex dump with offsets",
    notes,
  }
}

const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, "0": 0, a: 7, b: 8, f: 12, v: 11 }

function readEscaped(text: string): ParsedDump {
  const quoted = [...text.matchAll(/"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'/g)]
  const source =
    quoted.length > 0 ? quoted.map((m) => m[1] ?? m[2]).join("") : text.replace(/\s+/g, "")
  const bytes: number[] = []
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i)
    if (source[i] !== "\\") {
      if (code > 0xff)
        return fail(`"${source[i]}" is not a byte. Escaped strings use \\x45 or plain letters.`)
      bytes.push(code)
      continue
    }
    const hex = /^x([0-9a-f]{2})/i.exec(source.slice(i + 1, i + 4))
    if (hex) {
      bytes.push(parseInt(hex[1], 16))
      i += 3
    } else {
      bytes.push(ESCAPES[source[i + 1]] ?? source.charCodeAt(i + 1))
      i += 1
    }
  }
  return { ok: true, packets: [Uint8Array.from(bytes)], format: "an escaped string", notes: [] }
}

// "0x45, 0x00" or "69, 0, 0, 60": one number per byte
function readList(text: string): number[] | null {
  const tokens = text.split(/[\s,;[\]()]+/).filter(Boolean)
  if (tokens.length === 0) return null
  if (tokens.every((token) => /^0x[0-9a-f]+$/i.test(token))) {
    return tokens.flatMap((token) => {
      const digits = token.slice(2)
      return pairs(digits.length % 2 ? `0${digits}` : digits)
    })
  }
  const isDecimal =
    tokens.length > 3 &&
    tokens.every((token) => /^\d{1,3}$/.test(token) && Number(token) < 256) &&
    tokens.some((token) => token.length !== 2)
  return isDecimal ? tokens.map(Number) : null
}

function readHex(text: string): ParsedDump | null {
  const whole = hexDigits(text)
  if (!whole) return null
  const packets = readStreams(text)
  if (packets) return { ok: true, packets, format: "hex streams", notes: [] }
  return {
    ok: true,
    packets: [Uint8Array.from(pairs(whole))],
    format: "plain hex",
    notes:
      whole.length % 2
        ? [
            "There is one hex digit too many. The last one was left out, so check the end of the paste.",
          ]
        : [],
  }
}

// one stream per line, or with blank lines between, is several packets when each starts like one
function readStreams(text: string): Uint8Array[] | null {
  for (const split of [/\n\s*\n/, /\n/]) {
    const parts = text.trim().split(split)
    if (parts.length < 2) continue
    const packets: Uint8Array[] = []
    const layers = new Set<string>()
    for (const part of parts) {
      const bytes = Uint8Array.from(pairs(hexDigits(part) ?? ""))
      const layer = detectFirstLayer(bytes)
      if (bytes.length < 20 || layer === "unknown") break
      packets.push(bytes)
      layers.add(layer)
    }
    if (packets.length < parts.length) continue
    // one wrapped stream has even lines and a shorter last one, and now and then a line that looks like ip
    const isWrapped =
      parts.slice(0, -1).every(({ length }) => length === parts[0].length) &&
      parts[parts.length - 1].length <= parts[0].length
    const isSure = layers.size === 1 && layers.has("ethernet")
    if (split.source !== "\\n" || isSure || !isWrapped) return packets
  }
  return null
}

function hexDigits(text: string): string | null {
  const tokens = text
    .replace(/0x/gi, " ")
    .split(/[\s,:;.|"'`[\](){}<>_-]+/)
    .filter(Boolean)
  if (tokens.length === 0 || !tokens.every((token) => /^[0-9a-f]+$/i.test(token))) return null
  // "0:1a:2b" drops leading zeros, one byte per part
  const digits = tokens.every((token) => token.length <= 2)
    ? tokens.map((token) => token.padStart(2, "0")).join("")
    : tokens.join("")
  return digits.length < 2 ? null : digits
}

// snort prints bytes and their text side by side, with no offset
function readColumns(lines: readonly string[]): ParsedDump | null {
  const bytes: number[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const match =
      line.length <= MAX_ROW && /^\s*((?:[0-9a-f]{2} )+[0-9a-f]{2}) {2,}(\S.*)$/i.exec(line)
    if (!match) return null
    const row = hexTokens(match[1])!
    if (match[2].trimEnd().length > row.length) return null
    bytes.push(...row)
  }
  return bytes.length === 0
    ? null
    : { ok: true, packets: [Uint8Array.from(bytes)], format: "a dump without offsets", notes: [] }
}

function fromBase64(text: string): Uint8Array | null {
  const body = text.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "")
  if (body.length % 4 === 1 || !/^[a-z0-9+/]+$/i.test(body)) return null
  return Uint8Array.from(atob(body), (char) => char.charCodeAt(0))
}

// each suricata alert carries the packet that caused it
function readEve(text: string): ParsedDump | null {
  const packets = [...text.matchAll(/"packet"\s*:\s*"([a-z0-9+/=]+)"/gi)]
    .map((match) => fromBase64(match[1]))
    .filter((bytes) => bytes !== null)
  return packets.length === 0 ? null : { ok: true, packets, format: "Suricata EVE json", notes: [] }
}

function readBase64(text: string): ParsedDump | null {
  const lines = text
    .trim()
    .replace(/^data:[^,]*,|^["']|["'][,;]?$/g, "")
    .split("\n")
    .map((line) => line.trim())
  // a wrapped blob has rows of one length; a hex dump with a typo does not
  if (lines.slice(0, -1).some((line) => line.length !== lines[0].length)) return null
  const body = lines.join("")
  const bytes = body.length < 16 ? null : fromBase64(body)
  return bytes && { ok: true, packets: [bytes], format: "base64", notes: [] }
}

function whyNot(lines: string[]): string {
  for (const [i, line] of lines.entries()) {
    const word = line.split(/[\s,:;|]+/).find((token) => token && !/^(0x)?[0-9a-f]+$/i.test(token))
    if (!word) continue
    const shown = word.length > 24 ? `${word.slice(0, 24)}…` : word
    return `Line ${i + 1} has "${shown}", which is not hex. Paste bytes such as 45 00 00 3c, or a dump from Wireshark, tcpdump or xxd.`
  }
  return "Paste bytes such as 45 00 00 3c, or a dump from Wireshark, tcpdump or xxd."
}

// the reverse: what `xxd -g1` prints, which wireshark and text2pcap both import
export function toHexDump(bytes: Uint8Array): string {
  const lines: string[] = []
  for (let at = 0; at < bytes.length; at += 16) {
    const row = Array.from(bytes.subarray(at, at + 16))
    const hex = row.map((byte) => byte.toString(16).padStart(2, "0")).join(" ")
    const text = row.map((b) => (b > 0x1f && b < 0x7f ? String.fromCharCode(b) : ".")).join("")
    lines.push(`${at.toString(16).padStart(8, "0")}: ${hex.padEnd(47)}  ${text}`)
  }
  return lines.join("\n")
}
