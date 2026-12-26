import { TAG, context, fromBase64, fromHex, parseDer, readOid, toBase64, type DerNode } from "./der"
import {
  readCertificate,
  readSigningRequest,
  type Certificate,
  type SigningRequest,
} from "./certificate"
import {
  encryptedKey,
  readEcPrivateKey,
  readPkcs8,
  readPublicKey,
  readRsaPrivateKey,
  readRsaPublicKey,
  type PrivateKey,
  type PublicKey,
} from "./keys"

export interface PublicKeyFile {
  kind: "public-key"
  key: PublicKey
}

export interface Unreadable {
  kind: "unreadable"
  what: string
  reason: string
}

export type Decoded = Certificate | SigningRequest | PublicKeyFile | PrivateKey | Unreadable

const PKCS7 = "1.2.840.113549.1.7.2"
const PKCS7_DATA = "1.2.840.113549.1.7.1"

const unreadable = (what: string, reason: string): Unreadable => ({
  kind: "unreadable",
  what,
  reason,
})

// the structure decides what a file is; labels and extensions are often wrong
function identify(node: DerNode): { label: string; read: () => Decoded[] } {
  const [first, second, third] = node.children
  if (node.tag !== TAG.sequence || !first) throw new Error("This is not a certificate or a key")

  if (first.tag === TAG.oid && readOid(first) === PKCS7) {
    return {
      label: "PKCS7",
      read: () => {
        const bag = second.children[0].children.find((child) => child.tag === context(0))
        return (bag?.children ?? []).map(readCertificate)
      },
    }
  }
  if (first.tag === TAG.sequence && third?.tag === TAG.bitString) {
    const [lead, , , fourth] = first.children
    const { length } = first.children
    if (
      lead?.tag === TAG.integer &&
      (length === 3 || (length === 4 && fourth.tag === context(0)))
    ) {
      return { label: "CERTIFICATE REQUEST", read: () => [readSigningRequest(node)] }
    }
    // a revocation list has a date where a certificate has its validity pair
    const dated = first.children
      .slice(0, 4)
      .some((c) => c.tag === TAG.utcTime || c.tag === TAG.generalizedTime)
    if (dated) {
      return {
        label: "X509 CRL",
        read: () => [
          unreadable("Revocation list", "This lists revoked serial numbers, not a certificate."),
        ],
      }
    }
    return { label: "CERTIFICATE", read: () => [readCertificate(node)] }
  }
  if (first.tag === TAG.sequence && second?.tag === TAG.bitString) {
    return { label: "PUBLIC KEY", read: () => [{ kind: "public-key", key: readPublicKey(node) }] }
  }
  if (first.tag === TAG.sequence && second?.tag === TAG.octetString) {
    return { label: "ENCRYPTED PRIVATE KEY", read: () => [encryptedKey("PKCS#8")] }
  }
  if (first.tag === TAG.integer) {
    if (second?.tag === TAG.octetString) {
      return { label: "EC PRIVATE KEY", read: () => [readEcPrivateKey(node)] }
    }
    if (second?.tag === TAG.sequence && third?.tag === TAG.octetString) {
      return { label: "PRIVATE KEY", read: () => [readPkcs8(node)] }
    }
    if (
      second?.tag === TAG.sequence &&
      second.children[0]?.tag === TAG.oid &&
      readOid(second.children[0]) === PKCS7_DATA
    ) {
      return {
        label: "PKCS12",
        read: () => [
          unreadable(
            "PKCS#12 bundle",
            "A .pfx or .p12 file is locked with a password. Unpack it first: openssl pkcs12 -in file.pfx -nokeys -out certs.pem"
          ),
        ],
      }
    }
    if (second?.tag === TAG.integer && node.children.length >= 9) {
      return { label: "RSA PRIVATE KEY", read: () => [readRsaPrivateKey(node)] }
    }
    if (second?.tag === TAG.integer && node.children.length === 2) {
      return {
        label: "RSA PUBLIC KEY",
        read: () => [{ kind: "public-key", key: readRsaPublicKey(node) }],
      }
    }
  }
  throw new Error("This is valid DER, but not a certificate, request or key")
}

function readBytes(bytes: Uint8Array, what: string, trailing = false): Decoded[] {
  try {
    const items = identify(parseDer(bytes, { trailing })).read()
    return items.length > 0 ? items : [unreadable(what, "It holds no certificates.")]
  } catch (error) {
    const reason =
      error instanceof TypeError ? "A required field is missing" : (error as Error).message
    return [unreadable(what, `${reason}.`)]
  }
}

const BLOCK = /-----BEGIN ([A-Z0-9 .]+)-----([\s\S]*?)(?:-----END \1-----|(?=-----BEGIN )|$)/g
const SKIPPED = /^(?:EC|DSA|DH|X9\.42 DH) PARAMETERS$/

