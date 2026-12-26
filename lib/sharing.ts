import {
  FieldPath,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from "firebase/firestore/lite"
import {
  cloudContent,
  normalizePermission,
  normalizeProject,
  readSharedPath,
  sharedId,
  type Project,
  type SharedProject,
} from "@/lib/projects/model"
import type { Permission, ProjectShare } from "@/types/sharing"

// each one costs two reads, and anyone can send them
const INCOMING_MAX = 100

const shares = (db: Firestore) => collection(db, "projectShares")

// strips the characters the index was first built without; firestore.rules mirrors it
export function emailKey(email: string): string {
  return email.toLowerCase().replace(/[.#$[\]/]/g, "_")
}

const sameEmail = (a: unknown, b: string) =>
  typeof a === "string" && a.toLowerCase() === b.toLowerCase()

// makes a verified address findable; false when another address already holds its key
export async function indexEmail(
  db: Firestore,
  uid: string,
  email: string,
  previous?: string
): Promise<boolean> {
  if (previous && emailKey(previous) !== emailKey(email)) await unindexEmail(db, uid, previous)
  const ref = doc(db, "userIndex", emailKey(email))
  const found = await getDoc(ref)
  if (found.exists()) {
    const entry = found.data()
    // version 3 also stored a name and a picture here, which writing it again drops
    const current = !("displayName" in entry || "photoURL" in entry)
    if (entry.uid === uid && sameEmail(entry.email, email) && current) return true
    if (entry.uid !== uid && !sameEmail(entry.email, email)) return false
  }
  await setDoc(ref, { email, uid, createdAt: Date.now() })
  return true
}

export async function unindexEmail(db: Firestore, uid: string, email: string): Promise<void> {
  const ref = doc(db, "userIndex", emailKey(email))
  const found = await getDoc(ref)
  if (found.exists() && found.data().uid === uid) await deleteDoc(ref)
}

export async function findUserByEmail(
  db: Firestore,
  email: string
): Promise<{ uid: string; email: string } | null> {
  const wanted = email.trim()
  if (!/^[^\s/]+@[^\s/]+$/.test(wanted)) return null
  const found = await getDoc(doc(db, "userIndex", emailKey(wanted)))
  if (!found.exists()) return null
  const entry = found.data()
  // a.b@x and a_b@x share one key, so the address itself decides
  if (typeof entry.uid !== "string" || !sameEmail(entry.email, wanted)) return null
  return { uid: entry.uid, email: entry.email }
}

// the owner's own records; the rules refuse the query unless it names the owner
export async function sharesOf(
  db: Firestore,
  ownerId: string,
  projectId: string,
  userId?: string
): Promise<DocumentReference[]> {
  const found = await getDocs(
    query(
      shares(db),
      where("ownerId", "==", ownerId),
      where("projectId", "==", projectId),
      ...(userId ? [where("sharedWithUserId", "==", userId)] : [])
    )
  )
  return found.docs.map((snap) => snap.ref)
}

interface Owner {
  uid: string
  email: string
}

export async function shareProject(
  db: Firestore,
  owner: Owner,
  project: Pick<Project, "id" | "name">,
  target: Owner,
  permission: Permission
): Promise<void> {
  const existing = await sharesOf(db, owner.uid, project.id, target.uid)
  const now = Date.now()
  const batch = writeBatch(db)
  batch.update(
    doc(db, "users", owner.uid, "projects", project.id),
    new FieldPath("sharedWith", target.uid),
    { email: target.email, permission, addedAt: now, addedBy: owner.uid },
    "isShared",
    true,
    "updatedAt",
    now
  )
  // a flat copy: "shared with me" cannot be a query across every owner's projects
  for (const ref of existing) batch.update(ref, { permission, updatedAt: now })
  if (existing.length === 0) {
    const ref = doc(shares(db))
    batch.set(ref, {
      id: ref.id,
      projectId: project.id,
      projectPath: `users/${owner.uid}/projects/${project.id}`,
      ownerId: owner.uid,
      ownerEmail: owner.email,
      sharedWithUserId: target.uid,
      sharedWithEmail: target.email,
      permission,
      projectName: project.name,
      createdAt: now,
      updatedAt: now,
    })
  }
  await batch.commit()
}

export async function changePermission(
  db: Firestore,
  ownerId: string,
  projectId: string,
  userId: string,
  permission: Permission
): Promise<void> {
  const records = await sharesOf(db, ownerId, projectId, userId)
  const now = Date.now()
  const batch = writeBatch(db)
  batch.update(
    doc(db, "users", ownerId, "projects", projectId),
    new FieldPath("sharedWith", userId, "permission"),
    permission,
    "updatedAt",
    now
  )
  for (const ref of records) batch.update(ref, { permission, updatedAt: now })
  await batch.commit()
}

export async function unshareProject(
  db: Firestore,
  ownerId: string,
  projectId: string,
  userId: string
): Promise<void> {
  const records = await sharesOf(db, ownerId, projectId, userId)
  const batch = writeBatch(db)
  batch.update(
    doc(db, "users", ownerId, "projects", projectId),
    new FieldPath("sharedWith", userId),
    deleteField(),
    "updatedAt",
    Date.now()
  )
  for (const ref of records) batch.delete(ref)
  await batch.commit()
}

export type IncomingShare = Pick<ProjectShare, "id" | "projectPath" | "ownerEmail" | "projectName">

export interface Incoming {
  projects: SharedProject[]
  // the project behind these is gone, or access to it was taken away
  dead: IncomingShare[]
}

// a share is written by its sender, so only a path of the expected shape is ever opened
function projectDoc(db: Firestore, path: string): DocumentReference | null {
  const parts = readSharedPath(path)
  return parts && doc(db, "users", parts.owner, "projects", parts.project)
}

export async function loadIncoming(db: Firestore, uid: string): Promise<Incoming> {
  const found = await getDocs(
    query(shares(db), where("sharedWithUserId", "==", uid), limit(INCOMING_MAX))
  )
  const byPath = new Map(
    found.docs.map((snap) => [String(snap.data().projectPath), { ...snap.data(), id: snap.id }])
  )
  const incoming: Incoming = { projects: [], dead: [] }

  await Promise.all(
    [...byPath].map(async ([projectPath, share]) => {
      const { ownerEmail, projectName } = share as Partial<ProjectShare>
      const lost = () =>
        incoming.dead.push({
          id: share.id,
          projectPath,
          ownerEmail: typeof ownerEmail === "string" ? ownerEmail : "",
          projectName: typeof projectName === "string" ? projectName : "",
        })
      const ref = projectDoc(db, projectPath)
      if (!ref) return void lost()
      try {
        const snap = await getDoc(ref)
        const project = snap.exists() ? normalizeProject(snap.data(), snap.id) : null
        if (!project) return void lost()
        incoming.projects.push({
          ...project,
          id: sharedId(projectPath),
          ownerEmail: project.ownerEmail ?? (typeof ownerEmail === "string" ? ownerEmail : ""),
          // the project's own record is what the rules go by
          permission: normalizePermission(project.sharedWith?.[uid]?.permission),
          projectPath,
        })
      } catch (error) {
        // the rules cannot tell a deleted project from a closed one
        if ((error as { code?: string }).code !== "permission-denied") throw error
        lost()
      }
    })
  )
  incoming.projects.sort((a, b) => b.updatedAt - a.updatedAt)
  return incoming
}

// everything a collaborator changes goes through one transaction on the current copy
export async function editSharedProject(
  db: Firestore,
  projectPath: string,
  change: (project: Project) => Project
): Promise<Omit<Project, "id">> {
  const ref = projectDoc(db, projectPath)
  if (!ref) throw new Error("This shared project cannot be opened.")
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref)
    const current = snap.exists() ? normalizeProject(snap.data(), snap.id) : null
    if (!current) throw new Error("Its owner deleted this project.")
    const { id: _id, ...next } = change(current)
    tx.update(ref, cloudContent(next))
    return next
  })
}

