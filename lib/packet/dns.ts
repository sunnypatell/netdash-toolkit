import { hex, hexBytes, plural, preview, secondsText, sizeText, textOf } from "./format"
import { addressPart, CutShort, hasLookup, type Scope } from "./scope"
import type { Field, Next } from "./types"

const TYPES: Record<number, string> = {
  1: "A",
  2: "NS",
  5: "CNAME",
  6: "SOA",
  10: "NULL",
  12: "PTR",
  13: "HINFO",
  15: "MX",
  16: "TXT",
  24: "SIG",
  25: "KEY",
  28: "AAAA",
  29: "LOC",
  32: "NB",
  33: "SRV",
  35: "NAPTR",
  39: "DNAME",
  41: "OPT",
  43: "DS",
  44: "SSHFP",
  46: "RRSIG",
  47: "NSEC",
  48: "DNSKEY",
  50: "NSEC3",
  51: "NSEC3PARAM",
  52: "TLSA",
  59: "CDS",
  60: "CDNSKEY",
  61: "OPENPGPKEY",
  64: "SVCB",
  65: "HTTPS",
  99: "SPF",
  249: "TKEY",
  250: "TSIG",
  251: "IXFR",
  252: "AXFR",
  255: "ANY",
  256: "URI",
  257: "CAA",
}
const typeName = (v: number) => TYPES[v] ?? `TYPE${v}`
const CLASSES: Record<number, string> = { 1: "IN", 3: "CH", 4: "HS", 254: "NONE", 255: "ANY" }
const OPCODES: Record<number, string> = {
  0: "query",
  1: "inverse query",
  2: "status",
  4: "notify",
  5: "update",
  6: "stateful operation",
}
const RCODES: Record<number, string> = {
  0: "no error",
  1: "FORMERR, malformed query",
  2: "SERVFAIL, the server could not answer",
  3: "NXDOMAIN, the name does not exist",
  4: "NOTIMP, not supported",
  5: "REFUSED, the server will not answer",
  6: "YXDOMAIN, the name exists",
  7: "YXRRSET, the record exists",
  8: "NXRRSET, the record does not exist",
  9: "NOTAUTH, not authoritative or not signed",
  10: "NOTZONE, outside the zone",
  16: "BADVERS, EDNS version not supported",
  23: "BADCOOKIE, the server cookie is wrong",
}
const rcodeText = (v: number) => `${v} (${RCODES[v] ?? "unknown"})`

const escapeLabel = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) =>
    byte === 0x2e || byte === 0x5c
      ? `\\${String.fromCharCode(byte)}`
      : byte > 0x20 && byte < 0x7f
        ? String.fromCharCode(byte)
        : `\\${String(byte).padStart(3, "0")}`
  ).join("")

// netbios spreads each byte of a name over two letters from A to P
function netbios(label: Uint8Array): string | null {
  if (label.length !== 32 || label.some((byte) => byte < 0x41 || byte > 0x50)) return null
  const bytes = Array.from(
    { length: 16 },
    (_, i) => ((label[i * 2] - 0x41) << 4) | (label[i * 2 + 1] - 0x41)
  )
  return `${textOf(Uint8Array.from(bytes.slice(0, 15))).trimEnd()}<${bytes[15].toString(16).padStart(2, "0")}>`
}

function readName(s: Scope, label: string, base: number): string {
  const { bytes } = s.packet
  const parts: string[] = []
  const start = s.pos
  let at = start
  // where the name ends in the record itself, fixed at the first pointer
  let size = 0
  let limit = start
  let total = 0
  for (;;) {
    const jumped = size > 0
    const end = jumped ? bytes.length : s.end
    if (at >= end) throw new CutShort(label, at, 1, end)
    const length = bytes[at]
    if ((length & 0xc0) === 0xc0) {
      if (at + 1 >= end) throw new CutShort(label, at, 1, end)
      const target = base + (((length & 0x3f) << 8) | bytes[at + 1])
      if (!jumped) size = at + 2 - start
      // a pointer may only go backwards, which also rules out loops
      if (target >= limit) {
        const field = s.put(label, size, {
          value: `${parts.join(".")}${parts.length ? "." : ""}?`,
          bad: true,
        })
        field.note = "The compression pointer does not go backwards, so this name cannot be read."
        s.packet.report(
          "broken",
          "A DNS name has a compression pointer that does not go backwards."
        )
        return "?"
      }
      limit = target
      at = target
      continue
    }
    if (length > 63) throw new CutShort(label, at, 0, -1)
    at += 1
    if (length === 0) {
      if (!jumped) size = at - start
      break
    }
    if (at + length > end) throw new CutShort(label, at, at + length - end, end)
    total += length + 1
    // rfc 1035 caps a name at 255 bytes; past that it is a decompression bomb
    if (total > 255) throw new CutShort(label, at, 0, -1)
    const part = bytes.subarray(at, at + length)
    parts.push(netbios(part) ?? escapeLabel(part))
    at += length
  }
  const name = parts.join(".") || "."
  const pointed = size > 1 && at !== start + size
  s.put(label, size, {
    value: name,
    note: pointed ? "Compressed: the rest of the name is earlier in the message." : undefined,
    entity: hasLookup(name) ? name : undefined,
  })
  return name
}

