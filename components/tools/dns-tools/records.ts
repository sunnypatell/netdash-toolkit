// turns one answer's data string into labelled fields and a dig-style line. the data arrives in
// three shapes: presentation text from json resolvers, rfc 3597 "\# len hex" from some of them,
// and bare rdata hex from the wire path for types dns-packet has no codec for

import { compressIPv6 } from "@/lib/network-utils"

export interface DnsRecordLike {
  name: string
  type: string
  ttl: number
  data: string
}

export interface RecordField {
  label: string
  value: string
  note?: string
}

export interface ReadableRecord {
  // presentation text, decoded from hex when the provider sent rdata
  text: string
  fields: RecordField[]
  // rdata in master-file form with absolute names, for the dig line
  dig: string
  undecodable: boolean
}

// the types the resolver path is known to return readably for each provider family
export const RECORD_TYPES = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "PTR",
  "SRV",
  "CAA",
  "DS",
  "DNSKEY",
  "HTTPS",
  "SVCB",
  "TLSA",
  "NAPTR",
  "SSHFP",
] as const

export type RecordType = (typeof RECORD_TYPES)[number]

export const RECORD_TYPE_LABELS: Record<RecordType, string> = {
  A: "A (IPv4 Address)",
  AAAA: "AAAA (IPv6 Address)",
  CNAME: "CNAME (Canonical Name)",
  MX: "MX (Mail Exchange)",
  NS: "NS (Name Server)",
  TXT: "TXT (Text Record)",
  SOA: "SOA (Start of Authority)",
  PTR: "PTR (Reverse DNS)",
  SRV: "SRV (Service Record)",
  CAA: "CAA (Certificate Authority Authorization)",
  DS: "DS (Delegation Signer)",
  DNSKEY: "DNSKEY (DNSSEC Public Key)",
  HTTPS: "HTTPS (HTTPS Service Binding)",
  SVCB: "SVCB (Service Binding)",
  TLSA: "TLSA (DANE Certificate Association)",
  NAPTR: "NAPTR (Naming Authority Pointer)",
  SSHFP: "SSHFP (SSH Host Key Fingerprint)",
}

// the electron handler's own allow-list (electron/network/handlers.ts DNS_RECORD_TYPES)
export const NATIVE_RECORD_TYPES: readonly RecordType[] = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "NS",
  "TXT",
  "SOA",
  "PTR",
  "SRV",
]

// dns-packet decodes sshfp to an object that lib/network-testing stringifies as "[object Object]"
export const WIRE_UNREADABLE_TYPES: readonly RecordType[] = ["SSHFP"]
export const WIRE_FORMAT_PROVIDERS = ["quad9", "opendns"] as const

export function unsupportedReason(
  type: RecordType,
  provider: string,
  providerLabel: string
): string | null {
  if (provider === "native" && !NATIVE_RECORD_TYPES.includes(type)) {
    return `The system resolver answers ${NATIVE_RECORD_TYPES.join(", ")} only. Pick a DoH provider to look up ${type}.`
  }
  if (
    (WIRE_FORMAT_PROVIDERS as readonly string[]).includes(provider) &&
    WIRE_UNREADABLE_TYPES.includes(type)
  ) {
    return `${providerLabel} answers in DNS wire format, and this page cannot decode ${type} from it yet. Cloudflare, Google and AdGuard answer ${type} readably.`
  }
  return null
}

// iana "dns security algorithm numbers"
const DNSSEC_ALGORITHMS: Record<number, string> = {
  1: "RSA/MD5, deprecated",
  3: "DSA/SHA-1",
  5: "RSA/SHA-1",
  6: "DSA-NSEC3-SHA1",
  7: "RSASHA1-NSEC3-SHA1",
  8: "RSA/SHA-256",
  10: "RSA/SHA-512",
  12: "GOST R 34.10-2001",
  13: "ECDSA P-256/SHA-256",
  14: "ECDSA P-384/SHA-384",
  15: "Ed25519",
  16: "Ed448",
}

// iana "delegation signer (ds) resource record (rr) type digest algorithms"
const DS_DIGESTS: Record<number, string> = {
  1: "SHA-1",
  2: "SHA-256",
  3: "GOST R 34.11-94",
  4: "SHA-384",
}

// rfc 6698 2.1.1-2.1.3
const TLSA_USAGE: Record<number, string> = {
  0: "PKIX-TA: a CA that must also chain to a public root",
  1: "PKIX-EE: the server certificate, which must also pass public PKIX",
  2: "DANE-TA: a trust anchor the domain names itself",
  3: "DANE-EE: the server's own certificate or key, no CA needed",
}
const TLSA_SELECTOR: Record<number, string> = {
  0: "Full certificate",
  1: "Public key only (SubjectPublicKeyInfo)",
}
const TLSA_MATCHING: Record<number, string> = {
  0: "Exact match, no hash",
  1: "SHA-256",
  2: "SHA-512",
}

