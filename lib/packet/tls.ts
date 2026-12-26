import { digest, toHex, type HashName } from "@/lib/hash"
import { hex, hexBytes, listText, preview, sizeText, textOf } from "./format"
import { hasLookup, type Scope } from "./scope"
import type { Field, Next } from "./types"

const VERSIONS: Record<number, string> = {
  0x0300: "SSL 3.0",
  0x0301: "TLS 1.0",
  0x0302: "TLS 1.1",
  0x0303: "TLS 1.2",
  0x0304: "TLS 1.3",
  0xfeff: "DTLS 1.0",
  0xfefd: "DTLS 1.2",
  0xfefc: "DTLS 1.3",
}
const versionName = (v: number) => VERSIONS[v] ?? hex(v)
const versionText = (v: number) => (isGrease(v) ? greaseText(v) : `${hex(v)} (${versionName(v)})`)

// reserved values clients send at random so servers learn to ignore what they do not know (rfc 8701)
const isGrease = (v: number) => (v & 0x0f0f) === 0x0a0a && v >> 8 === (v & 0xff)
const greaseText = (v: number) => `${hex(v)} (GREASE, ignore)`

const CONTENT: Record<number, string> = {
  20: "change cipher spec",
  21: "alert",
  22: "handshake",
  23: "application data",
  24: "heartbeat",
}
const HANDSHAKE: Record<number, string> = {
  0: "hello request",
  1: "client hello",
  2: "server hello",
  4: "new session ticket",
  5: "end of early data",
  8: "encrypted extensions",
  11: "certificate",
  12: "server key exchange",
  13: "certificate request",
  14: "server hello done",
  15: "certificate verify",
  16: "client key exchange",
  20: "finished",
  22: "certificate status",
  24: "key update",
}
const ALERTS: Record<number, string> = {
  0: "close notify",
  10: "unexpected message",
  20: "bad record MAC",
  22: "record overflow",
  40: "handshake failure",
  42: "bad certificate",
  43: "unsupported certificate",
  44: "certificate revoked",
  45: "certificate expired",
  46: "certificate unknown",
  47: "illegal parameter",
  48: "unknown CA",
  49: "access denied",
  50: "decode error",
  51: "decrypt error",
  70: "protocol version not supported",
  71: "insufficient security",
  80: "internal error",
  86: "inappropriate fallback",
  90: "user cancelled",
  109: "missing extension",
  110: "unsupported extension",
  112: "unrecognised server name",
  116: "certificate required",
  120: "no application protocol in common",
}