const DIGESTS: Record<number, string> = { 1: "SHA-1", 2: "SHA-256", 4: "SHA-384" }
const ALGORITHMS: Record<number, string> = {
  5: "RSA/SHA-1",
  7: "RSA/SHA-1 (NSEC3)",
  8: "RSA/SHA-256",
  10: "RSA/SHA-512",
  13: "ECDSA P-256",
  14: "ECDSA P-384",
  15: "Ed25519",
  16: "Ed448",
}
const algorithm = (v: number) => `${v} (${ALGORITHMS[v] ?? "unknown"})`
const SVC_KEYS = [
  "mandatory",
  "alpn",
  "no-default-alpn",
  "port",
  "ipv4hint",
  "ech",
  "ipv6hint",
  "dohpath",
]

function characterStrings(s: Scope, label: string): string[] {
  const strings: string[] = []
  while (s.left > 0) {
    s.group(label, s.peek() + 1, "", (inner, field) => {
      inner.u8("Length", sizeText)
      field.value = inner.left > 0 ? textOf(inner.raw("Text", inner.left, textOf)) : ""
      strings.push(field.value)
    })
  }
  return strings
}

function typeBitmap(s: Scope): string {
  const types: string[] = []
  const at = s.pos
  while (s.left >= 2) {
    const window = s.peek()
    const size = s.peek(1)
    s.need(size + 2, "Record types")
    for (let i = 0; i < size * 8; i++) {
      if (s.peek(2 + (i >> 3)) & (0x80 >> (i & 7))) types.push(typeName(window * 256 + i))
    }
    s.pos += size + 2
  }
  const length = s.pos - at
  s.pos = at
  s.put("Record types", length, types.join(", ") || "none")
  return types.join(", ")
}

const time = (v: number) => `${new Date(v * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`

