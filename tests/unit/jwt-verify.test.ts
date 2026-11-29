import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { exportJWK, exportSPKI, generateKeyPair, SignJWT } from "jose"
import {
  classifyKey,
  clockFindings,
  inspectJwt,
  normalizeTokenInput,
  parseLeeway,
  verifyJwtSignature,
  type VerifyOutcome,
} from "@/lib/jwt-decode"

// real keys and real signatures through jose and node's web crypto; nothing here is mocked

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)
const secs = (ms: number) => Math.floor(ms / 1000)
const SECRET = "a-shared-secret-that-is-32-bytes!"

async function signed(
  alg: string,
  key: CryptoKey | Uint8Array,
  header: Record<string, unknown> = {}
) {
  return new SignJWT({ sub: "user-1", iss: "https://example.com" })
    .setProtectedHeader({ alg, ...header })
    .sign(key)
}

function jwtOf(token: string) {
  const result = inspectJwt(token, NOW)
  if (!result.ok) throw new Error(result.error.message)
  return result.jwt
}

const verify = (token: string, key: string, base64 = false) =>
  verifyJwtSignature(jwtOf(token), key, { secretEncoding: base64 ? "base64" : "utf8" })

function reason(outcome: VerifyOutcome): string {
  if (outcome.status !== "invalid") throw new Error("expected an invalid outcome")
  return outcome.reason
}

// rewrites one claim and keeps the original header and signature, the way a forger would
function tamper(token: string): string {
  const [h, p, s] = token.split(".")
  const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8"))
  const altered = Buffer.from(JSON.stringify({ ...payload, sub: "admin" })).toString("base64url")
  return [h, altered, s].join(".")
}

afterEach(() => vi.restoreAllMocks())

describe("hmac", () => {
  const secret = new TextEncoder().encode(SECRET)

  it("verifies HS256, HS384 and HS512 with the pasted secret", async () => {
    for (const alg of ["HS256", "HS384", "HS512"]) {
      const long = new TextEncoder().encode(SECRET.repeat(2))
      const outcome = await verify(await signed(alg, long), SECRET.repeat(2))
      expect({ alg, status: outcome.status }).toEqual({ alg, status: "valid" })
    }
  })

  it("says a wrong secret and an altered payload both fail to match", async () => {
    const token = await signed("HS256", secret)
    expect(reason(await verify(token, "a-different-secret-also-32-bytes!"))).toMatch(
      /does not match/
    )
    expect(reason(await verify(tamper(token), SECRET))).toMatch(/does not match/)
  })

  it("decodes a base64 or base64url secret when asked to", async () => {
    const bytes = new Uint8Array(32).map((_, i) => i * 7)
    const token = await signed("HS256", bytes)
    const b64 = Buffer.from(bytes).toString("base64")
    const b64url = Buffer.from(bytes).toString("base64url")
    expect((await verify(token, b64, true)).status).toBe("valid")
    expect((await verify(token, b64url, true)).status).toBe("valid")
    expect((await verify(token, b64)).status).toBe("invalid")
    expect(reason(await verify(token, "not base64 at all!", true))).toMatch(/not valid base64/)
  })

  it("verifies a short secret but warns it is under rfc 7518's minimum", async () => {
    const outcome = await verify(await signed("HS256", new TextEncoder().encode("short")), "short")
    expect(outcome.status).toBe("valid")
    if (outcome.status === "valid") expect(outcome.warnings.join(" ")).toMatch(/5 bytes.*32/)
  })

  it("never treats a public key as an hmac secret (alg confusion)", async () => {
    const { publicKey } = await generateKeyPair("RS256", { extractable: true })
    const pem = await exportSPKI(publicKey)
    // a forged HS256 token keyed with the public pem's bytes is exactly the attack
    const forged = await signed("HS256", new TextEncoder().encode(pem.trim()))
    const outcome = await verify(forged, pem)
    expect(outcome.status).toBe("invalid")
    expect(reason(outcome)).toMatch(/HMAC.*shared secret/)
  })
})

