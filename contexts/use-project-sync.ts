"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { AuthUser } from "./auth-context"
import { ensureFirestore } from "@/lib/firebase"
import {
  NO_ACCOUNT,
  pendingDeletes,
  projectStore as store,
  unsynced,
  type Snapshot,
} from "@/lib/projects/store"
import type { Refusal } from "@/lib/projects/sync"
import type { IncomingShare } from "@/lib/sharing"

export type SyncStatus = "off" | "syncing" | "synced" | "offline" | "quota"

export interface SyncState {
  status: SyncStatus
  // changes made here that the account does not have yet
  pending: number
  checkedAt: number
  // project id -> why the account will not take it
  refused: ReadonlyMap<string, string>
}

// how old the last look at the account may be before a visit pays for another
const STALE = 5 * 60_000
const FRESH_ENOUGH = 30_000
const DEBOUNCE = 1500
const RETRY = { offline: 60_000, quota: 30 * 60_000 }
const INDEXED_KEY = "netdash-email-index"

let queue: Promise<unknown> = Promise.resolve()

// one request sequence at a time, across tabs too: two tabs syncing at once would double the quota
function locked<T>(work: () => Promise<T>): Promise<T> {
  const turn = async (): Promise<T> => {
    if (typeof navigator === "undefined" || !navigator.locks) return work()
    let started = false
    try {
      return await navigator.locks.request(
        "netdash-projects",
        { signal: AbortSignal.timeout(20_000) },
        () => {
          started = true
          return work()
        }
      )
    } catch (error) {
      // a tab that hangs while holding the lock must not stop this one
      if (started) throw error
      return work()
    }
  }
  const next = queue.then(turn)
  queue = next.catch(() => {})
  return next
}

const SAY = {
  connection: "Your account could not be reached. Check your connection and try again.",
  quota: "Sync has used up its free quota for today. Your work is saved here and will sync later.",
  refused: "Your account did not allow this change. Reload the page and try again.",
}

export async function openCloud() {
  let parts
  try {
    parts = await Promise.all([
      ensureFirestore(),
      import("@/lib/projects/sync"),
      import("@/lib/sharing"),
    ])
  } catch {
    throw new Error(SAY.connection)
  }
  const [db, sync, sharing] = parts
  if (!db) throw new Error("Accounts are not set up on this copy of the app.")
  return {
    db,
    sync,
    sharing,
    locked,
    // for an action someone is waiting on: an error they can read
    run: async <T>(work: () => Promise<T>): Promise<T> => {
      if (navigator.onLine === false) throw new Error(SAY.connection)
      try {
        return await locked(work)
      } catch (error) {
        const coded = typeof (error as { code?: unknown }).code === "string"
        if (!coded && !(error instanceof TypeError)) throw error
        throw new Error(SAY[sync.cloudProblem(error)])
      }
    },
  }
}

function readIndexed(): { uid: string; email: string } | null {
  try {
    const [uid, email] = (localStorage.getItem(INDEXED_KEY) ?? "").split(" ")
    return uid && email ? { uid, email } : null
  } catch {
    return null
  }
}

// the address an account was listed under before; after a sign-out only its older projects name it
export function formerEmail({ uid, email }: Pick<AuthUser, "uid" | "email">): string | undefined {
  const held = readIndexed()
  if (held?.uid === uid) return held.email
  const made = store.getSnapshot().projects.filter((p) => p.ownerId === uid)
  return made.find((p) => p.ownerEmail && p.ownerEmail !== email)?.ownerEmail
}

export function forgetIndexed() {
  try {
    localStorage.removeItem(INDEXED_KEY)
  } catch {
    // nothing was stored either
  }
}

const needsIndexing = (user: AuthUser) => {
  const done = readIndexed()
  return user.emailVerified && !!user.email && (done?.uid !== user.uid || done.email !== user.email)
}