// reads one record's data and returns it the way a zone file would show it
function readData(s: Scope, type: number, base: number): string {
  const name = (label: string) => readName(s, label, base)
  switch (type) {
    case 1:
      return s.ip("Address", 4)
    case 28:
      return s.ip("Address", 16)
    case 2:
    case 5:
    case 12:
    case 39:
      return name("Name")
    case 15: {
      const preference = s.u16("Preference")
      return `${preference} ${name("Mail server")}`
    }
    case 6: {
      const primary = name("Primary server")
      const mailbox = name("Contact")
      const serial = s.u32("Serial")
      for (const label of ["Refresh", "Retry", "Expire", "Negative cache time"]) {
        s.u32(label, secondsText)
      }
      return `${primary} ${mailbox} ${serial}`
    }
    case 13:
    case 16:
    case 99:
      return characterStrings(s, "Text")
        .map((text) => `"${text}"`)
        .join(" ")
    case 33: {
      const [priority, weight, port] = [s.u16("Priority"), s.u16("Weight"), s.u16("Port")]
      return `${priority} ${weight} ${port} ${name("Host")}`
    }
    case 35: {
      const [order, preference] = [s.u16("Order"), s.u16("Preference")]
      const texts = ["Flags", "Service", "Pattern"].map((label) => {
        const size = s.u8(`${label} length`, sizeText)
        return size > 0 ? textOf(s.raw(label, size, textOf)) : ""
      })
      return `${order} ${preference} ${texts.map((text) => `"${text}"`).join(" ")} ${name("Replacement")}`
    }
    case 257: {
      const flags = s.u8("Flags")
      const tag = textOf(s.raw("Tag", s.u8("Tag length", sizeText), textOf))
      const value = s.left > 0 ? textOf(s.raw("Value", s.left, textOf)) : ""
      return `${flags} ${tag} "${value}"`
    }
    case 43:
    case 59: {
      const tag = s.u16("Key tag")
      const alg = s.u8("Algorithm", algorithm)
      const digest = s.u8("Digest type", (v) => `${v} (${DIGESTS[v] ?? "unknown"})`)
      return `${tag} ${alg} ${digest} ${hexBytes(s.raw("Digest", s.left, (b) => hexBytes(b)))}`
    }
    case 48:
    case 60: {
      const flags = s.u16(
        "Flags",
        (v) => `${v} (${v & 1 ? "key signing key" : "zone signing key"})`
      )
      s.u8("Protocol")
      const alg = s.u8("Algorithm", algorithm)
      s.raw("Public key", s.left, (b) => preview(b))
      return `${flags & 1 ? "key signing key" : "zone signing key"}, ${ALGORITHMS[alg] ?? `algorithm ${alg}`}`
    }
    case 44: {
      const [alg, kind] = [s.u8("Algorithm"), s.u8("Fingerprint type")]
      return `${alg} ${kind} ${hexBytes(s.raw("Fingerprint", s.left, (b) => hexBytes(b)))}`
    }
    case 46: {
      const covered = s.u16("Covers", typeName)
      s.u8("Algorithm", algorithm)
      s.u8("Labels")
      s.u32("Original TTL", secondsText)
      const expires = s.u32("Expires", time)
      s.u32("Signed", time)
      s.u16("Key tag")
      const signer = name("Signer")
      s.raw("Signature", s.left, (b) => preview(b))
      return `signature over ${typeName(covered)} by ${signer}, valid until ${time(expires)}`
    }
    case 47:
      return `next name ${name("Next name")}, ${typeBitmap(s)}`
    case 50: {
      s.u8("Hash", (v) => (v === 1 ? "1 (SHA-1)" : String(v)))
      s.u8("Flags", (v) => (v & 1 ? "1 (opt-out)" : String(v)))
      s.u16("Iterations")
      const salt = s.u8("Salt length", sizeText)
      if (salt > 0) s.raw("Salt", salt, (b) => hexBytes(b))
      s.raw("Next hash", s.u8("Hash length", sizeText), (b) => hexBytes(b))
      return `NSEC3 for ${typeBitmap(s) || "no types"}`
    }
    case 52: {
      const [usage, selector, match] = [s.u8("Usage"), s.u8("Selector"), s.u8("Matching type")]
      return `${usage} ${selector} ${match} ${hexBytes(s.raw("Certificate data", s.left, (b) => hexBytes(b)))}`
    }
    case 64:
    case 65: {
      const priority = s.u16("Priority", (v) => (v === 0 ? "0 (alias)" : String(v)))
      const parts = [String(priority), name("Target")]
      while (s.left >= 4) {
        const key = s.peek16()
        const label = SVC_KEYS[key] ?? `key${key}`
        s.group(label, s.peek16(2) + 4, "", (param, field) => {
          param.u16("Key")
          param.u16("Length", sizeText)
          const values: string[] = []
          if (key === 1) {
            while (param.left > 0) {
              const size = param.u8("Name length", sizeText)
              values.push(textOf(param.raw("Protocol", size, textOf)))
            }
          } else if (key === 3) values.push(String(param.u16("Port")))
          else if (key === 4) while (param.left >= 4) values.push(param.ip("Address", 4))
          else if (key === 6) while (param.left >= 16) values.push(param.ip("Address", 16))
          else if (param.left > 0) {
            param.raw("Value", param.left, (b) => preview(b))
            values.push(key === 5 ? "present" : "set")
          }
          field.value = values.join(", ")
          parts.push(field.value ? `${label}=${field.value.replaceAll(", ", ",")}` : label)
        })
      }
      return parts.join(" ")
    }
    default: {
      if (s.left === 0) return ""
      return preview(s.raw("Data", s.left, (b) => preview(b)))
    }
  }
}

const EDNS: Record<number, string> = {
  3: "Name server ID",
  5: "DNSSEC algorithms",
  8: "Client subnet",
  9: "Expire",
  10: "Cookie",
  11: "Keepalive",
  12: "Padding",
  15: "Extended error",
}
const EDE: Record<number, string> = {
  0: "other",
  3: "stale answer",
  4: "forged answer",
  6: "DNSSEC bogus",
  7: "signature expired",
  8: "signature not yet valid",
  9: "DNSKEY missing",
  10: "RRSIG missing",
  12: "NSEC missing",
  15: "blocked",
  16: "censored",
  17: "filtered",
  18: "prohibited",
  22: "no reachable authority",
  23: "network error",
}

