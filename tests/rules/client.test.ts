import { readFileSync } from "node:fs"
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing"
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app"
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  initializeFirestore,
  type Firestore,
} from "firebase/firestore/lite"
import { collection, getDocs, type Firestore as AdminFirestore } from "firebase/firestore"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import {
  applyPatch,
  canEdit,
  withItem,
  type Project,
  type ProjectItem,
} from "../../lib/projects/model"
import { createProjectStore } from "../../lib/projects/store"
import { refreshProject, syncAccount } from "../../lib/projects/sync"
import {
  changePermission,
  editSharedProject,
  emailKey,
  eraseAccountData,
  findUserByEmail,
  indexEmail,
  leaveProject,
  loadIncoming,
  shareProject,
  unindexEmail,
  unshareProject,
} from "../../lib/sharing"

// the app's own sharing and sync code against the deployed rules, as three signed-in people

const PEOPLE = {
  ada: { uid: "ada", email: "ada.l@example.com" },
  ben: { uid: "ben", email: "ben@example.com" },
  eve: { uid: "eve", email: "eve@example.com" },
}
type Person = keyof typeof PEOPLE

let env: RulesTestEnvironment
const apps: FirebaseApp[] = []
const dbs = {} as Record<Person, Firestore>

const refused = { code: "permission-denied" }
const PATH = "users/ada/projects/p1"

function browser() {
  const disk = new Map<string, string>()
  const store = createProjectStore(() => ({
    getItem: (key) => disk.get(key) ?? null,
    setItem: (key, value) => void disk.set(key, value),
    removeItem: (key) => void disk.delete(key),
  }))
  store.refresh()
  return store
}

const item = (id: string, data: Record<string, unknown> = {}): ProjectItem => ({
  id,
  type: "subnet",
  name: id,
  data,
  createdAt: 1,
})
const lab = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "Lab",
  description: "",
  items: [item("a")],
  tags: [],
  createdAt: 1,
  updatedAt: 1000,
  ...over,
})

const sync = (who: Person, store: ReturnType<typeof browser>) =>
  syncAccount(dbs[who], PEOPLE[who], store, { pull: true })

// ada's project in her account, already shared with ben
async function shared(permission: "view" | "edit") {
  const store = browser()
  store.add([lab()])
  await sync("ada", store)
  await shareProject(dbs.ada, PEOPLE.ada, lab(), PEOPLE.ben, permission)
  await sync("ada", store)
  return store
}

async function everything(path: string) {
  let ids: string[] = []
  await env.withSecurityRulesDisabled(async (ctx) => {
    const found = await getDocs(collection(ctx.firestore() as unknown as AdminFirestore, path))
    ids = found.docs.map((d) => d.id)
  })
  return ids
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-netdash",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  })
  const { host, port } = env.emulators.firestore!
  for (const who of Object.keys(PEOPLE) as Person[]) {
    const app = initializeApp({ projectId: "demo-netdash", apiKey: "demo" }, who)
    apps.push(app)
    dbs[who] = initializeFirestore(app, { ignoreUndefinedProperties: true })
    const { uid, email } = PEOPLE[who]
    connectFirestoreEmulator(dbs[who], host, port, {
      mockUserToken: { sub: uid, email, email_verified: true },
    })
  }
})
beforeEach(() => env.clearFirestore())
afterAll(async () => {
  await Promise.all(apps.map(deleteApp))
  await env.cleanup()
})

