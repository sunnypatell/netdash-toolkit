import { readFileSync } from "node:fs"
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing"
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from "firebase/firestore"
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest"

const RULES = process.env.RULES_FILE ?? "firestore.rules"

let env: RulesTestEnvironment

const EMAIL = { ada: "ada.l@example.com", ben: "ben@example.com", eve: "eve@example.com" }
type Person = keyof typeof EMAIL

const as = (who: Person, token: Record<string, unknown> = {}) =>
  env
    .authenticatedContext(who, { email: EMAIL[who], email_verified: true, ...token })
    .firestore() as unknown as Firestore
const anonymous = () => env.unauthenticatedContext().firestore() as unknown as Firestore

const project = (over: Record<string, unknown> = {}) => ({
  name: "lab",
  description: "",
  items: [],
  tags: [],
  createdAt: 1,
  updatedAt: 1,
  ownerId: "ada",
  ownerEmail: EMAIL.ada,
  ...over,
})

const entry = (who: Person, permission: string) => ({
  email: EMAIL[who],
  permission,
  addedAt: 1,
  addedBy: "ada",
})

const share = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  projectId: "p1",
  projectPath: "users/ada/projects/p1",
  ownerId: "ada",
  ownerEmail: EMAIL.ada,
  sharedWithUserId: "ben",
  sharedWithEmail: EMAIL.ben,
  permission: "view",
  projectName: "lab",
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const seed = (write: (db: Firestore) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await write(ctx.firestore() as unknown as Firestore)
  })

const seedProject = (over: Record<string, unknown> = {}) =>
  seed((db) => setDoc(doc(db, "users/ada/projects/p1"), project(over)))

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-netdash",
    firestore: { rules: readFileSync(RULES, "utf8") },
  })
})
beforeEach(() => env.clearFirestore())
afterAll(() => env.cleanup())

describe("profiles", () => {
  const profile = { email: EMAIL.ada, displayName: "Ada", photoURL: null }

  it("are written and read by their owner only", async () => {
    await assertSucceeds(setDoc(doc(as("ada"), "users/ada"), profile, { merge: true }))
    await assertSucceeds(getDoc(doc(as("ada"), "users/ada")))
    await assertFails(getDoc(doc(as("eve"), "users/ada")))
    await assertFails(getDocs(collection(as("eve"), "users")))
    await assertFails(setDoc(doc(as("eve"), "users/ada"), profile, { merge: true }))
  })

  it("still update when an older document carries retired fields", async () => {
    await seed((db) => setDoc(doc(db, "users/ada"), { ...profile, lastLogin: 5 }))
    await assertSucceeds(
      setDoc(doc(as("ada"), "users/ada"), { ...profile, displayName: "A" }, { merge: true })
    )
  })

  it("reject another person's address and unknown fields", async () => {
    await assertFails(setDoc(doc(as("ada"), "users/ada"), { ...profile, email: EMAIL.ben }))
    await assertFails(setDoc(doc(as("ada"), "users/ada"), { ...profile, role: "admin" }))
  })
})