function edns(s: Scope, field: Field): { extended: number; reason: string } {
  s.u16("Largest UDP answer", sizeText)
  const extended = s.u8("Extended response code")
  s.u8("EDNS version")
  const flags = s.flags("Flags", 2, [[0, "DNSSEC OK"]])
  const size = s.u16("Data length", sizeText)
  const seen: string[] = []
  let reason = ""
  const end = s.pos + size
  while (s.pos < end) {
    const code = s.peek16()
    const name = EDNS[code] ?? `Option ${code}`
    s.need(4, name)
    s.group(name, s.peek16(2) + 4, "", (option, item) => {
      option.u16("Code")
      option.u16("Length", sizeText)
      if (code === 8 && option.left >= 4) {
        const family = option.u16("Family", (v) =>
          v === 1 ? "1 (IPv4)" : v === 2 ? "2 (IPv6)" : `${v}`
        )
        const prefix = option.u8("Source prefix")
        option.u8("Scope prefix")
        const full = new Uint8Array(family === 2 ? 16 : 4)
        full.set(option.rest.subarray(0, full.length))
        item.value = `${addressPart(full).value}/${prefix}`
        if (option.left > 0) option.raw("Address", option.left, () => item.value)
      } else if (code === 15 && option.left >= 2) {
        item.value = EDE[option.u16("Reason", (v) => `${v} (${EDE[v] ?? "unknown"})`)] ?? "unknown"
        if (option.left > 0) item.value += `: ${textOf(option.raw("Text", option.left, textOf))}`
        reason ||= item.value
      } else if (option.left > 0) {
        option.raw(
          "Value",
          option.left,
          (b) => (item.value = code === 12 ? sizeText(b.length) : preview(b))
        )
      }
      seen.push(name.toLowerCase())
    })
  }
  field.value = ["EDNS", ...(flags.has("DNSSEC OK") ? ["DNSSEC wanted"] : []), ...seen].join(", ")
  return { extended, reason }
}

const DNS_FLAGS = [
  [0, "response"],
  [5, "authoritative"],
  [6, "truncated"],
  [7, "recursion wanted"],
  [8, "recursion available"],
  [10, "authentic data"],
  [11, "checking disabled"],
] as const

const SECTIONS = ["Answers", "Authority", "Additional"]

export function dns(s: Scope, layer: Field): Next | void {
  const { packet } = s
  const base = s.pos
  const flow = packet.flow
  const ports = [flow?.source.port, flow?.destination.port]
  const multicast = ports.includes(5353)
  const service = multicast
    ? "mDNS"
    : ports.includes(5355)
      ? "LLMNR"
      : ports.includes(137)
        ? "NetBIOS name"
        : "DNS"
  layer.label = service

  s.u16("ID", (v) => hex(v))
  const set = s.flags("Flags", 2, DNS_FLAGS)
  s.pos -= 2
  const opcode = s.bits("Operation", 1, 4, (v) => `${v} (${OPCODES[v] ?? "unknown"})`)
  let rcode = s.bits("Response code", 12, 4, rcodeText)
  s.skip(2)
  const isAnswer = set.has("response")
  const counts = [s.u16("Questions"), ...SECTIONS.map((label) => s.u16(`${label} count`))]
  const verb = opcode === 0 ? (isAnswer ? "answer" : "query") : (OPCODES[opcode] ?? "message")
  packet.say(service, `${service} ${verb}`)
  layer.value = verb

  const questions: Question[] = []
  for (let i = 0; i < counts[0]; i++) {
    s.group("Question", questionSize(s), "", (question, field) => {
      field.open = true
      const name = readName(question, "Name", base)
      const type = typeName(question.u16("Type", (v) => `${v} (${typeName(v)})`))
      if (multicast) {
        question.bits("Unicast answer wanted", 0, 1, (v) => (v ? "yes" : "no"))
        question.bits("Class", 1, 15, (v) => `${v} (${CLASSES[v] ?? "unknown"})`)
        question.skip(2)
      } else {
        question.u16("Class", (v) => `${v} (${CLASSES[v] ?? "unknown"})`)
      }
      field.value = `${name} ${type}`
      if (questions.length === 0) packet.name(name)
      questions.push({ name, type })
    })
  }
  const [asked] = questions
  const about = asked ? ` for ${asked.name} ${asked.type}` : ""
  packet.detail = about
  layer.value = `${verb}${asked ? `, ${asked.name} ${asked.type}` : ""}`

  const answers: Answer[] = []
  const authority: Answer[] = []
  let reason = ""
  for (let section = 0; section < 3; section++) {
    for (let i = 0; i < counts[section + 1]; i++) {
      const size = recordSize(s)
      s.group(SECTIONS[section].replace(/s$/, ""), size, "", (record, field) => {
        field.open = section === 0
        const name = readName(record, "Name", base)
        const type = record.u16("Type", (v) => `${v} (${typeName(v)})`)
        if (type === 41) {
          field.label = "EDNS"
          const option = edns(record, field)
          rcode += option.extended * 16
          reason = option.reason
          return
        }
        if (multicast) {
          record.bits("Replaces older records", 0, 1, (v) => (v ? "yes" : "no"))
          record.bits("Class", 1, 15, (v) => `${v} (${CLASSES[v] ?? "unknown"})`)
          record.skip(2)
        } else {
          record.u16("Class", (v) => `${v} (${CLASSES[v] ?? "unknown"})`)
        }
        record.u32("Time to live", secondsText)
        const length = record.u16("Data length", sizeText)
        let data = ""
        if (length > 0) {
          record.group("Data", length, "", (inner, item) => {
            item.open = true
            data = readData(inner, type, base)
            item.value = data
          })
        }
        field.value = `${name} ${typeName(type)} ${data}`.trim()
        const list = [answers, authority][section]
        list?.push({ name, type: typeName(type), data })
      })
    }
  }

  if (isAnswer && opcode === 0) {
    const failure = `${RCODES[rcode] ?? `response code ${rcode}`}${reason ? ` (${reason})` : ""}`
    const wanted = answers.find(({ type }) => type === asked?.type) ?? answers[0]
    if (wanted) packet.name(wanted.name, wanted.data)
    packet.detail =
      rcode !== 0
        ? `${about}: ${failure}`
        : wanted
          ? foundText(wanted, answers, asked)
          : `${about}, ${emptyText(authority, set.has("truncated"))}`
    layer.value +=
      rcode !== 0
        ? `, ${(RCODES[rcode] ?? `code ${rcode}`).split(",")[0]}`
        : `, ${plural(answers.length, "answer")}`
  }
  if (set.has("truncated")) {
    packet.report("info", "The message was truncated. The client should ask again over TCP.")
  }
  if (s.left > 0) s.raw("Extra bytes", s.left, (b) => preview(b))
}