describe("finding a person by their address", () => {
  it("works for whoever listed themselves, whatever case it is typed in", async () => {
    expect(await indexEmail(dbs.ben, "ben", PEOPLE.ben.email)).toBe(true)
    expect(await indexEmail(dbs.ben, "ben", PEOPLE.ben.email)).toBe(true)
    expect(await findUserByEmail(dbs.ada, " Ben@Example.com ")).toEqual(PEOPLE.ben)
    expect(await findUserByEmail(dbs.ada, "nobody@example.com")).toBeNull()
    expect(await findUserByEmail(dbs.ada, "not an address")).toBeNull()
    await unindexEmail(dbs.ben, "ben", PEOPLE.ben.email)
    expect(await findUserByEmail(dbs.ada, PEOPLE.ben.email)).toBeNull()
  })

  it("drops the name and picture of a version 3 entry, and writes it only once", async () => {
    const ref = doc(dbs.ada, "userIndex", emailKey(PEOPLE.ada.email))
    const old = { ...PEOPLE.ada, displayName: "Ada", photoURL: null, createdAt: 1 }
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(ref.path).set(old)
    })
    expect(await indexEmail(dbs.ada, "ada", PEOPLE.ada.email)).toBe(true)
    const rewritten = (await getDoc(ref)).data()
    expect(rewritten).toEqual({ ...PEOPLE.ada, createdAt: expect.any(Number) })
    await indexEmail(dbs.ada, "ada", PEOPLE.ada.email)
    expect((await getDoc(ref)).data()).toEqual(rewritten)
  })

  it("does not take one address for another that shares its index key", async () => {
    // ada.l@example.com and ada_l@example.com are both stored as ada_l@example_com
    await indexEmail(dbs.ada, "ada", PEOPLE.ada.email)
    expect(await findUserByEmail(dbs.ben, "ada_l@example.com")).toBeNull()
    expect((await findUserByEmail(dbs.ben, PEOPLE.ada.email))?.uid).toBe("ada")
  })
})

describe("changing address", () => {
  it("moves the entry, also between two addresses that share its key", async () => {
    await indexEmail(dbs.ada, "ada", PEOPLE.ada.email)
    await indexEmail(dbs.ada, "ada", PEOPLE.ada.email, "ada_l@example.com")
    expect((await findUserByEmail(dbs.ben, PEOPLE.ada.email))?.uid).toBe("ada")
  })
})

describe("syncing an account", () => {
  it("round-trips a project between two browsers and merges what each added", async () => {
    const [home, office] = [browser(), browser()]
    const rows = { rows: [["10.0.0.0", 24]], nested: { empty: null } }
    home.add([lab({ items: [item("a", rows)], description: "core" })])
    await sync("ada", home)
    await sync("ada", office)
    expect(office.getSnapshot().projects[0]).toMatchObject({
      name: "Lab",
      description: "core",
      items: [{ id: "a", data: rows }],
    })

    home.edit("p1", (p) => withItem(p, item("from-home")))
    office.edit("p1", (p) => withItem(p, item("from-office")))
    office.edit("p1", (p) => applyPatch(p, { name: "Lab 2" }))
    await sync("ada", home)
    await sync("ada", office)
    await sync("ada", home)
    for (const store of [home, office]) {
      const [project] = store.getSnapshot().projects
      expect(project.name).toBe("Lab 2")
      expect(project.items.map((i) => i.id).sort()).toEqual(["a", "from-home", "from-office"])
    }
  })

  it("removes a deleted project from the other browser and leaves the rest", async () => {
    const [home, office] = [browser(), browser()]
    home.add([lab(), lab({ id: "p2", name: "Kept" })])
    await sync("ada", home)
    await sync("ada", office)
    home.remove("p1", "ada")
    await sync("ada", home)
    await sync("ada", office)
    expect(office.getSnapshot().projects.map((p) => p.name)).toEqual(["Kept"])
    expect(await everything("users/ada/projects")).toEqual(["p2"])
  })
})

