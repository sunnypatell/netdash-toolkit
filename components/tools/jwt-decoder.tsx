"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import {
  Key,
  XCircle,
  AlertTriangle,
  Clock,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  ShieldX,
  Pause,
  Play,
  Lock,
} from "lucide-react"
import { ToolHeader } from "@/components/ui/tool-header"
import { CopyButton } from "@/components/ui/copy-button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  classifyKey,
  clockFindings,
  DEFAULT_LEEWAY_SECONDS,
  inspectJwt,
  isHmacAlg,
  KEY_KIND_LABELS,
  parseLeeway,
  timeClaimLabel,
  verifyJwtSignature,
  type DecodedJwt,
  type VerifyOutcome,
} from "@/lib/jwt-decode"

const REGISTERED_CLAIMS = ["iss", "sub", "aud", "exp", "nbf", "iat", "jti"]

function formatDate(date: Date) {
  return date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "medium" })
}

function timeToneClasses(state: DecodedJwt["time"]["state"]) {
  switch (state) {
    case "expired":
      return {
        box: "bg-destructive-surface",
        icon: "text-destructive",
        text: "text-destructive",
      }
    case "not-yet-valid":
      return {
        box: "bg-warning-surface",
        icon: "text-warning",
        text: "text-warning",
      }
    case "active":
      return {
        box: "bg-success-surface",
        icon: "text-success",
        text: "text-success",
      }
    default:
      return {
        box: "bg-muted/50",
        icon: "text-muted-foreground",
        text: "text-muted-foreground",
      }
  }
}

// the verdict is async and the key is typed, so speech waits for the result to settle
function useSettledText(text: string, delayMs = 700): string {
  const [settled, setSettled] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setSettled(text), delayMs)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [text, delayMs])
  return settled
}