// iana "ssh fingerprint (sshfp) rr types"
const SSHFP_ALGORITHMS: Record<number, string> = {
  1: "RSA",
  2: "DSA",
  3: "ECDSA",
  4: "Ed25519",
  6: "Ed448",
}
const SSHFP_HASHES: Record<number, string> = { 1: "SHA-1", 2: "SHA-256" }

// rfc 8659 4.2-4.4, rfc 9495 for issuemail
const CAA_TAGS: Record<string, string> = {
  issue: "CA allowed to issue certificates for this name",
  issuewild: "CA allowed to issue wildcard certificates",
  iodef: "Where CAs report requests that break this policy",
  issuemail: "CA allowed to issue S/MIME certificates",
  issuevmc: "CA allowed to issue verified mark certificates",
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
const SVC_PARAM_LABELS: Record<string, string> = {
  mandatory: "Mandatory keys",
  alpn: "ALPN protocols",
  "no-default-alpn": "No default ALPN",
  port: "Port",
  ipv4hint: "IPv4 hints",
  ech: "ECH config",
  ipv6hint: "IPv6 hints",
  dohpath: "DoH path",
  ohttp: "Oblivious HTTP",
}

const named = (table: Record<number, string>, value: string): string | undefined => {
  const n = Number(value)
  return Number.isInteger(n) ? table[n] : undefined
}

// 300 -> "5m", 90061 -> "1d 1h 1m 1s"
export function formatSeconds(total: number): string {
  if (!Number.isFinite(total) || total < 0) return `${total}s`
  if (total === 0) return "0s"
  const units: Array<[string, number]> = [
    ["d", 86400],
    ["h", 3600],
    ["m", 60],
    ["s", 1],
  ]
  let rest = Math.floor(total)
  const parts: string[] = []
  for (const [unit, size] of units) {
    const count = Math.floor(rest / size)
    if (count > 0) parts.push(`${count}${unit}`)
    rest %= size
  }
  return parts.join(" ")
}

// rfc 1035 5.1: whitespace separates, double quotes group, backslash escapes (\X and \DDD)
export function tokenize(text: string): { value: string; quoted: boolean }[] {
  const tokens: { value: string; quoted: boolean }[] = []
  let i = 0
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i++
    if (i >= text.length) break
    let value = ""
    let quoted = false
    let inQuote = false
    while (i < text.length && (inQuote || !/\s/.test(text[i]))) {
      const c = text[i]
      if (c === '"') {
        inQuote = !inQuote
        quoted = true
        i++
      } else if (c === "\\" && i + 1 < text.length) {
        const digits = text.slice(i + 1, i + 4)
        if (/^\d{3}$/.test(digits)) {
          value += String.fromCharCode(Number(digits))
          i += 4
        } else {
          value += text[i + 1]
          i += 2
        }
      } else {
        value += c
        i++
      }
    }
    tokens.push({ value, quoted })
  }
  return tokens
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

const stripDot = (name: string) =>
  name.length > 1 && name.endsWith(".") ? name.slice(0, -1) : name
const absolute = (name: string) => (name === "." || name.endsWith(".") ? name : `${name}.`)

// ---- binary rdata ----

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.replace(/\s+/g, "")
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) return null
  const bytes = new Uint8Array(clean.length / 2)
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text.replace(/\s+/g, ""))
    return Uint8Array.from(binary, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

class Reader {
  offset = 0
  private bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
  get done() {
    return this.offset >= this.bytes.length
  }
  u8(): number {
    if (this.offset + 1 > this.bytes.length) throw new Error("short rdata")
    return this.bytes[this.offset++]
  }
  u16(): number {
    return (this.u8() << 8) | this.u8()
  }
  take(n: number): Uint8Array {
    if (this.offset + n > this.bytes.length) throw new Error("short rdata")
    const out = this.bytes.slice(this.offset, this.offset + n)
    this.offset += n
    return out
  }
  rest(): Uint8Array {
    return this.take(this.bytes.length - this.offset)
  }
  characterString(): string {
    return latin1(this.take(this.u8()))
  }
  // rfc 3597 4 and rfc 9460 2.2: names in these rdata are never compressed
  name(): string {
    const labels: string[] = []
    for (;;) {
      const length = this.u8()
      if (length === 0) break
      if (length >= 0xc0) throw new Error("compressed name in rdata")
      labels.push(latin1(this.take(length)))
    }
    return labels.length === 0 ? "." : labels.join(".")
  }
}

function latin1(bytes: Uint8Array): string {
  let out = ""
  for (const b of bytes) out += String.fromCharCode(b)
  return out
}

function ipv4(bytes: Uint8Array): string {
  return Array.from(bytes).join(".")
}

function ipv6(bytes: Uint8Array): string {
  const groups: string[] = []
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16))
  return compressIPv6(groups.join(":"))
}

