"use client"

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react"
import { toast } from "sonner"
import { PasswordField, emailProblem, passwordProblem } from "@/components/auth/password-field"
import { VerifyEmail } from "@/components/auth/verify-email"
import { BusyButton } from "@/components/ui/busy-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useIsElectron, useStoredHere } from "@/components/use-is-electron"
import { useAuth, type AuthUser, type Outcome } from "@/contexts/auth-context"
import { useProjects } from "@/contexts/project-context"
import { count } from "@/lib/projects/format"

interface AccountSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}

export function AccountSettingsDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
}: AccountSettingsDialogProps) {
  const { user, prepare } = useAuth()
  useEffect(() => prepare(), [prepare])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Account</DialogTitle>
          <DialogDescription>
            It holds your projects and the details below, nothing else.
          </DialogDescription>
        </DialogHeader>
        {user && <AccountSections user={user} />}
      </DialogContent>
    </Dialog>
  )
}

type Part = "name" | "email" | "password" | "delete"

export function AccountSections({ user }: { user: AuthUser }) {
  const [open, setOpen] = useState<Part | null>(null)
  const [done, setDone] = useState<{ part: Part; text: string } | null>(null)
  const desktop = useIsElectron()
  // the only proof a google-only account can give is a window the desktop app does not open
  const stuck = desktop && !user.hasPassword

  const row = (part: Part) => ({
    open: open === part,
    onToggle: () => {
      setDone(null)
      setOpen(open === part ? null : part)
    },
    done: done?.part === part ? done.text : null,
  })
  const finish = (part: Part) => (text: string) => {
    setOpen(null)
    setDone({ part, text })
  }

  return (
    <div className="min-w-0 divide-y border-y">
      <Row title="Name" value={user.displayName ?? "Not set"} action="Change" {...row("name")}>
        <NameForm user={user} onDone={finish("name")} />
      </Row>

      <Row
        title="Email"
        value={`${user.email ?? "None"}${user.emailVerified ? "" : ", not verified"}`}
        action={user.hasPassword ? "Change" : null}
        note={user.hasPassword ? undefined : "Comes from the Google account you sign in with."}
        {...row("email")}
      >
        <EmailForm user={user} onDone={finish("email")} />
      </Row>
      {!user.emailVerified && user.email && (
        <div className="py-4">
          <VerifyEmail email={user.email} reason="Sharing needs a verified address." />
        </div>
      )}

      <Row
        title="Password"
        value={user.hasPassword ? "Set" : "None, you sign in with Google"}
        action={stuck ? null : user.hasPassword ? "Change" : "Add"}
        note={stuck ? "Add one on the web version to sign in here with your email." : undefined}
        {...row("password")}
      >
        <PasswordForm user={user} onDone={finish("password")} />
      </Row>

      <Row
        title="Delete account"
        value="Removes your projects and your sign-in from our servers"
        action={stuck ? null : "Delete"}
        note={stuck ? "Confirming a Google account needs the web version." : undefined}
        {...row("delete")}
      >
        <DeleteForm user={user} />
      </Row>
    </div>
  )
}

interface RowProps {
  title: string
  value: string
  // null when there is nothing the user can do here
  action: string | null
  note?: string
  open: boolean
  onToggle: () => void
  done: string | null
  children: ReactNode
}

function Row({ title, value, action, note, open, onToggle, done, children }: RowProps) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-4 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id={id} className="text-sm font-medium">
            {title}
          </h3>
          <p className="text-muted-foreground mt-0.5 text-sm break-words">{value}</p>
          {note && <p className="text-muted-foreground mt-0.5 text-sm">{note}</p>}
          <p role="status" className="mt-1 text-sm break-words empty:hidden">
            {done}
          </p>
        </div>
        {action && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={open}
            aria-describedby={id}
            onClick={onToggle}
          >
            {open ? "Cancel" : action}
          </Button>
        )}
      </div>
      {open && children}
    </section>
  )
}

interface FormProps {
  user: AuthUser
  onDone: (text: string) => void
}

function useSubmit(run: () => Promise<Outcome>) {
  const [error, setError] = useState<Outcome>(null)
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    setBusy(true)
    setError(null)
    void run().then((outcome) => {
      setError(outcome)
      setBusy(false)
    })
  }
  return { error, busy, checked, submit }
}

function Submit({
  error,
  busy,
  children,
  destructive = false,
}: {
  error: Outcome
  busy: boolean
  children: ReactNode
  destructive?: boolean
}) {
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <BusyButton
        type="submit"
        size="sm"
        busy={busy}
        variant={destructive ? "destructive" : "default"}
      >
        {children}
      </BusyButton>
    </div>
  )
}

