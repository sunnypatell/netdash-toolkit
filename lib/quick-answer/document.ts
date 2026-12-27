import { parseHeaders } from "@/lib/email-headers"
import { findMacs } from "@/lib/mac-format"
import { nonPublicReason, parseTarget } from "@/lib/net/target"
import { isValidIPv4 } from "@/lib/network-utils"
import { decodePacket } from "@/lib/packet/decode"
import { parseDump } from "@/lib/packet/dump"
import { decodeText } from "@/lib/x509/decode"
import { displayName } from "@/lib/x509/certificate"
import { validityText } from "@/lib/x509/dates"
import { LIST_MAX, lookupMany, readAddressList } from "./address"
import { isKnownName } from "./host"
import {
  clip,
  count,
  link,
  many,
  open,
  paste,
  type QuickAnswer,
  type QuickFact,
  type Recogniser,
} from "./shared"

// past this only the shape is read, not every line
const TABLE_MAX = 2_000_000
const DUMP_MAX = 200_000

const linesOf = (text: string) => text.split(/\r\n|\r|\n/)

const sizeFacts = (text: string): QuickFact[] => {
  const lines = linesOf(text).length
  return [{ label: "Size", value: `${many(lines, "line")}, ${many(text.length, "character")}` }]
}

const ARMOR = /-----BEGIN ([A-Z0-9 ]+?)-----/g

const ARMOR_NAME: Record<string, string> = {
  CERTIFICATE: "Certificate",
  "TRUSTED CERTIFICATE": "Certificate",
  "X509 CERTIFICATE": "Certificate",
  "CERTIFICATE REQUEST": "Certificate signing request",
  "NEW CERTIFICATE REQUEST": "Certificate signing request",
  "PUBLIC KEY": "Public key",
  "RSA PUBLIC KEY": "Public key",
  PKCS7: "Certificate bundle",
}

function pem(text: string): QuickAnswer | null {
  const kinds = [...text.matchAll(ARMOR)].map((match) => match[1])
  if (kinds.length === 0) return null
  const secret = kinds.some((kind) => kind.endsWith("PRIVATE KEY"))
  const facts: QuickFact[] = []
  try {
    const first = decodeText(text).find((item) => item.kind === "certificate")
    if (first?.kind === "certificate") {
      facts.push(
        { label: "Issued to", value: displayName(first) },
        { label: "Validity", value: validityText(first, Date.now()) }
      )
    }
  } catch {
    // the decoder says what is wrong with it
  }
  if (secret) facts.push({ label: "Private key", value: "Stays in this tab, never put in a link" })
  const named = kinds.length === 1 ? ARMOR_NAME[kinds[0]] : undefined
  return {
    kind: "pem",
    title:
      named ?? (kinds.length === 1 && secret ? "Private key" : many(kinds.length, "PEM block")),
    facts,
    actions: [paste("certificate-decoder", text, { label: "Decode it" })],
  }
}

const TOKEN = /^(?:authorization\s*:\s*)?(?:bearer\s+)?(eyJ[\w-]+\.[\w-]+\.[\w-]*)$/i

// null when the bytes are not text
function base64Text(encoded: string): string | null {
  const standard = encoded.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "")
  try {
    const bytes = Uint8Array.from(atob(standard), (char) => char.charCodeAt(0))
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function claims(segment: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(base64Text(segment) ?? "null")
    return value && typeof value === "object" ? { ...value } : {}
  } catch {
    return {}
  }
}

function jwt(text: string): QuickAnswer | null {
  const token = TOKEN.exec(text)?.[1]
  if (!token) return null
  const [header, payload] = token.split(".").map(claims)
  const facts: QuickFact[] = []
  if (typeof header.alg === "string") facts.push({ label: "Algorithm", value: clip(header.alg) })
  if (typeof payload.iss === "string") facts.push({ label: "Issuer", value: clip(payload.iss) })
  const expiry = typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null
  if (expiry && !Number.isNaN(expiry.getTime())) {
    facts.push({
      label: expiry.getTime() < Date.now() ? "Expired" : "Expires",
      value: expiry.toISOString().replace(".000Z", "Z"),
    })
  }
  return {
    kind: "jwt",
    title: "JSON Web Token",
    facts,
    actions: [paste("jwt-decoder", token, { label: "Read the token and check its signature" })],
  }
}

