"use client"

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { PasswordField, passwordProblem } from "@/components/auth/password-field"
import { BusyButton } from "@/components/ui/busy-button"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/contexts/auth-context"
import { TRY_AGAIN, UNREACHABLE } from "@/lib/auth-errors"
import { SITE_NAME } from "@/lib/site"
import { MODE_TITLES } from "./titles"

type State =
  | { step: "reading" }
  | { step: "failed"; title: string; problem: string; next: string }
  | { step: "reset"; email: string }
  | { step: "recover"; email: string; previousEmail: string }
  | { step: "recovered"; email: string }
  | { step: "done"; title: string; text: string }

// what to do when a link is spent or too old, which is most of the times one fails
const NEXT: Record<string, string> = {
  resetPassword: "Ask for a new one: choose Sign in, then Forgot your password.",
  verifyEmail:
    "If you opened it before, your address may already be verified. Otherwise open Account and send a new one.",
  recoverEmail: "If someone else changed your address, set a new password as soon as you can.",
  verifyAndChangeEmail:
    "If you opened it before, the change may already be done. Otherwise start it again under Account.",
}

const INCOMPLETE: State = {
  step: "failed",
  title: MODE_TITLES.invalid,
  problem: "Part of its address is missing.",
  next: "Open it from the email again, or ask for a new one.",
}

export default function AuthActionPage() {
  const { account } = useAuth()
  const [state, setState] = useState<State>({ step: "reading" })
  const [code, setCode] = useState("")
  const started = useRef(false)

  useEffect(() => {
    // a link works once, and strict mode runs effects twice
    if (started.current) return
    started.current = true

    const params = new URLSearchParams(window.location.search)
    const mode = params.get("mode") ?? ""
    const oobCode = params.get("oobCode") ?? ""
    const known = Object.hasOwn(NEXT, mode)
    document.title = `${MODE_TITLES[known ? mode : "invalid"]} | ${SITE_NAME}`
    if (!known || !oobCode) return setState(INCOMPLETE)
    setCode(oobCode)

    let next: State = INCOMPLETE
    void account(async (api, { auth }) => {
      if (mode === "resetPassword") {
        next = { step: "reset", email: await api.readResetCode(auth, oobCode) }
      } else if (mode === "recoverEmail") {
        next = { step: "recover", ...(await api.readEmailCode(auth, oobCode)) }
      } else {
        const { email } = await api.readEmailCode(auth, oobCode)
        await api.applyEmailCode(auth, oobCode)
        next =
          mode === "verifyEmail"
            ? {
                step: "done",
                title: "Email verified",
                text: `${email || "Your address"} is confirmed, so you can share projects now.`,
              }
            : {
                step: "done",
                title: "Email changed",
                text: `Sign in with ${email || "the new address"} from now on.`,
              }
      }
    }).then((problem) => {
      if (problem === null) return setState(next)
      const unread = problem === UNREACHABLE || problem === TRY_AGAIN
      setState({
        step: "failed",
        title: unread ? "Your link was not checked" : MODE_TITLES.invalid,
        problem,
        next: unread ? "Reload this page to check it again." : NEXT[mode],
      })
    })
  }, [account])

  if (state.step === "reading") {
    return (
      <Message title="Reading your link">
        <p role="status" className="text-muted-foreground text-sm">
          This takes a moment.
        </p>
      </Message>
    )
  }
  if (state.step === "failed") {
    return (
      <Message title={state.title} back>
        <p role="alert" className="text-sm">
          {state.problem} {state.next}
        </p>
      </Message>
    )
  }
  if (state.step === "reset") {
    return (
      <ResetForm
        email={state.email}
        code={code}
        onDone={() =>
          setState({
            step: "done",
            title: "Password changed",
            text: "Sign in with it next time. Other devices that were signed in have to sign in again.",
          })
        }
      />
    )
  }
  if (state.step === "recover") {
    return (
      <Recover {...state} code={code} onDone={(email) => setState({ step: "recovered", email })} />
    )
  }
  if (state.step === "recovered") return <Recovered email={state.email} />
  return (
    <Message title={state.title} back>
      <p role="status" className="text-sm break-words">
        {state.text}
      </p>
    </Message>
  )
}

function Message({
  title,
  back = false,
  children,
}: {
  title: string
  back?: boolean
  children: ReactNode
}) {
  return (
    <>
      <h1 className="text-2xl font-semibold text-balance">{title}</h1>
      {children}
      {back && (
        <Button asChild>
          <AppLink href="/projects/">Open your projects</AppLink>
        </Button>
      )}
    </>
  )
}

function Problem({ children }: { children: string | null }) {
  if (!children) return null
  return (
    <p role="alert" className="text-destructive text-sm">
      {children}
    </p>
  )
}

function ResetForm({ email, code, onDone }: { email: string; code: string; onDone: () => void }) {
  const { account } = useAuth()
  const [password, setPassword] = useState("")
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (passwordProblem(password)) return
    setBusy(true)
    const problem = await account((api, { auth }) => api.finishPasswordReset(auth, code, password))
    setBusy(false)
    setError(problem)
    if (problem === null) onDone()
  }

  return (
    <Message title={MODE_TITLES.resetPassword}>
      <form onSubmit={(e) => void submit(e)} noValidate className="grid gap-4">
        {/* a password manager files the new password under this */}
        <Field label="Account">
          {(control) => (
            <Input {...control} type="email" autoComplete="username" value={email} readOnly />
          )}
        </Field>
        <PasswordField
          label="New password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={checked ? passwordProblem(password) : null}
        />
        <Problem>{error}</Problem>
        <BusyButton type="submit" busy={busy}>
          Save password
        </BusyButton>
      </form>
    </Message>
  )
}

function Recover({
  email,
  previousEmail,
  code,
  onDone,
}: {
  email: string
  previousEmail: string
  code: string
  onDone: (email: string) => void
}) {
  const { account } = useAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const restore = async () => {
    setBusy(true)
    const problem = await account((api, { auth }) => api.applyEmailCode(auth, code))
    setBusy(false)
    setError(problem)
    if (problem === null) onDone(email)
  }

  return (
    <Message title={MODE_TITLES.recoverEmail}>
      <p className="text-sm break-words">
        The address of your {SITE_NAME} account was changed from <strong>{email}</strong>
        {previousEmail && (
          <>
            {" "}
            to <strong>{previousEmail}</strong>
          </>
        )}
        . If that was you, close this page.
      </p>
      <Problem>{error}</Problem>
      <BusyButton
        type="button"
        busy={busy}
        onClick={() => void restore()}
        className="h-auto min-h-10 whitespace-normal"
      >
        <span className="break-all">Go back to {email}</span>
      </BusyButton>
    </Message>
  )
}

function Recovered({ email }: { email: string }) {
  const { account } = useAuth()
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async () => {
    setBusy(true)
    const problem = await account((api, { auth }) => api.requestPasswordReset(auth, email))
    setBusy(false)
    setError(problem)
    setSent(problem === null)
  }

  return (
    <Message title="Address restored" back={sent}>
      <p role="status" className="text-sm break-words">
        Your account uses <strong>{email}</strong> again.{" "}
        {sent
          ? "Open the link in the email we sent there to set a new password."
          : "Whoever changed it may know your password, so set a new one."}
      </p>
      <Problem>{error}</Problem>
      {!sent && (
        <BusyButton type="button" busy={busy} onClick={() => void send()}>
          Email me a link to set one
        </BusyButton>
      )}
    </Message>
  )
}
