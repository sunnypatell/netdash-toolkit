import { compressIPv6 } from "@/lib/network-utils"

// dns messages as bytes (rfc 1035), because every public resolver speaks this and only some speak json

export const RR_TYPES: Record<string, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
  NAPTR: 35,
  DNAME: 39,
  DS: 43,
  SSHFP: 44,
  RRSIG: 46,
  NSEC: 47,
  DNSKEY: 48,
  NSEC3: 50,
  NSEC3PARAM: 51,
  TLSA: 52,
  CDS: 59,
  CDNSKEY: 60,
  SVCB: 64,
  HTTPS: 65,
  URI: 256,
  CAA: 257,
}

const TYPE_NAMES = new Map(Object.entries(RR_TYPES).map(([name, code]) => [code, name]))
export const typeName = (code: number) => TYPE_NAMES.get(code) ?? `TYPE${code}`

const RCODES: Record<number, string> = {
  0: "NOERROR",
  1: "FORMERR",
  2: "SERVFAIL",
  3: "NXDOMAIN",
  4: "NOTIMP",
  5: "REFUSED",
}
export const rcodeName = (code: number) => RCODES[code] ?? `RCODE${code}`

export interface DnsRecord {
  name: string
  type: string
  ttl: number
  data: string
}

// rfc 8914: why a resolver failed or bent an answer; text is the resolver's own words
export interface ExtendedError {
  code: number
  text: string
}

export interface DnsMessage {
  status: string
  authoritative: boolean
  truncated: boolean
  authenticated: boolean
  answers: DnsRecord[]
  authority: DnsRecord[]
  errors: ExtendedError[]
}

const OPT = 41
const EDE_OPTION = 15

export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")

export function fromHex(hex: string): Uint8Array | null {
  const clean = hex.replace(/\s+/g, "")
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(clean)) return null
  return Uint8Array.from(clean.match(/../g) ?? [], (pair) => parseInt(pair, 16))
}

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("")
const toBase64 = (bytes: Uint8Array) => btoa(latin1(bytes))

export function quote(value: string): string {
  return `"${value.replace(/[\\"]/g, "\\$&")}"`
}

export function encodeQuery(
  name: string,
  type: string,
  { cd = false, dnssec = false }: { cd?: boolean; dnssec?: boolean } = {}
): Uint8Array {
  const code = RR_TYPES[type] ?? Number(/^TYPE(\d+)$/.exec(type)?.[1])
  if (!Number.isInteger(code)) throw new Error(`Unknown record type ${type}`)
  const labels = name.split(".").filter(Boolean)
  if (labels.some((label) => label.length > 63) || name.length > 253) {
    throw new Error("That name is too long for DNS")
  }
  const u16 = (value: number) => [value >> 8, value & 0xff]
  return Uint8Array.from([
    // id 0 lets a resolver's edge cache the answer (rfc 8484 4.1)
    ...u16(0),
    // recursion desired, and ad so the resolver says whether it validated (rfc 6840 5.7)
    ...[0x01, 0x20 | (cd ? 0x10 : 0)],
    ...[...u16(1), ...u16(0), ...u16(0), ...u16(1)],
    ...labels.flatMap((label) => [label.length, ...new TextEncoder().encode(label)]),
    ...[0, ...u16(code), ...u16(1)],
    ...[0, ...u16(OPT), ...u16(1232), 0, 0, dnssec ? 0x80 : 0, 0, ...u16(0)],
  ])
}

export const toBase64Url = (bytes: Uint8Array) =>
  toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

class Reader {
  offset: number
  readonly bytes: Uint8Array
  readonly end: number

  constructor(bytes: Uint8Array, offset = 0, end = bytes.length) {
    this.bytes = bytes
    this.offset = offset
    this.end = end
  }

  get done() {
    return this.offset >= this.end
  }

  u8(): number {
    if (this.offset >= this.end) throw new Error("The DNS answer is cut short")
    return this.bytes[this.offset++]
  }

  u16(): number {
    return (this.u8() << 8) | this.u8()
  }

  u32(): number {
    return this.u16() * 0x10000 + this.u16()
  }

  take(length: number): Uint8Array {
    if (this.offset + length > this.end) throw new Error("The DNS answer is cut short")
    this.offset += length
    return this.bytes.subarray(this.offset - length, this.offset)
  }

  rest(): Uint8Array {
    return this.take(this.end - this.offset)
  }

  text(): string {
    return latin1(this.take(this.u8()))
  }