const SUITES: Record<number, string> = {
  0x0004: "RSA_WITH_RC4_128_MD5",
  0x0005: "RSA_WITH_RC4_128_SHA",
  0x000a: "RSA_WITH_3DES_EDE_CBC_SHA",
  0x002f: "RSA_WITH_AES_128_CBC_SHA",
  0x0033: "DHE_RSA_WITH_AES_128_CBC_SHA",
  0x0035: "RSA_WITH_AES_256_CBC_SHA",
  0x0039: "DHE_RSA_WITH_AES_256_CBC_SHA",
  0x003c: "RSA_WITH_AES_128_CBC_SHA256",
  0x003d: "RSA_WITH_AES_256_CBC_SHA256",
  0x0067: "DHE_RSA_WITH_AES_128_CBC_SHA256",
  0x006b: "DHE_RSA_WITH_AES_256_CBC_SHA256",
  0x009c: "RSA_WITH_AES_128_GCM_SHA256",
  0x009d: "RSA_WITH_AES_256_GCM_SHA384",
  0x009e: "DHE_RSA_WITH_AES_128_GCM_SHA256",
  0x009f: "DHE_RSA_WITH_AES_256_GCM_SHA384",
  0x00ff: "Renegotiation signal",
  0x1301: "AES_128_GCM_SHA256",
  0x1302: "AES_256_GCM_SHA384",
  0x1303: "CHACHA20_POLY1305_SHA256",
  0x1304: "AES_128_CCM_SHA256",
  0x1305: "AES_128_CCM_8_SHA256",
  0x5600: "Fallback signal",
  0xc007: "ECDHE_ECDSA_WITH_RC4_128_SHA",
  0xc008: "ECDHE_ECDSA_WITH_3DES_EDE_CBC_SHA",
  0xc009: "ECDHE_ECDSA_WITH_AES_128_CBC_SHA",
  0xc00a: "ECDHE_ECDSA_WITH_AES_256_CBC_SHA",
  0xc011: "ECDHE_RSA_WITH_RC4_128_SHA",
  0xc012: "ECDHE_RSA_WITH_3DES_EDE_CBC_SHA",
  0xc013: "ECDHE_RSA_WITH_AES_128_CBC_SHA",
  0xc014: "ECDHE_RSA_WITH_AES_256_CBC_SHA",
  0xc023: "ECDHE_ECDSA_WITH_AES_128_CBC_SHA256",
  0xc024: "ECDHE_ECDSA_WITH_AES_256_CBC_SHA384",
  0xc027: "ECDHE_RSA_WITH_AES_128_CBC_SHA256",
  0xc028: "ECDHE_RSA_WITH_AES_256_CBC_SHA384",
  0xc02b: "ECDHE_ECDSA_WITH_AES_128_GCM_SHA256",
  0xc02c: "ECDHE_ECDSA_WITH_AES_256_GCM_SHA384",
  0xc02f: "ECDHE_RSA_WITH_AES_128_GCM_SHA256",
  0xc030: "ECDHE_RSA_WITH_AES_256_GCM_SHA384",
  0xc09c: "RSA_WITH_AES_128_CCM",
  0xc09d: "RSA_WITH_AES_256_CCM",
  0xc09e: "DHE_RSA_WITH_AES_128_CCM",
  0xc09f: "DHE_RSA_WITH_AES_256_CCM",
  0xc0ac: "ECDHE_ECDSA_WITH_AES_128_CCM",
  0xc0ad: "ECDHE_ECDSA_WITH_AES_256_CCM",
  0xcca8: "ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256",
  0xcca9: "ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256",
  0xccaa: "DHE_RSA_WITH_CHACHA20_POLY1305_SHA256",
}

const EXTENSIONS: Record<number, string> = {
  0: "Server name",
  1: "Maximum fragment length",
  5: "Certificate status request",
  10: "Supported groups",
  11: "Point formats",
  13: "Signature algorithms",
  14: "SRTP",
  15: "Heartbeat",
  16: "Application protocols (ALPN)",
  17: "Certificate status request (v2)",
  18: "Certificate transparency",
  21: "Padding",
  22: "Encrypt then MAC",
  23: "Extended master secret",
  27: "Compressed certificates",
  28: "Record size limit",
  34: "Delegated credentials",
  35: "Session ticket",
  41: "Pre-shared key",
  42: "Early data",
  43: "Supported versions",
  44: "Cookie",
  45: "Key exchange modes",
  47: "Certificate authorities",
  49: "Post-handshake authentication",
  50: "Certificate signature algorithms",
  51: "Key share",
  57: "QUIC transport parameters",
  13172: "Next protocol negotiation",
  17513: "Application settings (ALPS)",
  17613: "Application settings (ALPS)",
  65037: "Encrypted client hello",
  65281: "Renegotiation info",
}

const GROUPS: Record<number, string> = {
  21: "P-224",
  23: "P-256",
  24: "P-384",
  25: "P-521",
  29: "X25519",
  30: "X448",
  256: "ffdhe2048",
  257: "ffdhe3072",
  258: "ffdhe4096",
  259: "ffdhe6144",
  260: "ffdhe8192",
  512: "ML-KEM-512",
  513: "ML-KEM-768",
  514: "ML-KEM-1024",
  4587: "P-256 with ML-KEM-768",
  4588: "X25519 with ML-KEM-768",
  4589: "P-384 with ML-KEM-1024",
  25497: "X25519 with Kyber768 (draft)",
}