function NameForm({ user, onDone }: FormProps) {
  const { account } = useAuth()
  const [name, setName] = useState(user.displayName ?? "")
  const form = useSubmit(async () => {
    const problem = await account((api, { auth }) => api.changeName(auth, name))
    if (problem === null) onDone("Saved.")
    return problem
  })
  return (
    <form onSubmit={form.submit} noValidate className="grid gap-4">
      <Field label="Name" hint="Shown to you in the menu, and to nobody else">
        {(control) => (
          <Input
            {...control}
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Submit {...form}>Save name</Submit>
    </form>
  )
}

function EmailForm({ user, onDone }: FormProps) {
  const { account } = useAuth()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    if (emailProblem(email) || !password) return null
    const problem = await account(async (api, services) => {
      await api.confirmIdentity(services, password)
      await api.requestEmailChange(services.auth, email)
    })
    if (problem === null) {
      onDone(`Open the link sent to ${email.trim()} to finish. Until then ${user.email} stays.`)
    }
    return problem
  })
  return (
    <form onSubmit={form.submit} noValidate className="grid gap-4">
      <Field label="New email" error={form.checked ? emailProblem(email) : null}>
        {(control) => (
          <Input
            {...control}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
      </Field>
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        error={form.checked && !password ? "Enter your current password." : null}
      />
      <Submit {...form}>Send the link</Submit>
    </form>
  )
}

function PasswordForm({ user, onDone }: FormProps) {
  const { account } = useAuth()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [touched, setTouched] = useState(false)
  const form = useSubmit(async () => {
    if (passwordProblem(next) || (user.hasPassword && !current)) return null
    const problem = await account(async (api, services) => {
      await api.confirmIdentity(services, user.hasPassword ? current : null)
      await api.setPassword(services.auth, next, user.hasPassword)
    })
    if (problem === null) onDone("Password saved.")
    return problem
  })
  return (
    <form
      onSubmit={form.submit}
      onBlur={() => setTouched(next.length > 0)}
      noValidate
      className="grid gap-4"
    >
      {user.hasPassword ? (
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={current}
          onChange={setCurrent}
          error={form.checked && !current ? "Enter your current password." : null}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          Google asks you to confirm it is you. After that, both ways of signing in work.
        </p>
      )}
      <PasswordField
        label="New password"
        autoComplete="new-password"
        value={next}
        onChange={setNext}
        error={form.checked || touched ? passwordProblem(next) : null}
      />
      <Submit {...form}>Save password</Submit>
    </form>
  )
}

function DeleteForm({ user }: { user: AuthUser }) {
  const { account } = useAuth()
  const { projects, deleteAccount } = useProjects()
  const [password, setPassword] = useState("")
  const [keep, setKeep] = useState(false)
  const storedHere = useStoredHere()
  const id = useId()
  const own = projects.filter((p) => p.ownerId === user.uid).length

  const form = useSubmit(async () => {
    if (user.hasPassword && !password) return null
    const problem = await account((api, services) =>
      api.confirmIdentity(services, user.hasPassword ? password : null)
    )
    if (problem !== null) return problem
    try {
      const removed = await deleteAccount(
        () => account((api, { auth }) => api.removeUser(auth)),
        keep
      )
      toast.success("Account deleted", {
        description: `${count(removed, "project")} removed from our servers.${keep ? ` The copies ${storedHere} are still here.` : ""}`,
      })
      return null
    } catch (error) {
      return error instanceof Error ? error.message : "That did not work. Try again in a moment."
    }
  })

  return (
    <form onSubmit={form.submit} noValidate className="grid gap-4">
      <p className="text-sm">
        {count(own, "project")}, everything you shared and your email address are deleted from our
        servers. People you shared with lose access. This cannot be undone.
      </p>
      <div className="flex items-start gap-2">
        <Checkbox
          id={`${id}-keep`}
          checked={keep}
          onCheckedChange={(checked) => setKeep(checked === true)}
          className="mt-0.5"
        />
        <Label htmlFor={`${id}-keep`} className="leading-snug font-normal">
          Keep a copy of my projects {storedHere}
        </Label>
      </div>
      {user.hasPassword ? (
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          error={form.checked && !password ? "Enter your current password." : null}
        />
      ) : (
        <p className="text-muted-foreground text-sm">Google asks you to confirm it is you.</p>
      )}
      <Submit {...form} destructive>
        Delete my account
      </Submit>
    </form>
  )
}