export function JWTDecoder() {
  const [token, setToken] = useState("")
  // ticks the countdown; without it the remaining time froze at paste time
  const [now, setNow] = useState(() => Date.now())

  // the key, like the token, stays in component state: nothing secret goes into the url
  const [keyText, setKeyText] = useState("")
  const [secretIsBase64, setSecretIsBase64] = useState(false)
  const [leewayText, setLeewayText] = useState(String(DEFAULT_LEEWAY_SECONDS))
  const [verification, setVerification] = useState<{
    input: string
    outcome: VerifyOutcome
  } | null>(null)

  const result = useMemo(() => inspectJwt(token, now), [token, now])
  const decoded = result.ok ? result.jwt : null
  const error = !result.ok && result.error.code !== "empty" ? result.error : null
  const hasTimeClaim = decoded !== null && decoded.time.state !== "no-time-claims"

  // sc 2.2.2: the countdown updates indefinitely, so it needs a stop
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (!hasTimeClaim || paused) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [hasTimeClaim, paused])

  // decoded is rebuilt every tick, so the verify effect keys on these strings instead
  const verifyToken = decoded?.token ?? ""
  const verifyAlg = decoded?.alg ?? null
  const verifyKid = decoded?.kid ?? null
  const keyKind = classifyKey(keyText)
  const verifyInput =
    verifyToken && keyKind !== "none" ? JSON.stringify([verifyToken, keyText, secretIsBase64]) : ""

  useEffect(() => {
    if (!verifyInput) return
    let cancelled = false
    const id = setTimeout(() => {
      void verifyJwtSignature({ token: verifyToken, alg: verifyAlg, kid: verifyKid }, keyText, {
        secretEncoding: secretIsBase64 ? "base64" : "utf8",
      }).then((outcome) => {
        if (!cancelled) setVerification({ input: verifyInput, outcome })
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(id)
    }
  }, [verifyInput, verifyToken, verifyAlg, verifyKid, keyText, secretIsBase64])

  // an answer for an earlier token or key is never shown as the answer for this one
  const outcome = verification && verification.input === verifyInput ? verification.outcome : null
  const checking = verifyInput !== "" && outcome === null
  const failed = outcome?.status === "invalid"
  const reason = outcome?.status === "invalid" ? outcome.reason : null

  const leeway = parseLeeway(leewayText)
  const leewayError = "error" in leeway ? leeway.error : null
  const findings =
    decoded && "seconds" in leeway ? clockFindings(decoded.payload, now, leeway.seconds) : []
  const skewWarnings = findings.filter((f) => f.beyondLeeway)
  const skewNotes = findings.filter((f) => !f.beyondLeeway)

  const announcement = useSettledText(
    outcome === null
      ? ""
      : outcome.status === "valid"
        ? `Signature verified with the pasted ${KEY_KIND_LABELS[outcome.keyKind]}. ${outcome.warnings.join(" ")}`
        : `Verification failed. ${outcome.reason}`
  )

  const keyDescribedBy = ["jwt-key-hint", failed ? "jwt-verify-reason" : null]
    .filter(Boolean)
    .join(" ")

  const loadSample = () => {
    setNow(Date.now())
    setToken(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjE3MDAwMDAwMDAsInJvbGUiOiJhZG1pbiIsImVtYWlsIjoiam9obkBleGFtcGxlLmNvbSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"
    )
  }

  const customClaims = decoded
    ? Object.keys(decoded.payload).filter((k) => !REGISTERED_CLAIMS.includes(k))
    : []

  const tone = decoded ? timeToneClasses(decoded.time.state) : null
  const algLabel = decoded?.alg ?? "this token's alg"

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Key}
        title="JWT Decoder"
        description="Decode a JSON Web Token, inspect its claims, and verify its signature locally with a secret, a PEM public key or a JWKS"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle>JWT Token</CardTitle>
                  <CardDescription>
                    Paste a compact JWS, with or without its &quot;Bearer&quot; prefix
                  </CardDescription>
                </div>
                {decoded && (
                  <div className="flex flex-col items-end gap-1">
                    {outcome?.status === "valid" ? (
                      <Badge variant="success" className="gap-1">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Signature verified
                      </Badge>
                    ) : failed ? (
                      <Badge variant="destructive" className="gap-1">
                        <ShieldX className="h-3 w-3" aria-hidden="true" />
                        Verification failed
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1">
                        <ShieldQuestion className="h-3 w-3" aria-hidden="true" />
                        {checking ? "Checking signature" : "Signature not verified"}
                      </Badge>
                    )}
                    <Badge
                      variant={
                        decoded.time.state === "expired"
                          ? "destructive"
                          : decoded.time.state === "active"
                            ? "success"
                            : "secondary"
                      }
                    >
                      {decoded.time.state === "expired"
                        ? "Expired"
                        : decoded.time.state === "not-yet-valid"
                          ? "Not yet valid"
                          : decoded.time.state === "active"
                            ? "Within time window"
                            : "No time claims"}
                    </Badge>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <Textarea
                value={token}
                onChange={(e) => {
                  setNow(Date.now())
                  setToken(e.target.value)
                }}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                className="h-32 resize-none font-mono text-sm"
                aria-label="JWT token"
                spellCheck={false}
                aria-invalid={error !== null}
                aria-describedby={error ? "jwt-token-error" : undefined}
              />

              {error && (
                <Alert variant="destructive">
                  <XCircle className="h-4 w-4" />
                  <AlertDescription id="jwt-token-error">{error.message}</AlertDescription>
                </Alert>
              )}

              {decoded?.strippedPrefix && (
                <p className="text-muted-foreground text-xs">
                  Removed the &quot;{decoded.strippedPrefix}&quot; prefix and decoded the token
                  after it.
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={loadSample}>
                  Load Sample
                </Button>
                <Button variant="outline" size="sm" onClick={() => setToken("")}>
                  Clear
                </Button>
              </div>

              {decoded && tone && (
                <div className={`rounded-lg p-3 ${tone.box}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className={`h-4 w-4 ${tone.icon}`} />
                      <span className={`text-sm font-medium ${tone.text}`}>
                        {timeClaimLabel(decoded.time)}
                      </span>
                    </div>
                    {hasTimeClaim && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPaused((v) => !v)}
                        aria-pressed={paused}
                      >
                        {paused ? (
                          <Play className="mr-1 h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Pause className="mr-1 h-4 w-4" aria-hidden="true" />
                        )}
                        {paused ? "Resume countdown" : "Pause countdown"}
                      </Button>
                    )}
                  </div>
                  <div className="text-muted-foreground mt-1 space-y-0.5 text-xs">
                    {decoded.time.notBefore && (
                      <p>Not before (nbf): {formatDate(decoded.time.notBefore)}</p>
                    )}
                    {decoded.time.expiresAt && (
                      <p>Expires (exp): {formatDate(decoded.time.expiresAt)}</p>
                    )}
                    {decoded.time.issuedAt && (
                      <p>Issued at (iat): {formatDate(decoded.time.issuedAt)}</p>
                    )}
                    {skewNotes.map((finding) => (
                      <p key={finding.claim}>{finding.message}</p>
                    ))}
                    {decoded.time.state === "no-time-claims" && (
                      <p>
                        This token carries no exp and no nbf, so it never expires on its own. Only
                        the issuer can revoke it.
                      </p>
                    )}
                  </div>
                  {decoded.time.malformed.length > 0 && (
                    <p className="text-warning mt-1 text-xs">
                      Ignored non-numeric time claim(s): {decoded.time.malformed.join(", ")}
                    </p>
                  )}
                </div>
              )}

              {skewWarnings.length > 0 && (
                <Alert variant="warning">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription className="text-foreground space-y-1">
                    {skewWarnings.map((finding) => (
                      <p key={finding.claim}>{finding.message}</p>
                    ))}
                  </AlertDescription>
                </Alert>
              )}

              {decoded?.algIsNone && (
                <Alert variant="destructive">
                  <ShieldAlert className="h-4 w-4" />
                  <AlertDescription>
                    <strong>alg: &quot;none&quot;</strong> - this token is unsigned. Anyone can
                    forge one. Servers must reject &quot;none&quot; outright rather than treat it as
                    a valid algorithm.
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lock className="h-4 w-4" aria-hidden="true" />
                Verify Signature
              </CardTitle>
              <CardDescription>
                Runs in this tab with Web Crypto. The key is never sent anywhere, saved, or written
                to the URL, and a JWKS URL is never fetched: paste the JSON it returns instead.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="jwt-verify-key">Verification key</Label>
                <Textarea
                  id="jwt-verify-key"
                  value={keyText}
                  onChange={(e) => setKeyText(e.target.value)}
                  placeholder={
                    decoded && !isHmacAlg(decoded.alg)
                      ? '-----BEGIN PUBLIC KEY-----, a JWK, or {"keys": [...]}'
                      : "The shared secret, a PEM public key, a JWK or a JWKS"
                  }
                  className="h-28 resize-y font-mono text-xs"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={outcome?.status === "invalid" && outcome.keyProblem}
                  aria-describedby={keyDescribedBy}
                />
                <p id="jwt-key-hint" className="text-muted-foreground text-xs">
                  {keyKind === "none"
                    ? decoded && isHmacAlg(decoded.alg)
                      ? `${algLabel} is an HMAC: paste the shared secret it was signed with.`
                      : decoded
                        ? `${algLabel}: paste the issuer's public key as PEM, a JWK, or the JWKS JSON.`
                        : "HS256/384/512 take the shared secret; RS, PS, ES and EdDSA take a PEM public key, a JWK or a JWKS."
                    : `Read as: ${KEY_KIND_LABELS[keyKind]}.`}
                </p>
              </div>

              {keyKind === "secret" && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="jwt-secret-base64"
                    checked={secretIsBase64}
                    onCheckedChange={(checked) => setSecretIsBase64(checked === true)}
                  />
                  <Label htmlFor="jwt-secret-base64" className="text-sm font-normal">
                    The secret is base64 or base64url encoded
                  </Label>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="jwt-leeway">Clock-skew leeway (seconds)</Label>
                <Input
                  id="jwt-leeway"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={86400}
                  className="w-32 font-mono"
                  value={leewayText}
                  onChange={(e) => setLeewayText(e.target.value)}
                  aria-invalid={leewayError !== null}
                  aria-describedby={
                    leewayError ? "jwt-leeway-error jwt-leeway-hint" : "jwt-leeway-hint"
                  }
                />
                <p id="jwt-leeway-hint" className="text-muted-foreground text-xs">
                  How far iat and nbf may run ahead of this device&apos;s clock before they are
                  flagged. exp is still read strictly.
                </p>
                {leewayError && (
                  <p id="jwt-leeway-error" className="text-destructive text-sm">
                    {leewayError}
                  </p>
                )}
              </div>

              {decoded && outcome?.status === "valid" && (
                <div className="space-y-1">
                  <Badge variant="success" className="gap-1">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Signature verified
                  </Badge>
                  <p className="text-muted-foreground text-sm">
                    Checked as {outcome.alg} against the pasted {KEY_KIND_LABELS[outcome.keyKind]}.
                  </p>
                  {outcome.warnings.map((warning) => (
                    <p key={warning} className="text-warning text-sm">
                      {warning}
                    </p>
                  ))}
                </div>
              )}

              {decoded && failed && (
                <div className="space-y-1">
                  <Badge variant="destructive" className="gap-1">
                    <ShieldX className="h-3 w-3" aria-hidden="true" />
                    Verification failed
                  </Badge>
                  {reason && (
                    <p id="jwt-verify-reason" className="text-destructive text-sm">
                      {reason}
                    </p>
                  )}
                </div>
              )}

              {decoded && checking && (
                <p className="text-muted-foreground text-sm">Checking the signature...</p>
              )}

              {/* the badges above are not live; this speaks the verdict once it settles */}
              <span role="status" className="sr-only">
                {announcement}
              </span>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          {decoded ? (
            <>
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle>Header</CardTitle>
                    <CopyButton
                      value={JSON.stringify(decoded.header, null, 2)}
                      label="header json"
                      size="sm"
                    />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="bg-muted/50 rounded-lg p-3">
                    <pre className="overflow-x-auto font-mono text-sm">
                      {JSON.stringify(decoded.header, null, 2)}
                    </pre>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant={decoded.algIsNone ? "destructive" : "secondary"}>
                      alg: {decoded.alg ?? "missing"}
                    </Badge>
                    <Badge variant="secondary">typ: {decoded.typ ?? "absent"}</Badge>
                    {decoded.kid && <Badge variant="outline">kid: {decoded.kid}</Badge>}
                    {decoded.crit && (
                      <Badge variant="outline">crit: {decoded.crit.join(", ")}</Badge>
                    )}
                  </div>
                  {decoded.alg === null && (
                    <p className="text-muted-foreground mt-2 text-xs">
                      No alg in the header. A compliant JWS always declares one.
                    </p>
                  )}
                  {(decoded.kid || decoded.crit) && (
                    <p className="text-muted-foreground mt-2 text-xs">
                      {decoded.kid && `kid selects which key of the issuer's set signed this. `}
                      {decoded.crit &&
                        `crit lists extensions a verifier must understand or reject. `}
                      Both are only meaningful against alg {decoded.alg ?? "(missing)"}.
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle>Payload</CardTitle>
                    <CopyButton
                      value={JSON.stringify(decoded.payload, null, 2)}
                      label="payload json"
                      size="sm"
                    />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="bg-muted/50 rounded-lg p-3">
                    <pre className="overflow-x-auto font-mono text-sm">
                      {JSON.stringify(decoded.payload, null, 2)}
                    </pre>
                  </div>

                  <div className="mt-3 space-y-2">
                    {typeof decoded.payload.iss === "string" && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Issuer (iss):</span>{" "}
                        <span className="font-mono">{decoded.payload.iss}</span>
                      </div>
                    )}
                    {typeof decoded.payload.sub === "string" && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Subject (sub):</span>{" "}
                        <span className="font-mono">{decoded.payload.sub}</span>
                      </div>
                    )}
                    {decoded.audience.length > 0 && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Audience (aud):</span>{" "}
                        <span className="font-mono">{decoded.audience.join(", ")}</span>
                      </div>
                    )}
                    {decoded.jwtId && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">JWT ID (jti):</span>{" "}
                        <span className="font-mono">{decoded.jwtId}</span>
                      </div>
                    )}
                    {decoded.time.issuedAt && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Issued At (iat):</span>{" "}
                        <span className="font-mono">{formatDate(decoded.time.issuedAt)}</span>
                      </div>
                    )}
                    {decoded.time.notBefore && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Not Before (nbf):</span>{" "}
                        <span className="font-mono">{formatDate(decoded.time.notBefore)}</span>
                      </div>
                    )}
                    {decoded.time.expiresAt && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Expires (exp):</span>{" "}
                        <span className="font-mono">{formatDate(decoded.time.expiresAt)}</span>
                      </div>
                    )}
                    {customClaims.length > 0 && (
                      <div className="text-sm">
                        <span className="text-muted-foreground">Custom claims:</span>{" "}
                        <span className="font-mono">{customClaims.join(", ")}</span>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle>Signature</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="bg-muted/50 rounded-lg p-3">
                    <p className="font-mono text-sm break-all">
                      {decoded.signature || "(empty - unsigned token)"}
                    </p>
                  </div>
                  {/* not an Alert: its role would speak on every verdict change, twice with the status above */}
                  <div className="mt-3 flex items-start gap-3 rounded-lg border p-3 text-sm">
                    <AlertTriangle
                      className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p className="text-muted-foreground">
                      {outcome?.status === "valid"
                        ? "The signature matches the pasted key: the header and payload are exactly what that key's holder signed. That says nothing about exp, nbf or aud, which a verifier checks separately."
                        : failed
                          ? "This signature did not verify against the pasted key. The reason is under Verify Signature."
                          : "Nothing here has checked this signature yet. Paste the shared secret or the issuer's public key under Verify Signature; until then a decoded token proves nothing."}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="flex h-64 items-center justify-center">
                <div className="text-center">
                  <Key className="text-muted-foreground mx-auto mb-4 h-12 w-12" />
                  <p className="text-muted-foreground">Paste a JWT token to decode it</p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Common JWT Claims</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {[
              { claim: "iss", name: "Issuer", desc: "Who created the token" },
              { claim: "sub", name: "Subject", desc: "The user the token represents" },
              { claim: "aud", name: "Audience", desc: "Intended recipient(s)" },
              { claim: "exp", name: "Expiration", desc: "When the token expires" },
              { claim: "nbf", name: "Not Before", desc: "Token not valid before this time" },
              { claim: "iat", name: "Issued At", desc: "When the token was created" },
              { claim: "jti", name: "JWT ID", desc: "Unique identifier for the token" },
              { claim: "alg", name: "Algorithm", desc: "Header: how the token was signed" },
              { claim: "kid", name: "Key ID", desc: "Header: which signing key was used" },
            ].map((item) => (
              <div key={item.claim} className="rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="font-mono">
                    {item.claim}
                  </Badge>
                  <span className="text-sm font-medium">{item.name}</span>
                </div>
                <p className="text-muted-foreground mt-1 text-xs">{item.desc}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