function chunks(bytes: Uint8Array, size: number): Uint8Array[] {
  if (bytes.length % size !== 0) throw new Error("bad hint length")
  const out: Uint8Array[] = []
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size))
  return out
}

function svcParam(key: number, value: Uint8Array): string {
  const name = SVC_PARAM_KEYS[key] ?? `key${key}`
  const r = new Reader(value)
  switch (key) {
    case 0: {
      const keys: string[] = []
      while (!r.done) {
        const k = r.u16()
        keys.push(SVC_PARAM_KEYS[k] ?? `key${k}`)
      }
      return `${name}=${keys.join(",")}`
    }
    case 1: {
      const ids: string[] = []
      while (!r.done) ids.push(r.characterString().replace(/[,\\]/g, (c) => `\\${c}`))
      return `${name}=${ids.join(",")}`
    }
    case 2:
    case 8:
      return name
    case 3:
      return `${name}=${r.u16()}`
    case 4:
      return `${name}=${chunks(value, 4).map(ipv4).join(",")}`
    case 5:
      return `${name}=${toBase64(value)}`
    case 6:
      return `${name}=${chunks(value, 16).map(ipv6).join(",")}`
    case 7:
      return `${name}=${quote(new TextDecoder().decode(value))}`
    default:
      // rfc 9460 2.1: unknown keys keep their value as an escaped character-string
      return `${name}=${quote(Array.from(value, (b) => `\\${b.toString().padStart(3, "0")}`).join(""))}`
  }
}

// rdata bytes to presentation text, for the types the wire path hands over as hex
const BINARY: Record<string, (r: Reader) => string> = {
  TLSA: (r) => `${r.u8()} ${r.u8()} ${r.u8()} ${toHex(r.rest())}`,
  SSHFP: (r) => `${r.u8()} ${r.u8()} ${toHex(r.rest())}`,
  CAA: (r) => {
    const flags = r.u8()
    const tag = latin1(r.take(r.u8()))
    return `${flags} ${tag} ${quote(latin1(r.rest()))}`
  },
  DS: (r) => `${r.u16()} ${r.u8()} ${r.u8()} ${toHex(r.rest())}`,
  DNSKEY: (r) => `${r.u16()} ${r.u8()} ${r.u8()} ${toBase64(r.rest())}`,
  NAPTR: (r) => {
    const order = r.u16()
    const preference = r.u16()
    const strings = [r.characterString(), r.characterString(), r.characterString()].map(quote)
    return `${order} ${preference} ${strings.join(" ")} ${r.name()}`
  },
  SVCB: (r) => {
    const parts = [String(r.u16()), r.name()]
    while (!r.done) {
      const key = r.u16()
      parts.push(svcParam(key, r.take(r.u16())))
    }
    return parts.join(" ")
  },
}
BINARY.HTTPS = BINARY.SVCB

function decodeBinary(type: string, bytes: Uint8Array): string | null {
  const decoder = BINARY[type]
  if (!decoder) return null
  try {
    const reader = new Reader(bytes)
    const text = decoder(reader)
    return reader.done ? text : null
  } catch {
    return null
  }
}

// ---- dnskey key tag, rfc 4034 appendix b ----

export function dnskeyKeyTag(flags: number, protocol: number, algorithm: number, key: Uint8Array) {
  const rdata = [flags >> 8, flags & 0xff, protocol, algorithm, ...key]
  let ac = 0
  for (let i = 0; i < rdata.length; i++) ac += i & 1 ? rdata[i] : rdata[i] << 8
  ac += (ac >> 16) & 0xffff
  return ac & 0xffff
}

// ---- presentation text to fields ----

type Tokens = { value: string; quoted: boolean }[]

function numbered(value: string, table: Record<number, string>): RecordField["note"] {
  return named(table, value)
}