describe("the email index", () => {
  const index = (who: Person, over: Record<string, unknown> = {}) => ({
    email: EMAIL[who],
    uid: who,
    displayName: null,
    photoURL: null,
    createdAt: 1,
    ...over,
  })

  it("lets a verified user list themselves and be looked up", async () => {
    await assertSucceeds(
      setDoc(doc(as("ada"), "userIndex/ada_l@example_com"), index("ada"), { merge: true })
    )
    await assertSucceeds(getDoc(doc(as("ben"), "userIndex/ada_l@example_com")))
  })

  it("answers a missing address without an error", async () => {
    await assertSucceeds(getDoc(doc(as("ben"), "userIndex/nobody@example_com")))
  })

  it("cannot be enumerated, or read signed out", async () => {
    await assertFails(getDocs(collection(as("ben"), "userIndex")))
    await assertFails(getDoc(doc(anonymous(), "userIndex/ada_l@example_com")))
  })

  it("cannot be claimed for someone else's address", async () => {
    const target = "userIndex/ben@example_com"
    await assertFails(setDoc(doc(as("eve"), target), index("ben", { uid: "eve" })))
    await assertFails(setDoc(doc(as("eve"), target), index("eve")))
    await assertFails(
      setDoc(
        doc(as("eve", { email: EMAIL.ben, email_verified: false }), target),
        index("ben", { uid: "eve" })
      )
    )
  })

  it("follows an address to a re-created account, not to a colliding one", async () => {
    await seed((db) => setDoc(doc(db, "userIndex/ada_l@example_com"), index("ada", { uid: "old" })))
    await assertSucceeds(setDoc(doc(as("ada"), "userIndex/ada_l@example_com"), index("ada")))
    const twin = "ada_l@example.com"
    await assertFails(
      setDoc(
        doc(as("eve", { email: twin }), "userIndex/ada_l@example_com"),
        index("eve", { email: twin })
      )
    )
  })
})

describe("projects", () => {
  it("belong to their owner", async () => {
    const ref = (db: Firestore) => doc(db, "users/ada/projects/p1")
    await assertSucceeds(setDoc(ref(as("ada")), project()))
    await assertSucceeds(
      getDocs(query(collection(as("ada"), "users/ada/projects"), orderBy("updatedAt", "desc")))
    )
    await assertFails(getDoc(ref(as("eve"))))
    await assertFails(getDocs(collection(as("eve"), "users/ada/projects")))
    await assertFails(setDoc(ref(as("eve")), project()))
    await assertFails(getDoc(ref(anonymous())))
    await assertFails(deleteDoc(ref(as("eve"))))
    await assertSucceeds(deleteDoc(ref(as("ada"))))
  })

  it("still save when they predate sharing", async () => {
    const { ownerId: _id, ownerEmail: _email, ...legacy } = project()
    await seed((db) => setDoc(doc(db, "users/ada/projects/p1"), legacy))
    await assertSucceeds(updateDoc(doc(as("ada"), "users/ada/projects/p1"), { name: "x" }))
  })

  it("cannot be handed to another owner or filled with junk", async () => {
    const ref = doc(as("ada"), "users/ada/projects/p1")
    await assertFails(setDoc(ref, project({ ownerId: "eve" })))
    await assertFails(setDoc(ref, project({ name: 5 })))
    await assertFails(setDoc(ref, project({ name: "x".repeat(301) })))
    await assertFails(setDoc(ref, project({ items: "nope" })))
  })

  it("open to a collaborator at the permission they were given", async () => {
    await seedProject({ sharedWith: { ben: entry("ben", "view") }, isShared: true })
    const ref = doc(as("ben"), "users/ada/projects/p1")
    await assertSucceeds(getDoc(ref))
    await assertFails(updateDoc(ref, { items: [{ id: "1" }], updatedAt: 2 }))

    await seedProject({ sharedWith: { ben: entry("ben", "edit") }, isShared: true })
    await assertSucceeds(
      setDoc(ref, { items: [{ id: "1" }], name: "renamed", updatedAt: 2 }, { merge: true })
    )
  })

  it("keep an editor out of sharing, ownership and deletion", async () => {
    await seedProject({
      sharedWith: { ben: entry("ben", "admin"), eve: entry("eve", "view") },
      isShared: true,
    })
    const ref = doc(as("ben"), "users/ada/projects/p1")
    await assertFails(updateDoc(ref, { ownerId: "ben" }))
    await assertFails(updateDoc(ref, { "sharedWith.eve.permission": "edit" }))
    await assertFails(updateDoc(ref, { "sharedWith.eve": deleteField() }))
    await assertFails(updateDoc(ref, { createdAt: 99 }))
    await assertFails(updateDoc(ref, { injected: true }))
    await assertFails(deleteDoc(ref))
  })

  it("can be left by a collaborator, who cannot promote themselves instead", async () => {
    await seedProject({ sharedWith: { ben: entry("ben", "view") }, isShared: true })
    const ref = doc(as("ben"), "users/ada/projects/p1")
    await assertFails(updateDoc(ref, { "sharedWith.ben.permission": "admin" }))
    await assertFails(updateDoc(ref, { "sharedWith.ben": deleteField(), name: "bye" }))
    await assertSucceeds(updateDoc(ref, { "sharedWith.ben": deleteField() }))
    await assertFails(getDoc(ref))
  })
})

