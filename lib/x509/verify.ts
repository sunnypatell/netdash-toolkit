import { parseDer, integerBytes, toBase64, toHex } from "./der"
import type { Certificate, SigningRequest } from "./certificate"
import { plainRsaSpki, type PublicKey } from "./keys"

// "unchecked" is an algorithm this browser cannot run, which says nothing about the signature
export type SignatureVerdict = "valid" | "invalid" | "unchecked"

type Signed = Pick<Certificate | SigningRequest, "tbs" | "signature" | "signatureAlgorithm">

const KEY_TYPE = { rsa: "RSA", "rsa-pss": "RSA", ecdsa: "EC", ed25519: "Ed25519" } as const

// webcrypto wants r and s side by side; certificates wrap them in der
function rawEcdsa(signature: Uint8Array, bits: number): Uint8Array | null {
  const size = Math.ceil(bits / 8)
  const out = new Uint8Array(size * 2)
  const values = parseDer(signature).children.slice(0, 2).map(integerBytes)
  // made on a larger curve than this key's
  if (values.some((value) => value.length > size)) return null
  values.forEach((value, index) => out.set(value, size * (index + 1) - value.length))
  return out
}

export async function verifySignature(
  signed: Signed,
  issuerKey: PublicKey
): Promise<SignatureVerdict> {
  const { scheme, hash, saltLength } = signed.signatureAlgorithm
  if (scheme !== "other" && KEY_TYPE[scheme] !== issuerKey.type) return "invalid"
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return "unchecked"
  const load = (spki: Uint8Array, algorithm: Parameters<typeof subtle.importKey>[2]) =>
    subtle.importKey("spki", spki.slice(), algorithm, false, ["verify"])
  const check = async (
    algorithm: Parameters<typeof subtle.verify>[0],
    key: CryptoKey,
    signature = signed.signature
  ): Promise<SignatureVerdict> =>
    (await subtle.verify(algorithm, key, signature.slice(), signed.tbs.slice()))
      ? "valid"
      : "invalid"

  try {
    if (scheme === "rsa" && hash && issuerKey.type === "RSA") {
      const name = "RSASSA-PKCS1-v1_5"
      return await check(name, await load(plainRsaSpki(issuerKey), { name, hash }))
    }
    if (scheme === "rsa-pss" && hash && issuerKey.type === "RSA") {
      const name = "RSA-PSS"
      const key = await load(plainRsaSpki(issuerKey), { name, hash })
      return await check({ name, saltLength: saltLength ?? 20 }, key)
    }
    if (scheme === "ecdsa" && hash && issuerKey.curve?.subtle) {
      const key = await load(issuerKey.spki, { name: "ECDSA", namedCurve: issuerKey.curve.subtle })
      const raw = rawEcdsa(signed.signature, issuerKey.curve.bits)
      return raw ? await check({ name: "ECDSA", hash }, key, raw) : "invalid"
    }
    if (scheme === "ed25519" && issuerKey.type === "Ed25519") {
      return await check({ name: "Ed25519" }, await load(issuerKey.spki, { name: "Ed25519" }))
    }
  } catch {
    return "unchecked"
  }
  return "unchecked"
}

const digest = async (hash: "SHA-1" | "SHA-256", bytes: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest(hash, bytes.slice()))

export interface Fingerprints {
  sha256: string
  sha1: string
  // sha-256 of the public key: base64 for pinning, hex for a tlsa 3 1 1 record
  pin: string
  tlsa: string
}

export async function fingerprintsOf(certificate: Certificate): Promise<Fingerprints> {
  const [sha256, sha1, pin] = await Promise.all([
    digest("SHA-256", certificate.raw),
    digest("SHA-1", certificate.raw),
    digest("SHA-256", certificate.key.spki),
  ])
  return {
    sha256: toHex(sha256, ":").toUpperCase(),
    sha1: toHex(sha1, ":").toUpperCase(),
    pin: toBase64(pin),
    tlsa: toHex(pin),
  }
}