const SIGNATURES: Record<number, string> = {
  0x0201: "RSA PKCS1 SHA-1",
  0x0202: "DSA SHA-1",
  0x0203: "ECDSA SHA-1",
  0x0301: "RSA PKCS1 SHA-224",
  0x0303: "ECDSA SHA-224",
  0x0401: "RSA PKCS1 SHA-256",
  0x0403: "ECDSA P-256 SHA-256",
  0x0501: "RSA PKCS1 SHA-384",
  0x0503: "ECDSA P-384 SHA-384",
  0x0601: "RSA PKCS1 SHA-512",
  0x0603: "ECDSA P-521 SHA-512",
  0x0804: "RSA PSS SHA-256",
  0x0805: "RSA PSS SHA-384",
  0x0806: "RSA PSS SHA-512",
  0x0807: "Ed25519",
  0x0808: "Ed448",
  0x0809: "RSA PSS key SHA-256",
  0x080a: "RSA PSS key SHA-384",
  0x080b: "RSA PSS key SHA-512",
  0x0904: "ML-DSA-44",
  0x0905: "ML-DSA-65",
  0x0906: "ML-DSA-87",
}

const named = (names: Record<number, string>) => (v: number) =>
  isGrease(v) ? greaseText(v) : `${hex(v)}${names[v] ? ` (${names[v]})` : ""}`

// a list of 16-bit codes, one field each
function codes(s: Scope, label: string, size: number, names: Record<number, string>): number[] {
  const values: number[] = []
  const end = Math.min(s.pos + size, s.end)
  while (s.pos + 2 <= end) values.push(s.u16(label, named(names)))
  return values
}

const shortList = (values: number[], names: Record<number, string>) =>
  values
    .filter((v) => !isGrease(v))
    .map((v) => names[v] ?? hex(v))
    .join(", ")

interface Hello {
  version: number
  suites: number[]
  extensions: number[]
  groups: number[]
  formats: number[]
  signatures: number[]
  name: string
  protocols: string[]
  versions: number[]
}