// path of each project shared with this person -> the records that say so
async function receivedShares(db: Firestore, uid: string) {
  const found = await getDocs(query(shares(db), where("sharedWithUserId", "==", uid)))
  const byPath = new Map<string, DocumentReference[]>()
  for (const snap of found.docs) {
    const path = String(snap.data().projectPath)
    byPath.set(path, [...(byPath.get(path) ?? []), snap.ref])
  }
  return byPath
}

export async function leaveProject(db: Firestore, uid: string, projectPath: string): Promise<void> {
  const records = (await receivedShares(db, uid)).get(projectPath) ?? []
  await leaveWith(db, uid, projectPath, records)
}

async function leaveWith(
  db: Firestore,
  uid: string,
  projectPath: string,
  records: readonly DocumentReference[]
): Promise<void> {
  const ref = projectDoc(db, projectPath)
  try {
    const batch = writeBatch(db)
    if (ref) batch.update(ref, new FieldPath("sharedWith", uid), deleteField())
    for (const record of records) batch.delete(record)
    await batch.commit()
  } catch (error) {
    if ((error as { code?: string }).code !== "permission-denied") throw error
    // already removed from the project, so only the leftover record is ours to clear
    const batch = writeBatch(db)
    for (const record of records) batch.delete(record)
    await batch.commit()
  }
}

const inChunks = async (db: Firestore, refs: DocumentReference[]) => {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db)
    for (const ref of refs.slice(i, i + 400)) batch.delete(ref)
    await batch.commit()
  }
}

// everything firestore holds about one account; shares first, so nobody is left pointing at nothing
export async function eraseAccountData(
  db: Firestore,
  uid: string,
  emails: readonly string[]
): Promise<{ projects: number }> {
  for (const [path, records] of await receivedShares(db, uid)) {
    await leaveWith(db, uid, path, records)
  }
  const sent = await getDocs(query(shares(db), where("ownerId", "==", uid)))
  await inChunks(
    db,
    sent.docs.map((snap) => snap.ref)
  )
  const projects = await getDocs(query(collection(db, "users", uid, "projects")))
  await inChunks(
    db,
    projects.docs.map((snap) => snap.ref)
  )
  for (const email of new Set(emails)) await unindexEmail(db, uid, email)
  await inChunks(db, [doc(db, "users", uid)])
  return { projects: projects.size }
}
