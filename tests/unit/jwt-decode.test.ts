import { describe, expect, it } from "vitest"
import {
  formatTokenLifetime,
  inspectJwt,
  jwtFindings,
  normalizeTokenInput,
  readTimeClaims,
  timeClaimLabel,
  base64UrlToUtf8,
} from "@/lib/jwt-decode"

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (header: unknown, payload: unknown, sig = "sig") =>
  `${b64(header)}.${b64(payload)}.${sig}`

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)
const secs = (ms: number) => Math.floor(ms / 1000)

function decoded(t: string, now = NOW) {
  const result = inspectJwt(t, now)
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.message}`)
  return result.jwt
}

function failure(t: string, now = NOW) {
  const result = inspectJwt(t, now)
  if (result.ok) throw new Error("expected failure")
  return result.error
}

describe("time claims never imply validity", () => {
  it("a token with no exp reports no time claims rather than a pass", () => {
    const jwt = decoded(token({ alg: "HS256" }, { sub: "a" }))
    expect(jwt.time.state).toBe("no-time-claims")
    expect(jwt.time.expiresAt).toBeNull()
    expect(timeClaimLabel(jwt.time)).toBe("Never expires")
  })

  it("separates expired, not-yet-valid and active", () => {
    const expired = decoded(token({ alg: "HS256" }, { exp: secs(NOW) - 60 }))
    expect(expired.time.state).toBe("expired")

    const future = decoded(token({ alg: "HS256" }, { nbf: secs(NOW) + 300, exp: secs(NOW) + 600 }))
    expect(future.time.state).toBe("not-yet-valid")

    const active = decoded(token({ alg: "HS256" }, { nbf: secs(NOW) - 10, exp: secs(NOW) + 600 }))
    expect(active.time.state).toBe("active")
  })

  it("nbf is parsed and reported, not silently dropped", () => {
    const jwt = decoded(token({ alg: "HS256" }, { nbf: secs(NOW) + 120 }))
    expect(jwt.time.notBefore?.getTime()).toBe((secs(NOW) + 120) * 1000)
    expect(jwt.time.msUntilValid).toBe(120_000)
    expect(timeClaimLabel(jwt.time)).toMatch(/not valid for another/i)
  })

  it("exp exactly now counts as expired", () => {
    expect(decoded(token({ alg: "HS256" }, { exp: secs(NOW) })).time.state).toBe("expired")
  })

  it("flags non-numeric time claims instead of trusting them", () => {
    const jwt = decoded(token({ alg: "HS256" }, { exp: "1700000000" }))
    expect(jwt.time.malformed).toEqual(["exp"])
    expect(jwt.time.state).toBe("no-time-claims")
    expect(timeClaimLabel(jwt.time)).toBe("Its expiry is not a number")
  })
})

describe("aud, jti and header extras surface", () => {
  it("normalizes aud from both string and array forms", () => {
    expect(decoded(token({ alg: "HS256" }, { aud: "api" })).audience).toEqual(["api"])
    expect(decoded(token({ alg: "HS256" }, { aud: ["a", "b"] })).audience).toEqual(["a", "b"])
    expect(decoded(token({ alg: "HS256" }, {})).audience).toEqual([])
  })

  it("exposes jti, kid and crit", () => {
    const jwt = decoded(token({ alg: "RS256", kid: "key-1", crit: ["b64"] }, { jti: "abc-123" }))
    expect(jwt.jwtId).toBe("abc-123")
    expect(jwt.kid).toBe("key-1")
    expect(jwt.crit).toEqual(["b64"])
    expect(jwt.alg).toBe("RS256")
  })

  it("flags alg none and a missing alg distinctly", () => {
    expect(decoded(token({ alg: "none" }, { sub: "a" }, "")).algIsNone).toBe(true)
    const noAlg = decoded(token({ typ: "JWT" }, { sub: "a" }))
    expect(noAlg.alg).toBeNull()
    expect(noAlg.algIsNone).toBe(false)
  })
})

describe("errors are specific", () => {
  it("rejects scalar json instead of rendering undefined fields", () => {
    const error = failure("MQ.MQ.x")
    expect(error.code).toBe("not-object")
    expect(error.message).toMatch(/header must be a JSON object/)
    expect(error.message).toMatch(/number 1/)
  })

  it("rejects an array payload", () => {
    const error = failure(token({ alg: "HS256" }, [1, 2, 3]))
    expect(error.code).toBe("not-object")
    expect(error.message).toMatch(/payload must be a JSON object.*array/)
  })

  it("names JWE by its 5 segments", () => {
    const error = failure("a.b.c.d.e")
    expect(error.code).toBe("jwe")
    expect(error.message).toMatch(/JWE/)
    const header = b64({ alg: "RSA-OAEP", enc: "A256GCM", kid: "k1" })
    expect(failure(`${header}.a.b.c.d`).message).toMatch(/RSA-OAEP with A256GCM for key k1/)
  })

  it("reports the real segment count", () => {
    expect(failure("a.b").message).toMatch(/has 2/)
    expect(failure("a.b.c.d").message).toMatch(/has 4/)
  })

  it("distinguishes base64 from json failures", () => {
    expect(failure("!!!.abc.x").code).toBe("base64")
    const badJson = `${Buffer.from("{oops").toString("base64url")}.${b64({})}.x`
    expect(failure(badJson).code).toBe("json")
  })

  it("empty input is not an error message", () => {
    expect(failure("   ").code).toBe("empty")
  })
})

describe("decoding fidelity", () => {
  it("keeps utf-8 claims intact", () => {
    const jwt = decoded(token({ alg: "HS256" }, { name: "José 中文 🎉" }))
    expect(jwt.payload.name).toBe("José 中文 🎉")
  })

  it("base64UrlToUtf8 handles unpadded segments", () => {
    expect(base64UrlToUtf8(Buffer.from("héllo").toString("base64url"))).toBe("héllo")
  })

  it("keeps the raw signature segment", () => {
    expect(decoded(token({ alg: "HS256" }, {}, "abc123")).signature).toBe("abc123")
    expect(decoded(token({ alg: "none" }, {}, "")).signature).toBe("")
  })
})

describe("formatTokenLifetime", () => {
  it("keeps the seconds while they matter", () => {
    expect(formatTokenLifetime(0)).toBe("0 s")
    expect(formatTokenLifetime(40_000)).toBe("40 s")
    expect(formatTokenLifetime(90_000)).toBe("1 min 30 s")
  })

  it("moves to larger units after that", () => {
    expect(formatTokenLifetime(3_661_000)).toBe("1 h 1 min")
    expect(formatTokenLifetime(90_061_000)).toBe("1 day 1 h")
    expect(formatTokenLifetime(5 * 86_400_000)).toBe("5 days")
    expect(formatTokenLifetime(1200 * 86_400_000)).toBe("3 years")
  })

  it("labels a token with 40s left as 40 s, not 0 min", () => {
    const time = readTimeClaims({ exp: secs(NOW) + 40 }, NOW)
    expect(timeClaimLabel(time)).toBe("Expires in 40 s")
  })
})

describe("claims are shown as the token spells them", () => {
  const raw = (header: string, payload: string) =>
    `${Buffer.from(header).toString("base64url")}.${Buffer.from(payload).toString("base64url")}.sig`

  it("does not round a 20 digit id", () => {
    const jwt = decoded(raw('{"alg":"HS256"}', '{"uid":12345678901234567890,"a":{"b":1.10}}'))
    expect(jwt.payloadText).toContain("12345678901234567890")
    expect(jwt.claims[0]).toMatchObject({ name: "uid", text: "12345678901234567890" })
    expect(jwt.claims[1].text).toBe('{"b":1.10}')
  })

  it("explains the registered claims and dates the time ones", () => {
    const jwt = decoded(
      token({ alg: "HS256" }, { exp: secs(NOW), scope: "a b", aud: ["x", "y"], z: 1 })
    )
    expect(jwt.claims.map((claim) => claim.meaning)).toEqual([
      "Expires",
      "What it allows",
      "Audience: who it is meant for",
      null,
    ])
    expect(jwt.claims[0].date?.getTime()).toBe(NOW)
    expect(jwt.claims[2].text).toBe("x, y")
  })
})

describe("finding the token in what was pasted", () => {
  const jwt = token({ alg: "HS256" }, { sub: "a" })

  it("joins a token wrapped over several lines", () => {
    expect(normalizeTokenInput(`${jwt.slice(0, 20)}\n  ${jwt.slice(20)}\n`).token).toBe(jwt)
  })

  it.each([
    ["a json response", `{"access_token":"${jwt}","expires_in":3600}`],
    ["a curl command", `curl -H "Authorization: Bearer ${jwt}" https://example.com`],
    ["a cookie", `session=${jwt}; Path=/`],
    ["a url", `https://example.com/cb#id_token=${jwt}&state=1`],
  ])("pulls it out of %s", (_label, text) => {
    expect(normalizeTokenInput(text)).toMatchObject({ token: jwt, extracted: true })
  })
})