interface Question {
  name: string
  type: string
}

interface Answer extends Question {
  data: string
}

// the name that was asked for, even when the record hangs off an alias of it
function foundText(found: Answer, answers: readonly Answer[], asked?: Question): string {
  const { name, type, data } = found
  const isAliased =
    asked?.type === type &&
    asked.name.toLowerCase() !== name.toLowerCase() &&
    answers.some((answer) => answer.type === "CNAME")
  const more = answers.length > 1 ? ` (${plural(answers.length, "record")})` : ""
  return `, ${isAliased ? asked.name : name} ${type} is ${data}${isAliased ? ` by way of ${name}` : ""}${more}`
}

// no answer section can mean three things, and only one of them is "no such record"
function emptyText(authority: readonly Answer[], truncated: boolean): string {
  if (truncated) return "cut off before any record"
  const servers = authority.filter(({ type }) => type === "NS")
  if (servers.length === 0 || authority.some(({ type }) => type === "SOA")) {
    return "with no records of that type"
  }
  return `referring to ${servers[0].data}${servers.length > 1 ? ` and ${servers.length - 1} more` : ""}`
}

// the length of an encoded name, without following its pointer
function nameSize(s: Scope): number {
  for (let at = 0; ;) {
    const length = s.peek(at)
    if (length < 0) return at + 1
    if ((length & 0xc0) === 0xc0) return at + 2
    if (length === 0) return at + 1
    at += length + 1
  }
}

const questionSize = (s: Scope) => nameSize(s) + 4

function recordSize(s: Scope): number {
  const name = nameSize(s)
  return name + 10 + Math.max(0, s.peek16(name + 8))
}

export function dnsTcp(s: Scope, layer: Field): Next | void {
  const size = s.peek16()
  if (size < 12 || (s.peek16(4) & 0x7800) >> 11 > 6) {
    layer.label = "Data"
    s.raw("Data", s.left, (b) => preview(b))
    layer.value = "part of a DNS stream"
    s.packet.detail = ", part of a DNS answer that began earlier"
    return
  }
  s.u16("Message length", sizeText)
  layer.label = "DNS over TCP"
  layer.value = sizeText(size)
  if (size > s.left) s.packet.goesOn("DNS message", s.left, size)
  return { to: "dns", end: s.pos + size, rest: "data" }
}
