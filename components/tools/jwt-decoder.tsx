"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Key, Pause, Play, ShieldCheck, ShieldQuestion, ShieldX, X } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { OpenFiles, useFileDrop } from "@/components/tools/shared/files"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  KEY_KIND_LABELS,
  classifyKey,
  formatTokenLifetime,
  guessSecret,
  inspectJwt,
  isHmacAlg,
  jwtFindings,
  normalizeTokenInput,
  readKeyFile,
  timeClaimLabel,
  verifyJwtSignature,
  type DecodedJwt,
  type JwtClaim,
  type VerifyOutcome,
} from "@/lib/jwt-decode"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"

const SAMPLES: Record<string, { token: string; key: string }> = {
  "an expired token": {
    token:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2lkLmV4YW1wbGUuY29tIiwic3ViIjoidXNlci00MiIsImF1ZCI6Imh0dHBzOi8vYXBpLmV4YW1wbGUuY29tIiwic2NvcGUiOiJyZWFkIHdyaXRlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE3MDAwMDM2MDB9.m9ii4aJfoVLud2MQC5BD-kFmF2azGrDQAjA-5ZrVQrg",
    key: "",
  },
  "one with its public key": {
    token:
      "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IjIwMjYtMDEifQ.eyJpc3MiOiJodHRwczovL2lkLmV4YW1wbGUuY29tIiwic3ViIjoidXNlci00MiIsImF1ZCI6Imh0dHBzOi8vYXBpLmV4YW1wbGUuY29tIiwic2NvcGUiOiJyZWFkIHdyaXRlIiwiaWF0IjoxNzY3MjI1NjAwLCJleHAiOjQxMDI0NDQ4MDB9.THhT_-0a5OmouNkuIaT0YguJ_MxjgPJhElMDwcWyGsY2zJyzyjzWsrwY2vIIkhyHya-YRgomd6WmXrhTPsNGJw",
    key: '{"keys":[{"kty":"EC","x":"it2voVl9qwzYOjJh0zjg5tlfF18Pd5xfcqHuMIeUENU","y":"tBhJMAYsGrGuHSJbpaIsFRNNgeD-4sq6IOMfW7hOXOM","crv":"P-256","kid":"2026-01","alg":"ES256","use":"sig"}]}',
  },
  "a whole curl command": {
    token:
      "curl https://api.example.com/me -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2lkLmV4YW1wbGUuY29tIiwic3ViIjoidXNlci00MiIsImF1ZCI6Imh0dHBzOi8vYXBpLmV4YW1wbGUuY29tIiwicm9sZSI6ImFkbWluIiwiaWF0IjoxNzY3MjI1NjAwLCJleHAiOjQxMDI0NDQ4MDB9.RAbm_tR3-rnnxaQ8t2pMtA5gna626t4b3NdTkklBNoA'",
    key: "",
  },
  "an unsigned one": {
    token: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyLTQyIiwiYWRtaW4iOnRydWV9.",
    key: "",
  },
}

// a capture or a saved request is searched for its token, so it can be far larger than one
const MAX_TOKEN_FILE = 20 * 1024 * 1024
const MAX_KEY_FILE = 1024 * 1024

const tooLarge = (file: File, limit: number) =>
  `${file.name} is ${formatBytes(file.size)}. The limit here is ${formatBytes(limit)}.`

