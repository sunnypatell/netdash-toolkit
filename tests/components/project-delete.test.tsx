import { act, cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// a deleted project came back after a refresh; every path that could resurrect one is covered here

// loaded once, so the account outlives the tabs that vi.resetModules closes
const fake = await vi.hoisted(() => import("../fakes/firestore-lite"))
const { cloud, denied } = fake

let currentUser: { uid: string; email: string; emailVerified: boolean } | null = null

vi.mock("@/lib/firebase", () => ({
  isFirebaseConfigured: () => true,
  ensureAuth: async () => ({ auth: {}, googleProvider: {} }),
  ensureFirestore: async () => ({}),
  confirmSession: async () => {},
  hasStoredSession: async () => true,
  writeSessionHint: () => {},
}))

vi.mock("@/contexts/auth-context", async () => {
  const react = await import("react")
  return {
    useAuth: () => ({ user: currentUser, loading: false }),
    AuthProvider: ({ children }: { children: React.ReactNode }) =>
      react.createElement(react.Fragment, null, children),
  }
})

vi.mock("firebase/firestore/lite", () => ({ ...fake }))

const ada = { uid: "uid-1", email: "a@example.com", emailVerified: false }
const ben = { uid: "uid-2", email: "b@example.com", emailVerified: false }
const CLOUD_P1 = "users/uid-1/projects/p1"
const siteA = {
  name: "Site A",
  description: "",
  items: [],
  tags: [],
  createdAt: 1,
  updatedAt: 1,
  ownerId: "uid-1",
  ownerEmail: "a@example.com",
}

// here and in the account, as an app that has synced before would have it
function seed() {
  localStorage.setItem("netdash-projects", JSON.stringify([{ ...siteA, id: "p1" }]))
  cloud.docs.set(CLOUD_P1, { ...siteA })
}

const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? "[]") as unknown[]
const storedIds = () => read("netdash-projects").map((p) => (p as { id: string }).id)
const tombstonedIds = () => read("netdash-deleted-projects").map((e) => (e as [string])[0])

beforeEach(() => {
  localStorage.clear()
  cloud.reset()
  currentUser = ada
})

afterEach(() => {
  cleanup()
  vi.resetModules()
})

// each call after resetModules is a new tab: its own module state over the same storage
async function openTab(settle = currentUser !== null) {
  vi.resetModules()
  const { ProjectProvider, useProjects } = await import("@/contexts/project-context")
  const react = await import("react")
  let api: ReturnType<typeof useProjects> | null = null
  function Probe() {
    api = useProjects()
    return null
  }
  const tree = () => react.createElement(ProjectProvider, null, react.createElement(Probe))
  const view = render(tree())
  await waitFor(() => expect(api?.loading).toBe(false))
  const get = () => api!
  const ids = () => get().projects.map((p) => p.id)
  const settled = () => waitFor(() => expect(get().sync.status).toBe("synced"), { timeout: 4000 })
  if (settle) await settled()
  return { get, ids, view, settled, rerender: () => view.rerender(tree()) }
}
const syncNow = (tab: Awaited<ReturnType<typeof openTab>>) => act(() => tab.get().syncNow())

