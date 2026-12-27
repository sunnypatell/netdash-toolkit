import { bigIntToAddress } from "@/lib/net/cidr"
import {
  DerError,
  TAG,
  context,
  expect,
  integerBytes,
  parseDer,
  readAscii,
  readBitString,
  readOid,
  readSmallInteger,
  readText,
  readTime,
  toHex,
  type DerNode,
} from "./der"
import { readPublicKey, type PublicKey } from "./keys"
import {
  EXTENSIONS,
  HASH_OIDS,
  KEY_PURPOSES,
  KEY_USAGES,
  NAME_ATTRIBUTES,
  POLICIES,
  signatureAlgorithm,
  type SignatureAlgorithm,
} from "./oids"

export interface DistinguishedName {
  attributes: { label: string; value: string }[]
  // in the order the certificate stores them, as openssl prints it
  text: string
  // for comparing an issuer with a subject
  id: string
}

export interface GeneralName {
  kind: "dns" | "ip" | "email" | "uri" | "directory" | "other"
  value: string
}

export interface Extensions {
  names: GeneralName[]
  ca?: { isCa: boolean; pathLength?: number }
  keyUsage?: string[]
  purposes?: string[]
  subjectKeyId?: string
  authorityKeyId?: string
  policies?: { oid: string; name?: string }[]
  ocsp: string[]
  issuerUrls: string[]
  crl: string[]
  // when each log promised to publish it, epoch ms
  timestamps?: { log: string; at: number }[]
  mustStaple: boolean
  // logged before issuance; no client accepts one
  poison: boolean
  permitted: GeneralName[]
  excluded: GeneralName[]
  // everything found, so nothing is dropped silently
  list: { oid: string; name: string; critical: boolean; readable: boolean }[]
}

interface Signed {
  raw: Uint8Array
  // the part the signature covers
  tbs: Uint8Array
  signature: Uint8Array
  signatureAlgorithm: SignatureAlgorithm
  subject: DistinguishedName
  key: PublicKey
  extensions: Extensions
}

export interface Certificate extends Signed {
  kind: "certificate"
  version: number
  serial: string
  issuer: DistinguishedName
  validFrom: number
  validTo: number
  // same subject and issuer, as a root or a self-signed certificate has
  selfIssued: boolean
}

export interface SigningRequest extends Signed {
  kind: "request"
  // some old ca forms ask for one, and it travels in the clear
  challengePassword: boolean
}

function readName(node: DerNode): DistinguishedName {
  const attributes = node.children.flatMap((set) =>
    set.children.map((pair) => {
      const oid = readOid(pair.children[0])
      return { label: NAME_ATTRIBUTES[oid] ?? oid, value: readText(pair.children[1]) }
    })
  )
  return {
    attributes,
    text: attributes
      .map(({ label, value }) => `${label}=${value.replace(/([,+"\\<>;])/g, "\\$1")}`)
      .join(", "),
    id: toHex(node.raw),
  }
}

export const attribute = (name: DistinguishedName, label: string) =>
  name.attributes.find((entry) => entry.label === label)?.value

// what people call this party: the organization of a ca, the common name of everything else
export function partyName(name: DistinguishedName): string {
  const organization = attribute(name, "O")
  const common = attribute(name, "CN")
  if (organization && common && !common.includes(organization)) return `${organization} (${common})`
  return common ?? organization ?? (name.text || "an empty name")
}

export function readAlgorithm(node: DerNode): SignatureAlgorithm {
  const algorithm = signatureAlgorithm(readOid(node.children[0]))
  if (algorithm.scheme !== "rsa-pss") return algorithm
  const parameters = node.children[1]?.children ?? []
  const field = (n: number) => parameters.find((child) => child.tag === context(n))?.children[0]
  const hash = field(0)
  const mask = field(1)?.children[1]
  const salt = field(2)
  const name = hash ? HASH_OIDS[readOid(hash.children[0])] : "SHA-1"
  const maskName = mask ? HASH_OIDS[readOid(mask.children[0])] : "SHA-1"
  return {
    ...algorithm,
    name: `${name ?? "Unknown hash"} with RSA-PSS`,
    // rfc 4055 lets the mask use another hash; webcrypto cannot check that
    scheme: name && name === maskName ? "rsa-pss" : "other",
    hash: name,
    saltLength: salt ? readSmallInteger(salt) : 20,
    broken: name === "SHA-1",
  }
}