function readExtensions(s: Scope, hello: Hello, client: boolean) {
  while (s.left >= 4) {
    const type = s.peek16()
    const label = isGrease(type) ? "GREASE" : (EXTENSIONS[type] ?? `Extension ${type}`)
    s.group(label, s.peek16(2) + 4, "", (ext, field) => {
      ext.u16("Type", (v) => `${v}`)
      ext.u16("Length", sizeText)
      hello.extensions.push(type)
      if (ext.left === 0) {
        field.value = "present"
        return
      }
      if (type === 0 && client) {
        ext.u16("List length", sizeText)
        ext.u8("Name type", (v) => (v === 0 ? "0 (host name)" : String(v)))
        const name = textOf(
          ext.raw("Name", ext.u16("Name length", sizeText), (b) => ({
            value: textOf(b),
            entity: hasLookup(textOf(b)) ? textOf(b) : undefined,
          }))
        )
        hello.name = name
        field.value = name
        field.entity = hasLookup(name) ? name : undefined
      } else if (type === 16) {
        ext.u16("List length", sizeText)
        while (ext.left > 0) {
          hello.protocols.push(textOf(ext.raw("Protocol", ext.u8("Name length", sizeText), textOf)))
        }
        field.value = hello.protocols.join(", ")
      } else if (type === 43) {
        if (client) {
          const size = ext.u8("List length", sizeText)
          for (let i = 0; i < size; i += 2) hello.versions.push(ext.u16("Version", versionText))
        } else {
          hello.versions.push(ext.u16("Version", versionText))
        }
        field.value = hello.versions
          .filter((v) => !isGrease(v))
          .map(versionName)
          .join(", ")
      } else if (type === 10) {
        hello.groups = codes(ext, "Group", ext.u16("List length", sizeText), GROUPS)
        field.value = shortList(hello.groups, GROUPS)
      } else if (type === 11) {
        const size = ext.u8("List length", sizeText)
        for (let i = 0; i < size; i++) hello.formats.push(ext.u8("Format"))
        field.value = hello.formats.includes(0) ? "uncompressed" : "compressed"
      } else if (type === 13 || type === 50 || type === 34) {
        const values = codes(ext, "Algorithm", ext.u16("List length", sizeText), SIGNATURES)
        if (type === 13) hello.signatures = values
        field.value = shortList(values, SIGNATURES)
      } else if (type === 51) {
        const end = client ? ext.u16("List length", sizeText) + ext.pos : ext.end
        const shares: string[] = []
        while (ext.pos + 2 <= Math.min(end, ext.end)) {
          const group = ext.u16("Group", named(GROUPS))
          if (!isGrease(group)) shares.push(GROUPS[group] ?? hex(group))
          // a hello retry request names a group and carries no key
          if (ext.left >= 2) ext.raw("Key", ext.u16("Key length", sizeText), (b) => preview(b))
        }
        field.value = shares.join(", ")
      } else if (type === 45) {
        const size = ext.u8("List length", sizeText)
        const modes = ["pre-shared key only", "pre-shared key with key exchange"]
        for (let i = 0; i < size; i++) {
          ext.u8("Mode", (v) => (field.value = modes[v] ?? String(v)))
        }
      } else if (type === 21) {
        ext.raw("Padding", ext.left, (b) => (field.value = sizeText(b.length)))
      } else {
        ext.raw("Value", ext.left, (b) => (field.value = preview(b)))
      }
    })
  }
}

const emptyHello = (version: number): Hello => ({
  version,
  suites: [],
  extensions: [],
  groups: [],
  formats: [],
  signatures: [],
  name: "",
  protocols: [],
  versions: [],
})

const plain = (values: number[]) => values.filter((v) => !isGrease(v))
const hex4 = (v: number) => v.toString(16).padStart(4, "0")

const hashOf = (name: HashName, text: string) => toHex(digest(name, new TextEncoder().encode(text)))

export function ja3(hello: Hello): string {
  return [
    hello.version,
    ...[hello.suites, hello.extensions, hello.groups, hello.formats].map((list) =>
      plain(list).join("-")
    ),
  ].join(",")
}

export function ja4(hello: Hello): string {
  const version = Math.max(hello.version, ...plain(hello.versions))
  const short =
    { 0x0304: "13", 0x0303: "12", 0x0302: "11", 0x0301: "10", 0x0300: "s3" }[version] ?? "00"
  const count = (list: number[]) => String(Math.min(99, plain(list).length)).padStart(2, "0")
  const alpn = hello.protocols[0] ?? ""
  const ends = alpn ? `${alpn[0]}${alpn[alpn.length - 1]}` : "00"
  const suites = plain(hello.suites).map(hex4).sort().join(",")
  const extensions = plain(hello.extensions)
    .filter((v) => v !== 0 && v !== 16)
    .map(hex4)
    .sort()
    .join(",")
  const signatures = plain(hello.signatures).map(hex4).join(",")
  const digest12 = (text: string) => (text ? hashOf("SHA-256", text).slice(0, 12) : "0".repeat(12))
  return [
    `t${short}${hello.extensions.includes(0) ? "d" : "i"}${count(hello.suites)}${count(hello.extensions)}${/^[a-z0-9]{2}$/i.test(ends) ? ends : hexBytes(new TextEncoder().encode(alpn)).replace(/^(.).*(.)$/, "$1$2")}`,
    digest12(suites),
    digest12(signatures ? `${extensions}_${signatures}` : extensions),
  ].join("_")
}