describe("deleting a saved project", () => {
  it("removes it here at once and from the account soon after, share records included", async () => {
    seed()
    cloud.docs.set("projectShares/s1", { ownerId: "uid-1", projectId: "p1" })
    const tab = await openTab()
    expect(tab.ids()).toEqual(["p1"])

    act(() => tab.get().deleteProject("p1"))
    expect(tab.ids()).toEqual([])
    expect(storedIds()).toEqual([])

    await waitFor(() => expect(cloud.docs.has(CLOUD_P1)).toBe(false), { timeout: 4000 })
    // left behind, it would keep pointing a collaborator at nothing
    expect(cloud.docs.has("projectShares/s1")).toBe(false)
    await waitFor(() => expect(tombstonedIds()).toEqual([]))
  })

  it("holds while signing in is still under way, and reaches the account after", async () => {
    seed()
    currentUser = null
    const tab = await openTab()
    act(() => tab.get().deleteProject("p1"))
    expect(tab.ids()).toEqual([])
    expect(cloud.docs.has(CLOUD_P1)).toBe(true)
    expect(tombstonedIds()).toEqual(["p1"])

    currentUser = ada
    tab.rerender()
    await waitFor(() => expect(cloud.docs.has(CLOUD_P1)).toBe(false), { timeout: 4000 })
    await tab.settled()
    expect(tab.ids()).toEqual([])
  })

  it("is not undone by an answer that was already on its way", async () => {
    seed()
    const tab = await openTab()
    // the account changed, so the next look reads the whole project back
    cloud.docs.set(CLOUD_P1, { ...siteA, name: "Renamed elsewhere", updatedAt: 9 })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    cloud.onRequest = (what) => (what.startsWith("list users") ? held : Promise.resolve())
    let running: Promise<void> = Promise.resolve()
    act(() => {
      running = tab.get().syncNow()
    })
    await waitFor(() => expect(cloud.log.at(-1)).toMatch(/^list users/))
    act(() => tab.get().deleteProject("p1"))
    release()
    await act(() => running)
    expect(tab.ids()).toEqual([])
    await syncNow(tab)
    expect(cloud.docs.has(CLOUD_P1)).toBe(false)
  })

  it("lets a signed-out visitor delete their own local work", async () => {
    localStorage.setItem("netdash-projects", JSON.stringify([{ id: "p1", name: "Local" }]))
    currentUser = null
    const tab = await openTab()
    act(() => tab.get().deleteProject("p1"))
    expect(tab.ids()).toEqual([])
    expect(storedIds()).toEqual([])
    expect(cloud.log).toEqual([])
  })

  it("done signed out still reaches the account at the next sign-in", async () => {
    seed()
    currentUser = null
    const out = await openTab()
    act(() => out.get().deleteProject("p1"))
    out.view.unmount()

    currentUser = ada
    const back = await openTab()
    expect(cloud.docs.has(CLOUD_P1)).toBe(false)
    expect(back.ids()).toEqual([])
  })

  it("is not undone by a second tab that still shows the project", async () => {
    seed()
    const a = await openTab()
    const b = await openTab()
    expect(b.ids()).toEqual(["p1"])

    act(() => a.get().deleteProject("p1"))
    await syncNow(a)
    // b saw nothing of it: the storage event has not been delivered
    await syncNow(b)
    expect(cloud.docs.has(CLOUD_P1)).toBe(false)
    expect(b.ids()).toEqual([])
    expect(storedIds()).toEqual([])
  })

  it("brings the project back when the account refuses", async () => {
    seed()
    const tab = await openTab()
    cloud.onDelete = async () => {
      throw denied()
    }
    act(() => tab.get().deleteProject("p1"))
    await syncNow(tab)
    // hiding a project whose delete failed would leave nothing to retry
    expect(tab.ids()).toEqual(["p1"])
    expect(tombstonedIds()).toEqual([])
  })

  it("stays done when the tab reloads halfway", async () => {
    seed()
    const first = await openTab()
    cloud.onDelete = () => new Promise<void>(() => {})
    act(() => first.get().deleteProject("p1"))
    await waitFor(() => expect(cloud.log.at(-1)).toMatch(/^commit/), { timeout: 4000 })
    first.view.unmount()

    cloud.onDelete = async () => {}
    const second = await openTab()
    expect(second.ids()).toEqual([])
    await waitFor(() => expect(cloud.docs.has(CLOUD_P1)).toBe(false), { timeout: 4000 })
  })

  it("is only settled by the account that owned the project", async () => {
    seed()
    const mine = await openTab()
    cloud.onDelete = async () => {
      throw Object.assign(new Error("offline"), { code: "unavailable" })
    }
    act(() => mine.get().deleteProject("p1"))
    await syncNow(mine)
    expect(tombstonedIds()).toEqual(["p1"])
    mine.view.unmount()

    currentUser = ben
    await openTab()
    // another account's copy says nothing about this one's
    expect(tombstonedIds()).toEqual(["p1"])
    expect(cloud.docs.has(CLOUD_P1)).toBe(true)
  })
})

