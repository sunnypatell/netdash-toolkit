// decoding never implies validity: only verifyJwtSignature, given a key, can say a token is genuine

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
import type { Finding } from "@/lib/findings"
import { INDENT_TEXT, parseJson, textOf, writeJson } from "@/lib/json-format"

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
  // claims present but not a finite number (exp: "123")
  malformed: string[]
  // claims written in milliseconds, which every verifier reads as a date far away
  milliseconds: string[]
}

export interface JwtClaim {
  name: string
  // the value as the token spells it, so a 20 digit id is not rounded
  text: string
  // set when the claim is a time
  date: Date | null
  meaning: string | null
}

export interface DecodedJwt {
  // the compact token actually decoded, after any "Bearer " prefix came off
  token: string
  strippedPrefix: string | null
  // the token was found inside a longer paste
  extracted: boolean
  // how many different tokens the paste had besides this one
  others: number
  header: Record<string, unknown>
  payload: Record<string, unknown>
  headerText: string
  payloadText: string
  headerClaims: JwtClaim[]
  claims: JwtClaim[]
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

// 1e11 seconds is the year 5138, and 1e11 milliseconds is 1973
const isMilliseconds = (value: unknown) => typeof value === "number" && value >= 1e11

export function readTimeClaims(payload: Record<string, unknown>, now: number): JwtTimeClaims {
  const names = ["exp", "nbf", "iat"]
  const malformed = names.filter((name) => name in payload && finiteNumber(payload[name]) === null)
  const milliseconds = names.filter((name) => isMilliseconds(payload[name]))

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
    milliseconds,
  }
}

function normalizeAudience(aud: unknown): string[] {
  if (typeof aud === "string") return [aud]
  if (Array.isArray(aud)) return aud.filter((a): a is string => typeof a === "string")
  return []
}

// a copied header line or curl flag carries the scheme too; rfc 7235 2.1 makes it case-insensitive
const AUTH_PREFIX = /^(?:authorization\s*:\s*)?bearer\s+/i
// a header that starts with {" is eyJ in base64url, and the rest are { with a space or line break
const EMBEDDED = /(?<![\w-])e(?:yJ|yAi|wo[gJi]|w0K)[\w-]*\.[\w-]+(?:\.[\w-]*){1,3}/g
const WHOLE = new RegExp(`^${EMBEDDED.source}$`)

export function normalizeTokenInput(raw: string): {
  token: string
  strippedPrefix: string | null
  extracted: boolean
  others: number
} {
  // a terminal or a mail client wraps a long token over several lines
  const trimmed = raw.trim()
  const prefix = AUTH_PREFIX.exec(trimmed)
  const rest = prefix ? trimmed.slice(prefix[0].length) : trimmed
  const joined = rest.replace(/\s+/g, "")
  const strippedPrefix = prefix ? prefix[0].trim() : null
  // an access token and an id token on a line each are two tokens, not one with five parts
  const several = rest.split(/\s+/).filter((piece) => WHOLE.test(piece)).length > 1
  if (!several && /^[\w-]+(?:\.[\w-]*)+$/.test(joined)) {
    return { token: joined, strippedPrefix, extracted: false, others: 0 }
  }
  const found = [...new Set(rest.match(EMBEDDED))]
  if (found.length > 0) {
    return { token: found[0], strippedPrefix, extracted: true, others: found.length - 1 }
  }
  return { token: rest.trim(), strippedPrefix, extracted: false, others: 0 }
}

