import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Firestore } from "firebase/firestore/lite"
import { applyPatch, withItem, type Project, type ProjectItem } from "@/lib/projects/model"
import { createProjectStore, pendingDeletes, unsynced } from "@/lib/projects/store"
import { cloudProblem, syncAccount } from "@/lib/projects/sync"
import { cloud, denied } from "../fakes/firestore-lite"

vi.mock("firebase/firestore/lite", () => import("../fakes/firestore-lite"))
const session = vi.hoisted(() => ({ confirm: async (_uid: string): Promise<void> => {} }))
vi.mock("@/lib/firebase", () => ({ confirmSession: (uid: string) => session.confirm(uid) }))

const db = {} as Firestore
const ada = { uid: "ada", email: "ada@example.com" }

class Disk {
  items = new Map<string, string>()
  full = false
  getItem = (key: string) => this.items.get(key) ?? null
  setItem = (key: string, value: string) => {
    if (this.full) throw new DOMException("full", "QuotaExceededError")
    this.items.set(key, value)
  }
  removeItem = (key: string) => void this.items.delete(key)
}

const item = (id: string): ProjectItem => ({
  id,
  type: "subnet",
  name: id,
  data: { cidr: "192.0.2.0/24" },
  createdAt: 1,
})
let next = 0
const project = (name: string, over: Partial<Project> = {}): Project => ({
  id: `p${(next += 1)}`,
  name,
  description: "",
  items: [],
  tags: [],
  createdAt: 1,
  updatedAt: Date.now(),
  ...over,
})

const browser = (disk = new Disk()) => {
  const store = createProjectStore(() => disk)
  store.refresh()
  return store
}
const sync = (store: ReturnType<typeof browser>, pull = true, account = ada) =>
  syncAccount(db, account, store, { pull })
const names = (store: ReturnType<typeof browser>) =>
  store
    .getSnapshot()
    .projects.map((p) => p.name)
    .sort()
const held = (uid = "ada") =>
  [...cloud.docs].filter(([path]) => path.startsWith(`users/${uid}/projects/`)).map(([, d]) => d)
const costOf = async (work: () => Promise<unknown>) => {
  cloud.log.length = 0
  await work()
  return [...cloud.log]
}

beforeEach(() => {
  cloud.reset()
  session.confirm = async () => {}
})

describe("tabs share one stored copy", () => {
  it("does not undo what another tab did", () => {
    const disk = new Disk()
    const [a, b] = [browser(disk), browser(disk)]
    const one = project("One")
    a.add([one])
    // b still shows the list from before a wrote
    b.add([project("Two")])
    a.edit(one.id, (p) => withItem(p, item("x")))
    b.edit(one.id, (p) => applyPatch(p, { name: "Renamed" }))
    a.refresh()
    expect(names(a)).toEqual(["Renamed", "Two"])
    expect(a.getSnapshot().projects.find((p) => p.id === one.id)?.items).toHaveLength(1)
  })

  it("keeps work the disk refused, and says so", () => {
    const disk = new Disk()
    const store = browser(disk)
    store.add([project("One")])
    disk.full = true
    store.add([project("Two")])
    expect(store.getSnapshot().persisted).toBe(false)
    store.refresh()
    expect(names(store)).toEqual(["One", "Two"])
    disk.full = false
    store.add([project("Three")])
    expect(store.getSnapshot().persisted).toBe(true)
    expect(names(browser(disk))).toEqual(["One", "Three", "Two"])
  })

  it("reads junk in storage as nothing saved", () => {
    const disk = new Disk()
    disk.items.set("netdash-projects", "{not json")
    disk.items.set("netdash-projects-sync", "[1]")
    disk.items.set("netdash-deleted-projects", '{"a":1}')
    expect(browser(disk).getSnapshot()).toMatchObject({ ready: true, projects: [] })
  })
})

