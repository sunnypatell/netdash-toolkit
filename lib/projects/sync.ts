import {
  collection,
  count,
  doc,
  getAggregate,
  getDoc,
  getDocs,
  query,
  runTransaction,
  sum,
  where,
  writeBatch,
  type Firestore,
} from "firebase/firestore/lite"
import type { FirebaseError } from "firebase/app"
import { confirmSession } from "@/lib/firebase"
import { sharesOf } from "@/lib/sharing"
import { mergeProject, sameContent } from "./merge"
import { CLOUD_MAX, cloudContent, cloudSize, normalizeProject, type Project } from "./model"
import { NO_ACCOUNT, pendingDeletes, unsynced, type ProjectStore } from "./store"

// everything that needs firestore loads this file, or each importer would download its own copy
export { initializeFirestore } from "firebase/firestore/lite"
export * as sharing from "@/lib/sharing"

export interface Account {
  uid: string
  email: string | null
}

// why the account would not take a project, and which version of it that was
export interface Refusal {
  at: number
  reason: string
}

export interface SyncReport {
  // by project id
  refused: Map<string, Refusal>
  // projects the account would not delete, so they are back
  restored: number
}

const TOO_BIG =
  "This project is over 1 MB, the most an account can hold for one project. It stays in this browser."

const CONNECTION = new Set([
  "unavailable",
  "unknown",
  "internal",
  "deadline-exceeded",
  "cancelled",
  "aborted",
])

export type CloudProblem = "connection" | "quota" | "refused"

export function cloudProblem(error: unknown): CloudProblem {
  const code = String((error as FirebaseError | undefined)?.code ?? "").replace("firestore/", "")
  if (code === "resource-exhausted") return "quota"
  // no new token: either offline, or the session is over and signing out follows
  if (CONNECTION.has(code) || code.startsWith("auth/")) return "connection"
  return error instanceof TypeError ? "connection" : "refused"
}

const projectsOf = (db: Firestore, uid: string) => collection(db, "users", uid, "projects")
const projectRef = (db: Firestore, uid: string, id: string) => doc(db, "users", uid, "projects", id)

type Docs = Awaited<ReturnType<typeof getDocs>>

function receive(store: ProjectStore, uid: string, found: Docs, complete: boolean) {
  const remote = found.docs.flatMap((snap): Project[] => {
    const project = normalizeProject(snap.data(), snap.id)
    return project ? [{ ...project, ownerId: uid }] : []
  })
  store.receive(uid, remote, complete)
}

// one read says whether anything changed: how many projects there are, and the sum of their versions
async function unchanged(db: Firestore, uid: string, store: ProjectStore): Promise<boolean> {
  const versions = Object.values(baseOf(store, uid)).map((version) => version.at)
  const totals = await getAggregate(query(projectsOf(db, uid)), {
    count: count(),
    sum: sum("updatedAt"),
  })
  const { count: held, sum: total } = totals.data()
  return held === versions.length && total === versions.reduce((a, b) => a + b, 0)
}

const baseOf = (store: ProjectStore, uid: string) =>
  (store.getSnapshot().accounts[uid] ?? NO_ACCOUNT).base

export async function pull(db: Firestore, uid: string, store: ProjectStore): Promise<void> {
  store.dropOrphans(uid)
  const versions = Object.values(baseOf(store, uid)).map((version) => version.at)
  if (versions.length > 0) {
    if (await unchanged(db, uid, store)) return store.markChecked(uid)
    const newer = where("updatedAt", ">", Math.max(...versions))
    receive(store, uid, await getDocs(query(projectsOf(db, uid), newer)), false)
    if (await unchanged(db, uid, store)) return store.markChecked(uid)
  }
  // first time here, or something was deleted elsewhere
  receive(store, uid, await getDocs(query(projectsOf(db, uid))), true)
  store.markChecked(uid)
}

