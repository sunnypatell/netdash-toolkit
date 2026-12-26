import { isCa } from "@/lib/x509/certificate"
import { decodeText } from "@/lib/x509/decode"
import { toHex } from "@/lib/x509/der"
import { stripZonePrefix, type Draft, type Problem } from "./record"

export interface TlsaState {
  port: string
  usage: 0 | 1 | 2 | 3
  selector: 0 | 1
  matching: 0 | 1 | 2
  // hex, worked out from the certificate or pasted
  data: string
}

export const TLSA_START: TlsaState = { port: "25", usage: 3, selector: 1, matching: 1, data: "" }

export const USAGES = [
  { id: 3, label: "This certificate (3, DANE-EE)" },
  { id: 2, label: "This authority (2, DANE-TA)" },
  { id: 1, label: "This certificate, if publicly trusted (1, PKIX-EE)" },
  { id: 0, label: "This authority, if publicly trusted (0, PKIX-TA)" },
] as const

export const SELECTORS = [
  { id: 1, label: "Public key (1), survives renewal with the same key" },
  { id: 0, label: "Whole certificate (0), changes at every renewal" },
] as const

export const MATCHINGS = [
  { id: 1, label: "SHA-256 (1)" },
  { id: 2, label: "SHA-512 (2)" },
  { id: 0, label: "The full data (0)" },
] as const

export function readTlsaState(
  values: readonly string[],
  port: string = TLSA_START.port
): TlsaState | null {
  for (const value of values) {
    const words = stripZonePrefix(value, "TLSA").replace(/[()]/g, " ").trim().split(/\s+/)
    const [usage, selector, matching] = words.map(Number)
    const data = words.slice(3).join("").toLowerCase()
    if (
      usage >= 0 &&
      usage <= 3 &&
      selector >= 0 &&
      selector <= 1 &&
      matching >= 0 &&
      matching <= 2
    ) {
      return { port, usage, selector, matching, data } as TlsaState
    }
  }
  return null
}

export interface CertificateParts {
  certificate: Uint8Array
  publicKey: Uint8Array
  authority: boolean
}

export function readCertificates(text: string): { chain: CertificateParts[] } | { error: string } {
  const items = decodeText(text)
  const chain = items.flatMap((item) =>
    item.kind === "certificate"
      ? [{ certificate: item.raw, publicKey: item.key.spki, authority: isCa(item) }]
      : []
  )
  if (chain.length > 0) return { chain }
  const reason = items.find((item) => item.kind === "unreadable")?.reason
  return {
    error:
      reason ?? "That is not a certificate. Paste the block that starts with BEGIN CERTIFICATE.",
  }
}

// usage 0 and 2 name the authority, 1 and 3 the server; null when the paste does not hold it
export function pickCertificate(
  chain: readonly CertificateParts[],
  usage: TlsaState["usage"]
): CertificateParts | null {
  if (usage === 0 || usage === 2) return chain.find((entry) => entry.authority) ?? null
  return chain.find((entry) => !entry.authority) ?? chain[0]
}

export async function tlsaData(
  chain: readonly CertificateParts[],
  { usage, selector, matching }: Pick<TlsaState, "usage" | "selector" | "matching">
): Promise<string> {
  const source = pickCertificate(chain, usage)
  if (!source) return ""
  const bytes = selector === 1 ? source.publicKey : source.certificate
  if (matching === 0) return toHex(bytes)
  const digest = await crypto.subtle.digest(
    matching === 1 ? "SHA-256" : "SHA-512",
    new Uint8Array(bytes)
  )
  return toHex(new Uint8Array(digest))
}

const USAGE_MEANING = [
  "The certificate has to come from this authority and be publicly trusted.",
  "The server has to show this certificate, and it has to be publicly trusted.",
  "The certificate has to be signed by this authority, trusted or not.",
  "The server has to show this certificate. Nothing else about it matters, not even its date.",
]

export const tlsaName = (port: string, host: string) => `_${port}._tcp.${host}`

export function buildTlsa(state: TlsaState, host: string): Draft {
  const { port, usage, selector, matching, data } = state
  const problems: Problem[] = []
  const number = Number(port)
  if (!/^\d+$/.test(port) || number < 1 || number > 65535) {
    problems.push({
      level: "error",
      text: "The port is a number from 1 to 65535, such as 25",
      field: "port",
    })
  }
  const length = matching === 1 ? 64 : matching === 2 ? 128 : null
  const valid = /^(?:[0-9a-f]{2})+$/i.test(data) && (length === null || data.length === length)
  if (data && !valid) {
    problems.push({
      level: "error",
      text: length
        ? `The hash has to be ${length} hex characters, this one has ${data.length}`
        : "The data has to be hex",
      field: "data",
    })
  }
  if (number === 25 && (usage === 0 || usage === 1)) {
    problems.push({
      level: "warning",
      text: "Mail servers only act on usage 2 and 3 (RFC 7672), so this one has no effect on port 25",
    })
  }
  if (data) {
    problems.push({
      level: "note",
      text: `This only counts when the zone of ${host} is signed with DNSSEC`,
    })
    problems.push({
      level: "note",
      text:
        selector === 1
          ? "Renew with the same key, or publish the new record before you switch keys"
          : "Publish the record for the next certificate before you install it, or mail stops",
    })
  }
  const value = `${usage} ${selector} ${matching} ${data.toLowerCase()}`
  const thing = selector === 1 ? "public key" : "certificate"
  const what =
    usage === 0 || usage === 2 ? `a certificate signed by this authority` : `this ${thing}`
  return {
    records: data && valid ? [{ name: tlsaName(port, host), type: "TLSA", value }] : [],
    summary: data
      ? `Clients that check DANE accept only ${what} on ${host} port ${port}.`
      : `Paste the certificate of ${host}, and the record appears here.`,
    parts: data
      ? [
          { text: String(usage), meaning: USAGE_MEANING[usage] },
          {
            text: String(selector),
            meaning:
              selector === 1 ? "Compares the public key only." : "Compares the whole certificate.",
          },
          {
            text: String(matching),
            meaning: [
              "Holds the data itself.",
              "Holds its SHA-256 hash.",
              "Holds its SHA-512 hash.",
            ][matching],
          },
          { text: `${data.slice(0, 16)}...`, meaning: "What the server has to match." },
        ]
      : [],
    problems,
  }
}