describe("public keys", () => {
  it.each(["RS256", "PS256", "ES256", "ES384", "ES512", "EdDSA", "Ed25519"])(
    "%s verifies with an spki pem and with a jwk",
    async (alg) => {
      const pair = await generateKeyPair(alg, { extractable: true })
      const token = await signed(alg, pair.privateKey)
      expect((await verify(token, await exportSPKI(pair.publicKey))).status).toBe("valid")
      const jwk = JSON.stringify(await exportJWK(pair.publicKey))
      expect((await verify(token, jwk)).status).toBe("valid")
      expect(reason(await verify(tamper(token), jwk))).toMatch(/does not match/)
    }
  )

  it("refuses a shared secret for an asymmetric alg and names the key it needs", async () => {
    const { privateKey } = await generateKeyPair("ES256")
    expect(reason(await verify(await signed("ES256", privateKey), SECRET))).toMatch(
      /EC P-256 public key/
    )
  })

  it("explains a key of the wrong family", async () => {
    const rsa = await generateKeyPair("RS256", { extractable: true })
    const ec = await generateKeyPair("ES256")
    const outcome = await verify(
      await signed("ES256", ec.privateKey),
      await exportSPKI(rsa.publicKey)
    )
    expect(outcome.status === "invalid" && outcome.keyProblem).toBe(true)
    expect(reason(outcome)).toMatch(/EC P-256/)
  })

  it("refuses private keys outright", async () => {
    const pair = await generateKeyPair("ES256", { extractable: true })
    const token = await signed("ES256", pair.privateKey)
    const privateJwk = JSON.stringify(await exportJWK(pair.privateKey))
    expect(reason(await verify(token, privateJwk))).toMatch(/private key material/)
    expect(
      reason(await verify(token, "-----BEGIN PRIVATE KEY-----\nMIGH\n-----END PRIVATE KEY-----"))
    ).toMatch(/private key/)
    expect(reason(await verify(token, `{"keys":[${privateJwk}]}`))).toMatch(/private key material/)
  })

  it("points a pkcs#1 pem at the openssl conversion", async () => {
    const { privateKey } = await generateKeyPair("RS256")
    const pem = "-----BEGIN RSA PUBLIC KEY-----\nMIIB\n-----END RSA PUBLIC KEY-----"
    expect(reason(await verify(await signed("RS256", privateKey), pem))).toMatch(/-RSAPublicKey_in/)
  })
})