it("says how many other tokens the paste had", () => {
  const [first, second] = ["a", "b"].map((sub) => token({ alg: "HS256" }, { sub }))
  const reply = `{"access_token":"${first}","id_token":"${second}"}`
  expect(normalizeTokenInput(reply)).toMatchObject({ token: first, extracted: true, others: 1 })
  expect(normalizeTokenInput(`${reply}${reply}`).others).toBe(1)
  expect(normalizeTokenInput(`${first}\n${second}`)).toMatchObject({ token: first, others: 1 })
})

it("finds a token whose header was written with line breaks", () => {
  const spaced = `${Buffer.from('{\n "alg":"HS256"}').toString("base64url")}.${b64({ sub: "a" })}.sig`
  expect(normalizeTokenInput(`token=${spaced}; Path=/`).token).toBe(spaced)
})

describe("findings about the token itself", () => {
  const found = (header: unknown, payload: unknown, sig = "sig", guessed: string | null = null) =>
    jwtFindings(decoded(token(header, payload, sig)), NOW, guessed)
  const ids = (...args: Parameters<typeof found>) => found(...args).map((finding) => finding.id)
  const hour = { iat: secs(NOW) - 60, exp: secs(NOW) + 3540 }

  it("says nothing about an ordinary token", () => {
    expect(ids({ alg: "RS256", kid: "2024-key_1" }, hour)).toEqual([])
  })

  it("catches an expiry in milliseconds and still shows the date that was meant", () => {
    const jwt = decoded(token({ alg: "RS256" }, { exp: NOW + 60_000 }))
    expect(jwt.time.milliseconds).toEqual(["exp"])
    expect(jwt.claims[0].date?.getTime()).toBe(NOW + 60_000)
    expect(ids({ alg: "RS256" }, { exp: NOW + 60_000 })).toEqual(["milliseconds"])
    expect(timeClaimLabel(jwt.time)).toMatch(/milliseconds/)
  })

  it("flags unsigned, never expiring and long lived tokens", () => {
    expect(ids({ alg: "none" }, hour, "")).toEqual(["alg-none"])
    expect(ids({ alg: "RS256" }, { sub: "a" })).toEqual(["no-expiry"])
    expect(ids({ alg: "RS256" }, { iat: secs(NOW), exp: secs(NOW) + 90 * 86400 })).toEqual([
      "long-life",
    ])
    expect(ids({ alg: "RS256" }, hour, "")).toEqual(["no-signature"])
  })

  it("names a known secret, and otherwise says what a shared one means", () => {
    expect(found({ alg: "HS256" }, hour, "sig", "secret")[0]).toMatchObject({
      id: "weak-secret",
      severity: "broken",
      title: expect.stringContaining('"secret"'),
    })
    expect(found({ alg: "HS256" }, hour)[0]).toMatchObject({
      id: "shared-secret",
      severity: "info",
    })
  })

  it("flags a header that brings its own key and a key id with a path in it", () => {
    expect(ids({ alg: "RS256", jku: "https://evil.example/jwks" }, hour)).toEqual(["header-key"])
    expect(ids({ alg: "HS256", kid: "../../dev/null" }, hour)).toContain("kid-injection")
    expect(ids({ alg: "HS256", kid: "/etc/passwd" }, hour)).toContain("kid-injection")
    // one base64 key id in 64 starts with a slash, and every dpop proof carries its key
    expect(ids({ alg: "RS256", kid: "/a+b/9w==" }, hour)).toEqual([])
    expect(ids({ alg: "ES256", typ: "dpop+jwt", jwk: {} }, hour)).toEqual([])
  })

  it("only says secrets were tried once they were", () => {
    const jwt = decoded(token({ alg: "HS256" }, hour))
    expect(jwtFindings(jwt, NOW, null)[0].why).toMatch(/were tried here/)
    expect(jwtFindings(jwt, NOW, undefined)[0].why).not.toMatch(/tried/)
  })

  it("flags a claim that is in the token twice", () => {
    const payload = Buffer.from(`{"sub":"a","sub":"b","exp":${hour.exp}}`).toString("base64url")
    const jwt = decoded(`${b64({ alg: "RS256" })}.${payload}.sig`)
    expect(jwtFindings(jwt, NOW, null).map(({ id }) => id)).toEqual(["repeated"])
  })

  it("separates a minute of clock difference from a real problem", () => {
    const ahead = (seconds: number) =>
      found({ alg: "RS256" }, { iat: secs(NOW) + seconds, exp: secs(NOW) + 3600 })[0]
    expect(ahead(30)).toMatchObject({ id: "iat-ahead", severity: "info" })
    expect(ahead(600)).toMatchObject({ id: "iat-ahead", severity: "risk" })
    const later = found({ alg: "RS256" }, { nbf: secs(NOW) + 600, exp: secs(NOW) + 900 })[0]
    expect(later).toMatchObject({ id: "nbf-ahead", severity: "risk" })
  })
})
