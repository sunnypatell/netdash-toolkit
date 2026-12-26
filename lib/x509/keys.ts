import {
  DerError,
  TAG,
  bitLength,
  context,
  encodeDer,
  encodeOid,
  expect,
  integerBytes,
  parseDer,
  readBitString,
  readOid,
  toHex,
  type DerNode,
} from "./der"
import { CURVES, KEY_OIDS, OTHER_KEYS, type Curve } from "./oids"

export interface PublicKey {
  // "RSA 2048", "EC P-256", "Ed25519"
  label: string
  type: "RSA" | "EC" | "DSA" | "Ed25519" | "other"
  bits: number | null
  curve?: Curve
  exponent?: string
  spki: Uint8Array
  // the same for the same key however it was encoded, so files can be compared
  id: string
}

export interface PrivateKey {
  kind: "private-key"
  format: "PKCS#8" | "PKCS#1" | "SEC1"
  encrypted: boolean
  label: string
  type: PublicKey["type"]
  curve?: Curve
  // null when the file leaves the public half out, or when it is encrypted
  publicKey: PublicKey | null
  pkcs8: Uint8Array | null
}

const strip = (hex: string) => hex.replace(/^(?:00)+(?=.)/, "")

function rsaKey(modulus: Uint8Array, exponent: Uint8Array, spki: Uint8Array): PublicKey {
  const bits = bitLength(modulus)
  return {
    label: `RSA ${bits}`,
    type: "RSA",
    bits,
    exponent: BigInt(`0x${toHex(exponent)}`).toString(),
    spki,
    id: `rsa:${strip(toHex(modulus))}:${strip(toHex(exponent))}`,
  }
}

// one spelling for a point: compressed, so 04xxyy and 02xx compare equal
function pointId(point: Uint8Array): string {
  if (point[0] !== 4) return toHex(point)
  const half = (point.length - 1) / 2
  const odd = point[point.length - 1] & 1
  return `0${2 + odd}${toHex(point.subarray(1, 1 + half))}`
}

const curveLabel = (oid: string | null, curve?: Curve) =>
  curve ? `EC ${curve.name}` : oid ? `EC curve ${oid}` : "EC with custom parameters"

function ecKey(oid: string | null, point: Uint8Array, spki: Uint8Array): PublicKey {
  const curve = oid ? CURVES[oid] : undefined
  return {
    label: curveLabel(oid, curve),
    type: "EC",
    bits: curve?.bits ?? null,
    curve,
    spki,
    id: `ec:${oid}:${pointId(point)}`,
  }
}

export function readPublicKey(node: DerNode): PublicKey {
  const algorithm = expect(node.children[0], TAG.sequence, "the key algorithm")
  const { bytes } = readBitString(expect(node.children[1], TAG.bitString, "the public key"))
  const oid = readOid(algorithm.children[0])

  if (oid === KEY_OIDS.rsa || oid === KEY_OIDS.rsaPss) {
    const [modulus, exponent] = parseDer(bytes).children
    return rsaKey(integerBytes(modulus), integerBytes(exponent), node.raw)
  }
  if (oid === KEY_OIDS.ec) {
    const parameters = algorithm.children[1]
    return ecKey(parameters?.tag === TAG.oid ? readOid(parameters) : null, bytes, node.raw)
  }
  if (oid === KEY_OIDS.dsa) {
    const prime = algorithm.children[1]?.children[0]
    const bits = prime ? bitLength(integerBytes(prime)) : null
    return {
      label: bits ? `DSA ${bits}` : "DSA",
      type: "DSA",
      bits,
      spki: node.raw,
      id: `dsa:${toHex(node.raw)}`,
    }
  }
  const known = OTHER_KEYS[oid]
  return {
    label: known?.name ?? `Key type ${oid}`,
    type: known?.name === "Ed25519" ? "Ed25519" : "other",
    bits: known?.bits ?? null,
    spki: node.raw,
    id: `${oid}:${toHex(bytes)}`,
  }
}

const NULL = Uint8Array.of(5, 0)
const SEQUENCE = 0x30
const bits = (bytes: Uint8Array) => encodeDer(TAG.bitString, Uint8Array.of(0), bytes)

function rsaSpki(modulus: DerNode, exponent: DerNode): Uint8Array {
  return encodeDer(
    SEQUENCE,
    encodeDer(SEQUENCE, encodeOid(KEY_OIDS.rsa), NULL),
    bits(encodeDer(SEQUENCE, modulus.raw, exponent.raw))
  )
}

const ecSpki = (curve: Uint8Array, point: Uint8Array) =>
  encodeDer(SEQUENCE, encodeDer(SEQUENCE, encodeOid(KEY_OIDS.ec), curve), bits(point))

// webcrypto refuses a pss key identifier it understands perfectly well as plain rsa
export function plainRsaSpki(key: PublicKey): Uint8Array {
  const [, body] = parseDer(key.spki).children
  return encodeDer(SEQUENCE, encodeDer(SEQUENCE, encodeOid(KEY_OIDS.rsa), NULL), body.raw)
}