describe("signing out", () => {
  it("does not let an answer on its way put the projects back", async () => {
    seed()
    const tab = await openTab()
    cloud.docs.set(CLOUD_P1, { ...siteA, name: "Renamed elsewhere", updatedAt: 9 })
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    cloud.onRequest = (what) => (what.startsWith("list users") ? held : Promise.resolve())
    let running: Promise<void> = Promise.resolve()
    act(() => {
      running = tab.get().syncNow()
    })
    await waitFor(() => expect(cloud.log.at(-1)).toMatch(/^list users/))
    act(() => tab.get().signedOut("uid-1", false))
    currentUser = null
    tab.rerender()
    release()
    await act(() => running)
    await waitFor(() => expect(storedIds()).toEqual([]))
    expect(tab.ids()).toEqual([])
  })

  it("forgets the address, also when the projects stay and it was just being listed", async () => {
    seed()
    currentUser = { ...ada, emailVerified: true }
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    cloud.onRequest = (what) => (what.startsWith("set userIndex") ? held : Promise.resolve())
    const tab = await openTab(false)
    await waitFor(() => expect(cloud.log.at(-1)).toBe("set userIndex/a@example_com"))
    act(() => tab.get().signedOut("uid-1", true))
    currentUser = null
    tab.rerender()
    release()
    await waitFor(() => expect(cloud.docs.has("userIndex/a@example_com")).toBe(true))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(localStorage.getItem("netdash-email-index")).toBeNull()
    expect(storedIds()).toEqual(["p1"])
  })

  it("still takes an address off the list when it was changed before signing in again", async () => {
    seed()
    cloud.docs.set("userIndex/a@example_com", { uid: "uid-1", email: "a@example.com" })
    currentUser = { ...ada, email: "new@example.com", emailVerified: true }
    await openTab()
    const listed = [...cloud.docs.keys()].filter((key) => key.startsWith("userIndex/"))
    expect(listed).toEqual(["userIndex/new@example_com"])
  })
})

describe("a project the account turned down", () => {
  it("is sent again once it is edited", async () => {
    const tab = await openTab()
    const text = "x".repeat(1_100_000)
    const big = await act(async () =>
      tab.get().addProject({ name: "Big", description: "", tags: [] })
    )
    await act(() =>
      tab.get().addItemToProject(big.id, { type: "other", name: "Log", data: { text } })
    )
    await waitFor(() => expect(tab.get().sync.refused.has(big.id)).toBe(true), { timeout: 4000 })
    expect(tab.get().sync.pending).toBe(0)

    const [log] = tab.get().projects[0].items
    await act(() => tab.get().removeItemFromProject(big.id, log.id))
    const path = `users/uid-1/projects/${big.id}`
    await waitFor(() => expect(cloud.docs.get(path)?.items).toEqual([]), { timeout: 4000 })
    expect(tab.get().sync.refused.size).toBe(0)
  })
})

describe("deleting an account", () => {
  it("loses nothing here when it fails halfway", async () => {
    seed()
    const tab = await openTab()
    // the projects are gone from the account by the time this fails
    cloud.onRequest = async (what) => {
      if (what === "get userIndex/a@example_com") {
        throw Object.assign(new Error("offline"), { code: "unavailable" })
      }
    }
    const removeUser = vi.fn(async () => null)
    await expect(act(() => tab.get().deleteAccount(removeUser, false))).rejects.toThrow(/reached/)
    expect(removeUser).not.toHaveBeenCalled()
    expect(tab.ids()).toEqual(["p1"])
    cloud.onRequest = async () => {}
    await syncNow(tab)
    expect(tab.ids()).toEqual(["p1"])
    expect(cloud.docs.has(CLOUD_P1)).toBe(true)
  })

  it("asks once for what others shared, however much that is", async () => {
    seed()
    const tab = await openTab()
    for (const n of [1, 2, 3]) {
      cloud.docs.set(`users/uid-2/projects/b${n}`, { ...siteA, sharedWith: { "uid-1": {} } })
      cloud.docs.set(`projectShares/s${n}`, {
        ownerId: "uid-2",
        sharedWithUserId: "uid-1",
        projectPath: `users/uid-2/projects/b${n}`,
      })
    }
    cloud.log.length = 0
    await act(() => tab.get().deleteAccount(async () => null, false))
    expect(cloud.log.filter((l) => l === "list projectShares")).toHaveLength(2)
    expect([...cloud.docs.keys()].filter((k) => k.startsWith("projectShares/"))).toEqual([])
    expect(cloud.docs.get("users/uid-2/projects/b1")?.sharedWith).toEqual({})
  })
})