export function JWTDecoder() {
  // the token and the key stay in this component: neither may reach the url or storage
  const [token, setToken] = useState("")
  const [keyText, setKeyText] = useState("")
  const [now, setNow] = useState(() => Date.now())
  const [paused, setPaused] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)

  const result = useMemo(() => inspectJwt(token, now), [token, now])
  const jwt = result.ok ? result.jwt : null
  const error = !result.ok && result.error.code !== "empty" ? result.error.message : null
  const ticks = jwt !== null && jwt.time.state !== "no-time-claims"

  useEffect(() => {
    if (!ticks || paused) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [ticks, paused])

  const outcome = useVerification(jwt, keyText)
  const guessed = useGuessedSecret(jwt)

  const change = (next: string) => {
    setNow(Date.now())
    setFileError(null)
    setToken(next)
  }

  const open = async ([file]: File[]) => {
    if (!file) return
    if (file.size > MAX_TOKEN_FILE) return setFileError(tooLarge(file, MAX_TOKEN_FILE))
    try {
      const found = normalizeTokenInput(await file.text()).token
      if (found.split(".").length >= 3 && !/\s/.test(found)) change(found)
      else setFileError(`${file.name} has no token in it. One starts with eyJ and has two dots.`)
    } catch {
      setFileError(`${file.name} could not be read. Try again, or paste the token.`)
    }
  }
  const drop = useFileDrop((files) => void open(files))

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Key}
        title="JWT Decoder"
        description="Read what a token says and when it runs out, and check its signature, all in this page"
      />

      <div className="space-y-2" {...drop.target}>
        <Field
          label="Token"
          error={fileError ?? error}
          hint={
            jwt?.strippedPrefix
              ? `Removed the "${jwt.strippedPrefix}" prefix.`
              : jwt?.extracted
                ? jwt.others > 0
                  ? `This is the first of ${jwt.others + 1} tokens in the text. To read another, paste it on its own.`
                  : "The token was taken out of the rest of the text."
                : "A bare token, an Authorization header, a cookie or a whole curl command. It is never sent or saved."
          }
        >
          {(control) => (
            <Textarea
              {...control}
              value={token}
              onChange={(event) => change(event.target.value)}
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={cn(
                "scrollbar-slim max-h-56 min-h-24 overflow-y-auto font-mono break-all md:text-sm",
                drop.over && "border-ring"
              )}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <OpenFiles label="Open a file" onFiles={(files) => void open(files)} />
          {token && (
            <Button type="button" variant="ghost" onClick={() => change("")}>
              <X aria-hidden="true" />
              Clear
            </Button>
          )}
          {!jwt && (
            <Examples
              values={Object.keys(SAMPLES)}
              onPick={(name) => {
                change(SAMPLES[name].token)
                setKeyText(SAMPLES[name].key)
              }}
            />
          )}
        </div>
      </div>

      {!token.trim() && (
        <EmptyResult>
          Who the token is for, when it runs out, what each claim means, and whether anything about
          it is unsafe.
        </EmptyResult>
      )}

      {jwt && (
        <div className="space-y-8">
          <Verdict jwt={jwt} outcome={outcome} checking={keyText.trim() !== "" && !outcome}>
            {ticks && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-pressed={paused}
                onClick={() => {
                  setPaused(!paused)
                  setNow(Date.now())
                }}
              >
                {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                {paused ? "Resume clock" : "Pause clock"}
              </Button>
            )}
          </Verdict>

          <Section title="Checks">
            <FindingList
              findings={jwtFindings(jwt, now, guessed)}
              empty="Nothing unsafe in the header or the times."
            />
          </Section>

          <Section
            title="Claims"
            aside={<CopyButton value={jwt.payloadText} label="payload as JSON" />}
          >
            <Claims claims={jwt.claims} now={now} />
          </Section>

          <VerifySection jwt={jwt} keyText={keyText} onKey={setKeyText} outcome={outcome} />

          <Section title="Header">
            <Claims claims={jwt.headerClaims} now={now} />
          </Section>

          <div className="space-y-2">
            <RawOutput text={jwt.payloadText} label="Payload as JSON" />
            <RawOutput text={jwt.headerText} label="Header as JSON" />
            <RawOutput text={jwt.signature} label="Signature" />
          </div>
        </div>
      )}
    </div>
  )
}