const MAIL_ONLY =
  /^(?:received|return-path|message-id|authentication-results|dkim-signature|arc-seal)\s*:/im
const MAIL_MAX = 200_000

function mailHeaders(text: string): QuickAnswer | null {
  if (!MAIL_ONLY.test(text)) return null
  const { fields } = parseHeaders(text.slice(0, MAIL_MAX))
  const all = (name: string) => fields.filter((field) => field.name.toLowerCase() === name)
  if (new Set(fields.map((field) => field.name.toLowerCase())).size < 2) return null
  const from = all("from")[0]?.text
  const subject = all("subject")[0]?.text
  const hops = all("received").length
  return {
    kind: "mail-headers",
    title: "Email headers",
    facts: [
      ...(from ? [{ label: "From", value: clip(from) }] : []),
      ...(subject ? [{ label: "Subject", value: clip(subject) }] : []),
      ...(hops ? [{ label: "Servers passed", value: count(hops) }] : []),
    ],
    actions: [
      paste("email-header-analyzer", text, { label: "See who really sent it" }),
      paste("ioc-extractor", text, { label: "Pull out addresses and links" }),
    ],
  }
}

// "curl 7.68.0 cve" asks about a version. the first was 4, so "curl 127.1" and "curl 1.1" are addresses
const CURL_VERSION =
  /^\s*(?:\$\s*)?curl\s+(?:version\s+)?v?[4-9](?:\.\d+){1,2}\w*(?=$|[-+~\s])(?![\s\S]*(?:\s--?[a-z#:]|:\/\/))/i

function httpHeaders(text: string): QuickAnswer | null {
  const response = /^HTTP\/[\d.]+\s+(\d{3})[^\r\n]*/m.exec(text)
  const curl = /^\s*(?:\$\s*)?curl\s+\S/.test(text) && !CURL_VERSION.test(text)
  if (!response && !curl) return null
  return {
    kind: "http-headers",
    title: response ? "HTTP response headers" : "curl command",
    facts: response
      ? [{ label: "Status", value: response[0].replace(/^HTTP\/[\d.]+\s+/, "") }]
      : [],
    actions: [
      paste("http-headers", text, {
        label: response ? "Explain every header" : "Ask the same address",
      }),
      ...(response
        ? [paste("security-headers", text, { label: "Grade the security headers" })]
        : []),
    ],
  }
}

const RECORDS: [RegExp, string, string][] = [
  [/^v=spf1\b/i, "spf", "SPF record"],
  [/^v=DMARC1\b/i, "dmarc", "DMARC record"],
  [/^v=DKIM1\b/i, "dkim", "DKIM record"],
  [/^v=STSv1\b/i, "mta-sts", "MTA-STS record"],
  [/^v=TLSRPTv1\b/i, "tls-rpt", "TLS reporting record"],
  [/^v=BIMI1\b/i, "bimi", "BIMI record"],
]

const POLICY: Record<string, string> = {
  none: "Watch only, nothing is blocked",
  quarantine: "Failing mail goes to spam",
  reject: "Failing mail is refused",
}

export function dnsRecord(text: string): QuickAnswer | null {
  const value = text.replace(/"\s+"/g, "").replace(/^"|"$/g, "").trim()
  const kind = RECORDS.find(([shape]) => shape.test(value))
  if (!kind) return null
  const [, type, title] = kind
  const facts: QuickFact[] = []
  const policy = type === "dmarc" ? /;\s*p\s*=\s*(\w+)/i.exec(value)?.[1].toLowerCase() : undefined
  if (policy && POLICY[policy]) facts.push({ label: "Policy", value: POLICY[policy] })
  if (type === "spf") {
    // rfc 7208 5.1: no mechanism after "all" is ever tested, nor a redirect on either side of it
    const [tested, ...after] = value.split(/\s[+?~-]?all(?=\s|$)/i)
    const terms = (
      tested.match(/\s[+?~-]?(?:include|a|mx|ptr|exists|redirect)(?=[:=/\s]|$)/gi) ?? []
    ).filter((term) => !(after.length > 0 && /redirect/i.test(term)))
    // only these two lead to a record with lookups of its own
    const more = terms.some((term) => /include|redirect/i.test(term))
    facts.push({
      label: "DNS lookups",
      value: `${more ? `At least ${terms.length},` : terms.length} of 10 allowed`,
    })
    const late = after.join(" ").match(/(?<=\s)[^\s=]+(?=\s|$)/g)
    if (late)
      facts.push({ label: "Never read", value: `${clip(late.join(" "))}, after the all term` })
  }
  // this one only announces a policy file, so there is nothing in it to edit
  const action =
    type === "mta-sts"
      ? {
          slug: "dns-record-builder",
          label: "Build the policy file behind it",
          href: link("dns-record-builder", { type }),
        }
      : open("dns-record-builder", value, { label: "Check and edit it", params: { type } })
  return { kind: "dns-record", title, facts, actions: [action] }
}

const HEX_ROW = /^\s*(?:(?:0x)?[0-9a-f]{3,8}[:\s]\s*)?(?:[0-9a-f]{2}[\s-]){7,}/i

const TCPDUMP_ROW = /^\s*0x[0-9a-f]{4}:\s+[0-9a-f]{2}/i
const SOLID_HEX = /^(?:0x)?(?:[0-9a-f]{2}){28,}$/i
// a bare ip header, without the ethernet one in front
const IP_START = /^(?:0x)?(?:4[5-9a-f]|60)[0-9a-f]{38,}$/i

function packet(text: string): QuickAnswer | null {
  if (text.length > TABLE_MAX) return null
  const lines = linesOf(text).filter((line) => line.trim())
  const rows = lines.filter((line) => HEX_ROW.test(`${line} `) || TCPDUMP_ROW.test(line)).length
  // tcpdump puts a line of its own above each packet
  const dump = rows > 0 && rows * 2 >= lines.length
  if (!dump && !SOLID_HEX.test(text) && !IP_START.test(text)) return null
  const parsed = text.length <= DUMP_MAX ? parseDump(text) : null
  const packets = parsed?.ok ? parsed.packets : []
  return {
    kind: "packet",
    title: packets.length > 1 ? `Hex dump of ${many(packets.length, "packet")}` : "Hex dump",
    facts: [
      ...(packets.length > 0
        ? [
            {
              label: packets.length > 1 ? "First packet" : "Packet",
              value: decodePacket(packets[0]).verdict,
            },
          ]
        : []),
      ...sizeFacts(text),
    ],
    actions: [paste("packet-decoder", text, { label: "Decode the packet" })],
  }
}

function json(text: string): QuickAnswer | null {
  if (!/^[[{][\s\S]*[\]}]$/.test(text) || text.length > TABLE_MAX) return null
  let facts: QuickFact[]
  try {
    const value: unknown = JSON.parse(text)
    facts = [
      {
        label: "Holds",
        value: Array.isArray(value)
          ? many(value.length, "item")
          : many(Object.keys(value as object).length, "key"),
      },
    ]
  } catch (error) {
    if (!/["':]/.test(text)) return null
    facts = [
      { label: "Problem", value: error instanceof Error ? clip(error.message, 120) : "Not valid" },
    ]
  }
  return {
    kind: "json",
    title: facts[0].label === "Problem" ? "JSON that does not parse" : "JSON",
    facts,
    actions: [
      paste("json-formatter", text, { label: "Format and check it" }),
      paste("ioc-extractor", text, { label: "Pull out addresses and links" }),
    ],
  }
}

function macTable(text: string): QuickAnswer | null {
  if (text.length > TABLE_MAX) return null
  const macs = new Set(findMacs(text).map((match) => match.hex))
  if (macs.size === 0 || (macs.size === 1 && linesOf(text).length === 1)) return null
  const ips = text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)?.filter(isValidIPv4) ?? []
  const vendors = paste("oui-lookup", text, { label: "Find the vendor of each" })
  const conflicts = paste("conflict-checker", text)
  return {
    kind: "mac-table",
    title:
      ips.length > 0
        ? "Address table"
        : `List of ${many(macs.size, "MAC address", "MAC addresses")}`,
    facts: [
      { label: "MAC addresses", value: count(macs.size) },
      ...(ips.length > 0 ? [{ label: "IP addresses", value: count(new Set(ips).size) }] : []),
    ],
    actions:
      ips.length > 1
        ? [vendors, conflicts, paste("mac-formatter", text)]
        : [vendors, paste("mac-formatter", text)],
  }
}

const WORDS = /[\s,;]+/

// a pasted column of names and addresses, all of which can be looked up
function targetList(text: string): QuickAnswer | null {
  if (text.length > LIST_MAX) return null
  const words = text.split(WORDS).filter(Boolean)
  if (words.length < 2) return null
  const targets = words.map(parseTarget)
  if (!targets.every((t) => t && (t.kind !== "domain" || isKnownName(t.host)))) return null
  const names = targets.flatMap((t) => (t?.kind === "domain" ? [t.host] : []))
  return {
    kind: "address-list",
    title: `List of ${many(words.length, "target")}`,
    facts: names.length > 0 ? [{ label: "Domains", value: count(new Set(names).size) }] : [],
    actions: [
      lookupMany([...new Set(words)]),
      ...(names.length > 1
        ? [
            open("whois-lookup", "", {
              label: "Check when the domains expire",
              params: { tab: "bulk", list: [...new Set(names)].slice(0, 20).join(" ") },
            }),
          ]
        : []),
    ],
  }
}

function base64(text: string): QuickAnswer | null {
  const encoded = text.replace(/\s+/g, "")
  if (!/^(?:[A-Za-z0-9+/]+|[\w-]+)={0,2}$/.test(encoded) || encoded.length < 8) return null
  // plain words are valid base64 too, so it has to look encoded and decode to text
  if (!/[A-Z]/.test(encoded) || !/[a-z0-9]/.test(encoded)) return null
  if (!/=$/.test(encoded) && !/\d/.test(encoded) && encoded.length < 16) return null
  const output = base64Text(encoded)
  if (!output || /[\u0000-\u0008\u000e-\u001f]/.test(output)) return null
  return {
    kind: "base64",
    title: "Base64 text",
    facts: [{ label: "Decodes to", value: clip(output.replace(/\s+/g, " "), 160) }],
    actions: [
      paste("base64-encoder", encoded, {
        label: "Decode it",
        params: /[-_]/.test(encoded) ? { mode: "decode", alphabet: "urlsafe" } : { mode: "decode" },
      }),
    ],
  }
}

function userAgent(text: string): QuickAnswer | null {
  if (!/^(?:Mozilla|Opera|curl|Wget|python-requests)\/[\d.]+/.test(text)) return null
  return {
    kind: "user-agent",
    title: "Browser user agent",
    facts: [],
    actions: [open("user-agent-parser", text)],
  }
}

// a log line, a chat message, a report: the addresses in it are what can be looked up
function freeText(text: string): QuickAnswer | null {
  const found = [...new Set(text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g) ?? [])].filter(isValidIPv4)
  const outside = found.filter((ip) => nonPublicReason(ip) === null)
  const long = text.length > 200 || /[\r\n]/.test(text)
  if (!long && (found.length === 0 || !/\s/.test(text))) return null
  const prefixes = text.match(/\b\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}\b/g)?.length ?? 0
  const cves = new Set(text.match(/\bCVE-\d{4}-\d{4,7}\b/gi)?.map((id) => id.toUpperCase()) ?? [])
  return {
    kind: "text",
    title:
      found.length > 0
        ? `Text with ${many(found.length, "IPv4 address", "IPv4 addresses")}`
        : "Text",
    facts: [
      ...(found.length > 0
        ? [
            {
              label: "Addresses",
              value: `${found.slice(0, 4).join(", ")}${found.length > 4 ? ` and ${count(found.length - 4)} more` : ""}`,
            },
          ]
        : []),
      ...(cves.size > 0 ? [{ label: "CVEs", value: count(cves.size) }] : []),
      ...sizeFacts(text),
    ],
    actions: [
      ...(outside.length > 0 ? [lookupMany(outside)] : []),
      paste("ioc-extractor", text, { label: "Pull out every address, link and hash" }),
      ...(prefixes > 1
        ? [paste("cidr-workbench", text, { params: { op: "merge" } })]
        : long
          ? [paste("hash-generator", text, { label: "Hash the text" })]
          : []),
    ],
  }
}

// most specific first: a certificate is also base64, and a mail header is also text
export const DOCUMENTS: readonly Recogniser[] = [
  pem,
  jwt,
  mailHeaders,
  httpHeaders,
  dnsRecord,
  userAgent,
  macTable,
  packet,
  json,
  readAddressList,
  targetList,
  base64,
  freeText,
]