describe("jwks", () => {
  it("picks the key by kid from a pasted set", async () => {
    const a = await generateKeyPair("RS256", { extractable: true })
    const b = await generateKeyPair("RS256", { extractable: true })
    const set = JSON.stringify({
      keys: [
        { ...(await exportJWK(a.publicKey)), kid: "a" },
        { ...(await exportJWK(b.publicKey)), kid: "b" },
      ],
    })
    expect((await verify(await signed("RS256", b.privateKey, { kid: "b" }), set)).status).toBe(
      "valid"
    )
    expect(reason(await verify(await signed("RS256", b.privateKey, { kid: "c" }), set))).toMatch(
      /kid "c"/
    )
  })

  it("tries every candidate when the token carries no kid", async () => {
    const a = await generateKeyPair("ES256", { extractable: true })
    const b = await generateKeyPair("ES256", { extractable: true })
    const set = JSON.stringify({
      keys: [await exportJWK(a.publicKey), await exportJWK(b.publicKey)],
    })
    expect((await verify(await signed("ES256", b.privateKey), set)).status).toBe("valid")
    const stranger = await generateKeyPair("ES256")
    expect(reason(await verify(await signed("ES256", stranger.privateKey), set))).toMatch(
      /More than one key/
    )
  })

  it("never fetches: a pasted jwks url is refused and no request is made", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { privateKey } = await generateKeyPair("RS256")
    const outcome = await verify(
      await signed("RS256", privateKey),
      "https://example.com/.well-known/jwks.json"
    )
    expect(reason(outcome)).toMatch(/never fetches keys/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("keeps the remote jwks helper out of the module entirely", () => {
    const source = readFileSync("lib/jwt-decode.ts", "utf8")
    expect(source).not.toMatch(/createRemoteJWKSet|\bfetch\s*\(/)
  })
})

describe("tokens that cannot be verified", () => {
  it("says alg none has nothing to verify", async () => {
    const token = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from("{}").toString("base64url")}.`
    expect(reason(await verify(token, SECRET))).toMatch(/nothing to verify/)
  })

  it("names an alg it does not verify", async () => {
    const token = `${Buffer.from('{"alg":"HS1"}').toString("base64url")}.${Buffer.from("{}").toString("base64url")}.x`
    expect(reason(await verify(token, SECRET))).toMatch(/HS1 is not one this page verifies/)
  })
})

describe("pasted input", () => {
  it("strips a Bearer scheme, any case, with or without the header name", () => {
    for (const prefix of [
      "Bearer ",
      "bearer  ",
      "Authorization: Bearer ",
      "authorization:bearer ",
    ]) {
      const { token, strippedPrefix } = normalizeTokenInput(`${prefix}eyJ.a.b`)
      expect({ prefix, token }).toEqual({ prefix, token: "eyJ.a.b" })
      expect(strippedPrefix).toMatch(/bearer$/i)
    }
    expect(normalizeTokenInput("eyJ.a.b").strippedPrefix).toBeNull()
  })

  it("decodes a token pasted with its Bearer scheme", async () => {
    const token = await signed("HS256", new TextEncoder().encode(SECRET))
    const jwt = jwtOf(`Bearer ${token}`)
    expect(jwt.token).toBe(token)
    expect(jwt.strippedPrefix).toBe("Bearer")
    expect((await verifyJwtSignature(jwt, SECRET)).status).toBe("valid")
  })

  it("tells each kind of key apart", () => {
    expect(classifyKey("")).toBe("none")
    expect(classifyKey("hunter2")).toBe("secret")
    expect(classifyKey("-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----")).toBe("spki")
    expect(classifyKey("-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----")).toBe("x509")
    expect(classifyKey("-----BEGIN EC PRIVATE KEY-----")).toBe("private")
    expect(classifyKey('{"kty":"EC"}')).toBe("jwk")
    expect(classifyKey('{"keys":[]}')).toBe("jwks")
    expect(classifyKey('{"nope":1}')).toBe("bad-json")
    expect(classifyKey("https://example.com/jwks.json")).toBe("url")
  })
})

describe("clock skew", () => {
  it("warns when iat is in the future past the leeway, and only notes it inside", () => {
    const [beyond] = clockFindings({ iat: secs(NOW) + 300 }, NOW, 60)
    expect(beyond).toMatchObject({ claim: "iat", beyondLeeway: true })
    expect(beyond.message).toMatch(/5m 0s from now, past the 60s leeway/)
    const [inside] = clockFindings({ iat: secs(NOW) + 30 }, NOW, 60)
    expect(inside).toMatchObject({ claim: "iat", beyondLeeway: false })
  })

  it("warns when nbf is not reached, measured against the leeway", () => {
    expect(clockFindings({ nbf: secs(NOW) + 120 }, NOW, 60)[0]).toMatchObject({
      claim: "nbf",
      beyondLeeway: true,
    })
    expect(clockFindings({ nbf: secs(NOW) + 120 }, NOW, 300)[0].beyondLeeway).toBe(false)
    // a zero leeway makes any future nbf a rejection
    expect(clockFindings({ nbf: secs(NOW) + 1 }, NOW, 0)[0].beyondLeeway).toBe(true)
  })

  it("says nothing about claims already in the past or not numbers", () => {
    expect(clockFindings({ iat: secs(NOW) - 10, nbf: secs(NOW) - 10 }, NOW, 60)).toEqual([])
    expect(clockFindings({ iat: "soon" }, NOW, 60)).toEqual([])
  })

  it("accepts whole seconds from 0 to a day and rejects the rest", () => {
    expect(parseLeeway("60")).toEqual({ seconds: 60 })
    expect(parseLeeway("0")).toEqual({ seconds: 0 })
    for (const bad of ["", "-1", "1.5", "abc", "86401"]) {
      expect({ bad, result: "error" in parseLeeway(bad) }).toEqual({ bad, result: true })
    }
  })
})