export async function refreshProject(
  db: Firestore,
  uid: string,
  store: ProjectStore,
  id: string
): Promise<void> {
  const snap = await getDoc(projectRef(db, uid, id))
  const project = snap.exists() ? normalizeProject(snap.data(), id) : null
  if (project) store.receive(uid, [{ ...project, ownerId: uid }], false)
}

// read, merge and write in one transaction, so an edit from another device or person is never lost
export async function pushProject(
  db: Firestore,
  account: Account,
  store: ProjectStore,
  project: Project,
  confirm = () => confirmSession(account.uid)
): Promise<void> {
  const { uid, email } = account
  if (cloudSize(project) > CLOUD_MAX) throw new Error(TOO_BIG)
  const ref = projectRef(db, uid, project.id)
  const known = baseOf(store, uid)[project.id]
  const stored = await runTransaction(
    db,
    async (tx): Promise<Project> => {
      const snap = await tx.get(ref)
      const remote = snap.exists() ? normalizeProject(snap.data(), project.id) : null
      if (!remote) {
        // or a browser left open would fill an account that was just deleted
        await confirm()
        const { sharedWith: _shared, ...rest } = project
        const fresh: Project = { ...rest, ownerId: uid, ownerEmail: email ?? undefined }
        tx.set(ref, {
          ...cloudContent(fresh),
          createdAt: fresh.createdAt,
          ownerId: uid,
          ...(email && { ownerEmail: email }),
        })
        return fresh
      }
      const merged = { ...mergeProject(project, remote, known), ownerId: uid }
      if (sameContent(merged, remote)) return { ...remote, ownerId: uid }
      tx.update(ref, { ...cloudContent(merged), ownerId: uid })
      return merged
    },
    { maxAttempts: 3 }
  )
  store.settle(uid, project, stored)
}

async function pushDeletes(db: Firestore, uid: string, store: ProjectStore): Promise<number> {
  const snapshot = store.getSnapshot()
  const base = baseOf(store, uid)
  let restored = 0
  for (const id of pendingDeletes(snapshot, uid)) {
    // a project this account never received needs no request, once the account has been read at all
    if (!base[id] && snapshot.accounts[uid]?.checkedAt) {
      store.confirmDeleted(uid, [id])
      continue
    }
    try {
      const batch = writeBatch(db)
      batch.delete(projectRef(db, uid, id))
      for (const share of await sharesOf(db, uid, id)) batch.delete(share)
      await batch.commit()
    } catch (error) {
      if (cloudProblem(error) !== "refused") throw error
      restored += 1
    }
    // refused or done, hiding it any longer would only mislead
    store.confirmDeleted(uid, [id])
  }
  return restored
}

function refusal(error: unknown): string {
  const text = error instanceof Error ? error.message : ""
  if (text === TOO_BIG || /maximum (allowed )?size|longer than|too large/i.test(text)) {
    return TOO_BIG
  }
  return "The account did not accept this project. It is still saved in this browser."
}

// deletes, then what is new in the account, then what is new here
export async function syncAccount(
  db: Firestore,
  account: Account,
  store: ProjectStore,
  options: { pull: boolean; skip?: ReadonlyMap<string, number> }
): Promise<SyncReport> {
  store.refresh()
  const { uid } = account
  const refused: SyncReport["refused"] = new Map()

  const restored = await pushDeletes(db, uid, store)
  if (options.pull || restored > 0) await pull(db, uid, store)

  let confirmed: Promise<void> | undefined
  const confirm = () => (confirmed ??= confirmSession(uid))
  for (const { id, updatedAt } of unsynced(store.getSnapshot(), uid)) {
    // unchanged since the account turned it down
    if (options.skip?.get(id) === updatedAt) continue
    // as it is now: an edit may have landed while the one before it was on its way
    const project = store.getSnapshot().projects.find((p) => p.id === id)
    if (!project) continue
    try {
      await pushProject(db, account, store, project, confirm)
    } catch (error) {
      if (cloudProblem(error) !== "refused") throw error
      refused.set(id, { at: project.updatedAt, reason: refusal(error) })
    }
  }
  return { refused, restored }
}