describe("shares", () => {
  const shareWith = (db: Firestore, over: Record<string, unknown> = {}, permission = "view") => {
    const batch = writeBatch(db)
    batch.update(doc(db, "users/ada/projects/p1"), {
      "sharedWith.ben": entry("ben", permission),
      isShared: true,
      updatedAt: 2,
    })
    batch.set(doc(db, "projectShares/s1"), share(over))
    return batch.commit()
  }

  const seedShare = async (permission = "view") => {
    await seedProject({ sharedWith: { ben: entry("ben", permission) }, isShared: true })
    await seed((db) => setDoc(doc(db, "projectShares/s1"), share({ permission })))
  }

  it("are created together with the project's own record of them", async () => {
    await seedProject()
    await assertSucceeds(shareWith(as("ada")))
    await assertSucceeds(
      getDocs(query(collection(as("ben"), "projectShares"), where("sharedWithUserId", "==", "ben")))
    )
    await assertFails(getDoc(doc(as("eve"), "projectShares/s1")))
    await assertFails(getDocs(collection(as("eve"), "projectShares")))
  })

  it("cannot misstate the project, the owner or the permission", async () => {
    await seedProject()
    await assertFails(setDoc(doc(as("ada"), "projectShares/s1"), share()))
    await assertFails(shareWith(as("ada"), { projectPath: "users/eve/projects/p1" }))
    await assertFails(shareWith(as("ada"), { ownerEmail: EMAIL.eve }))
    await assertFails(shareWith(as("ada"), { permission: "admin" }))
    await assertFails(shareWith(as("ada"), { permission: "root" }))
    await assertFails(setDoc(doc(as("eve"), "projectShares/s2"), share({ ownerId: "eve" })))
  })

  it("change permission in step with the project", async () => {
    await seedShare()
    const db = as("ada")
    await assertFails(updateDoc(doc(db, "projectShares/s1"), { permission: "edit" }))
    const batch = writeBatch(db)
    batch.update(doc(db, "users/ada/projects/p1"), { "sharedWith.ben.permission": "edit" })
    batch.update(doc(db, "projectShares/s1"), { permission: "edit", updatedAt: 3 })
    await assertSucceeds(batch.commit())
    await assertFails(updateDoc(doc(as("ben"), "projectShares/s1"), { permission: "admin" }))
  })

  it("are found by their owner only when the query names the owner", async () => {
    await seedShare()
    const shares = collection(as("ada"), "projectShares")
    const target = [where("projectId", "==", "p1"), where("sharedWithUserId", "==", "ben")]
    await assertFails(getDocs(query(shares, ...target)))
    await assertSucceeds(getDocs(query(shares, where("ownerId", "==", "ada"), ...target)))
  })

  it("can be ended from either side", async () => {
    await seedShare()
    await assertFails(deleteDoc(doc(as("eve"), "projectShares/s1")))
    await assertSucceeds(deleteDoc(doc(as("ben"), "projectShares/s1")))
    await seedShare()
    await assertSucceeds(deleteDoc(doc(as("ada"), "projectShares/s1")))
  })
})

it("everything else is closed", async () => {
  await assertFails(getDoc(doc(as("ada"), "anything/x")))
  await assertFails(setDoc(doc(as("ada"), "anything/x"), { a: 1 }))
})
