// one byte string, five ways to write it. each decoder says which character is wrong and where

export type Encoding = "base64" | "base32" | "base58" | "hex"

export type Decoded =
  | { ok: true; bytes: Uint8Array; note?: string }
  // offset is null when the length is the problem and no one character is
  | { ok: false; error: string; offset: number | null }

const bad = (error: string, offset: number | null = null): Decoded => ({ ok: false, error, offset })

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

// spread on a whole large array overflows the argument stack, so chunk it
export function toBase64(bytes: Uint8Array, urlSafe = false): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  const standard = btoa(binary)
  if (!urlSafe) return standard
  return standard.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

export function toBase32(bytes: Uint8Array): string {
  let out = ""
  let bits = 0
  let held = 0
  for (const byte of bytes) {
    held = ((held << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32[(held >>> bits) & 31]
    }
  }
  if (bits > 0) out += BASE32[(held << (5 - bits)) & 31]
  return out.padEnd(Math.ceil(out.length / 8) * 8, "=")
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
// the conversion is quadratic, and nobody writes more than a key or an address in it
export const MAX_BASE58 = 1024

export function toBase58(bytes: Uint8Array): string {
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
      digits[i] = carry % 58
      carry = Math.floor(carry / 58)
    }
    for (; carry > 0; carry = Math.floor(carry / 58)) digits.push(carry % 58)
  }
  let zeros = 0
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++
  return (
    "1".repeat(zeros) +
    digits
      .reverse()
      .map((digit) => BASE58[digit])
      .join("")
  )
}

export function toHexText(bytes: Uint8Array): string {
  let out = ""
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0")
  return out
}

const NAMED: Record<string, string> = {
  " ": "A space",
  "=": "An equals sign",
  "\u00a0": "A non-breaking space",
}
const nameOf = (char: string) => NAMED[char] ?? `"${char}"`

function fromBase64(text: string): Decoded {
  const wrong = /[^A-Za-z0-9+/\-_=\s]/.exec(text)
  if (wrong) return bad(`${nameOf(wrong[0])} is not a Base64 character.`, wrong.index)
  const early = /=(?=[\s=]*[^\s=])/.exec(text)
  if (early) return bad("An equals sign can only come at the end.", early.index)
  const symbols = text.replace(/[\s=]/g, "")
  const padding = (text.match(/=/g) ?? []).length
  const left = symbols.length % 4
  if (left === 1) {
    return bad(
      `${symbols.length.toLocaleString("en-US")} characters cannot be Base64: one is missing or one is extra.`
    )
  }
  if (padding > 0 && padding !== (4 - left) % 4) {
    const needed = (4 - left) % 4
    return bad(
      needed === 0
        ? "There is an equals sign at the end that does not belong."
        : `This needs ${needed} equals ${needed === 1 ? "sign" : "signs"} at the end and has ${padding}.`,
      text.indexOf("=")
    )
  }
  const binary = atob(symbols.replaceAll("-", "+").replaceAll("_", "/"))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { ok: true, bytes }
}

function fromBase32(text: string): Decoded {
  const wrong = /[^A-Za-z2-7=\s-]/.exec(text)
  if (wrong)
    return bad(`${nameOf(wrong[0])} is not in Base32, which is A to Z and 2 to 7.`, wrong.index)
  const early = /=(?=[\s=]*[^\s=])/.exec(text)
  if (early) return bad("An equals sign can only come at the end.", early.index)
  const symbols = text.replace(/[\s=-]/g, "").toUpperCase()
  if ([1, 3, 6].includes(symbols.length % 8)) {
    return bad(`${symbols.length} characters cannot be Base32: some are missing or extra.`)
  }
  const bytes = new Uint8Array(Math.floor((symbols.length * 5) / 8))
  let bits = 0
  let held = 0
  let at = 0
  for (const symbol of symbols) {
    held = ((held << 5) | BASE32.indexOf(symbol)) & 0xffff
    bits += 5
    if (bits < 8) continue
    bits -= 8
    bytes[at++] = (held >>> bits) & 255
  }
  return { ok: true, bytes }
}

