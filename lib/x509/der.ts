// a strict reader for the subset of asn.1 that certificates, requests and keys use

export class DerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DerError"
  }
}

export interface DerNode {
  // identifier octet without the constructed bit: 0x02 integer, 0x10 sequence, 0x80 context 0
  tag: number
  constructed: boolean
  body: Uint8Array
  // the whole element, which is what gets signed and hashed
  raw: Uint8Array
  children: DerNode[]
}

export const TAG = {
  boolean: 0x01,
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  oid: 0x06,
  enumerated: 0x0a,
  sequence: 0x10,
  set: 0x11,
  utcTime: 0x17,
  generalizedTime: 0x18,
} as const

// context-specific tag n, as in [0] or [3]
export const context = (n: number) => 0x80 | n

const MAX_DEPTH = 32

function read(bytes: Uint8Array, start: number, depth: number): DerNode {
  if (depth > MAX_DEPTH) throw new DerError("The data is nested too deeply")
  if (start + 2 > bytes.length) throw new DerError("The data ends early")
  const id = bytes[start]
  if ((id & 0x1f) === 0x1f) throw new DerError("The data uses a tag certificates never use")

  let length = bytes[start + 1]
  let at = start + 2
  if (length === 0x80) throw new DerError("The data is BER with open-ended lengths, not DER")
  if (length > 0x80) {
    const count = length & 0x7f
    if (count > 4) throw new DerError("The data declares an impossible length")
    if (at + count > bytes.length) throw new DerError("The data ends early")
    const first = bytes[at]
    length = 0
    for (let i = 0; i < count; i++) length = length * 256 + bytes[at++]
    if (length < 0x80 || first === 0) {
      throw new DerError("The data stores a length the long way, which DER forbids")
    }
  }
  const end = at + length
  if (end > bytes.length) throw new DerError("The data ends early")

  const constructed = (id & 0x20) !== 0
  const children: DerNode[] = []
  if (constructed) {
    const scope = bytes.subarray(0, end)
    for (let pos = at; pos < end;) {
      const child = read(scope, pos, depth + 1)
      children.push(child)
      pos += child.raw.length
    }
  }
  return {
    tag: id & ~0x20,
    constructed,
    body: bytes.subarray(at, end),
    raw: bytes.subarray(start, end),
    children,
  }
}

export function parseDer(bytes: Uint8Array, { trailing = false } = {}): DerNode {
  const node = read(bytes, 0, 0)
  if (!trailing && node.raw.length !== bytes.length) {
    throw new DerError("There is extra data after the end")
  }
  return node
}

export function expect(node: DerNode | undefined, tag: number, what: string): DerNode {
  if (!node || node.tag !== tag) throw new DerError(`Could not find ${what}`)
  return node
}

export function toHex(bytes: Uint8Array, separator = ""): string {
  let text = ""
  for (let i = 0; i < bytes.length; i++) {
    if (i > 0) text += separator
    text += bytes[i].toString(16).padStart(2, "0")
  }
  return text
}

