// jose parses and verifies; the local diagnostics only turn its coarse throws into accurate messages.
// decoding never implies validity: only verifyJwtSignature, given a key, can say a token is genuine.

import {
  compactVerify,
  createLocalJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  importJWK,
  importSPKI,
  importX509,
  type JSONWebKeySet,
  type JWK,
} from "jose"

export type JwtErrorCode = "empty" | "jwe" | "parts" | "base64" | "json" | "not-object" | "unknown"

export interface JwtError {
  code: JwtErrorCode
  message: string
}

export type TimeClaimState = "expired" | "not-yet-valid" | "active" | "no-time-claims"

export interface JwtTimeClaims {
  state: TimeClaimState
  expiresAt: Date | null
  notBefore: Date | null
  issuedAt: Date | null
  // ms until exp; negative once past. null when the claim is absent or unusable
  msUntilExpiry: number | null
  msUntilValid: number | null
  // claims present but not a finite number (exp: "123") - worth surfacing
  malformed: string[]
}

export interface DecodedJwt {
  // the compact token actually decoded, after any "Bearer " prefix came off
  token: string
  strippedPrefix: string | null
  header: Record<string, unknown>
  payload: Record<string, unknown>
  signature: string
  alg: string | null
  algIsNone: boolean
  typ: string | null
  kid: string | null
  crit: string[] | null
  audience: string[]
  jwtId: string | null
  time: JwtTimeClaims
}

export type JwtInspection = { ok: true; jwt: DecodedJwt } | { ok: false; error: JwtError }

const B64URL_RE = /^[A-Za-z0-9_-]+$/

export function base64UrlToUtf8(segment: string): string {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/")
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
}

function jsonTypeName(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "an array"
  if (typeof value === "string") return "a string"
  if (typeof value === "number") return `the number ${value}`
  if (typeof value === "boolean") return `the boolean ${value}`
  return typeof value
}