export function useProjectSync(user: AuthUser | null, snapshot: Snapshot) {
  const [status, setStatus] = useState<SyncStatus>("off")
  const [refusals, setRefusals] = useState<ReadonlyMap<string, Refusal>>(new Map())
  const [deadShares, setDeadShares] = useState<IncomingShare[]>([])
  const skip = useRef(new Map<string, number>())
  const stopped = useRef(false)
  const current = useRef<string | null>(null)

  const uid = user?.uid ?? null
  const { ready } = snapshot

  useEffect(() => {
    current.current = uid
    skip.current = new Map()
    setRefusals(new Map())
    setDeadShares([])
    if (!uid) setStatus("off")
  }, [uid])

  const age = useCallback(
    () => Date.now() - (store.getSnapshot().accounts[uid ?? ""] ?? NO_ACCOUNT).checkedAt,
    [uid]
  )

  const sync = useCallback(
    async (options: { pull: boolean; force?: boolean }) => {
      if (!user || stopped.current) return
      const stillHere = () => current.current === user.uid && !stopped.current
      if (navigator.onLine === false) return setStatus("offline")
      setStatus("syncing")
      try {
        const { db, sync: engine, sharing } = await openCloud()
        await locked(async () => {
          if (!stillHere()) return
          // another tab, or the request queued before this one, may have just looked
          store.refresh()
          const pull = options.pull && (options.force || age() > FRESH_ENOUGH)
          const report = await engine.syncAccount(db, user, store, {
            pull,
            skip: options.force ? undefined : skip.current,
          })
          if (!stillHere()) return
          // an answer already known holds until the project changes, unless it was asked for again
          if (options.force) skip.current.clear()
          for (const [id, { at }] of report.refused) skip.current.set(id, at)
          setRefusals((before) => {
            const kept = options.force ? [] : before
            return new Map([...kept, ...report.refused])
          })
          if (pull) {
            const incoming = await sharing.loadIncoming(db, user.uid)
            if (!stillHere()) return
            store.setShared({ uid: user.uid, checkedAt: Date.now(), projects: incoming.projects })
            setDeadShares(incoming.dead)
          }
          if (user.email && needsIndexing(user)) {
            try {
              await sharing.indexEmail(db, user.uid, user.email, formerEmail(user))
              localStorage.setItem(INDEXED_KEY, `${user.uid} ${user.email}`)
            } catch (error) {
              // the projects are in sync all the same, and the next visit tries this again
              console.error("Could not list this address for sharing:", error)
            }
          }
        })
        if (stillHere()) setStatus("synced")
      } catch (error) {
        console.error("Project sync failed:", error)
        if (!stillHere()) return
        const quota = (error as { code?: string }).code === "resource-exhausted"
        setStatus(quota ? "quota" : "offline")
      }
    },
    [user, age]
  )

  // on arrival, but only when the last look is old enough to be worth a read
  useEffect(() => {
    if (!user || !ready) return
    if (age() > STALE || needsIndexing(user)) void sync({ pull: true })
    else setStatus("synced")
  }, [user, ready, age, sync])

  // a project edited since it was turned down gets another try
  const refused = useMemo(() => {
    const versions = new Map(snapshot.projects.map((p) => [p.id, p.updatedAt]))
    const standing = [...refusals].filter(([id, { at }]) => versions.get(id) === at)
    return new Map(standing.map(([id, { reason }]) => [id, reason]))
  }, [refusals, snapshot.projects])

  const pending = uid
    ? unsynced(snapshot, uid).filter((p) => !refused.has(p.id)).length +
      pendingDeletes(snapshot, uid).length
    : 0

  // typing a note or saving five results in a row becomes one write
  useEffect(() => {
    if (!uid || !ready || pending === 0) return
    const timer = setTimeout(() => void sync({ pull: false }), DEBOUNCE)
    return () => clearTimeout(timer)
  }, [uid, ready, pending, snapshot.projects, snapshot.deleted, sync])

  useEffect(() => {
    if (!uid) return
    const hasWork = () => {
      const now = store.getSnapshot()
      return unsynced(now, uid).length + pendingDeletes(now, uid).length > 0
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (hasWork()) void sync({ pull: false })
      } else if (age() > STALE) void sync({ pull: true })
    }
    const onOnline = () => void sync({ pull: age() > STALE })
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("online", onOnline)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("online", onOnline)
    }
  }, [uid, age, sync])

  useEffect(() => {
    if (status !== "offline" && status !== "quota") return
    const timer = setTimeout(() => {
      if (document.visibilityState === "visible") void sync({ pull: age() > STALE })
    }, RETRY[status])
    return () => clearTimeout(timer)
  }, [status, age, sync])

  const syncNow = useCallback(() => sync({ pull: true, force: true }), [sync])

  const freshen = useCallback(() => {
    if (age() > FRESH_ENOUGH) void sync({ pull: true })
  }, [age, sync])

  // deleting an account must not race a sync that would put everything back
  const whileStopped = useCallback(async <T>(work: () => Promise<T>): Promise<T> => {
    stopped.current = true
    try {
      return await work()
    } finally {
      stopped.current = false
    }
  }, [])

  // again once a request already on its way has landed, or its answer would put the projects back
  const signedOut = useCallback((account: string, keep: boolean) => {
    const clear = () => {
      forgetIndexed()
      store.signedOut(account, keep)
    }
    clear()
    void locked(async () => clear())
  }, [])

  const checkedAt = (snapshot.accounts[uid ?? ""] ?? NO_ACCOUNT).checkedAt
  const state = useMemo<SyncState>(
    () => ({ status: uid ? status : "off", pending, checkedAt, refused }),
    [uid, status, pending, checkedAt, refused]
  )

  return { sync: state, deadShares, syncNow, freshen, whileStopped, signedOut }
}