describe("signing in", () => {
  it("adds this browser's projects to the account's, without copies of either", async () => {
    const other = browser()
    other.add([project("From the laptop")])
    await sync(other)

    const here = browser()
    here.add([project("Made signed out", { items: [item("a")] })])
    await sync(here)
    await sync(here)
    await sync(other)

    expect(names(here)).toEqual(["From the laptop", "Made signed out"])
    expect(names(other)).toEqual(names(here))
    expect(held()).toHaveLength(2)
    expect(held().every((d) => d.ownerId === "ada" && d.ownerEmail === ada.email)).toBe(true)
  })

  it("does not hand one account's projects to the next one", async () => {
    const shared = browser()
    shared.add([project("Ada's")])
    await sync(shared)
    await sync(shared, true, { uid: "ben", email: "ben@example.com" })
    expect(held("ben")).toEqual([])
    expect(names(shared)).toEqual(["Ada's"])

    shared.claim(shared.getSnapshot().projects.map((p) => p.id))
    await sync(shared, true, { uid: "ben", email: "ben@example.com" })
    expect(held("ben")).toHaveLength(1)
    // one id in two accounts would merge the two the next time either signs in here
    const ids = ["ada", "ben"].map((who) =>
      [...cloud.docs.keys()].find((path) => path.startsWith(`users/${who}/projects/`))
    )
    expect(ids[0]?.split("/").at(-1)).not.toBe(ids[1]?.split("/").at(-1))
    await sync(shared)
    expect(names(shared)).toEqual(["Ada's", "Ada's"])
  })

  it("lets the next account clear a copy left here without deleting the original", async () => {
    const shared = browser()
    shared.add([project("Ada's")])
    await sync(shared)
    const [left] = shared.getSnapshot().projects
    shared.remove(left.id, "ben")
    expect(names(shared)).toEqual([])
    await sync(shared)
    expect(held()).toHaveLength(1)
    expect(names(shared)).toEqual(["Ada's"])
  })
})

describe("edits made apart", () => {
  it("meet in the account, whoever syncs first", async () => {
    const [a, b] = [browser(), browser()]
    const p = project("Lab")
    a.add([p])
    await sync(a)
    await sync(b)

    a.edit(p.id, (x) => withItem(x, item("from-a")))
    b.edit(p.id, (x) => withItem(x, item("from-b")))
    b.edit(p.id, (x) => applyPatch(x, { tags: ["dc"] }))
    await sync(a)
    await sync(b)
    await sync(a)

    for (const store of [a, b]) {
      const [got] = store.getSnapshot().projects
      expect(got.items.map((i) => i.id).sort()).toEqual(["from-a", "from-b"])
      expect(got.tags).toEqual(["dc"])
      expect(unsynced(store.getSnapshot(), "ada")).toEqual([])
    }
  })

  it("keep a rename when another browser saves something without having seen it", async () => {
    const [here, there] = [browser(), browser()]
    const one = project("Before")
    here.add([one])
    await sync(here)
    await sync(there)
    here.edit(one.id, (p) => applyPatch(p, { name: "After", description: "Circuit 4471" }))
    await sync(here, false)
    // the later of the two, so its whole copy used to win
    there.edit(one.id, (p) => withItem({ ...p, updatedAt: p.updatedAt + 1000 }, item("x")))
    await sync(there, false)
    await sync(here)
    for (const store of [here, there]) {
      expect(store.getSnapshot().projects[0]).toMatchObject({
        name: "After",
        description: "Circuit 4471",
        items: [{ id: "x" }],
      })
    }
  })

  it("survive a reload while offline", async () => {
    const disk = new Disk()
    const store = browser(disk)
    const p = project("Lab")
    store.add([p])
    await sync(store)
    store.edit(p.id, (x) => applyPatch(x, { name: "Edited offline" }))

    const reloaded = browser(disk)
    expect(unsynced(reloaded.getSnapshot(), "ada")).toHaveLength(1)
    await sync(reloaded, false)
    expect(held()[0].name).toBe("Edited offline")
  })

  it("made while a write is on its way are not swallowed by its answer", async () => {
    const store = browser()
    const p = project("Lab")
    store.add([p])
    await sync(store)
    store.edit(p.id, (x) => applyPatch(x, { name: "First" }))
    cloud.onRequest = async (what) => {
      if (!what.startsWith("commit")) return
      cloud.onRequest = async () => {}
      store.edit(p.id, (x) => withItem(x, item("late")))
    }
    await sync(store, false)
    expect(store.getSnapshot().projects[0]).toMatchObject({ name: "First" })
    expect(store.getSnapshot().projects[0].items).toHaveLength(1)
    await sync(store, false)
    expect(held()[0]).toMatchObject({ name: "First", items: [{ id: "late" }] })
  })
})

