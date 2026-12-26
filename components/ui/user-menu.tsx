"use client"

import { useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { FolderOpen, Loader2, LogOut, Settings } from "lucide-react"
import { toast } from "sonner"
import { AppLink } from "@/components/app-link"
import { syncText } from "@/components/projects/sync-status"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAuth, type AuthUser } from "@/contexts/auth-context"
import { useProjects } from "@/contexts/project-context"
import { count } from "@/lib/projects/format"

const SignInDialog = dynamic(
  () => import("@/components/ui/sign-in-dialog").then((m) => m.SignInDialog),
  { ssr: false }
)
const AccountSettingsDialog = dynamic(
  () => import("@/components/ui/account-settings-dialog").then((m) => m.AccountSettingsDialog),
  { ssr: false }
)

function initialsOf(user: AuthUser): string {
  const words = (user.displayName ?? "").split(/\s+/).filter(Boolean)
  if (words.length > 0)
    return words
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join("")
  return user.email?.[0]?.toUpperCase() ?? "?"
}

export function UserMenu() {
  const { user, loading, isConfigured, signInOpen, setSignInOpen } = useAuth()
  const signIn = useRef<HTMLButtonElement>(null)
  const before = useRef(user)

  // the account menu takes the focus with it when its account goes
  useEffect(() => {
    if (before.current && !user && document.activeElement === document.body) signIn.current?.focus()
    before.current = user
  }, [user])

  if (!isConfigured) return null
  if (user) return <AccountMenu user={user} />
  return (
    <>
      <Button
        ref={signIn}
        variant="outline"
        size="sm"
        disabled={loading}
        onClick={() => setSignInOpen(true)}
        className="h-9"
      >
        Sign in
      </Button>
      {signInOpen && <SignInDialog />}
    </>
  )
}

function AccountMenu({ user }: { user: AuthUser }) {
  const { signOut } = useAuth()
  const { projects, sync, signedOut } = useProjects()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  const own = projects.filter((p) => p.ownerId === user.uid)
  const unsaved = sync.pending + sync.refused.size

  const leave = async (keep: boolean) => {
    const problem = await signOut()
    if (problem !== null) {
      toast.error("Could not sign out", { description: problem })
      return
    }
    signedOut(user.uid, keep)
    toast.success("Signed out", {
      description:
        own.length === 0
          ? undefined
          : keep
            ? "Your projects are still in this browser."
            : "Your projects are in your account, not in this browser.",
    })
  }

  // a dialog opened from a menu item has no trigger of its own to return to
  const returnFocus = (event: Event) => {
    event.preventDefault()
    trigger.current?.focus()
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            ref={trigger}
            data-account-menu
            type="button"
            className="focus-visible:ring-ring flex size-9 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-2"
          >
            <span className="sr-only">Account menu for {user.email ?? "your account"}</span>
            <Avatar aria-hidden="true">
              <AvatarImage src={user.photoURL ?? undefined} referrerPolicy="no-referrer" />
              <AvatarFallback className="text-sm">{initialsOf(user)}</AvatarFallback>
            </Avatar>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-64" align="end">
          <DropdownMenuLabel className="space-y-1 font-normal">
            {user.displayName && <p className="text-sm font-medium">{user.displayName}</p>}
            <p className="text-sm break-all">{user.email}</p>
            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
              {sync.status === "syncing" && (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              )}
              {syncText(sync)}
            </p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <AppLink href="/projects/">
              <FolderOpen aria-hidden="true" />
              Projects
            </AppLink>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
            <Settings aria-hidden="true" />
            Account
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => (own.length > 0 ? setLeaving(true) : void leave(false))}
          >
            <LogOut aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {settingsOpen && (
        <AccountSettingsDialog open onOpenChange={setSettingsOpen} onCloseAutoFocus={returnFocus} />
      )}

      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent onCloseAutoFocus={returnFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Keep your projects in this browser?</AlertDialogTitle>
            <AlertDialogDescription>
              {unsaved > 0
                ? `${count(unsaved, "change")} made here ${unsaved === 1 ? "has" : "have"} not reached your account, and removing the copies loses ${unsaved === 1 ? "it" : "them"}.`
                : `${count(own.length, "project")} ${own.length === 1 ? "stays" : "stay"} in your account either way. On a shared computer, remove the copies.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="border-input text-foreground hover:bg-accent/10 border bg-transparent"
              onClick={() => void leave(false)}
            >
              Remove and sign out
            </AlertDialogAction>
            <AlertDialogAction onClick={() => void leave(true)}>
              Keep and sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