const ACRONYM = /^(?:RSA|EC|DSA|X9|X\d+|CRL|PKCS\d+|CMS|PGP|DH)$/

// "RSA private key", "Certificate request"
const blockName = (label: string) =>
  label
    .split(" ")
    .map((word, index) =>
      ACRONYM.test(word)
        ? word
        : index === 0
          ? word.charAt(0) + word.slice(1).toLowerCase()
          : word.toLowerCase()
    )
    .join(" ")

function readBlock(label: string, body: string, closed: boolean): Decoded[] {
  const what = blockName(label)
  if (/OPENSSH/.test(label)) {
    return [
      unreadable(
        "OpenSSH key",
        "This format is only used by SSH. To compare it, convert a copy first: ssh-keygen -p -m PKCS8 -f copy-of-key"
      ),
    ]
  }
  if (!closed) return [unreadable(what, "The END line is missing, so part of it was not copied.")]
  if (/Proc-Type:.*ENCRYPTED/i.test(body)) {
    return [encryptedKey(label.startsWith("EC") ? "SEC1" : "PKCS#1")]
  }
  // mail quotes and headers such as "Comment:" sit between the lines
  const data = fromBase64(body.replace(/^(?:[ \t]*>)+/gm, "").replace(/^[\w-]+:.*$/gm, ""))
  if (!data) return [unreadable(what, "The text between the lines is not base64.")]
  return readBytes(data, what, label === "TRUSTED CERTIFICATE")
}

// bare base64 in json, xml or yaml. "M" is how every der sequence starts
const LOOSE = /M[A-Za-z0-9+/_-]{39,}(?:[ \t]*[\r\n]\s*[A-Za-z0-9+/_-]+)*={0,2}/g
// a kubernetes secret is base64 of the pem text
const WRAPPED = /LS0tLS1CRUdJTi[A-Za-z0-9+/=]+/g

// certificates listed one a line run together here, and a word after the last one sticks to it
function readRun(base64: string): Decoded[] {
  const clean = base64.replace(/[\s=]/g, "")
  const bytes = fromBase64(clean.length % 4 === 1 ? clean.slice(0, -1) : clean)
  if (!bytes) return []
  const found: Decoded[] = []
  for (let rest = bytes; rest[0] === 0x30;) {
    let size: number
    try {
      size = parseDer(rest, { trailing: true }).raw.length
    } catch {
      break
    }
    found.push(...readBytes(rest.subarray(0, size), "Base64 data"))
    rest = rest.subarray(size)
  }
  return found.length > 0 ? found : readBytes(bytes, "Base64 data")
}

function readLoose(text: string): Decoded[] {
  const hex = text.trim().replace(/^0x|[\s:]/gi, "")
  if (/^30(?:[0-9a-f]{2}){16,}$/i.test(hex)) return readBytes(fromHex(hex), "Hex data")
  return [...text.matchAll(LOOSE)].flatMap((match) => readRun(match[0]))
}

export function decodeText(input: string): Decoded[] {
  // a pem copied out of json or an env file keeps its line breaks as "\n"
  const text = input.replace(/\\r|\\n/g, "\n").replace(WRAPPED, (match) => {
    const bytes = fromBase64(match)
    return bytes ? `\n${new TextDecoder().decode(bytes)}\n` : match
  })
  const found: Decoded[] = []
  const rest = text.replace(BLOCK, (match, label: string, body: string) => {
    if (!SKIPPED.test(label)) found.push(...readBlock(label, body, match.endsWith("-----")))
    return "\n"
  })
  const loose = readLoose(rest)
  // beside real blocks, stray base64 is more likely a log line than a damaged certificate
  found.push(...(found.length > 0 ? loose.filter((item) => item.kind !== "unreadable") : loose))
  if (found.length === 0 && text.trim()) {
    found.push(
      unreadable(
        "",
        /^ssh-|^ecdsa-sha2/.test(text.trim())
          ? "This is an SSH public key. To compare it, convert it first: ssh-keygen -e -m PKCS8 -f key.pub"
          : "There is no certificate, request or key in this text. Paste everything from the BEGIN line to the END line."
      )
    )
  }
  return found
}

export function toPem(label: string, der: Uint8Array): string {
  const lines = toBase64(der).match(/.{1,64}/g) ?? []
  return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ""].join("\n")
}

export const certificatePem = (certificate: Pick<Certificate, "raw">) =>
  toPem("CERTIFICATE", certificate.raw)

// a dropped file becomes text either way, so the box always shows what is being read
export function fileToText(bytes: Uint8Array): string {
  if (bytes[0] !== 0x30) {
    // powershell writes redirected output as utf-16
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe
    return new TextDecoder(wide ? "utf-16le" : "utf-8").decode(bytes)
  }
  try {
    const { label } = identify(parseDer(bytes))
    return toPem(label, bytes)
  } catch {
    return toPem("CERTIFICATE", bytes)
  }
}