describe("sharing a project", () => {
  it("lets a viewer read it and nothing more", async () => {
    await shared("view")
    const { projects, dead } = await loadIncoming(dbs.ben, "ben")
    expect(dead).toEqual([])
    expect(projects).toHaveLength(1)
    expect(projects[0]).toMatchObject({
      // never the bare id, which may also be one of ben's own projects
      id: "ada-p1",
      name: "Lab",
      permission: "view",
      projectPath: PATH,
      ownerEmail: PEOPLE.ada.email,
    })
    await expect(
      editSharedProject(dbs.ben, PATH, (p) => withItem(p, item("b")))
    ).rejects.toMatchObject(refused)
    expect((await loadIncoming(dbs.eve, "eve")).projects).toEqual([])
    await expect(getDoc(doc(dbs.eve, PATH))).rejects.toMatchObject(refused)
  })

  it("does not lose the owner's edit when an editor writes at the same time", async () => {
    const store = await shared("edit")
    store.edit("p1", (p) => withItem(p, item("from-ada")))
    await Promise.all([
      sync("ada", store),
      editSharedProject(dbs.ben, PATH, (p) => withItem(p, item("from-ben"))),
    ])
    await sync("ada", store)
    const ids = store.getSnapshot().projects[0].items.map((i) => i.id)
    expect(ids.sort()).toEqual(["a", "from-ada", "from-ben"])
  })

  it("changes what someone can do, and takes them off again", async () => {
    const store = await shared("view")
    await changePermission(dbs.ada, "ada", "p1", "ben", "edit")
    await refreshProject(dbs.ada, "ada", store, "p1")
    expect(canEdit(store.getSnapshot().projects[0].sharedWith!.ben.permission)).toBe(true)
    await editSharedProject(dbs.ben, PATH, (p) => applyPatch(p, { name: "Renamed" }))

    await unshareProject(dbs.ada, "ada", "p1", "ben")
    expect(await loadIncoming(dbs.ben, "ben")).toEqual({ projects: [], dead: [] })
    expect(await everything("projectShares")).toEqual([])
    await refreshProject(dbs.ada, "ada", store, "p1")
    expect(store.getSnapshot().projects[0]).toMatchObject({ name: "Renamed" })
    expect(store.getSnapshot().projects[0]).not.toHaveProperty("sharedWith")
  })

  it("shares once however often it is asked, with two people side by side", async () => {
    await shared("view")
    await shareProject(dbs.ada, PEOPLE.ada, lab(), PEOPLE.ben, "edit")
    await shareProject(dbs.ada, PEOPLE.ada, lab(), PEOPLE.eve, "view")
    expect(await everything("projectShares")).toHaveLength(2)
    expect((await loadIncoming(dbs.ben, "ben")).projects[0].permission).toBe("edit")
    expect((await loadIncoming(dbs.eve, "eve")).projects[0].permission).toBe("view")
  })

  it("lets someone leave without touching the project", async () => {
    const store = await shared("view")
    await leaveProject(dbs.ben, "ben", PATH)
    expect((await loadIncoming(dbs.ben, "ben")).projects).toEqual([])
    await refreshProject(dbs.ada, "ada", store, "p1")
    const [project] = store.getSnapshot().projects
    expect(project.items).toHaveLength(1)
    expect(project).not.toHaveProperty("sharedWith")
  })

  it("deleting the project clears what pointed at it", async () => {
    const store = await shared("view")
    store.remove("p1", "ada")
    await sync("ada", store)
    expect(await loadIncoming(dbs.ben, "ben")).toEqual({ projects: [], dead: [] })
  })

  it("shows a share whose project is gone as something to clear", async () => {
    await shared("view")
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(PATH).delete()
    })
    const { projects, dead } = await loadIncoming(dbs.ben, "ben")
    expect(projects).toEqual([])
    expect(dead).toMatchObject([{ projectPath: PATH, projectName: "Lab" }])
    await leaveProject(dbs.ben, "ben", PATH)
    expect(await everything("projectShares")).toEqual([])
  })
})

describe("deleting an account", () => {
  it("leaves nothing of it behind, and nothing of anyone else's harmed", async () => {
    await shared("edit")
    await indexEmail(dbs.ada, "ada", PEOPLE.ada.email)
    const bens = browser()
    bens.add([lab({ id: "b1", name: "Ben's" })])
    await sync("ben", bens)
    await shareProject(dbs.ben, PEOPLE.ben, { id: "b1", name: "Ben's" }, PEOPLE.ada, "view")

    expect(await eraseAccountData(dbs.ada, "ada", [PEOPLE.ada.email])).toEqual({ projects: 1 })

    expect(await everything("users/ada/projects")).toEqual([])
    expect(await everything("projectShares")).toEqual([])
    expect(await everything("userIndex")).toEqual([])
    await refreshProject(dbs.ben, "ben", bens, "b1")
    expect(bens.getSnapshot().projects[0]).toMatchObject({ name: "Ben's" })
    expect(bens.getSnapshot().projects[0]).not.toHaveProperty("sharedWith")
  })
})