const CLAIM_MEANING: Record<string, string> = {
  iss: "Issuer: who made the token",
  sub: "Subject: who or what it is about",
  aud: "Audience: who it is meant for",
  exp: "Expires",
  nbf: "Not valid before",
  iat: "Issued",
  jti: "Token ID",
  auth_time: "When the person signed in",
  azp: "Client the token was issued to",
  client_id: "Client the token was issued to",
  appid: "Application ID (Entra ID)",
  scope: "What it allows",
  scp: "What it allows",
  roles: "Roles",
  groups: "Groups",
  permissions: "Permissions",
  amr: "How the person signed in",
  acr: "Assurance level of the sign-in",
  nonce: "Ties the token to one sign-in request",
  sid: "Session ID",
  tid: "Tenant ID (Entra ID)",
  oid: "User object ID (Entra ID)",
  email: "Email address",
  email_verified: "Whether the issuer checked the address",
  name: "Name",
  preferred_username: "User name",
  at_hash: "Hash of the access token issued with it",
  act: "Who is acting for the subject",
  cnf: "Key the holder must prove they have",
  alg: "How it is signed",
  typ: "Token type",
  kid: "Which of the issuer's keys signed it",
  cty: "Type of the content",
  crit: "Extensions a verifier must understand",
  jku: "Where the header says the keys are",
  x5u: "Where the header says the certificate is",
  jwk: "Key carried in the header",
  x5c: "Certificate chain carried in the header",
  x5t: "Certificate thumbprint",
}
const TIME_CLAIMS = new Set(["exp", "nbf", "iat", "auth_time", "updated_at"])

function readClaims(source: string): { text: string; claims: JwtClaim[] } {
  const parsed = parseJson(source)
  if (!parsed.ok) return { text: source, claims: [] }
  const { keys = [], children = [] } = parsed.root
  const claims = keys.map((raw, i): JwtClaim => {
    const name = textOf(raw)
    const node = children[i]
    const plainList = node.children?.length
      ? node.children.every((item) => item.kind === "string")
      : false
    const seconds = node.kind === "number" ? Number(node.raw) : NaN
    const date =
      TIME_CLAIMS.has(name) && Number.isFinite(seconds)
        ? new Date(isMilliseconds(seconds) ? seconds : seconds * 1000)
        : null
    return {
      name,
      text:
        node.kind === "string"
          ? textOf(node.raw)
          : plainList && !node.keys
            ? node.children!.map((item) => textOf(item.raw)).join(", ")
            : writeJson(node),
      date,
      meaning: CLAIM_MEANING[name] ?? null,
    }
  })
  return { text: writeJson(parsed.root, INDENT_TEXT["2"]), claims }
}

function describeJwe(headerSegment: string): string {
  const lead =
    "This token is encrypted (a JWE, five parts), so only the holder of the key can read it."
  try {
    const header = JSON.parse(base64UrlToUtf8(headerSegment)) as Record<string, unknown>
    const kid = typeof header.kid === "string" ? ` for key ${header.kid}` : ""
    return `${lead} It uses ${String(header.alg)} with ${String(header.enc)}${kid}.`
  } catch {
    return lead
  }
}

