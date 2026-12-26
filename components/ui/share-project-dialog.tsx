"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { X } from "lucide-react"
import { emailProblem } from "@/components/auth/password-field"
import { VerifyEmail } from "@/components/auth/verify-email"
import { HEADING_FOCUS } from "@/components/projects/project-list"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { BusyButton } from "@/components/ui/busy-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useReturnFocus } from "@/components/ui/use-return-focus"
import { useAuth } from "@/contexts/auth-context"
import { useProjects, type Project } from "@/contexts/project-context"
import { canEdit, collaborators } from "@/lib/projects/model"
import { cn } from "@/lib/utils"

interface ShareProjectDialogProps {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
}

type Role = "view" | "edit"

function RoleSelect({
  label,
  value,
  onChange,
}: {
  label: string
  value: Role
  onChange: (role: Role) => void
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)}>
      <SelectTrigger aria-label={label} className="w-30 shrink-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="view">Can view</SelectItem>
        <SelectItem value="edit">Can edit</SelectItem>
      </SelectContent>
    </Select>
  )
}

export function ShareProjectDialog({ project, open, onOpenChange }: ShareProjectDialogProps) {
  const { user } = useAuth()
  const returnFocus = useReturnFocus()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle className="leading-snug break-words">Share {project.name}</DialogTitle>
          <DialogDescription>
            Anyone who can edit may add, change and remove items. Only you can share or delete it.
          </DialogDescription>
        </DialogHeader>
        {user?.email && !user.emailVerified ? (
          <VerifyEmail
            email={user.email}
            reason="People see your address when you share, so it has to be yours."
          />
        ) : (
          <SharePanel project={project} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SharePanel({ project }: { project: Project }) {
  const { shareProject, changePermission, unshareProject, refreshProject } = useProjects()
  const [email, setEmail] = useState("")
  const [role, setRole] = useState<Role>("view")
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const removed = useRef(false)
  const people = collaborators(project).sort(([, a], [, b]) => a.addedAt - b.addedAt)

  // someone may have left since this browser last looked
  const { id } = project
  useEffect(() => {
    refreshProject(id).catch(() => {})
  }, [refreshProject, id])

  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      setDone(await work())
      return true
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Try again in a moment.")
      return false
    } finally {
      setBusy(false)
    }
  }

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (emailProblem(email)) return
    const ok = await run(async () => {
      const address = await shareProject(id, email, role)
      return `${address} ${role === "edit" ? "can edit" : "can view"} it now.`
    })
    if (!ok) return
    setEmail("")
    setChecked(false)
  }

  return (
    <div className="space-y-6">
      <form onSubmit={(e) => void invite(e)} noValidate className="space-y-3">
        <Field label="Email" error={checked ? emailProblem(email) : null}>
          {(control) => (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                {...control}
                type="email"
                autoComplete="off"
                placeholder="colleague@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setError(null)
                }}
              />
              <div className="flex gap-2">
                <RoleSelect label="What they can do" value={role} onChange={setRole} />
                <BusyButton type="submit" busy={busy}>
                  Share
                </BusyButton>
              </div>
            </div>
          )}
        </Field>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <p role="status" className="text-sm empty:hidden">
          {done}
        </p>
      </form>

      <section aria-labelledby="share-people">
        <h3
          ref={heading}
          id="share-people"
          tabIndex={-1}
          className={cn("border-b pb-2 text-sm font-medium", HEADING_FOCUS)}
        >
          Who has access
        </h3>
        {people.length === 0 ? (
          <p className="text-muted-foreground py-3 text-sm">Only you.</p>
        ) : (
          <ul className="divide-y">
            {people.map(([uid, share]) => (
              <li key={uid} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1 text-sm break-all">{share.email}</span>
                <RoleSelect
                  label={`What ${share.email} can do`}
                  value={canEdit(share.permission) ? "edit" : "view"}
                  onChange={(next) =>
                    void run(async () => {
                      await changePermission(id, uid, next)
                      return `${share.email} ${next === "edit" ? "can edit" : "can only view"} it now.`
                    })
                  }
                />
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${share.email}`}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent
                    onCloseAutoFocus={(event) => {
                      if (!removed.current) return
                      // the row goes, and its button with it
                      removed.current = false
                      event.preventDefault()
                      heading.current?.focus()
                    }}
                  >
                    <AlertDialogHeader>
                      <AlertDialogTitle>Stop sharing with {share.email}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        They lose access at once. Anything they added stays in the project.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => {
                          removed.current = true
                          void run(async () => {
                            await unshareProject(id, uid)
                            return `${share.email} no longer has access.`
                          })
                        }}
                      >
                        Stop sharing
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
