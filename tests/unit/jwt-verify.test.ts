import { generateKeyPairSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { exportJWK, exportSPKI, generateKeyPair, importPKCS8, SignJWT } from "jose"
import {
  classifyKey,
  guessSecret,
  inspectJwt,
  normalizeTokenInput,
  readKeyFile,
  verifyJwtSignature,
  type VerifyOutcome,
} from "@/lib/jwt-decode"

// real keys and real signatures through jose and node's web crypto; nothing here is mocked

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)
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

const verify = (token: string, key: string) => verifyJwtSignature(jwtOf(token), key)
const notes = (outcome: VerifyOutcome) =>
  outcome.status === "valid" ? outcome.warnings.join(" ") : "did not verify"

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

  it("works out a base64, base64url or hex secret and says which it was", async () => {
    const bytes = new Uint8Array(32).map((_, i) => i * 7)
    const token = await signed("HS256", bytes)
    const written = Buffer.from(bytes)
    expect(notes(await verify(token, written.toString("base64")))).toMatch(/decoded from Base64/)
    expect(notes(await verify(token, written.toString("base64url")))).toMatch(/decoded from Base64/)
    expect(notes(await verify(token, written.toString("hex")))).toMatch(/decoded from hex/)
  })

  it("reads a secret as text before anything else", async () => {
    const text = "c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0"
    expect(notes(await verify(await signed("HS256", new TextEncoder().encode(text)), text))).toBe(
      ""
    )
  })

  it("forgives the line break a copied secret ends with, and says so", async () => {
    const outcome = await verify(await signed("HS256", secret), `${SECRET}\n`)
    expect(notes(outcome)).toMatch(/without the space or line break/)
  })

  it("names a secret everyone knows, and none for a real one", async () => {
    const weak = await signed("HS256", new TextEncoder().encode("your-256-bit-secret"))
    expect(await guessSecret(jwtOf(weak))).toBe("your-256-bit-secret")
    expect(await guessSecret(jwtOf(await signed("HS256", secret)))).toBeNull()
    const { privateKey } = await generateKeyPair("RS256")
    expect(await guessSecret(jwtOf(await signed("RS256", privateKey)))).toBeUndefined()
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

  it("reads a bare list of keys, and points from a discovery document to the keys", async () => {
    const pair = await generateKeyPair("ES256", { extractable: true })
    const token = await signed("ES256", pair.privateKey)
    const list = JSON.stringify([await exportJWK(pair.publicKey)])
    expect((await verify(token, list)).status).toBe("valid")
    const discovery = '{"issuer":"https://id.example","jwks_uri":"https://id.example/keys"}'
    expect(reason(await verify(token, discovery))).toMatch(/discovery document/)
  })

  it("tells a check that failed from one that could not run", async () => {
    const pair = await generateKeyPair("ES256", { extractable: true })
    const token = await signed("ES256", pair.privateKey)
    const jwk = JSON.stringify(await exportJWK(pair.publicKey))
    expect(await verify(tamper(token), jwk)).toMatchObject({ mismatch: true })
    expect(await verify(token, "https://id.example/keys")).toMatchObject({ mismatch: false })
    expect(await verify(token, '{"keys":[]}')).toMatchObject({ mismatch: false })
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

  it("takes the bare rsa pem openssl also writes", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    const pem = publicKey.export({ type: "pkcs1", format: "pem" }) as string
    expect(pem).toContain("BEGIN RSA PUBLIC KEY")
    const key = await importPKCS8(
      privateKey.export({ type: "pkcs8", format: "pem" }) as string,
      "RS256"
    )
    expect((await verify(await signed("RS256", key), pem)).status).toBe("valid")
    const broken = "-----BEGIN RSA PUBLIC KEY-----\nMIIB\n-----END RSA PUBLIC KEY-----"
    expect(reason(await verify(await signed("RS256", key), broken))).toMatch(/could not be used/)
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

describe("key files", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "pem" }).toString()

  it("reads bare der as the pem it stands for, and it verifies", async () => {
    const token = await signed("RS256", await importPKCS8(pkcs8, "RS256"))
    for (const [type, kind] of [
      ["spki", "spki"],
      ["pkcs1", "pkcs1"],
    ] as const) {
      const text = readKeyFile(publicKey.export({ type, format: "der" }))
      expect(classifyKey(text)).toBe(kind)
      expect((await verify(token, text)).status).toBe("valid")
    }
  })

  it("knows a certificate and a private key by their shape", () => {
    const pem = readFileSync("tests/fixtures/x509/leaf.pem", "utf8")
    const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ""), "base64")
    expect(readKeyFile(der)).toBe(pem.trim().replace(/\r/g, ""))
    for (const type of ["pkcs8", "pkcs1"] as const) {
      expect(classifyKey(readKeyFile(privateKey.export({ type, format: "der" })))).toBe("private")
    }
  })

  it("leaves a text file as it is, even one that starts with the same byte", () => {
    expect(readKeyFile(Buffer.from("0123456789abcdef\n"))).toBe("0123456789abcdef")
    expect(readKeyFile(Buffer.from('{"keys":[]}'))).toBe('{"keys":[]}')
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