function readIp(body: Uint8Array): string {
  const address = (bytes: Uint8Array) =>
    bytes.length === 4
      ? bytes.join(".")
      : bytes.length === 16
        ? bigIntToAddress(BigInt(`0x${toHex(bytes)}`), 6)
        : toHex(bytes)
  // name constraints store an address and its mask back to back
  if (body.length === 8 || body.length === 32) {
    const half = body.length / 2
    const mask = body.subarray(half)
    const ones = [...mask].reduce(
      (sum, byte) => sum + byte.toString(2).replaceAll("0", "").length,
      0
    )
    return `${address(body.subarray(0, half))}/${ones}`
  }
  return address(body)
}

function readGeneralName(node: DerNode): GeneralName {
  switch (node.tag) {
    case context(1):
      return { kind: "email", value: readAscii(node.body) }
    case context(2):
      return { kind: "dns", value: readAscii(node.body) }
    case context(4):
      return { kind: "directory", value: readName(node.children[0]).text }
    case context(6):
      return { kind: "uri", value: readAscii(node.body) }
    case context(7):
      return { kind: "ip", value: readIp(node.body) }
    case context(8):
      return { kind: "other", value: `OID ${readOid({ ...node, tag: TAG.oid })}` }
    case context(0): {
      // user principal names are the one "other name" people look for
      const value = node.children[1]?.children[0]
      return {
        kind: "other",
        value: value && !value.constructed ? readText(value) : toHex(node.body),
      }
    }
    default:
      return { kind: "other", value: toHex(node.body) }
  }
}

function readTimestamps(value: DerNode): Extensions["timestamps"] {
  const list = expect(value, TAG.octetString, "the timestamp list").body
  const view = new DataView(list.buffer, list.byteOffset, list.byteLength)
  const found: { log: string; at: number }[] = []
  for (let at = 2; at + 2 <= list.length;) {
    const size = view.getUint16(at)
    if (size < 43 || at + 2 + size > list.length) throw new DerError("A timestamp is cut off")
    found.push({
      log: toHex(list.subarray(at + 3, at + 35)),
      at: Number(view.getBigUint64(at + 35)),
    })
    at += 2 + size
  }
  return found
}

const uris = (nodes: DerNode[]) =>
  nodes.map(readGeneralName).flatMap((name) => (name.kind === "uri" ? [name.value] : []))

const READERS: Record<string, (value: DerNode, into: Extensions) => void> = {
  "2.5.29.14": (value, into) => {
    into.subjectKeyId = toHex(value.body)
  },
  "2.5.29.15": (value, into) => {
    const { bytes } = readBitString(value)
    into.keyUsage = KEY_USAGES.filter((_, bit) => (bytes[bit >> 3] ?? 0) & (0x80 >> (bit & 7)))
  },
  "2.5.29.17": (value, into) => {
    into.names = value.children.map(readGeneralName)
  },
  "2.5.29.19": (value, into) => {
    const flag = value.children.find((child) => child.tag === TAG.boolean)
    const length = value.children.find((child) => child.tag === TAG.integer)
    into.ca = {
      isCa: Boolean(flag && flag.body[0] !== 0),
      ...(length ? { pathLength: readSmallInteger(length) } : {}),
    }
  },
  "2.5.29.30": (value, into) => {
    for (const branch of value.children) {
      const names = branch.children.map((subtree) => readGeneralName(subtree.children[0]))
      if (branch.tag === context(0)) into.permitted = names
      else into.excluded = names
    }
  },
  "2.5.29.31": (value, into) => {
    into.crl = value.children.flatMap((point) => {
      const full = point.children.find((child) => child.tag === context(0))?.children[0]
      return full?.tag === context(0) ? uris(full.children) : []
    })
  },
  "2.5.29.32": (value, into) => {
    into.policies = value.children.map((policy) => {
      const oid = readOid(policy.children[0])
      return { oid, name: POLICIES[oid] }
    })
  },
  "2.5.29.35": (value, into) => {
    const id = value.children.find((child) => child.tag === context(0))
    if (id) into.authorityKeyId = toHex(id.body)
  },
  "2.5.29.37": (value, into) => {
    into.purposes = value.children.map((child) => {
      const oid = readOid(child)
      return KEY_PURPOSES[oid] ?? oid
    })
  },
  "1.3.6.1.5.5.7.1.1": (value, into) => {
    for (const access of value.children) {
      const method = readOid(access.children[0])
      const found = uris([access.children[1]])
      if (method === "1.3.6.1.5.5.7.48.1") into.ocsp.push(...found)
      if (method === "1.3.6.1.5.5.7.48.2") into.issuerUrls.push(...found)
    }
  },
  "1.3.6.1.5.5.7.1.24": (value, into) => {
    into.mustStaple = value.children.some((child) => readSmallInteger(child) === 5)
  },
  "1.3.6.1.4.1.11129.2.4.2": (value, into) => {
    into.timestamps = readTimestamps(value)
  },
  "1.3.6.1.4.1.11129.2.4.3": (_, into) => {
    into.poison = true
  },
}