// classifies why a segment is unusable, in the order a human would check
function diagnoseSegment(segment: string, label: "header" | "payload"): JwtError | null {
  if (!segment) {
    return { code: "base64", message: `The ${label} segment is empty.` }
  }
  if (!B64URL_RE.test(segment)) {
    return {
      code: "base64",
      message: `The ${label} segment is not base64url. Allowed characters are A-Z, a-z, 0-9, "-" and "_" (no "+", "/" or "=").`,
    }
  }
  let text: string
  try {
    text = base64UrlToUtf8(segment)
  } catch {
    return { code: "base64", message: `The ${label} segment could not be base64url-decoded.` }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (e) {
    const detail = e instanceof Error ? e.message : "unknown parse error"
    return {
      code: "json",
      message: `The ${label} segment decoded but is not valid JSON: ${detail}`,
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      code: "not-object",
      message: `The ${label} must be a JSON object, but it decoded to ${jsonTypeName(value)}.`,
    }
  }
  return null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

export function readTimeClaims(payload: Record<string, unknown>, now: number): JwtTimeClaims {
  const malformed: string[] = []
  for (const claim of ["exp", "nbf", "iat"] as const) {
    if (claim in payload && finiteNumber(payload[claim]) === null) malformed.push(claim)
  }

  const exp = finiteNumber(payload.exp)
  const nbf = finiteNumber(payload.nbf)
  const iat = finiteNumber(payload.iat)

  const msUntilExpiry = exp === null ? null : exp * 1000 - now
  const msUntilValid = nbf === null ? null : nbf * 1000 - now

  let state: TimeClaimState = "no-time-claims"
  if (msUntilExpiry !== null && msUntilExpiry <= 0) state = "expired"
  else if (msUntilValid !== null && msUntilValid > 0) state = "not-yet-valid"
  else if (msUntilExpiry !== null || msUntilValid !== null) state = "active"

  return {
    state,
    expiresAt: exp === null ? null : new Date(exp * 1000),
    notBefore: nbf === null ? null : new Date(nbf * 1000),
    issuedAt: iat === null ? null : new Date(iat * 1000),
    msUntilExpiry,
    msUntilValid,
    malformed,
  }
}

function normalizeAudience(aud: unknown): string[] {
  if (typeof aud === "string") return [aud]
  if (Array.isArray(aud)) return aud.filter((a): a is string => typeof a === "string")
  return []
}

// a copied header line or curl flag carries the scheme too; rfc 7235 2.1 makes it case-insensitive
const AUTH_PREFIX = /^(?:authorization\s*:\s*)?bearer\s+/i

export function normalizeTokenInput(raw: string): { token: string; strippedPrefix: string | null } {
  const trimmed = raw.trim()
  const prefix = AUTH_PREFIX.exec(trimmed)
  if (!prefix) return { token: trimmed, strippedPrefix: null }
  return { token: trimmed.slice(prefix[0].length).trim(), strippedPrefix: prefix[0].trim() }
}

export function inspectJwt(token: string, now: number = Date.now()): JwtInspection {
  const { token: trimmed, strippedPrefix } = normalizeTokenInput(token)
  if (!trimmed) return { ok: false, error: { code: "empty", message: "No token supplied." } }

  const parts = trimmed.split(".")

  if (parts.length === 5) {
    return {
      ok: false,
      error: {
        code: "jwe",
        message:
          "This is a JWE (5 segments), not a signed JWS. Encrypted tokens cannot be read without the decryption key, so there is nothing to display.",
      },
    }
  }
  if (parts.length !== 3) {
    return {
      ok: false,
      error: {
        code: "parts",
        message: `A compact JWS has 3 dot-separated segments; this has ${parts.length}.`,
      },
    }
  }

  const problem = diagnoseSegment(parts[0], "header") ?? diagnoseSegment(parts[1], "payload")
  if (problem) return { ok: false, error: problem }

  let header: Record<string, unknown>
  let payload: Record<string, unknown>
  try {
    header = decodeProtectedHeader(trimmed) as Record<string, unknown>
    payload = decodeJwt(trimmed) as Record<string, unknown>
  } catch (e) {
    return {
      ok: false,
      error: { code: "unknown", message: e instanceof Error ? e.message : "Could not decode." },
    }
  }

  const alg = typeof header.alg === "string" ? header.alg : null
  const crit = Array.isArray(header.crit)
    ? header.crit.filter((c): c is string => typeof c === "string")
    : null

  return {
    ok: true,
    jwt: {
      token: trimmed,
      strippedPrefix,
      header,
      payload,
      signature: parts[2],
      alg,
      algIsNone: alg !== null && alg.toLowerCase() === "none",
      typ: typeof header.typ === "string" ? header.typ : null,
      kid: typeof header.kid === "string" ? header.kid : null,
      crit: crit && crit.length > 0 ? crit : null,
      audience: normalizeAudience(payload.aud),
      jwtId: typeof payload.jti === "string" ? payload.jti : null,
      time: readTimeClaims(payload, now),
    },
  }
}

// d/h/m/s, never drops the seconds field - a token with 40s left must not read "0m"
export function formatTokenLifetime(ms: number): string {
  const total = Math.floor(Math.abs(ms) / 1000)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60

  const parts: string[] = []
  if (days) parts.push(`${days}d`)
  if (days || hours) parts.push(`${hours}h`)
  if (days || hours || minutes) parts.push(`${minutes}m`)
  parts.push(`${seconds}s`)
  return parts.join(" ")
}

export function timeClaimLabel(time: JwtTimeClaims): string {
  switch (time.state) {
    case "expired":
      return `Expired ${formatTokenLifetime(time.msUntilExpiry ?? 0)} ago`
    case "not-yet-valid":
      return `Not valid for another ${formatTokenLifetime(time.msUntilValid ?? 0)}`
    case "active":
      return time.msUntilExpiry === null
        ? "Within its nbf window (no exp)"
        : `Within time window - expires in ${formatTokenLifetime(time.msUntilExpiry)}`
    case "no-time-claims":
      return "No exp or nbf claim - no expiry to check"
  }
}

// ---- clock skew ----

export const DEFAULT_LEEWAY_SECONDS = 60
const MAX_LEEWAY_SECONDS = 86400

export function parseLeeway(text: string): { seconds: number } | { error: string } {
  const value = text.trim()
  if (!/^\d+$/.test(value) || Number(value) > MAX_LEEWAY_SECONDS) {
    return { error: `Leeway must be a whole number of seconds from 0 to ${MAX_LEEWAY_SECONDS}.` }
  }
  return { seconds: Number(value) }
}

export interface ClockFinding {
  claim: "iat" | "nbf"
  aheadMs: number
  beyondLeeway: boolean
  message: string
}

// strict exp/nbf state stays in readTimeClaims; this is how a verifier allowing skew would see it
export function clockFindings(
  payload: Record<string, unknown>,
  now: number,
  leewaySeconds: number
): ClockFinding[] {
  const findings: ClockFinding[] = []
  const leeway = `${leewaySeconds}s leeway`
  for (const claim of ["iat", "nbf"] as const) {
    const value = finiteNumber(payload[claim])
    if (value === null) continue
    const aheadMs = value * 1000 - now
    if (aheadMs <= 0) continue
    const ahead = formatTokenLifetime(aheadMs)
    const beyondLeeway = aheadMs > leewaySeconds * 1000
    let message: string
    if (claim === "iat") {
      message = beyondLeeway
        ? `iat says this token was issued ${ahead} from now, past the ${leeway}. The issuer's clock is ahead of this device's, or the token was minted with a bad clock; verifiers that check iat reject it.`
        : `iat is ${ahead} ahead of this device's clock, inside the ${leeway}: ordinary clock skew.`
    } else {
      message = beyondLeeway
        ? `nbf is not reached for another ${ahead}, past the ${leeway}. A verifier rejects this token until then.`
        : `nbf is ${ahead} ahead of this device's clock, inside the ${leeway}, so a verifier allowing the same skew accepts it now.`
    }
    findings.push({ claim, aheadMs, beyondLeeway, message })
  }
  return findings
}

// ---- signature verification ----

const HMAC_ALGS = ["HS256", "HS384", "HS512"] as const
const ASYMMETRIC_ALGS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
  "Ed25519",
] as const

export type VerifiableAlg = (typeof HMAC_ALGS)[number] | (typeof ASYMMETRIC_ALGS)[number]

export function isHmacAlg(alg: string | null): boolean {
  return alg !== null && (HMAC_ALGS as readonly string[]).includes(alg)
}

function isVerifiableAlg(alg: string | null): alg is VerifiableAlg {
  return alg !== null && ([...HMAC_ALGS, ...ASYMMETRIC_ALGS] as readonly string[]).includes(alg)
}

// what a public key for each family must be, said the way an engineer would ask for it
function keyNeededFor(alg: VerifiableAlg): string {
  if (alg.startsWith("RS") || alg.startsWith("PS")) return "an RSA public key of 2048 bits or more"
  if (alg === "ES256") return "an EC P-256 public key"
  if (alg === "ES384") return "an EC P-384 public key"
  if (alg === "ES512") return "an EC P-521 public key"
  return "an Ed25519 public key"
}

export type KeyKind =
  "none" | "secret" | "spki" | "x509" | "pkcs1" | "private" | "jwk" | "jwks" | "url" | "bad-json"

export const KEY_KIND_LABELS: Record<KeyKind, string> = {
  none: "No key yet",
  secret: "Shared secret",
  spki: "PEM public key (SPKI)",
  x509: "PEM certificate",
  pkcs1: "PEM RSA public key (PKCS#1)",
  private: "Private key",
  jwk: "JWK",
  jwks: "JWKS",
  url: "A URL",
  "bad-json": "JSON that is not a key",
}

export function classifyKey(text: string): KeyKind {
  const value = text.trim()
  if (!value) return "none"
  if (/-----BEGIN (?:RSA |EC |ENCRYPTED |OPENSSH )?PRIVATE KEY-----/.test(value)) return "private"
  if (value.includes("-----BEGIN PUBLIC KEY-----")) return "spki"
  if (value.includes("-----BEGIN CERTIFICATE-----")) return "x509"
  if (value.includes("-----BEGIN RSA PUBLIC KEY-----")) return "pkcs1"
  if (/^https?:\/\/\S+$/i.test(value)) return "url"
  if (value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (Array.isArray((parsed as { keys?: unknown }).keys)) return "jwks"
        if (typeof (parsed as { kty?: unknown }).kty === "string") return "jwk"
      }
    } catch {
      // not json after all; reported as bad-json below
    }
    return "bad-json"
  }
  return "secret"
}