  // absolute, with its trailing dot
  name(): string {
    const labels: string[] = []
    let at = this.offset
    let after = -1
    for (let jumps = 0; ;) {
      const length = this.bytes[at]
      if (length === undefined) throw new Error("The DNS answer is cut short")
      if (length === 0) {
        at++
        break
      }
      if (length >= 0xc0) {
        // a pointer loop would never end
        if (++jumps > 64) throw new Error("The DNS answer has a name that never ends")
        if (after === -1) after = at + 2
        at = ((length & 0x3f) << 8) | this.bytes[at + 1]
        continue
      }
      labels.push(escapeLabel(this.bytes.subarray(at + 1, at + 1 + length)))
      at += length + 1
    }
    this.offset = after === -1 ? at : after
    return labels.length === 0 ? "." : `${labels.join(".")}.`
  }
}

function escapeLabel(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => {
    const char = String.fromCharCode(byte)
    if (byte <= 0x20 || byte >= 0x7f) return `\\${String(byte).padStart(3, "0")}`
    return char === "." || char === "\\" ? `\\${char}` : char
  }).join("")
}

export function ipv6Text(bytes: Uint8Array): string {
  const groups: string[] = []
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16))
  return compressIPv6(groups.join(":"))
}

function chunks(bytes: Uint8Array, size: number): Uint8Array[] {
  if (bytes.length % size !== 0) throw new Error("Bad address hint")
  return Array.from({ length: bytes.length / size }, (_, i) =>
    bytes.subarray(i * size, (i + 1) * size)
  )
}

// iana "dns svcparamkeys"
const SVC_PARAM_KEYS: Record<number, string> = {
  0: "mandatory",
  1: "alpn",
  2: "no-default-alpn",
  3: "port",
  4: "ipv4hint",
  5: "ech",
  6: "ipv6hint",
  7: "dohpath",
  8: "ohttp",
}
const svcKey = (code: number) => SVC_PARAM_KEYS[code] ?? `key${code}`

function svcParam(code: number, value: Uint8Array): string {
  const name = svcKey(code)
  const reader = new Reader(value)
  const list = (next: () => string) => {
    const items: string[] = []
    while (!reader.done) items.push(next())
    return `${name}=${items.join(",")}`
  }
  switch (code) {
    case 0:
      return list(() => svcKey(reader.u16()))
    case 1:
      return list(() => reader.text().replace(/[,\\]/g, "\\$&"))
    case 2:
    case 8:
      return name
    case 3:
      return `${name}=${reader.u16()}`
    case 4:
      return `${name}=${chunks(value, 4)
        .map((ip) => ip.join("."))
        .join(",")}`
    case 5:
      return `${name}=${toBase64(value)}`
    case 6:
      return `${name}=${chunks(value, 16).map(ipv6Text).join(",")}`
    case 7:
      return `${name}=${quote(new TextDecoder().decode(value))}`
    default:
      return `${name}=${quote(Array.from(value, (b) => `\\${String(b).padStart(3, "0")}`).join(""))}`
  }
}

// rfc 4034 3.2: yyyymmddhhmmss
const signatureTime = (seconds: number) =>
  new Date(seconds * 1000).toISOString().replace(/\D/g, "").slice(0, 14)

function typeBitmap(reader: Reader): string {
  const types: string[] = []
  while (!reader.done) {
    const window = reader.u8()
    reader.take(reader.u8()).forEach((byte, index) => {
      for (let bit = 0; bit < 8; bit++) {
        if (byte & (0x80 >> bit)) types.push(typeName(window * 256 + index * 8 + bit))
      }
    })
  }
  return types.join(" ")
}

const nameOnly = (r: Reader) => r.name()
const delegation = (r: Reader) => `${r.u16()} ${r.u8()} ${r.u8()} ${toHex(r.rest())}`
const publicKey = (r: Reader) => `${r.u16()} ${r.u8()} ${r.u8()} ${toBase64(r.rest())}`

function serviceBinding(r: Reader): string {
  const parts = [String(r.u16()), r.name()]
  while (!r.done) {
    const key = r.u16()
    parts.push(svcParam(key, r.take(r.u16())))
  }
  return parts.join(" ")
}