// the sha-256 of "HelloRetryRequest", which a server sends in place of a random value
const RETRY = "cf21ad74e59a6111be1d8c021e65b891c2a211167abb8c5e079e09e2c8a8339c"

const RETRY_LABEL = "Hello retry request"

function clientHello(s: Scope, item: Field, tell: (detail: string) => void) {
  const hello = emptyHello(0)
  let whole = false
  try {
    hello.version = s.u16("Version", versionText)
    s.raw("Random", 32, (b) => hexBytes(b))
    s.raw("Session ID", s.u8("Session ID length", sizeText), (b) => hexBytes(b) || "none")
    const size = s.u16("Cipher suites length", sizeText)
    s.group("Cipher suites", size, "", (inner, field) => {
      hello.suites = codes(inner, "Suite", size, SUITES)
      field.value = `${plain(hello.suites).length} offered`
    })
    s.raw("Compression", s.u8("Compression length", sizeText), (b) =>
      b.length === 1 && b[0] === 0 ? "none" : hexBytes(b)
    )
    if (s.left >= 2) {
      s.group("Extensions", s.u16("Extensions length", sizeText), "", (inner, field) => {
        field.open = true
        readExtensions(inner, hello, true)
        field.value = `${plain(hello.extensions).length} sent`
      })
    }
    whole = true
  } finally {
    // a hello cut before its versions extension must not be called an old one
    const best = Math.max(hello.version, ...plain(hello.versions))
    const offers = whole || hello.versions.length > 0 ? `offering ${versionName(best)}` : ""
    const target = hello.name
      ? `${offers ? "to" : "for"} ${hello.name}`
      : whole
        ? "with no server name"
        : ""
    const about = [offers, target].filter(Boolean).join(" ")
    const more = hello.protocols.length ? ` (${hello.protocols.join(", ")})` : ""
    item.value = `${about}${more}`
    if (about) tell(`, ${about}${more}`)
    if (hello.name) s.packet.name(hello.name)
    if (whole && best < 0x0303) {
      s.packet.report(
        "risk",
        `This client offers nothing newer than ${versionName(best)}, which current servers refuse.`
      )
    }
  }
  const print = ja3(hello)
  const { start, end } = item
  const note = "Worked out from the whole hello, to match against threat lists."
  s.fields.push(
    { id: "", label: "JA4", value: ja4(hello), start, end, note },
    { id: "", label: "JA3", value: hashOf("MD5", print), start, end, note: print }
  )
}

function serverHello(s: Scope, item: Field) {
  const hello = emptyHello(s.u16("Version", versionText))
  const random = hexBytes(s.raw("Random", 32, (b) => hexBytes(b)))
  s.raw("Session ID", s.u8("Session ID length", sizeText), (b) => hexBytes(b) || "none")
  const suite = s.u16("Cipher suite", named(SUITES))
  s.u8("Compression", (v) => (v === 0 ? "none" : String(v)))
  if (s.left >= 2) {
    s.group("Extensions", s.u16("Extensions length", sizeText), "", (inner, field) => {
      field.open = true
      readExtensions(inner, hello, false)
      field.value = `${hello.extensions.length} sent`
    })
  }
  const chosen = hello.versions[0] ?? hello.version
  const about = `${versionName(chosen)} with ${SUITES[suite] ?? hex(suite)}`
  item.value = about
  if (random === RETRY) {
    item.label = RETRY_LABEL
    return ", asking the client for another key share"
  }
  if (chosen < 0x0303) {
    s.packet.report("risk", `The server chose ${versionName(chosen)}, which is obsolete.`)
  }
  return `, choosing ${about}${hello.protocols[0] ? ` and ${hello.protocols[0]}` : ""}`
}