export function readRsaPublicKey(node: DerNode): PublicKey {
  const [modulus, exponent] = node.children
  return rsaKey(integerBytes(modulus), integerBytes(exponent), rsaSpki(modulus, exponent))
}

const VERSION_0 = Uint8Array.of(TAG.integer, 1, 0)

export function readRsaPrivateKey(node: DerNode, pkcs8?: Uint8Array): PrivateKey {
  const [, modulus, exponent] = node.children
  if (!modulus || !exponent) throw new DerError("The RSA key is incomplete")
  const publicKey = rsaKey(
    integerBytes(modulus),
    integerBytes(exponent),
    rsaSpki(modulus, exponent)
  )
  return {
    kind: "private-key",
    format: pkcs8 ? "PKCS#8" : "PKCS#1",
    encrypted: false,
    label: publicKey.label,
    type: "RSA",
    publicKey,
    pkcs8:
      pkcs8 ??
      encodeDer(
        SEQUENCE,
        VERSION_0,
        encodeDer(SEQUENCE, encodeOid(KEY_OIDS.rsa), NULL),
        encodeDer(TAG.octetString, node.raw)
      ),
  }
}

export function readEcPrivateKey(
  node: DerNode,
  outer?: { curve: DerNode; pkcs8: Uint8Array }
): PrivateKey {
  const curveNode =
    outer?.curve ?? node.children.find((child) => child.tag === context(0))?.children[0]
  const pointNode = node.children.find((child) => child.tag === context(1))?.children[0]
  const oid = curveNode?.tag === TAG.oid ? readOid(curveNode) : null
  const curve = oid ? CURVES[oid] : undefined
  const publicKey =
    pointNode && curveNode
      ? ecKey(
          oid,
          readBitString(pointNode).bytes,
          ecSpki(curveNode.raw, readBitString(pointNode).bytes)
        )
      : null
  return {
    kind: "private-key",
    format: outer ? "PKCS#8" : "SEC1",
    encrypted: false,
    label: curveLabel(oid, curve),
    type: "EC",
    curve,
    publicKey,
    pkcs8:
      outer?.pkcs8 ??
      (curveNode
        ? encodeDer(
            SEQUENCE,
            VERSION_0,
            encodeDer(SEQUENCE, encodeOid(KEY_OIDS.ec), curveNode.raw),
            encodeDer(TAG.octetString, node.raw)
          )
        : null),
  }
}

export function readPkcs8(node: DerNode): PrivateKey {
  const [, algorithm, body] = node.children
  const oid = readOid(algorithm.children[0])
  const inner = expect(body, TAG.octetString, "the private key").body
  if (oid === KEY_OIDS.rsa || oid === KEY_OIDS.rsaPss)
    return readRsaPrivateKey(parseDer(inner), node.raw)
  if (oid === KEY_OIDS.ec) {
    return readEcPrivateKey(parseDer(inner), { curve: algorithm.children[1], pkcs8: node.raw })
  }
  const known = OTHER_KEYS[oid]
  return {
    kind: "private-key",
    format: "PKCS#8",
    encrypted: false,
    label: known?.name ?? `Key type ${oid}`,
    type: known?.name === "Ed25519" ? "Ed25519" : "other",
    publicKey: null,
    pkcs8: node.raw,
  }
}

export const encryptedKey = (format: PrivateKey["format"]): PrivateKey => ({
  kind: "private-key",
  format,
  encrypted: true,
  label: "Encrypted key",
  type: "other",
  publicKey: null,
  pkcs8: null,
})

const fromUrlBase64 = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0)
  )

// a key file may hold only the secret half; webcrypto works the public one out from it
export async function publicKeyOf(key: PrivateKey): Promise<PublicKey | null> {
  if (key.publicKey) return key.publicKey
  const algorithm =
    key.type === "Ed25519"
      ? { name: "Ed25519" }
      : key.curve?.subtle
        ? { name: "ECDSA", namedCurve: key.curve.subtle }
        : null
  if (!key.pkcs8 || !algorithm) return null
  try {
    const secret = await crypto.subtle.importKey("pkcs8", key.pkcs8.slice(), algorithm, true, [
      "sign",
    ])
    const jwk = await crypto.subtle.exportKey("jwk", secret)
    if (!jwk.x) return null
    const x = fromUrlBase64(jwk.x)
    if (key.type === "Ed25519") {
      const oid = encodeOid(KEY_OIDS.ed25519)
      return readPublicKey(parseDer(encodeDer(SEQUENCE, encodeDer(SEQUENCE, oid), bits(x))))
    }
    if (!jwk.y) return null
    const oid = Object.keys(CURVES).find((id) => CURVES[id] === key.curve)!
    const point = Uint8Array.of(4, ...x, ...fromUrlBase64(jwk.y))
    return readPublicKey(parseDer(ecSpki(encodeOid(oid), point)))
  } catch {
    return null
  }
}
