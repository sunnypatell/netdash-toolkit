"use client"

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { PasswordField, emailProblem, passwordProblem } from "@/components/auth/password-field"
import { BusyButton } from "@/components/ui/busy-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useReturnFocus } from "@/components/ui/use-return-focus"
import { useIsElectron } from "@/components/use-is-electron"
import { useAuth, type Outcome } from "@/contexts/auth-context"
import { offerOneTap, oneTapClientId } from "@/lib/google-one-tap"
import { SITE_URL } from "@/lib/site"

type View = "signin" | "signup" | "reset"

const COPY: Record<View, { title: string; description: string; submit: string }> = {
  signin: {
    title: "Sign in",
    description: "Keeps your projects on every device. Every tool works without an account.",
    submit: "Sign in",
  },
  signup: {
    title: "Create an account",
    description: "Projects already in this browser move into it.",
    submit: "Create account",
  },
  reset: {
    title: "Reset your password",
    description: "We email you a link that sets a new one.",
    submit: "Send the link",
  },
}

const LINK =
  "text-link rounded-sm underline underline-offset-4 focus-visible:ring-ring outline-none focus-visible:ring-2"

export function SignInDialog() {
  const { signInOpen, setSignInOpen } = useAuth()
  // signing in removes the button that opened this, and the account menu takes its place
  const returnFocus = useReturnFocus("[data-account-menu]")
  return (
    <Dialog open={signInOpen} onOpenChange={setSignInOpen}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={returnFocus}
      >
        <SignInForm />
      </DialogContent>
    </Dialog>
  )
}

function SignInForm() {
  const { account, prepare } = useAuth()
  const desktop = useIsElectron()
  const promptId = useId()
  const termsId = useId()
  const [view, setView] = useState<View>("signin")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Outcome>(null)
  const [resetFor, setResetFor] = useState<string | null>(null)
  const copy = COPY[view]
  const createsAccounts = view === "signup" || (view === "signin" && !desktop)

  useEffect(() => {
    prepare()
    const clientId = oneTapClientId()
    if (!clientId) return
    return offerOneTap(clientId, promptId, (token) => {
      void account((api, { auth }) => api.signInWithGoogleToken(auth, token)).then(setError)
    })
  }, [prepare, account, promptId])

  const emailError = checked ? emailProblem(email) : null
  const passwordError = !checked
    ? null
    : view === "signup"
      ? passwordProblem(password)
      : password
        ? null
        : "Enter your password."

  const go = (next: View) => {
    setView(next)
    setPassword("")
    setChecked(false)
    setError(null)
    setResetFor(null)
  }

  const attempt = async (run: () => Promise<Outcome>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    const outcome = await run()
    setBusy(false)
    setError(outcome)
    return outcome === null
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (emailProblem(email)) return
    if (view === "signup" ? passwordProblem(password) : view === "signin" && !password) return
    const address = email.trim()
    let emailed = false
    const ok = await attempt(() =>
      account(async (api, { auth }) => {
        if (view === "signin") await api.signInWithEmail(auth, address, password)
        else if (view === "signup") emailed = await api.signUpWithEmail(auth, address, password)
        else await api.requestPasswordReset(auth, address)
      })
    )
    if (!ok) return
    if (view === "reset") setResetFor(address)
    if (view === "signup") {
      toast.success("Account created", {
        description: emailed
          ? `Open the link sent to ${address} to share projects. Syncing already works.`
          : "Syncing already works. To share projects, verify your email under Account.",
      })
    }
  }

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>

      {/* above google's button and prompt as well: someone new can start from the sign-in view */}
      {createsAccounts && (
        <p id={termsId} className="text-sm">
          {view === "signin" && "If you are new, Continue with Google creates an account. "}
          By creating an account you agree to the <LegalLink path="/legal/terms/">
            terms
          </LegalLink>{" "}
          and confirm you are 13 or older. See also the{" "}
          <LegalLink path="/legal/privacy/">privacy page</LegalLink>.
        </p>
      )}

      {view !== "reset" &&
        (desktop ? (
          <p className="text-muted-foreground text-sm">
            Google sign-in needs a browser window, which the desktop app does not open. Use your
            email here. If you signed up with Google, set a password first under Account on the web
            version.
          </p>
        ) : (
          <>
            {/* google draws its own account prompt in here where the browser has none */}
            <div id={promptId} className="empty:hidden" />
            <BusyButton
              type="button"
              variant="outline"
              busy={busy}
              aria-describedby={termsId}
              onClick={() =>
                void attempt(() => account((api, services) => api.signInWithGoogle(services)))
              }
            >
              <GoogleMark />
              Continue with Google
            </BusyButton>
            <p className="text-muted-foreground before:bg-border after:bg-border flex items-center gap-3 text-sm before:h-px before:flex-1 after:h-px after:flex-1">
              or with email
            </p>
          </>
        ))}

      <p role="status" className="text-sm empty:hidden">
        {resetFor && (
          <>
            If an account uses <strong className="break-all">{resetFor}</strong>, a link to set a
            new password is on its way. Check the spam folder if it does not arrive.
          </>
        )}
      </p>
      {!resetFor && (
        <form onSubmit={(e) => void submit(e)} noValidate className="grid gap-4">
          <Field label="Email" error={emailError}>
            {(control) => (
              <Input
                {...control}
                type="email"
                autoComplete="username"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </Field>
          {view === "signin" && (
            <PasswordField
              label="Password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
              error={passwordError}
            />
          )}
          {view === "signup" && (
            <PasswordField
              label="Password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              error={passwordError}
            />
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <BusyButton
            type="submit"
            busy={busy}
            aria-describedby={view === "signup" ? termsId : undefined}
          >
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {copy.submit}
          </BusyButton>
        </form>
      )}

      <div className="flex flex-wrap justify-between gap-x-6 gap-y-3 text-sm">
        {view === "signin" ? (
          <>
            <button type="button" className={LINK} onClick={() => go("signup")}>
              Create an account
            </button>
            <button type="button" className={LINK} onClick={() => go("reset")}>
              Forgot your password?
            </button>
          </>
        ) : (
          <button type="button" className={LINK} onClick={() => go("signin")}>
            Back to sign in
          </button>
        )}
      </div>
    </div>
  )
}

// a new tab keeps the form; the desktop app has one window, so there the browser opens the page
function LegalLink({ path, children }: { path: string; children: ReactNode }) {
  const desktop = useIsElectron()
  return (
    <a
      href={desktop ? `${SITE_URL}${path}` : path}
      target="_blank"
      rel="noopener noreferrer"
      className={LINK}
    >
      {children}
      <span className="sr-only"> (opens in {desktop ? "your browser" : "a new tab"})</span>
    </a>
  )
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  )
}