function certificates(s: Scope, item: Field) {
  const size = s.uint("Certificates length", 3, sizeText)
  const end = s.pos + size
  let count = 0
  while (s.pos < end && s.left > 0) {
    s.raw("Certificate", s.uint("Certificate length", 3, sizeText), (b) => ({
      value: sizeText(b.length),
      note: "DER bytes. The certificate decoder reads them.",
    }))
    count += 1
  }
  item.value = `${count} in the chain`
}

export const isClientHelloStart = (b: Uint8Array) =>
  b.length > 9 && b[0] === 22 && b[1] === 3 && b[2] <= 4 && b[5] === 1

export function tls(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const seen: string[] = []
  let detail = ""
  let encrypted = false
  try {
    records()
  } finally {
    layer.value = listText([...new Set(seen)])
    packet.say("TLS", `TLS ${layer.value}`, detail)
  }

  function records() {
    while (s.left > 0) {
      const type = s.peek()
      const size = s.peek16(3)
      if (!CONTENT[type] || s.peek(1) !== 3) {
        s.raw("Data", s.left, (b) => ({
          value: sizeText(b.length),
          note: "Not the start of a record: it continues one from an earlier segment.",
        }))
        seen.push("record data")
        break
      }
      s.need(5, "record header")
      if (size + 5 > s.left) packet.goesOn("TLS record", s.left - 5, size)
      s.group("Record", size + 5, "", (record, field) => {
        field.open = true
        record.u8("Type", (v) => `${v} (${CONTENT[v]})`)
        record.u16("Version", versionText)
        record.u16("Length", sizeText)
        field.value = CONTENT[type]
        if (type === 21 && size === 2) {
          const level = record.u8("Level", (v) =>
            v === 1 ? "1 (warning)" : v === 2 ? "2 (fatal)" : `${v}`
          )
          const alert = record.u8("Description", (v) => `${v} (${ALERTS[v] ?? "unknown"})`)
          field.value = `alert, ${ALERTS[alert] ?? `code ${alert}`}`
          detail ||= `, ${level === 2 ? "fatal: " : ""}${ALERTS[alert] ?? `code ${alert}`}`
          seen.push("alert")
          return
        }
        if (type === 20) {
          encrypted = true
          record.u8("Message")
          seen.push("change cipher spec")
          return
        }
        // after a retry the second hello follows a change cipher spec and is still in the clear
        const isClear =
          !encrypted ||
          (HANDSHAKE[record.peek()] !== undefined &&
            ((record.peek(1) << 16) | record.peek16(2)) === size - 4)
        if (type !== 22 || !isClear) {
          if (record.left > 0) {
            record.raw(type === 24 ? "Heartbeat" : "Encrypted data", record.left, (b) =>
              sizeText(b.length)
            )
          }
          seen.push(type === 22 ? "encrypted handshake" : CONTENT[type])
          return
        }
        while (record.left >= 4) {
          const kind = record.peek()
          const length = (record.peek(1) << 16) | record.peek16(2)
          if (!HANDSHAKE[kind] || length > 0x20000) {
            field.value = "encrypted handshake"
            record.raw("Encrypted data", record.left, (b) => sizeText(b.length))
            seen.push("encrypted handshake")
            return
          }
          const name = HANDSHAKE[kind]
          seen.push(name)
          field.value = name
          record.group(
            `${name[0].toUpperCase()}${name.slice(1)}`,
            length + 4,
            "",
            (message, item) => {
              item.open = true
              message.u8("Message type", (v) => `${v} (${name})`)
              message.uint("Length", 3, sizeText)
              if (kind === 1) clientHello(message, item, (text) => (detail = text))
              else if (kind === 2) {
                detail = serverHello(message, item) || detail
                if (item.label === RETRY_LABEL) {
                  field.value = seen[seen.length - 1] = RETRY_LABEL.toLowerCase()
                }
              } else if (kind === 11 && message.peek() === 0) certificates(message, item)
              else if (message.left > 0) message.raw("Contents", message.left, (b) => preview(b))
            }
          )
        }
      })
    }
  }
}