const FIELDS: Record<string, (t: Tokens) => RecordField[] | null> = {
  MX: (t) =>
    t.length === 2
      ? [
          { label: "Preference", value: t[0].value, note: "lower is tried first" },
          { label: "Mail server", value: stripDot(t[1].value) },
        ]
      : null,
  SRV: (t) =>
    t.length === 4
      ? [
          { label: "Priority", value: t[0].value, note: "lower is tried first" },
          { label: "Weight", value: t[1].value, note: "share among equal priorities" },
          { label: "Port", value: t[2].value },
          { label: "Target", value: stripDot(t[3].value) },
        ]
      : null,
  SOA: (t) => {
    if (t.length !== 7) return null
    const rname = stripDot(t[1].value)
    const timer = (label: string, value: string, note?: string): RecordField => ({
      label,
      value,
      note: [formatSeconds(Number(value)), note].filter(Boolean).join(", "),
    })
    return [
      { label: "Primary name server", value: stripDot(t[0].value) },
      // rfc 1035 8: the first label of rname is the mailbox's local part
      { label: "Responsible mailbox", value: rname, note: rname.replace(".", "@") },
      { label: "Serial", value: t[2].value },
      timer("Refresh", t[3].value),
      timer("Retry", t[4].value),
      timer("Expire", t[5].value),
      timer("Negative TTL", t[6].value, "how long an NXDOMAIN is cached (RFC 2308)"),
    ]
  },
  CAA: (t) => {
    if (t.length !== 3) return null
    const flags = Number(t[0].value)
    return [
      {
        label: "Flags",
        value: t[0].value,
        // rfc 8659 4.1: bit 0 (128) is issuer critical
        note:
          flags & 128 ? "critical: a CA that does not understand the tag must refuse" : undefined,
      },
      { label: "Tag", value: t[1].value, note: CAA_TAGS[t[1].value.toLowerCase()] },
      { label: "Value", value: t[2].value },
    ]
  },
  DS: (t) =>
    t.length >= 4
      ? [
          { label: "Key tag", value: t[0].value, note: "matches the DNSKEY with this tag" },
          { label: "Algorithm", value: t[1].value, note: numbered(t[1].value, DNSSEC_ALGORITHMS) },
          { label: "Digest type", value: t[2].value, note: numbered(t[2].value, DS_DIGESTS) },
          {
            label: "Digest",
            value: t
              .slice(3)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  DNSKEY: (t) => {
    if (t.length < 4) return null
    const flags = Number(t[0].value)
    const key = t
      .slice(3)
      .map((x) => x.value)
      .join("")
    const bytes = fromBase64(key)
    const role =
      flags & 256
        ? flags & 1
          ? "zone key, secure entry point (KSK)"
          : "zone key (ZSK)"
        : "not a zone signing key"
    const fields: RecordField[] = [
      { label: "Flags", value: t[0].value, note: role },
      { label: "Protocol", value: t[1].value, note: t[1].value === "3" ? undefined : "must be 3" },
      { label: "Algorithm", value: t[2].value, note: numbered(t[2].value, DNSSEC_ALGORITHMS) },
    ]
    if (bytes && t[2].value !== "1") {
      fields.push({
        label: "Key tag",
        value: String(dnskeyKeyTag(flags, Number(t[1].value), Number(t[2].value), bytes)),
        note: "computed here (RFC 4034 appendix B); a DS names its key by this",
      })
    }
    fields.push({ label: "Public key", value: key })
    return fields
  },
  TLSA: (t) =>
    t.length >= 4
      ? [
          { label: "Usage", value: t[0].value, note: numbered(t[0].value, TLSA_USAGE) },
          { label: "Selector", value: t[1].value, note: numbered(t[1].value, TLSA_SELECTOR) },
          { label: "Matching type", value: t[2].value, note: numbered(t[2].value, TLSA_MATCHING) },
          {
            label: "Association data",
            value: t
              .slice(3)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  SSHFP: (t) =>
    t.length >= 3
      ? [
          {
            label: "Key algorithm",
            value: t[0].value,
            note: numbered(t[0].value, SSHFP_ALGORITHMS),
          },
          {
            label: "Fingerprint type",
            value: t[1].value,
            note: numbered(t[1].value, SSHFP_HASHES),
          },
          {
            label: "Fingerprint",
            value: t
              .slice(2)
              .map((x) => x.value)
              .join("")
              .toLowerCase(),
          },
        ]
      : null,
  NAPTR: (t) =>
    t.length === 6
      ? [
          { label: "Order", value: t[0].value, note: "lower is processed first" },
          { label: "Preference", value: t[1].value, note: "tie-break within one order" },
          { label: "Flags", value: t[2].value || "(none)" },
          { label: "Services", value: t[3].value || "(none)" },
          { label: "Regexp", value: t[4].value || "(none)" },
          {
            label: "Replacement",
            value: t[5].value === "." ? "." : stripDot(t[5].value),
            note: t[5].value === "." ? "none; the regexp applies" : undefined,
          },
        ]
      : null,
  SVCB: (t) => {
    if (t.length < 2) return null
    const priority = Number(t[0].value)
    const target = t[1].value
    const fields: RecordField[] = [
      {
        label: "Priority",
        value: t[0].value,
        note:
          priority === 0
            ? "AliasMode: the service lives at the target name"
            : "ServiceMode: lower is preferred",
      },
      {
        label: "Target",
        value: target === "." ? "." : stripDot(target),
        // rfc 9460 2.5: "." means the owner name in service mode
        note:
          target === "." ? (priority === 0 ? "no service offered" : "this same name") : undefined,
      },
    ]
    for (const param of t.slice(2)) {
      const eq = param.value.indexOf("=")
      const key = eq === -1 ? param.value : param.value.slice(0, eq)
      const value = eq === -1 ? "(present)" : param.value.slice(eq + 1)
      fields.push({ label: SVC_PARAM_LABELS[key] ?? key, value })
    }
    return fields
  },
}
FIELDS.HTTPS = FIELDS.SVCB

// rdata positions that hold a domain name, so dig output can show them absolute
const NAME_POSITIONS: Record<string, number[]> = {
  CNAME: [0],
  DNAME: [0],
  NS: [0],
  PTR: [0],
  MX: [1],
  SRV: [3],
  SOA: [0, 1],
  NAPTR: [5],
  SVCB: [1],
  HTTPS: [1],
}
// rdata positions that are character-strings and must stay quoted
const QUOTED_POSITIONS: Record<string, (index: number) => boolean> = {
  CAA: (i) => i === 2,
  NAPTR: (i) => i >= 2 && i <= 4,
  TXT: () => true,
}

function serialize(type: string, tokens: Tokens, names: (n: string) => string): string {
  const namePositions = NAME_POSITIONS[type] ?? []
  const isQuoted = QUOTED_POSITIONS[type]
  return tokens
    .map((token, index) => {
      if (namePositions.includes(index)) return names(token.value)
      if (isQuoted?.(index)) return quote(token.value)
      if ((type === "SVCB" || type === "HTTPS") && index >= 2) {
        const eq = token.value.indexOf("=")
        const value = token.value.slice(eq + 1)
        return eq !== -1 && (value === "" || /[\s"]/.test(value))
          ? `${token.value.slice(0, eq)}=${quote(value)}`
          : token.value
      }
      return token.quoted ? quote(token.value) : token.value
    })
    .join(" ")
}

const GENERIC = /^\\#\s+(\d+)((?:\s+[0-9a-fA-F]+)*)\s*$/

export function readRecord(type: string, data: string): ReadableRecord {
  const upper = type.toUpperCase()
  const raw = data.trim()

  if (raw === "[object Object]" || raw === "") {
    return {
      text: raw === "" ? "(empty)" : "Not decodable from this provider's wire answer",
      fields: [],
      dig: "",
      undecodable: raw !== "",
    }
  }

  let text = raw
  const generic = GENERIC.exec(raw)
  if (generic) {
    const bytes = hexToBytes(generic[2])
    const decoded = bytes && bytes.length === Number(generic[1]) ? decodeBinary(upper, bytes) : null
    if (decoded !== null) text = decoded
  } else if (BINARY[upper] && /^(?:[0-9a-fA-F]{2})+$/.test(raw)) {
    // a single unspaced hex run is never presentation text for these types
    const decoded = decodeBinary(upper, hexToBytes(raw)!)
    if (decoded !== null) text = decoded
  }

  // a generic blob this page cannot decode is still valid master-file rdata, so it stays verbatim
  if (generic && text === raw) return { text: raw, fields: [], dig: raw, undecodable: false }

  const tokens = tokenize(text)
  return {
    text: NAME_POSITIONS[upper] ? serialize(upper, tokens, stripDot) : text,
    fields: FIELDS[upper]?.(tokens) ?? [],
    dig: serialize(upper, tokens, absolute),
    undecodable: false,
  }
}

export function digLine(record: DnsRecordLike): string {
  const { dig, undecodable } = readRecord(record.type, record.data)
  const owner = `${absolute(record.name)}\t${record.ttl}\tIN\t${record.type}`
  // commented out whole: a line with empty rdata would not load as a zone file
  return undecodable
    ? `; ${owner}\t(rdata not decodable from this provider's wire answer)`
    : `${owner}\t${dig}`
}

export function digText(records: DnsRecordLike[]): string {
  return records.map(digLine).join("\n")
}