function readExtensions(sequence: DerNode | undefined): Extensions {
  const found: Extensions = {
    names: [],
    ocsp: [],
    issuerUrls: [],
    crl: [],
    mustStaple: false,
    poison: false,
    permitted: [],
    excluded: [],
    list: [],
  }
  for (const node of sequence?.children ?? []) {
    const oid = readOid(node.children[0])
    const value = expect(node.children.at(-1), TAG.octetString, "an extension value")
    const reader = READERS[oid]
    let readable = Boolean(reader)
    try {
      reader?.(parseDer(value.body), found)
    } catch {
      // one malformed extension should not hide the rest of the certificate
      readable = false
    }
    found.list.push({
      oid,
      name: EXTENSIONS[oid] ?? oid,
      critical: node.children.length === 3 && node.children[1].body[0] !== 0,
      readable,
    })
  }
  return found
}

function outer(node: DerNode) {
  const [tbs, algorithm, signature] = node.children
  return {
    raw: node.raw,
    tbs: expect(tbs, TAG.sequence, "the signed part").raw,
    signature: readBitString(signature).bytes,
    signatureAlgorithm: readAlgorithm(expect(algorithm, TAG.sequence, "the signature algorithm")),
  }
}

export function readCertificate(node: DerNode): Certificate {
  const shell = outer(node)
  const fields = [...node.children[0].children]
  const explicit = fields[0]?.tag === context(0) ? fields.shift() : undefined
  const [serial, , issuerNode, validity, subjectNode, keyNode, ...rest] = fields
  const issuer = readName(expect(issuerNode, TAG.sequence, "the issuer"))
  const subject = readName(expect(subjectNode, TAG.sequence, "the subject"))
  const [from, to] = expect(validity, TAG.sequence, "the validity dates").children
  if (!from || !to) throw new DerError("Could not find the validity dates")
  return {
    kind: "certificate",
    ...shell,
    version: explicit ? readSmallInteger(explicit.children[0]) + 1 : 1,
    serial: toHex(integerBytes(serial), ":").toUpperCase(),
    issuer,
    subject,
    validFrom: readTime(from),
    validTo: readTime(to),
    key: readPublicKey(expect(keyNode, TAG.sequence, "the public key")),
    extensions: readExtensions(rest.find((child) => child.tag === context(3))?.children[0]),
    selfIssued: issuer.id === subject.id,
  }
}

const EXTENSION_REQUEST = "1.2.840.113549.1.9.14"
const CHALLENGE_PASSWORD = "1.2.840.113549.1.9.7"

export function readSigningRequest(node: DerNode): SigningRequest {
  const shell = outer(node)
  const [, subjectNode, keyNode, attributes] = node.children[0].children
  const attributeList = (attributes?.children ?? []).map((child) => ({
    oid: readOid(child.children[0]),
    value: child.children[1]?.children[0],
  }))
  const wanted = attributeList.find(({ oid }) => oid === EXTENSION_REQUEST)
  return {
    kind: "request",
    ...shell,
    subject: readName(expect(subjectNode, TAG.sequence, "the subject")),
    key: readPublicKey(expect(keyNode, TAG.sequence, "the public key")),
    extensions: readExtensions(wanted?.value),
    challengePassword: attributeList.some(({ oid }) => oid === CHALLENGE_PASSWORD),
  }
}

// names a client matches against; browsers stopped reading the common name in 2017
export function serverNames(item: Pick<Signed, "extensions">): string[] {
  const names = item.extensions.names.filter(({ kind }) => kind === "dns" || kind === "ip")
  return [...new Set(names.map(({ value }) => value))]
}

export function displayName(item: Pick<Signed, "extensions" | "subject">): string {
  return (
    attribute(item.subject, "CN") ??
    item.extensions.names[0]?.value ??
    // older roots carry their name in the unit
    attribute(item.subject, "OU") ??
    attribute(item.subject, "O") ??
    (item.subject.text || "an unnamed subject")
  )
}

export const isCa = (certificate: Certificate) => certificate.extensions.ca?.isCa === true