const RDATA: Record<string, (r: Reader) => string> = {
  A: (r) => r.take(4).join("."),
  AAAA: (r) => ipv6Text(r.take(16)),
  NS: nameOnly,
  CNAME: nameOnly,
  DNAME: nameOnly,
  PTR: nameOnly,
  MX: (r) => `${r.u16()} ${r.name()}`,
  TXT: (r) => {
    const parts: number[] = []
    while (!r.done) parts.push(...r.take(r.u8()))
    // the strings of one record are one value, and people do put utf-8 in them
    return new TextDecoder().decode(Uint8Array.from(parts))
  },
  SOA: (r) => [r.name(), r.name(), r.u32(), r.u32(), r.u32(), r.u32(), r.u32()].join(" "),
  SRV: (r) => `${r.u16()} ${r.u16()} ${r.u16()} ${r.name()}`,
  CAA: (r) => {
    const flags = r.u8()
    const tag = r.text()
    return `${flags} ${tag} ${quote(latin1(r.rest()))}`
  },
  NAPTR: (r) =>
    [r.u16(), r.u16(), quote(r.text()), quote(r.text()), quote(r.text()), r.name()].join(" "),
  URI: (r) => `${r.u16()} ${r.u16()} ${quote(latin1(r.rest()))}`,
  DS: delegation,
  CDS: delegation,
  DNSKEY: publicKey,
  CDNSKEY: publicKey,
  TLSA: (r) => `${r.u8()} ${r.u8()} ${r.u8()} ${toHex(r.rest())}`,
  SSHFP: (r) => `${r.u8()} ${r.u8()} ${toHex(r.rest())}`,
  SVCB: serviceBinding,
  HTTPS: serviceBinding,
  RRSIG: (r) =>
    [
      typeName(r.u16()),
      r.u8(),
      r.u8(),
      r.u32(),
      signatureTime(r.u32()),
      signatureTime(r.u32()),
      r.u16(),
      r.name(),
      toBase64(r.rest()),
    ].join(" "),
  NSEC: (r) => `${r.name()} ${typeBitmap(r)}`,
  NSEC3PARAM: (r) => `${r.u8()} ${r.u8()} ${r.u16()} ${toHex(r.take(r.u8())) || "-"}`,
}

// null when the type has no decoder or the bytes do not fit it
export function rdataText(
  type: string,
  bytes: Uint8Array,
  offset = 0,
  end = bytes.length
): string | null {
  const decode = RDATA[type]
  if (!decode) return null
  try {
    const reader = new Reader(bytes, offset, end)
    const text = decode(reader)
    return reader.done ? text : null
  } catch {
    return null
  }
}

function readRecords(reader: Reader, count: number, errors: ExtendedError[]): DnsRecord[] {
  const records: DnsRecord[] = []
  for (let i = 0; i < count; i++) {
    const name = reader.name()
    const code = reader.u16()
    reader.u16()
    const ttl = reader.u32()
    const length = reader.u16()
    const start = reader.offset
    const data = reader.take(length)
    if (code === OPT) {
      errors.push(...readErrors(data))
      continue
    }
    const type = typeName(code)
    records.push({
      name: name === "." ? name : name.slice(0, -1).toLowerCase(),
      type,
      ttl,
      // rfc 3597 for anything without a decoder
      data:
        rdataText(type, reader.bytes, start, start + length) ??
        `\\# ${length} ${toHex(data)}`.trim(),
    })
  }
  return records
}

function readErrors(options: Uint8Array): ExtendedError[] {
  const reader = new Reader(options)
  const errors: ExtendedError[] = []
  while (!reader.done) {
    const code = reader.u16()
    const value = reader.take(reader.u16())
    if (code !== EDE_OPTION || value.length < 2) continue
    errors.push({
      code: (value[0] << 8) | value[1],
      text: new TextDecoder().decode(value.subarray(2)).replace(/\0+$/, "").trim(),
    })
  }
  return errors
}

export function decodeMessage(bytes: Uint8Array): DnsMessage {
  const reader = new Reader(bytes)
  reader.u16()
  const flags = reader.u16()
  if (!(flags & 0x8000)) throw new Error("That is not a DNS answer")
  const [questions, answers, authority, additional] = [
    reader.u16(),
    reader.u16(),
    reader.u16(),
    reader.u16(),
  ]
  for (let i = 0; i < questions; i++) {
    reader.name()
    reader.take(4)
  }
  const errors: ExtendedError[] = []
  const message = {
    status: rcodeName(flags & 0xf),
    authoritative: Boolean(flags & 0x0400),
    truncated: Boolean(flags & 0x0200),
    authenticated: Boolean(flags & 0x0020),
    answers: readRecords(reader, answers, errors),
    authority: readRecords(reader, authority, errors),
    errors,
  }
  try {
    readRecords(reader, additional, errors)
  } catch {
    // the answer itself was read in full, so a damaged footer is not worth losing it over
  }
  return message
}