export function inspectJwt(token: string, now: number = Date.now()): JwtInspection {
  const { token: trimmed, strippedPrefix, extracted, others } = normalizeTokenInput(token)
  if (!trimmed) return { ok: false, error: { code: "empty", message: "No token supplied." } }

  const parts = trimmed.split(".")

  if (parts.length === 5) {
    return { ok: false, error: { code: "jwe", message: describeJwe(parts[0]) } }
  }
  if (parts.length !== 3) {
    return {
      ok: false,
      error: {
        code: "parts",
        message:
          parts.length === 1
            ? "That is not a JWT. One looks like eyJhbGci... with two dots in it."
            : `A JWT has 3 parts split by dots, and this has ${parts.length}. Part of it may be missing.`,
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
  const headerParts = readClaims(base64UrlToUtf8(parts[0]))
  const payloadParts = readClaims(base64UrlToUtf8(parts[1]))
  const crit = Array.isArray(header.crit)
    ? header.crit.filter((c): c is string => typeof c === "string")
    : null

  return {
    ok: true,
    jwt: {
      token: trimmed,
      strippedPrefix,
      extracted,
      others,
      header,
      payload,
      headerText: headerParts.text,
      payloadText: payloadParts.text,
      headerClaims: headerParts.claims,
      claims: payloadParts.claims,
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

// the two largest units that matter, and always seconds under an hour
export function formatTokenLifetime(ms: number): string {
  const total = Math.floor(Math.abs(ms) / 1000)
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const years = Math.floor(days / 365.25)
  if (years >= 2) return `${years.toLocaleString("en-US")} years`
  if (days >= 2) return `${days} days`
  if (days) return `1 day ${hours} h`
  if (hours) return `${hours} h ${minutes} min`
  return minutes ? `${minutes} min ${seconds} s` : `${seconds} s`
}

export function timeClaimLabel(time: JwtTimeClaims): string {
  if (time.milliseconds.includes("exp")) return "Expiry is written in milliseconds"
  if (time.malformed.includes("exp")) return "Its expiry is not a number"
  switch (time.state) {
    case "expired":
      return `Expired ${formatTokenLifetime(time.msUntilExpiry ?? 0)} ago`
    case "not-yet-valid":
      return `Not valid for another ${formatTokenLifetime(time.msUntilValid ?? 0)}`
    case "active":
      return time.msUntilExpiry === null
        ? "Never expires"
        : `Expires in ${formatTokenLifetime(time.msUntilExpiry)}`
    case "no-time-claims":
      return "Never expires"
  }
}

// verifiers commonly allow a minute of clock skew
const LEEWAY_MS = 60_000
const LONG_LIFE_MS = 24 * 3600_000

const quote = (names: string[]) => names.join(" and ")

const repeated = (claims: readonly JwtClaim[]) => {
  const names = claims.map(({ name }) => name)
  return [...new Set(names.filter((name, i) => names.indexOf(name) !== i))]
}

// what a reviewer would raise about the token itself. guessed is undefined until secrets were tried
export function jwtFindings(
  jwt: DecodedJwt,
  now: number,
  guessed: string | null | undefined
): Finding[] {
  const { header, payload, time } = jwt
  const findings: Finding[] = []
  const add = (id: string, severity: Finding["severity"], title: string, why?: string) =>
    findings.push({ id, severity, title, why })

  if (jwt.algIsNone) {
    add(
      "alg-none",
      "broken",
      "This token is unsigned (alg none).",
      "Anyone can write one with any claims in it. A server has to refuse alg none, not accept it as an algorithm."
    )
  } else if (jwt.alg === null) {
    add("alg-missing", "broken", "The header names no algorithm, so nothing can verify it.")
  } else if (!jwt.signature) {
    add("no-signature", "broken", `The header says ${jwt.alg}, but the signature is missing.`)
  }
  if (guessed) {
    add(
      "weak-secret",
      "broken",
      `This token is signed with the well known secret "${guessed}".`,
      "It is in every list attackers try, so anyone can sign their own token. Replace it with 32 random bytes and sign everyone in again."
    )
  } else if (isHmacAlg(jwt.alg)) {
    add(
      "shared-secret",
      "info",
      `${jwt.alg} uses one shared secret.`,
      `Everyone who can check the token can also make one, and a short secret can be guessed offline from a single token.${guessed === null ? " The common ones were tried here and none fits." : ""}`
    )
  }
  const twice = [...repeated(jwt.headerClaims), ...repeated(jwt.claims)]
  if (twice.length > 0) {
    add(
      "repeated",
      "risk",
      `${quote(twice)} ${twice.length === 1 ? "appears" : "appear"} more than once.`,
      "Readers disagree on which one counts, so one program can check one value while another acts on the other."
    )
  }
  if (time.milliseconds.length > 0) {
    add(
      "milliseconds",
      "broken",
      `${quote(time.milliseconds)} ${time.milliseconds.length === 1 ? "is" : "are"} in milliseconds.`,
      time.milliseconds.includes("exp")
        ? "JWT times are in seconds, so a verifier reads this expiry as thousands of years away and the token never runs out. The times shown here are what was probably meant."
        : "JWT times are in seconds, so a verifier reads this as thousands of years away. The times shown here are what was probably meant."
    )
  }
  if (time.malformed.length > 0) {
    add(
      "malformed",
      "broken",
      `${quote(time.malformed)} ${time.malformed.length === 1 ? "is" : "are"} not a number.`,
      "The standard asks for seconds since 1970 without quotes. Some verifiers reject this and some ignore the claim."
    )
  }
  if (!("exp" in payload)) {
    add(
      "no-expiry",
      "risk",
      "This token never expires.",
      "It has no exp claim. If it leaks it works until the issuer changes the signing key."
    )
  } else if (time.expiresAt && time.issuedAt && time.milliseconds.length === 0) {
    const life = time.expiresAt.getTime() - time.issuedAt.getTime()
    if (life > LONG_LIFE_MS) {
      add(
        "long-life",
        "improve",
        `It is valid for ${formatTokenLifetime(life)} from when it was issued.`,
        "An access token cannot be taken back, so minutes to an hour is usual. ID tokens and service tokens can be longer."
      )
    }
  }
  for (const [name, date] of [
    ["iat", time.issuedAt],
    ["nbf", time.notBefore],
  ] as const) {
    if (!date || time.milliseconds.includes(name)) continue
    const ahead = date.getTime() - now
    if (ahead <= 0) continue
    const skew = ahead <= LEEWAY_MS
    add(
      `${name}-ahead`,
      skew ? "info" : "risk",
      name === "iat"
        ? `It was issued ${formatTokenLifetime(ahead)} from now, by this device's clock.`
        : `It is not valid for another ${formatTokenLifetime(ahead)}.`,
      skew
        ? "Under a minute is ordinary clock difference, and most verifiers allow it."
        : name === "iat"
          ? "Either the issuer's clock is ahead or this device's is behind."
          : "A verifier refuses it until then."
    )
  }
  // a dpop proof always carries its public key
  const proof = jwt.typ?.toLowerCase() === "dpop+jwt"
  const remoteKeys = ["jku", "x5u", ...(proof ? [] : ["jwk"])].filter((name) => name in header)
  if (remoteKeys.length > 0) {
    add(
      "header-key",
      "risk",
      `The header brings its own key (${remoteKeys.join(", ")}).`,
      "A server that trusts it accepts any token whose sender also supplies the key. Only use keys from a list you already trust."
    )
  }
  if (jwt.kid && /\.\.\/|['";|\\]|^\/(?:dev|etc|proc|var|tmp|usr|home|root)\//.test(jwt.kid)) {
    add(
      "kid-injection",
      "risk",
      "The key ID looks like an attack.",
      "It holds a path or quote characters, which target servers that use kid in a file name or a database query."
    )
  }
  if (jwt.crit) {
    add("crit", "info", `A verifier must understand ${jwt.crit.join(", ")} or refuse the token.`)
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
  spki: "PEM public key",
  x509: "PEM certificate",
  pkcs1: "PEM RSA public key",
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
  if (value.startsWith("{") || /^\[\s*\{/.test(value)) {
    try {
      const parsed = JSON.parse(value) as unknown
      if (Array.isArray(parsed) && parsed.every((key) => typeof key?.kty === "string")) {
        return "jwks"
      }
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

function derHeader(bytes: Uint8Array, at: number): { body: number; end: number } | null {
  const first = bytes[at + 1]
  if (first === undefined) return null
  if (first < 128) return { body: at + 2, end: at + 2 + first }
  const size = first - 128
  if (size === 0 || size > 4) return null
  let length = 0
  for (const byte of bytes.subarray(at + 2, at + 2 + size)) length = length * 256 + byte
  return { body: at + 2 + size, end: at + 2 + size + length }
}

// windows exports certificates and openssl can write keys as bare der, which is no text to paste
export function readKeyFile(bytes: Uint8Array): string {
  const outer = bytes[0] === 0x30 ? derHeader(bytes, 0) : null
  if (!outer || outer.end !== bytes.length) return new TextDecoder().decode(bytes).trim()
  const inner = derHeader(bytes, outer.body)
  const version = inner && inner.end - inner.body === 1
  const label =
    bytes[outer.body] === 0x02
      ? version
        ? "PRIVATE KEY"
        : "RSA PUBLIC KEY"
      : inner && bytes[inner.end] === 0x03
        ? "PUBLIC KEY"
        : "CERTIFICATE"
  const body = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
  return `-----BEGIN ${label}-----\n${body.replace(/.{64}(?=.)/g, "$&\n")}\n-----END ${label}-----`
}

export type VerifyOutcome =
  | { status: "valid"; alg: VerifiableAlg; keyKind: KeyKind; warnings: string[] }
  // mismatch is set when the check ran and failed, not when it could not run
  | { status: "invalid"; reason: string; keyProblem: boolean; mismatch: boolean }

const fail = (reason: string, keyProblem = true, mismatch = false): VerifyOutcome => ({
  status: "invalid",
  reason,
  keyProblem,
  mismatch,
})

const PRIVATE_JWK_MEMBERS = ["d", "p", "q", "dp", "dq", "qi"]

function hasPrivateMembers(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    PRIVATE_JWK_MEMBERS.some((member) => member in value)
  )
}

const bytesOf = (binary: string) => Uint8Array.from(binary, (char) => char.charCodeAt(0))

// the ways one pasted secret can be meant. a wrong reading cannot verify by accident
function secretReadings(text: string): Array<{ bytes: Uint8Array; note: string | null }> {
  const encoder = new TextEncoder()
  const readings: Array<{ bytes: Uint8Array; note: string | null }> = [
    { bytes: encoder.encode(text), note: null },
  ]
  const trimmed = text.trim()
  if (trimmed !== text) {
    readings.push({
      bytes: encoder.encode(trimmed),
      note: "It matches without the space or line break around the secret you pasted.",
    })
  }
  const base64 = trimmed.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "")
  if (/^[A-Za-z0-9+/]{4,}={0,2}$/.test(base64)) {
    try {
      const bytes = bytesOf(atob(base64.replace(/=+$/, "")))
      readings.push({ bytes, note: "It matches when the secret is decoded from Base64 first." })
    } catch {
      // not base64 after all
    }
  }
  if (/^(?:[0-9a-f]{2}){8,}$/i.test(trimmed)) {
    const bytes = Uint8Array.from(trimmed.match(/../g)!, (pair) => parseInt(pair, 16))
    readings.push({ bytes, note: "It matches when the secret is decoded from hex first." })
  }
  return readings
}

// defaults from tutorials, frameworks and jwt.io, which attackers try first
const COMMON_SECRETS = [
  "secret",
  "your-256-bit-secret",
  "a-string-secret-at-least-256-bits-long",
  "your-384-bit-secret",
  "your-512-bit-secret",
  "secretkey",
  "secret-key",
  "secret_key",
  "mysecret",
  "my-secret",
  "mysecretkey",
  "supersecret",
  "super-secret",
  "supersecretkey",
  "jwt",
  "jwtsecret",
  "jwt-secret",
  "jwt_secret",
  "JWT_SECRET",
  "changeme",
  "change-me",
  "password",
  "123456",
  "12345678",
  "admin",
  "test",
  "key",
  "token",
  "dev",
  "default",
  "example_key",
  "shhhhh",
  "keyboard cat",
  "your_jwt_secret",
  "your-secret-key",
  "your_secret_key",
]

// null when none of them fits, undefined when there was nothing to try them on
export async function guessSecret(
  jwt: Pick<DecodedJwt, "token" | "alg" | "signature">
): Promise<string | null | undefined> {
  if (!isHmacAlg(jwt.alg) || !jwt.signature || !globalThis.crypto?.subtle) return undefined
  const data = new TextEncoder().encode(jwt.token.slice(0, jwt.token.lastIndexOf(".")))
  let signature: Uint8Array<ArrayBuffer>
  try {
    signature = bytesOf(atob(jwt.signature.replace(/-/g, "+").replace(/_/g, "/")))
  } catch {
    return undefined
  }
  const algorithm = { name: "HMAC", hash: `SHA-${jwt.alg!.slice(2)}` }
  for (const secret of COMMON_SECRETS) {
    const raw = new TextEncoder().encode(secret)
    const key = await crypto.subtle.importKey("raw", raw, algorithm, false, ["verify"])
    if (await crypto.subtle.verify("HMAC", key, signature, data)) return secret
  }
  return null
}

function derLength(length: number): number[] {
  if (length < 128) return [length]
  const bytes: number[] = []
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 255)
  return [128 | bytes.length, ...bytes]
}

// web crypto only takes the outer wrapping, so the bare rsa form openssl also writes gets one
function wrapPkcs1(pem: string): string {
  const inner = bytesOf(atob(pem.replace(/-----[^-]+-----|\s/g, "")))
  const algorithm = [48, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0]
  const bits = [3, ...derLength(inner.length + 1), 0, ...inner]
  const all = [48, ...derLength(algorithm.length + bits.length), ...algorithm, ...bits]
  const body = btoa(all.map((byte) => String.fromCharCode(byte)).join(""))
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`
}

function joseCode(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined
}

function joseMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const NO_MATCH =
  "The signature does not match. Either the token was changed after it was signed, or it was signed with a different key."

async function firstThatVerifies<T extends { bytes: Uint8Array }>(
  token: string,
  alg: string,
  readings: T[]
): Promise<T | null> {
  for (const reading of readings) {
    if (reading.bytes.length === 0) continue
    try {
      await compactVerify(token, reading.bytes, { algorithms: [alg] })
      return reading
    } catch (error) {
      if (joseCode(error) !== "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") throw error
    }
  }
  return null
}

// everything runs on web crypto in this tab; nothing here may touch the network, a jwks url included
export async function verifyJwtSignature(
  jwt: Pick<DecodedJwt, "token" | "alg" | "kid">,
  keyText: string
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
    case "url":
      return fail(
        "That is a URL. This page never fetches keys: open the JWKS URL yourself and paste the JSON it returns."
      )
    case "bad-json":
      if (/"jwks_uri"\s*:/.test(keyText)) {
        return fail(
          "That is the issuer's discovery document. Open the address in its jwks_uri and paste the JSON it returns."
        )
      }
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
      const readings = secretReadings(keyText)
      const found = await firstThatVerifies(jwt.token, alg, readings)
      if (!found) return fail(NO_MATCH, false, true)
      if (found.note) warnings.push(found.note)
      // rfc 7518 3.2: the key must be at least as long as the hash output
      const minimum = Number(alg.slice(2)) / 8
      if (found.bytes.length < minimum) {
        warnings.push(
          `The secret is ${found.bytes.length} bytes and ${alg} needs at least ${minimum} (RFC 7518). A short one can be guessed offline from any one token.`
        )
      }
    } else if (kind === "spki" || kind === "x509" || kind === "pkcs1") {
      let key: CryptoKey
      try {
        const pem = keyText.trim()
        if (kind === "x509") key = await importX509(pem, alg)
        else key = await importSPKI(kind === "pkcs1" ? wrapPkcs1(pem) : pem, alg)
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
      const parsed = JSON.parse(keyText) as JSONWebKeySet | JWK[]
      const set = Array.isArray(parsed) ? { keys: parsed } : parsed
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
      return fail(NO_MATCH, false, true)
    }
    if (code === "ERR_JWKS_NO_MATCHING_KEY") {
      return fail(
        `No key in the set fits this token: none has ${kid ? `kid "${kid}" and ` : ""}a key type usable for ${alg}.`
      )
    }
    if (code === "ERR_JWKS_MULTIPLE_MATCHING_KEYS") {
      return fail(
        `More than one key in the set fits ${kid ? `kid "${kid}"` : "this token"}, and none of them verifies it.`,
        false,
        true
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