describe("deletes", () => {
  it("reach other browsers, but not over an edit made there since", async () => {
    const [a, b] = [browser(), browser()]
    const [gone, edited] = [project("Gone"), project("Edited")]
    a.add([gone, edited])
    await sync(a)
    await sync(b)

    b.edit(edited.id, (x) => applyPatch(x, { name: "Edited there" }))
    a.remove(gone.id, "ada")
    a.remove(edited.id, "ada")
    await sync(a)
    await sync(b)
    expect(names(b)).toEqual(["Edited there"])
  })

  it("take the share records along", async () => {
    const store = browser()
    const p = project("Shared")
    store.add([p])
    await sync(store)
    cloud.docs.set("projectShares/s1", { ownerId: "ada", projectId: p.id })
    cloud.docs.set("projectShares/s2", { ownerId: "ada", projectId: "another" })
    store.remove(p.id, "ada")
    await sync(store, false)
    expect(held()).toEqual([])
    expect(cloud.docs.has("projectShares/s1")).toBe(false)
    expect(cloud.docs.has("projectShares/s2")).toBe(true)
  })

  it("bring the project back when the account refuses", async () => {
    const store = browser()
    const p = project("Kept")
    store.add([p])
    await sync(store)
    store.remove(p.id, "ada")
    cloud.onDelete = async () => {
      throw denied()
    }
    const report = await sync(store, false)
    expect(report.restored).toBe(1)
    expect(names(store)).toEqual(["Kept"])
    expect(pendingDeletes(store.getSnapshot(), "ada")).toEqual([])
  })

  it("wait for the connection, and stay hidden until then", async () => {
    const store = browser()
    const p = project("Gone")
    store.add([p])
    await sync(store)
    store.remove(p.id, "ada")
    cloud.onDelete = async () => {
      throw Object.assign(new Error("offline"), { code: "unavailable" })
    }
    await expect(sync(store)).rejects.toThrow()
    expect(names(store)).toEqual([])
    expect(pendingDeletes(store.getSnapshot(), "ada")).toEqual([p.id])
    cloud.onDelete = async () => {}
    await sync(store)
    expect(held()).toEqual([])
  })
})

describe("what a sync costs", () => {
  it("is one request when nothing changed", async () => {
    const store = browser()
    store.add([project("One"), project("Two"), project("Three")])
    await sync(store)
    expect(await costOf(() => sync(store))).toEqual(["count users/ada/projects"])
  })

  it("does not write a project that did not change", async () => {
    const store = browser()
    const [one, two] = [project("One"), project("Two")]
    store.add([one, two])
    await sync(store)
    store.edit(one.id, (p) => applyPatch(p, { name: "One b" }))
    const log = await costOf(() => sync(store, false))
    expect(log.filter((l) => l.startsWith("commit"))).toEqual([
      `commit users/ada/projects/${one.id}`,
    ])
  })
})

describe("what an account will not take", () => {
  it("names a project that is too big and still saves the rest", async () => {
    const store = browser()
    const big = project("Big", { items: [{ ...item("a"), data: { log: "x".repeat(1_100_000) } }] })
    store.add([big, project("Small")])
    const { refused } = await sync(store)
    expect(refused.get(big.id)).toMatchObject({ at: big.updatedAt })
    expect(refused.get(big.id)?.reason).toMatch(/over 1 MB/)
    expect(held().map((d) => d.name)).toEqual(["Small"])
  })

  it("tells a lost connection from a used-up quota and a refusal", () => {
    expect(cloudProblem(Object.assign(new Error(), { code: "unavailable" }))).toBe("connection")
    expect(cloudProblem(new TypeError("Failed to fetch"))).toBe("connection")
    expect(cloudProblem(Object.assign(new Error(), { code: "resource-exhausted" }))).toBe("quota")
    expect(cloudProblem(denied())).toBe("refused")
  })
})

describe("signing out", () => {
  const signedIn = async () => {
    const disk = new Disk()
    const store = browser(disk)
    store.add([project("Mine")])
    await sync(store)
    return { disk, store }
  }

  it("keeps the projects when asked to, and picks them up again without copies", async () => {
    const { store } = await signedIn()
    store.signedOut("ada", true)
    expect(names(store)).toEqual(["Mine"])
    await sync(store)
    expect(held()).toHaveLength(1)
    expect(names(store)).toEqual(["Mine"])
  })

  it("leaves nothing of the account behind when asked to", async () => {
    const { disk, store } = await signedIn()
    store.setShared({ uid: "ada", checkedAt: 1, projects: [] })
    store.signedOut("ada", false)
    expect(names(store)).toEqual([])
    expect([...disk.items.values()].join()).not.toMatch(/Mine|ada/)
    // the account still has them
    await sync(store)
    expect(names(store)).toEqual(["Mine"])
  })

  it("writes nothing into an account that was deleted elsewhere", async () => {
    const store = browser()
    store.add([project("One"), project("Two")])
    const asked: string[] = []
    session.confirm = async (uid) => {
      asked.push(uid)
      throw Object.assign(new Error("gone"), { code: "auth/user-token-expired" })
    }
    await expect(sync(store)).rejects.toThrow("gone")
    expect(held()).toEqual([])
    expect(names(store)).toEqual(["One", "Two"])

    session.confirm = async (uid) => void asked.push(uid)
    await sync(store)
    expect(held()).toHaveLength(2)
    // once for each sync, however many projects it creates
    expect(asked).toEqual(["ada", "ada"])
  })

  it("turns the projects into plain local work once the account is deleted", async () => {
    const { store } = await signedIn()
    store.disown("ada")
    const [mine] = store.getSnapshot().projects
    expect(mine).not.toHaveProperty("ownerId")
    expect(unsynced(store.getSnapshot(), "someone-new")).toHaveLength(1)
  })
})