// an answer for an earlier token or key is never shown as the answer for this one
function useVerification(jwt: DecodedJwt | null, keyText: string): VerifyOutcome | null {
  const [settled, setSettled] = useState<{ input: string; outcome: VerifyOutcome } | null>(null)
  const token = jwt?.token ?? ""
  const alg = jwt?.alg ?? null
  const kid = jwt?.kid ?? null
  const input = token && keyText.trim() ? `${token}\n${keyText}` : ""

  useEffect(() => {
    if (!input) return
    let current = true
    const timer = setTimeout(() => {
      void verifyJwtSignature({ token, alg, kid }, keyText).then((outcome) => {
        if (current) setSettled({ input, outcome })
      })
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [input, token, alg, kid, keyText])

  return settled && settled.input === input ? settled.outcome : null
}

function useGuessedSecret(jwt: DecodedJwt | null): string | null | undefined {
  const [found, setFound] = useState<{ token: string; secret?: string | null } | null>(null)
  const token = jwt?.token ?? ""
  const alg = jwt?.alg ?? null
  const signature = jwt?.signature ?? ""

  useEffect(() => {
    if (!token) return
    let current = true
    void guessSecret({ token, alg, signature }).then((secret) => {
      if (current) setFound({ token, secret })
    })
    return () => {
      current = false
    }
  }, [token, alg, signature])

  return found?.token === token ? found.secret : undefined
}

function about({ payload, audience }: DecodedJwt): string {
  const named = (value: unknown) => (typeof value === "string" && value ? value : null)
  const issuer = named(payload.iss)
  const subject = named(payload.sub)
  const parts = [
    issuer && `issued by ${issuer}`,
    subject && `for ${subject}`,
    audience.length > 0 && `to be used at ${audience.join(", ")}`,
  ].filter(Boolean)
  if (parts.length === 0) return "It names no issuer, subject or audience."
  const sentence = parts.join(", ")
  return `${sentence[0].toUpperCase()}${sentence.slice(1)}.`
}

const SPOKEN: Record<DecodedJwt["time"]["state"], string> = {
  expired: "Expired.",
  "not-yet-valid": "Not valid yet.",
  active: "Not expired.",
  "no-time-claims": "Never expires.",
}

interface VerdictProps {
  jwt: DecodedJwt
  outcome: VerifyOutcome | null
  checking: boolean
  children: ReactNode
}

function Verdict({ jwt, outcome, checking, children }: VerdictProps) {
  const { state } = jwt.time
  const badExpiry = [...jwt.time.milliseconds, ...jwt.time.malformed].includes("exp")
  const unchecked = outcome?.status === "invalid" && !outcome.mismatch
  const signature =
    outcome?.status === "valid"
      ? { Icon: ShieldCheck, tone: "text-success", text: "Signature verified" }
      : outcome && !unchecked
        ? { Icon: ShieldX, tone: "text-destructive", text: "Signature does not match" }
        : {
            Icon: ShieldQuestion,
            tone: "text-muted-foreground",
            text: checking
              ? "Checking the signature"
              : unchecked
                ? "Signature could not be checked"
                : "Signature not verified",
          }
  const timeTone =
    state === "expired"
      ? "text-destructive"
      : state === "active" && jwt.time.msUntilExpiry !== null
        ? // green is a promise the signature has not made yet
          outcome?.status === "valid" && "text-success"
        : "text-warning"

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Answer
          spoken={`${badExpiry ? `${timeClaimLabel(jwt.time)}.` : SPOKEN[state]} ${about(jwt)} ${signature.text}.`}
          className="min-w-0"
        >
          <span className={cn("tabular font-semibold", timeTone)}>{timeClaimLabel(jwt.time)}.</span>{" "}
          <span className="break-words">{about(jwt)}</span>
        </Answer>
        {children}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <signature.Icon className={cn("size-4", signature.tone)} aria-hidden="true" />
        <span className={cn("font-medium", signature.tone)}>{signature.text}</span>
        {!outcome && !checking && (
          <span className="text-muted-foreground">
            Until then a decoded token proves nothing: anyone can write one.
          </span>
        )}
        {unchecked && (
          <span className="text-muted-foreground">The reason is under Verify the signature.</span>
        )}
      </p>
    </div>
  )
}

function Claims({ claims, now }: { claims: readonly JwtClaim[]; now: number }) {
  if (claims.length === 0) return <p className="text-muted-foreground text-sm">Empty.</p>
  return (
    <dl className="divide-y">
      {claims.map((claim, index) => {
        const when = claim.date && !Number.isNaN(claim.date.getTime()) ? claim.date : null
        return (
          <div
            key={index}
            className="grid grid-cols-1 gap-x-4 py-2 sm:grid-cols-[14rem_1fr] sm:items-start"
          >
            <dt className="min-w-0 text-sm">
              <span className="font-mono font-medium break-all">{claim.name}</span>
              {claim.meaning && (
                <span className="text-muted-foreground block text-xs">{claim.meaning}</span>
              )}
            </dt>
            <dd className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0 py-1 text-sm">
                {when ? (
                  <>
                    <p>
                      {when.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "long" })}
                      <span className="text-muted-foreground tabular">
                        , {relative(when.getTime() - now)}
                      </span>
                    </p>
                    <p className="text-muted-foreground font-mono text-xs break-words">
                      {when.toISOString().replace(".000Z", "Z")}, in the token as {claim.text}
                    </p>
                  </>
                ) : (
                  <p className="scrollbar-slim max-h-48 overflow-y-auto font-mono text-[0.8125rem] leading-5 break-all whitespace-pre-wrap">
                    {claim.text}
                  </p>
                )}
              </div>
              <CopyButton value={claim.text} label={claim.name} />
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

const relative = (ms: number) =>
  ms >= 0 ? `in ${formatTokenLifetime(ms)}` : `${formatTokenLifetime(ms)} ago`

interface VerifySectionProps {
  jwt: DecodedJwt
  keyText: string
  onKey: (text: string) => void
  outcome: VerifyOutcome | null
}

function VerifySection({ jwt, keyText, onKey, outcome }: VerifySectionProps) {
  const kind = classifyKey(keyText)
  const [fileError, setFileError] = useState<string | null>(null)
  const failure = outcome?.status === "invalid" ? outcome : null
  const shared = isHmacAlg(jwt.alg)

  const change = (text: string) => {
    setFileError(null)
    onKey(text)
  }
  const open = async ([file]: File[]) => {
    if (!file) return
    if (file.size > MAX_KEY_FILE) return setFileError(tooLarge(file, MAX_KEY_FILE))
    try {
      change(readKeyFile(new Uint8Array(await file.arrayBuffer())))
    } catch {
      setFileError(`${file.name} could not be read. Try again, or paste the key.`)
    }
  }
  const drop = useFileDrop((files) => void open(files))

  return (
    <Section title="Verify the signature">
      <div className="space-y-3" {...drop.target}>
        <Field
          label="Key"
          error={fileError ?? failure?.reason}
          hint={
            kind !== "none"
              ? `Read as: ${KEY_KIND_LABELS[kind]}. It stays in this page.`
              : shared
                ? `${jwt.alg} is checked with the shared secret it was signed with, as text, hex or Base64. It stays in this page.`
                : "The issuer's public key as PEM, a certificate, a JWK, or everything at its jwks_uri address. It stays in this page."
          }
        >
          {(control) => (
            <Textarea
              {...control}
              // a signature that does not match says nothing about whether the key is well formed
              aria-invalid={fileError || failure?.keyProblem ? true : undefined}
              value={keyText}
              onChange={(event) => change(event.target.value)}
              placeholder={shared ? "The shared secret" : "-----BEGIN PUBLIC KEY-----"}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={cn(
                "scrollbar-slim max-h-56 min-h-20 overflow-y-auto font-mono break-all md:text-xs",
                drop.over && "border-ring"
              )}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <OpenFiles
            label="Open a key file"
            accept=".pem,.pub,.crt,.cer,.der,.json,.jwk,.jwks,.key,.txt"
            onFiles={(files) => void open(files)}
          />
          {keyText && (
            <Button type="button" variant="ghost" onClick={() => change("")}>
              <X aria-hidden="true" />
              Clear key
            </Button>
          )}
        </div>
        {outcome?.status === "valid" && (
          <div className="space-y-1 text-sm">
            <p className="text-success font-medium">
              The signature is good: {outcome.alg}, checked with the pasted{" "}
              {outcome.keyKind === "secret" ? "shared secret" : KEY_KIND_LABELS[outcome.keyKind]}.
            </p>
            {outcome.warnings.map((warning) => (
              <p key={warning} className="text-muted-foreground">
                {warning}
              </p>
            ))}
          </div>
        )}
      </div>
    </Section>
  )
}
