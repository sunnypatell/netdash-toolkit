"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import type { User } from "firebase/auth"
import { authErrorMessage } from "@/lib/auth-errors"
import {
  ensureAuth,
  hasStoredSession,
  isFirebaseConfigured,
  renewStaleToken,
  writeSessionHint,
  type FirebaseAuthServices,
} from "@/lib/firebase"

// a plain copy: the sdk changes its own user object in place, which react would never notice
export interface AuthUser {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  emailVerified: boolean
  hasPassword: boolean
}

type AccountApi = typeof import("@/lib/account")

// null when it worked, otherwise what to tell the user; empty when they cancelled
export type Outcome = string | null

interface AuthContextType {
  user: AuthUser | null
  loading: boolean
  isConfigured: boolean
  signInOpen: boolean
  setSignInOpen: (open: boolean) => void
  // fetches the sdk ahead of the click: a popup opened after a slow download gets blocked
  prepare: () => void
  // runs an account operation, then brings `user` up to date
  account: (
    run: (api: AccountApi, services: FirebaseAuthServices) => Promise<void>
  ) => Promise<Outcome>
  refreshUser: () => Promise<Outcome>
  signOut: () => Promise<Outcome>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

function snapshotOf(user: User): AuthUser {
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
    emailVerified: user.emailVerified,
    hasPassword: user.providerData.some((p) => p.providerId === "password"),
  }
}

const same = (a: AuthUser | null, b: AuthUser | null) => JSON.stringify(a) === JSON.stringify(b)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [signInOpen, setSignInOpen] = useState(false)
  // set by the first sign-in attempt of a visitor who arrived signed out, and so without the sdk
  const [requested, setRequested] = useState(false)
  const isConfigured = isFirebaseConfigured()

  const show = useCallback((next: User | null) => {
    const copy = next && snapshotOf(next)
    setUser((prev) => (same(prev, copy) ? prev : copy))
  }, [])

  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setLoading(false)
      return
    }

    let cancelled = false
    let unsubscribe: (() => void) | null = null

    const start = async () => {
      const services = requested || (await hasStoredSession()) ? await ensureAuth() : null
      if (cancelled) return
      if (!services) return setLoading(false)
      const { onIdTokenChanged } = await import("firebase/auth")
      if (cancelled) return
      // token rather than auth state: it also fires when a verified email reaches the token
      unsubscribe = onIdTokenChanged(services.auth, async (next) => {
        // offline it stays stale, and only sharing depends on it
        if (next) await renewStaleToken(next).catch(() => {})
        if (cancelled || services.auth.currentUser !== next) return
        show(next)
        setLoading(false)
        if (next) setSignInOpen(false)
        writeSessionHint(next !== null)
      })
    }

    // every await fetches a chunk, and a rejection here once left `loading` true forever
    start().catch((error: unknown) => {
      console.error("Failed to start sign-in:", error)
      if (!cancelled) setLoading(false)
    })

    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [requested, show])

  const account = useCallback<AuthContextType["account"]>(
    async (run) => {
      try {
        const [services, api] = await Promise.all([ensureAuth(), import("@/lib/account")])
        if (!services) return "Accounts are not set up on this copy of the app."
        setRequested(true)
        await run(api, services)
        show(services.auth.currentUser)
        return null
      } catch (error) {
        return authErrorMessage(error)
      }
    },
    [show]
  )

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      loading,
      isConfigured,
      signInOpen,
      setSignInOpen,
      prepare: () => void Promise.all([ensureAuth(), import("@/lib/account")]).catch(() => {}),
      account,
      refreshUser: () => account((api, { auth }) => api.reloadUser(auth)),
      signOut: () =>
        account(async (_api, { auth }) => {
          window.google?.accounts?.id?.disableAutoSelect()
          await auth.signOut()
          // here as well as in the listener, so the next cold load never pays for the sdk
          writeSessionHint(false)
        }),
    }),
    [user, loading, isConfigured, signInOpen, account]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}