export function fromHex(text: string): Uint8Array {
  const clean = text.replace(/[^0-9a-f]/gi, "")
  return Uint8Array.from({ length: clean.length >> 1 }, (_, i) =>
    parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  )
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/")
  if (!clean || /[^A-Za-z0-9+/=]/.test(clean)) return null
  try {
    return Uint8Array.from(atob(clean), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

export function readOid(node: DerNode): string {
  const { body } = expect(node, TAG.oid, "an object identifier")
  if (body.length === 0 || body[body.length - 1] & 0x80) {
    throw new DerError("An object identifier is cut off")
  }
  const arcs: bigint[] = []
  let value = 0n
  for (const byte of body) {
    value = (value << 7n) | BigInt(byte & 0x7f)
    if (byte & 0x80) continue
    arcs.push(value)
    value = 0n
  }
  const [head, ...rest] = arcs
  const top = head < 40n ? 0n : head < 80n ? 1n : 2n
  return [top, head - top * 40n, ...rest].join(".")
}

// magnitude without the sign byte der puts in front of a high bit
export function integerBytes(node: DerNode): Uint8Array {
  const { body } = expect(node, TAG.integer, "a number")
  if (body.length === 0) throw new DerError("A number is empty")
  return body.length > 1 && body[0] === 0 ? body.subarray(1) : body
}

export function readSmallInteger(node: DerNode): number {
  const bytes = integerBytes(node)
  if (bytes.length > 6) throw new DerError("A number is larger than it can be")
  return bytes.reduce((value, byte) => value * 256 + byte, 0)
}

export function bitLength(bytes: Uint8Array): number {
  const first = bytes.findIndex((byte) => byte !== 0)
  if (first === -1) return 0
  return (bytes.length - first - 1) * 8 + (32 - Math.clz32(bytes[first]))
}

export function readBitString(node: DerNode): { unused: number; bytes: Uint8Array } {
  const { body } = expect(node, TAG.bitString, "a bit string")
  if (body.length === 0 || body[0] > 7) throw new DerError("A bit string is malformed")
  return { unused: body[0], bytes: body.subarray(1) }
}

const STRING_DECODERS: Record<number, (body: Uint8Array) => string> = {
  0x0c: (body) => new TextDecoder("utf-8").decode(body),
  0x12: ascii,
  0x13: ascii,
  0x14: ascii,
  0x16: ascii,
  0x1a: ascii,
  0x1b: ascii,
  0x1c: (body) => wide(body, 4),
  0x1e: (body) => wide(body, 2),
}

function ascii(body: Uint8Array): string {
  return Array.from(body, (byte) => String.fromCharCode(byte)).join("")
}

function wide(body: Uint8Array, size: 2 | 4): string {
  let text = ""
  for (let i = 0; i + size <= body.length; i += size) {
    let code = 0
    for (let j = 0; j < size; j++) code = code * 256 + body[i + j]
    text +=
      size === 2 ? String.fromCharCode(code) : code < 0x110000 ? String.fromCodePoint(code) : "?"
  }
  return text
}

// a control or direction character in a name is a trick, so it shows as its code
export function visible(text: string): string {
  return text.replace(
    /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  )
}

export function readText(node: DerNode): string {
  const decode = STRING_DECODERS[node.tag]
  return visible(decode ? decode(node.body) : `#${toHex(node.raw)}`)
}

export const readAscii = (body: Uint8Array) => visible(ascii(body))

// epoch ms
export function readTime(node: DerNode): number {
  const text = ascii(node.body)
  const short = node.tag === TAG.utcTime
  if (!short && node.tag !== TAG.generalizedTime) throw new DerError("Could not find a date")
  const match = (
    short ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/
  ).exec(text)
  if (!match) throw new DerError(`"${visible(text)}" is not a date certificates allow`)
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  // rfc 5280 4.1.2.5.1: two-digit years below 50 are this century
  const full = short ? year + (year < 50 ? 2000 : 1900) : year
  const time = Date.UTC(full, month - 1, day, hour, minute, second)
  const back = new Date(time)
  const real = back.getUTCMonth() === month - 1 && back.getUTCDate() === day
  if (!real || hour > 23 || minute > 59 || second > 59) {
    throw new DerError(`"${text}" is not a real date`)
  }
  return time
}

export function encodeDer(identifier: number, ...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const size: number[] = []
  if (length < 0x80) size.push(length)
  else {
    for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) size.unshift(rest % 256)
    size.unshift(0x80 | size.length)
  }
  const out = new Uint8Array(1 + size.length + length)
  out.set([identifier, ...size])
  let at = 1 + size.length
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

export function encodeOid(oid: string): Uint8Array {
  const [first, second, ...rest] = oid.split(".").map(BigInt)
  const bytes: number[] = []
  for (const arc of [first * 40n + second, ...rest]) {
    const chunk = [Number(arc & 0x7fn)]
    for (let value = arc >> 7n; value > 0n; value >>= 7n)
      chunk.unshift(Number(value & 0x7fn) | 0x80)
    bytes.push(...chunk)
  }
  return encodeDer(TAG.oid, Uint8Array.from(bytes))
}