export type SecretEncoding = "utf8" | "base64"

export type VerifyOutcome =
  | { status: "valid"; alg: VerifiableAlg; keyKind: KeyKind; warnings: string[] }
  | { status: "invalid"; reason: string; keyProblem: boolean }

const fail = (reason: string, keyProblem = true): VerifyOutcome => ({
  status: "invalid",
  reason,
  keyProblem,
})

const PRIVATE_JWK_MEMBERS = ["d", "p", "q", "dp", "dq", "qi"]

function hasPrivateMembers(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    PRIVATE_JWK_MEMBERS.some((member) => member in value)
  )
}

function decodeSecret(text: string, encoding: SecretEncoding): Uint8Array | null {
  if (encoding === "utf8") return new TextEncoder().encode(text)
  // base64 and base64url both: issuers print either
  const normalized = text.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "")
  if (!normalized || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) return null
  try {
    const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))
    return Uint8Array.from(binary, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

function joseCode(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function joseMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// everything runs on web crypto in this tab; nothing here may touch the network, a jwks url included
export async function verifyJwtSignature(
  jwt: Pick<DecodedJwt, "token" | "alg" | "kid">,
  keyText: string,
  options: { secretEncoding?: SecretEncoding } = {}
): Promise<VerifyOutcome> {
  const { alg, kid } = jwt
  const kind = classifyKey(keyText)

  if (alg !== null && alg.toLowerCase() === "none") {
    return fail(
      'This token is alg "none": it carries no signature, so there is nothing to verify.',
      false
    )
  }
  if (!isVerifiableAlg(alg)) {
    return fail(
      alg === null
        ? "The header has no alg, so there is no way to know how it was signed."
        : `alg ${alg} is not one this page verifies. Supported: ${[...HMAC_ALGS, ...ASYMMETRIC_ALGS].join(", ")}.`,
      false
    )
  }
  if (typeof globalThis.crypto?.subtle === "undefined") {
    return fail(
      "This browser does not offer Web Crypto on this page (it needs HTTPS), so nothing can be verified here.",
      false
    )
  }

  switch (kind) {
    case "none":
      return fail("Paste a key to verify the signature.")
    case "private":
      return fail(
        "That is a private key. Verifying needs only the public half, and a private key should never be pasted into a web page: treat this one as exposed."
      )
    case "pkcs1":
      return fail(
        'That is a PKCS#1 "RSA PUBLIC KEY". Convert it to SPKI first: openssl rsa -RSAPublicKey_in -in key.pem -pubout'
      )
    case "url":
      return fail(
        "That is a URL. This page never fetches keys: open the JWKS URL yourself and paste the JSON it returns."
      )
    case "bad-json":
      return fail(
        'That JSON is neither a JWK (an object with "kty") nor a JWKS (an object with "keys").'
      )
  }

  const hmac = isHmacAlg(alg)
  if (hmac && kind !== "secret" && kind !== "jwk") {
    // the classic alg confusion: a public key must never be accepted as an hmac secret
    return fail(
      `alg ${alg} is an HMAC: it is verified with the shared secret the issuer signed with, not with a ${KEY_KIND_LABELS[kind]}.`
    )
  }
  if (!hmac && kind === "secret") {
    return fail(
      `alg ${alg} is signed with a private key, so it is verified with ${keyNeededFor(alg)} (PEM, JWK or JWKS), not a shared secret.`
    )
  }

  const warnings: string[] = []
  try {
    if (kind === "secret") {
      const secret = decodeSecret(keyText, options.secretEncoding ?? "utf8")
      if (!secret || secret.length === 0) {
        return fail(
          "The secret is not valid base64. Turn the base64 option off if it is plain text."
        )
      }
      // rfc 7518 3.2: the key must be at least as long as the hash output
      const minimum = Number(alg.slice(2)) / 8
      if (secret.length < minimum) {
        warnings.push(
          `The secret is ${secret.length} bytes; RFC 7518 3.2 requires at least ${minimum} for ${alg}. A short HMAC secret can be brute-forced offline from any one token.`
        )
      }
      await compactVerify(jwt.token, secret, { algorithms: [alg] })
    } else if (kind === "spki" || kind === "x509") {
      let key: CryptoKey
      try {
        const pem = keyText.trim()
        key = kind === "spki" ? await importSPKI(pem, alg) : await importX509(pem, alg)
      } catch (error) {
        return fail(
          `The key could not be used for ${alg}, which needs ${keyNeededFor(alg)}: ${joseMessage(error)}`
        )
      }
      await compactVerify(jwt.token, key, { algorithms: [alg] })
    } else if (kind === "jwk") {
      const jwk = JSON.parse(keyText) as JWK
      if (hasPrivateMembers(jwk)) {
        return fail(
          'That JWK holds private key material ("d"). Verifying needs only the public members: treat this key as exposed.'
        )
      }
      if (hmac !== (jwk.kty === "oct")) {
        return fail(
          hmac
            ? `alg ${alg} is an HMAC, so it needs a kty "oct" JWK holding the shared secret, not kty "${jwk.kty}".`
            : `alg ${alg} needs ${keyNeededFor(alg)}; a kty "oct" JWK is a shared secret.`
        )
      }
      if (typeof jwk.alg === "string" && jwk.alg !== alg) {
        return fail(`That JWK is for ${jwk.alg}, but the token says ${alg}.`)
      }
      let key: CryptoKey | Uint8Array
      try {
        key = await importJWK(jwk, alg)
      } catch (error) {
        return fail(`The JWK could not be used for ${alg}: ${joseMessage(error)}`)
      }
      await compactVerify(jwt.token, key, { algorithms: [alg] })
    } else {
      const set = JSON.parse(keyText) as JSONWebKeySet
      if (set.keys.some(hasPrivateMembers)) {
        return fail(
          'That JWKS holds private key material ("d"). A published set only ever has public keys: treat these as exposed.'
        )
      }
      if (hmac) {
        return fail(
          `alg ${alg} is an HMAC; a JWKS publishes public keys, and an HMAC needs the shared secret.`
        )
      }
      let jwks: ReturnType<typeof createLocalJWKSet>
      try {
        jwks = createLocalJWKSet(set)
      } catch (error) {
        return fail(`That JWKS could not be read: ${joseMessage(error)}`)
      }
      try {
        await compactVerify(jwt.token, jwks, { algorithms: [alg] })
      } catch (error) {
        if (joseCode(error) !== "ERR_JWKS_MULTIPLE_MATCHING_KEYS") throw error
        // compactVerify stops at the ambiguity; jose hands the candidates over to try in turn
        const candidates = error as AsyncIterable<CryptoKey>
        for await (const candidate of candidates) {
          try {
            await compactVerify(jwt.token, candidate, { algorithms: [alg] })
            return { status: "valid", alg, keyKind: kind, warnings }
          } catch {
            // the next candidate may be the one
          }
        }
        throw error
      }
    }
  } catch (error) {
    const code = joseCode(error)
    if (code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") {
      return fail(
        "The signature does not match. Either the token was altered after it was signed, or it was signed with a different key than this one.",
        false
      )
    }
    if (code === "ERR_JWKS_NO_MATCHING_KEY") {
      return fail(
        `No key in the set fits this token: none has ${kid ? `kid "${kid}" and ` : ""}a key type usable for ${alg}.`
      )
    }
    if (code === "ERR_JWKS_MULTIPLE_MATCHING_KEYS") {
      return fail(
        `More than one key in the set fits ${kid ? `kid "${kid}"` : "this token"}, and none of them verifies it.`,
        false
      )
    }
    if (code === "ERR_JOSE_NOT_SUPPORTED") {
      return fail(
        `The token uses something this verifier does not support: ${joseMessage(error)}`,
        false
      )
    }
    if (code === "ERR_JWS_INVALID") {
      return fail(`The token is not a well-formed JWS: ${joseMessage(error)}`, false)
    }
    return fail(`The key could not be used for ${alg}: ${joseMessage(error)}`)
  }

  return { status: "valid", alg, keyKind: kind, warnings }
}