function fromBase58(text: string): Decoded {
  const wrong = /[^1-9A-HJ-NP-Za-km-z\s]/.exec(text)
  if (wrong) {
    const why = /[0OIl]/.test(wrong[0]) ? ", which leaves out 0, O, I and l" : ""
    return bad(`${nameOf(wrong[0])} is not in Base58${why}.`, wrong.index)
  }
  const symbols = text.replace(/\s/g, "")
  if (symbols.length > MAX_BASE58 * 1.4) return bad("This is too long to be Base58.")
  const bytes: number[] = []
  for (const symbol of symbols) {
    let carry = BASE58.indexOf(symbol)
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 255
      carry >>= 8
    }
    for (; carry > 0; carry >>= 8) bytes.push(carry & 255)
  }
  const zeros = /^1*/.exec(symbols)![0].length
  return { ok: true, bytes: Uint8Array.from([...Array<number>(zeros).fill(0), ...bytes.reverse()]) }
}

function fromHex(text: string): Decoded {
  // 0x41, \x41 and 41:42 are all how somebody writes bytes
  const plain = text.replace(/(?:0x|\\x)/gi, "  ")
  const wrong = /[^0-9a-f\s:,;-]/i.exec(plain)
  if (wrong) return bad(`${nameOf(wrong[0])} is not a hex digit.`, wrong.index)
  const groups = plain.match(/[0-9a-f]+/gi) ?? []
  const marked = plain !== text
  const single = groups.findIndex((group) => group.length === 1)
  // a lone digit in "48 6 6c" is a mistake to point at, but 0x6 can only be 06
  if (!marked && groups.length > 1 && single !== -1 && groups.every(({ length }) => length <= 2)) {
    const at = /(?<![0-9a-f])[0-9a-f](?![0-9a-f])/i.exec(plain)!.index
    return bad(`"${groups[single]}" is one hex digit, and a byte has two.`, at)
  }
  const digits = groups.map((group) => (marked && group.length % 2 ? `0${group}` : group)).join("")
  if (digits.length % 2) {
    return bad(
      `${digits.length.toLocaleString("en-US")} hex digits is an odd number: one is missing.`
    )
  }
  const bytes = new Uint8Array(digits.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16)
  return { ok: true, bytes }
}

const PEM = /-----(?:BEGIN|END) [A-Z0-9 ]+-----/g
const BASIC = /^\s*(?:(?:proxy-)?authorization\s*:\s*)?basic\s+(?=\S+\s*$)/i
// spaces in place of the wrapper keep every offset where it was
const unwrap = (text: string, wrapper: RegExp) =>
  text.replace(wrapper, (found) => " ".repeat(found.length))

export function decodeAs(text: string, encoding: Encoding): Decoded {
  switch (encoding) {
    case "base64":
      return fromBase64(unwrap(unwrap(text, PEM), BASIC))
    case "base32":
      return fromBase32(text)
    case "base58":
      return fromBase58(text)
    case "hex":
      return fromHex(text)
  }
}

export interface DataUrl {
  mime: string
  // as the url names it
  charset: string | null
  decoded: Decoded
}

// a % without two hex digits stays as it is, the way browsers read it
function percentBytes(text: string): Uint8Array {
  const raw = utf8Bytes(text)
  let at = 0
  for (let i = 0; i < raw.length; i++, at++) {
    const pair = raw[i] === 37 ? String.fromCharCode(raw[i + 1], raw[i + 2]) : ""
    const escaped = /^[0-9a-f]{2}$/i.test(pair)
    raw[at] = escaped ? parseInt(pair, 16) : raw[i]
    if (escaped) i += 2
  }
  return raw.slice(0, at)
}

// what the whatwg fetch standard makes of it, so it is the bytes a browser would load
export function readDataUrl(text: string): DataUrl | null {
  const match = /^\s*(?:url\(["']?)?data:((?:[\w.+-]+\/[\w.+*-]+)?)((?:;[^,;]*)*),/i.exec(text)
  if (!match) return null
  const start = match[0].length
  const mime = match[1] || "text/plain"
  const charset = /;\s*charset=["']?([\w-]+)/i.exec(match[2])?.[1] ?? null
  const base64 = /; *base64 *$/i.test(match[2])
  // in plain text a closing quote or bracket is content, unless css put it there
  const wrapped = base64 || /^\s*url\(/i.test(text)
  const body = text.slice(start).replace(wrapped ? /["']?\)?;?\s*$/ : /[\u0000- ]+$/, "")
  if (!base64) {
    const bytes = percentBytes(body.replace(/[\t\n\r]/g, ""))
    const note = body.includes("#")
      ? "A browser stops at the first # and leaves out the rest. Write it as %23."
      : undefined
    return { mime, charset, decoded: { ok: true, bytes, note } }
  }
  const decoded = fromBase64(
    // spaces in place of the escape keep every offset where it was
    body.replace(
      /%([0-9a-f]{2})/gi,
      (_, hex: string) => `${String.fromCharCode(parseInt(hex, 16))}  `
    )
  )
  if (decoded.ok || decoded.offset === null) return { mime, charset, decoded }
  return { mime, charset, decoded: { ...decoded, offset: decoded.offset + start } }
}

export interface FileKind {
  label: string
  extension: string
  mime: string
}

const MAGIC: Array<[signature: string, label: string, extension: string, mime: string]> = [
  ["89504e470d0a1a0a", "PNG image", "png", "image/png"],
  ["ffd8ff", "JPEG image", "jpg", "image/jpeg"],
  ["47494638", "GIF image", "gif", "image/gif"],
  ["00000100", "Icon", "ico", "image/x-icon"],
  ["25504446", "PDF document", "pdf", "application/pdf"],
  ["504b0304", "ZIP archive (also docx, xlsx, jar and apk)", "zip", "application/zip"],
  ["1f8b", "gzip data", "gz", "application/gzip"],
  ["425a68", "bzip2 data", "bz2", "application/x-bzip2"],
  ["fd377a585a00", "xz data", "xz", "application/x-xz"],
  ["28b52ffd", "zstd data", "zst", "application/zstd"],
  ["377abcaf271c", "7-Zip archive", "7z", "application/x-7z-compressed"],
  ["526172211a07", "RAR archive", "rar", "application/vnd.rar"],
  ["7f454c46", "Linux program (ELF)", "elf", "application/octet-stream"],
  ["0061736d", "WebAssembly module", "wasm", "application/wasm"],
  ["774f4646", "WOFF font", "woff", "font/woff"],
  ["774f4632", "WOFF2 font", "woff2", "font/woff2"],
  ["53514c69746520666f726d6174", "SQLite database", "sqlite", "application/vnd.sqlite3"],
  ["494433", "MP3 audio", "mp3", "audio/mpeg"],
  ["4f676753", "Ogg media", "ogg", "audio/ogg"],
  ["aced0005", "Serialized Java object", "ser", "application/octet-stream"],
]

export function sniff(bytes: Uint8Array): FileKind | null {
  const head = toHexText(bytes.subarray(0, 16))
  if (head.startsWith("52494646") && head.slice(16, 24) === "57454250") {
    return { label: "WebP image", extension: "webp", mime: "image/webp" }
  }
  if (head.slice(8, 16) === "66747970") {
    return { label: "MP4 or HEIF media", extension: "mp4", mime: "video/mp4" }
  }
  // two letters are too few to call a program, so the pe header it points at has to be there
  if (head.startsWith("4d5a") && bytes.length > 64) {
    const at = new DataView(bytes.buffer, bytes.byteOffset).getUint32(60, true)
    if (bytes[at] === 0x50 && bytes[at + 1] === 0x45) {
      return { label: "Windows program (PE)", extension: "exe", mime: "application/octet-stream" }
    }
  }
  // a der sequence whose length fits what is here: a certificate or a key
  if (head.startsWith("3082") && bytes.length > 64) {
    if (((bytes[2] << 8) | bytes[3]) + 4 === bytes.length) {
      return {
        label: "DER data, a certificate or key",
        extension: "der",
        mime: "application/pkix-cert",
      }
    }
  }
  const found = MAGIC.find(([signature]) => head.startsWith(signature))
  return found ? { label: found[1], extension: found[2], mime: found[3] } : null
}

export type ReadText = { ok: true; text: string; charset: string } | { ok: false; offset: number }

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001a\u001c-\u001f\u007f]/

function looksUtf16(bytes: Uint8Array): boolean {
  if (bytes.length < 2 || bytes.length % 2) return false
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return true
  let zeros = 0
  for (let i = 1; i < bytes.length; i += 2) if (bytes[i] === 0) zeros++
  return zeros >= bytes.length * 0.35
}

export function readText(bytes: Uint8Array, declared: string | null = null): ReadText {
  if (declared) {
    try {
      const text = new TextDecoder(declared, { fatal: true }).decode(bytes)
      return { ok: true, text, charset: declared }
    } catch {
      // an unknown name, or bytes that are not in it after all
    }
  }
  // powershell -EncodedCommand is utf-16, which utf-8 would show as letters between nulls
  if (looksUtf16(bytes)) {
    const text = new TextDecoder("utf-16le").decode(bytes)
    if (!CONTROL.test(text)) return { ok: true, text, charset: "UTF-16LE" }
  }
  try {
    return {
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      charset: "UTF-8",
    }
  } catch {
    return { ok: false, offset: firstBadByte(bytes) }
  }
}

function firstBadByte(bytes: Uint8Array): number {
  let low = 0
  let high = bytes.length
  // a stream decoder accepts a cut off character at the end, so the check is monotonic
  while (low < high) {
    const middle = (low + high) >> 1
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, middle + 1), {
        stream: true,
      })
      low = middle + 1
    } catch {
      high = middle
    }
  }
  return low
}

export const isReadable = (bytes: Uint8Array, declared: string | null = null): boolean => {
  const read = readText(bytes, declared)
  return read.ok && !CONTROL.test(read.text)
}

export type Reading =
  | { as: "text" }
  | ({ as: "data-url" } & DataUrl)
  // labelled when the paste says what it is, as pem lines do
  | { as: Encoding; decoded: Decoded; labelled?: true }

const longEnough = (symbols: string) => symbols.length >= 16
const isWording = (bytes: Uint8Array) => /^[\w .,:@/-]+$/.test(String.fromCharCode(...bytes))
// a sasl login is text with nulls between the parts
const mostlyText = (bytes: Uint8Array) =>
  bytes.length > 8 && bytes.filter((byte) => byte >= 32 && byte < 127).length > bytes.length * 0.85
// an address, a public key, an ipfs hash or a wallet key, which is all base58 is used for
const BASE58_SIZES = new Set([25, 32, 34, 37, 38, 64, 82])

// a certificate or key in its -----BEGIN----- lines, or a basic sign-in header
function wrapped(text: string): Decoded | null {
  if (text.match(PEM)?.length === 2) return decodeAs(text, "base64")
  if (!BASIC.test(text)) return null
  const decoded = decodeAs(text, "base64")
  const read = decoded.ok ? readText(decoded.bytes) : null
  return read?.ok && read.text.includes(":") ? decoded : null
}

// encoded only when decoding gives text or a known file, or when nothing else would look like this
export function detect(text: string): Reading {
  const dataUrl = readDataUrl(text)
  if (dataUrl) return { as: "data-url", ...dataUrl }
  const inside = wrapped(text)
  if (inside?.ok) return { as: "base64", decoded: inside, labelled: true }

  const trimmed = text.trim()
  const symbols = trimmed.replace(/\s/g, "")
  // sentences have spaces between words; wrapped data only has line breaks
  const spaced = /\S[^\S\r\n]+\S/.test(trimmed)

  // "Reminder" and "HARDCORE" decode to something printable by luck
  const word = /^[A-Za-z]{1,15}$/.test(symbols)
  const attempt = (encoding: Encoding, sure: boolean): Reading | null => {
    const decoded = decodeAs(trimmed, encoding)
    if (!decoded.ok || decoded.bytes.length === 0) return null
    const { bytes } = decoded
    if (word && !isWording(bytes)) return null
    const known = sure || isReadable(bytes) || mostlyText(bytes) || sniff(bytes)
    return known || (encoding === "base58" && BASE58_SIZES.has(bytes.length))
      ? { as: encoding, decoded }
      : null
  }

  const marked = /^(?:0x|\\x)[0-9a-f]/i.test(trimmed)
  if (marked || /^(?:[0-9a-f]{2}[\s:-]?)+$/i.test(trimmed)) {
    const digits = symbols.replace(/[^0-9a-f]/gi, "")
    const pairs = /^[0-9a-f]{2}(?:[\s:-][0-9a-f]{2}){2,}$/i.test(trimmed)
    const mixed = /[a-f]/i.test(digits) && /\d/.test(digits) && longEnough(digits)
    const found = attempt("hex", marked || pairs || mixed)
    // a number or a short word such as "decade" is text first
    if (found && (marked || pairs || digits.length >= (/[a-f]/i.test(digits) ? 8 : 16)))
      return found
  }
  if (spaced) return { as: "text" }

  if (/^[A-Z2-7]+=*$/.test(symbols) && symbols.length >= 8) {
    const whole = symbols.length % 8 === 0
    const found = attempt("base32", longEnough(symbols) && whole && /[2-7]/.test(symbols))
    if (found) return found
  }
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(symbols) && symbols.length >= 4) {
    const varied = /[a-z]/.test(symbols) && /[A-Z]/.test(symbols) && /[0-9+/_=-]/.test(symbols)
    const whole = symbols.length % 4 === 0
    // short words such as "area" decode to something printable by luck
    const short = symbols.length < 8 && !varied
    const found = short ? null : attempt("base64", symbols.length >= 24 && varied && whole)
    if (found) return found
  }
  if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(symbols) && longEnough(symbols) && symbols.length <= 128) {
    const found = attempt("base58", false)
    if (found) return found
  }
  return { as: "text" }
}

// sixteen bytes a line: offset, hex, ascii
export function hexDump(bytes: Uint8Array, limit = 256): string {
  const lines: string[] = []
  for (let at = 0; at < Math.min(bytes.length, limit); at += 16) {
    const row = bytes.subarray(at, Math.min(at + 16, bytes.length, limit))
    const hex = Array.from(row, (byte) => byte.toString(16).padStart(2, "0")).join(" ")
    const ascii = Array.from(row, (byte) =>
      byte >= 32 && byte < 127 ? String.fromCharCode(byte) : "."
    ).join("")
    lines.push(`${at.toString(16).padStart(8, "0")}  ${hex.padEnd(47)}  ${ascii}`)
  }
  return lines.join("\n")
}

const INFLATED_LIMIT = 5 * 1024 * 1024

async function inflate(bytes: Uint8Array, format: CompressionFormat): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([Uint8Array.from(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream(format))
    const reader = stream.getReader()
    const parts: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      size += value.length
      // a small bomb can unpack to gigabytes
      if (size > INFLATED_LIMIT) {
        await reader.cancel()
        return null
      }
    }
    const out = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
      out.set(part, at)
      at += part.length
    }
    return out
  } catch {
    return null
  }
}

export interface Unpacked {
  label: string
  bytes: Uint8Array
}

// gzip and zlib announce themselves. saml requests use raw deflate, which does not
export async function unpack(bytes: Uint8Array): Promise<Unpacked | null> {
  if (typeof DecompressionStream === "undefined" || bytes.length < 8) return null
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const out = await inflate(bytes, "gzip")
    return out && { label: "gzip", bytes: out }
  }
  if (bytes[0] === 0x78 && ((bytes[0] << 8) | bytes[1]) % 31 === 0) {
    const out = await inflate(bytes, "deflate")
    return out && { label: "zlib", bytes: out }
  }
  if (sniff(bytes) || isReadable(bytes) || bytes.length > 100_000) return null
  const out = await inflate(bytes, "deflate-raw")
  return out && out.length > 0 && isReadable(out) ? { label: "raw deflate", bytes: out } : null
}
