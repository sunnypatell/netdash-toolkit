import { describe, expect, it } from "vitest"
import {
  applyPatch,
  cleanTags,
  cloudContent,
  jsonSafe,
  normalizeProject,
  normalizeProjects,
  touch,
  withItem,
  withItemPatch,
  type Project,
  type ProjectItem,
} from "@/lib/projects/model"
import { mergeProject, sameContent, versionOf } from "@/lib/projects/merge"

const item = (id: string, over: Partial<ProjectItem> = {}): ProjectItem => ({
  id,
  type: "subnet",
  name: id,
  data: {},
  createdAt: 100,
  ...over,
})
const project = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "Site A",
  description: "",
  items: [],
  tags: [],
  createdAt: 100,
  updatedAt: 1000,
  ...over,
})
const ids = (p: Project) => p.items.map((i) => i.id)

describe("a stored project is untrusted", () => {
  it.each([null, undefined, 7, "x", []])("%j is not a project", (raw) => {
    expect(normalizeProject(raw)).toBeNull()
  })

  it("fills in what an old or broken record lacks", () => {
    const got = normalizeProject({
      id: "a/b",
      name: 5,
      items: "none",
      tags: ["lab", " Lab ", 3, ""],
      updatedAt: { seconds: 1_700_000_000, nanoseconds: 0 },
    })
    expect(got).toMatchObject({
      name: "5",
      description: "",
      items: [],
      tags: ["lab"],
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    })
    // a slash would change which firestore document it names
    expect(got?.id).not.toContain("/")
  })

  it("keeps every item addressable when ids are missing or repeated", () => {
    const got = normalizeProject({
      name: "x",
      items: [{ name: "a", id: "1" }, { name: "b", id: "1" }, { name: "c" }, null, "nope"],
    })
    expect(got?.items.map((i) => i.name)).toEqual(["a", "b", "c"])
    expect(new Set(got?.items.map((i) => i.id)).size).toBe(3)
    // the same input has to give the same ids, or every read would look like a change
    const again = normalizeProject({ name: "x", items: [{ name: "c" }] })
    expect(again?.items[0].id).toBe(
      normalizeProject({ name: "x", items: [{ name: "c" }] })?.items[0].id
    )
  })

  it("only keeps an href that points at a tool, and a date that can be shown", () => {
    const got = normalizeProject({
      name: "x",
      items: [
        { name: "a", href: "javascript:alert(1)", createdAt: 1e20 },
        { name: "b", href: "/tools/subnet-calculator/", createdAt: 5 },
      ],
    })
    expect(got?.items[0]).not.toHaveProperty("href")
    expect(got?.items[0].createdAt).toBe(0)
    expect(got?.items[1].href).toBe("/tools/subnet-calculator/")
  })

  it("reads an unknown permission as the least it could be", () => {
    const got = normalizeProject({ name: "x", sharedWith: { u: { permission: "owner" } } })
    expect(got?.sharedWith?.u.permission).toBe("view")
  })

  it("keeps one copy of a repeated project", () => {
    expect(
      normalizeProjects([
        { id: "a", name: "1" },
        { id: "a", name: "2" },
      ])
    ).toHaveLength(1)
    expect(normalizeProjects({ a: 1 })).toEqual([])
  })
})

describe("what firestore stores comes back as it was", () => {
  const roundTrip = (data: Record<string, unknown>) => {
    const sent = JSON.parse(JSON.stringify(cloudContent(project({ items: [item("a", { data })] }))))
    return normalizeProject(sent, "p1")?.items[0].data
  }

  it("leaves ordinary data readable", () => {
    const data = { input: { cidr: "192.0.2.0/24" }, hosts: ["192.0.2.1"] }
    expect(cloudContent(project({ items: [item("a", { data })] })).items[0].data).toEqual(data)
    expect(roundTrip(data)).toEqual(data)
  })

  it.each([
    [
      "an array inside an array, which firestore refuses",
      {
        rows: [
          ["a", 1],
          ["b", 2],
        ],
      },
    ],
    ["a reserved field name", { __id__: 1 }],
    ["an empty field name", { "": 1 }],
  ])("packs %s", (_name, data) => {
    expect(cloudContent(project({ items: [item("a", { data })] })).items[0].data).not.toEqual(data)
    expect(roundTrip(data)).toEqual(data)
  })

  it("turns what json cannot hold into something it can", () => {
    expect(jsonSafe({ n: 2n ** 70n, gone: undefined, f: () => 1 })).toEqual({
      n: "1180591620717411303424",
    })
  })
})

describe("editing", () => {
  it("always moves the version forward, even on a slow clock", () => {
    const ahead = Date.now() + 3_600_000
    expect(touch(ahead)).toBe(ahead + 1)
    expect(applyPatch(project({ updatedAt: ahead }), { name: "B" }).updatedAt).toBe(ahead + 1)
  })

  it("keeps the old name rather than store an empty one", () => {
    expect(applyPatch(project(), { name: "  " }).name).toBe("Site A")
    expect(withItemPatch(project({ items: [item("a")] }), "a", { name: " " }).items[0].name).toBe(
      "a"
    )
  })

  it("clears a note that was emptied", () => {
    const before = project({ items: [item("a", { notes: "core" })] })
    expect(withItemPatch(before, "a", { notes: "" }).items[0]).not.toHaveProperty("notes")
  })

  it("replaces a result together with its address and date, and keeps the id", () => {
    const before = project({
      items: [item("a", { data: { n: 1 }, href: "/tools/subnet-calculator/?q=1", notes: "core" })],
    })
    const [after] = withItemPatch(before, "a", { data: { n: 2 }, notes: "core" }).items
    expect(after).toMatchObject({ id: "a", data: { n: 2 }, notes: "core" })
    expect(after.createdAt).toBeGreaterThan(100)
    // the old address would reopen the old inputs
    expect(after).not.toHaveProperty("href")
    expect(withItemPatch(before, "a", { name: "b" }).items[0]).toMatchObject({
      data: { n: 1 },
      createdAt: 100,
      href: "/tools/subnet-calculator/?q=1",
    })
  })

  it("refuses the save that would end syncing for everything beside it", () => {
    const large = (id: string) => item(id, { data: { text: "x".repeat(600_000) } })
    const half = project({ items: [large("a")] })
    expect(() => withItem(half, large("b"))).toThrow(/Site A over 1 MB/)
    expect(() => withItemPatch(withItem(half, item("b")), "b", { data: large("b").data })).toThrow(
      /over 1 MB/
    )
    expect(ids(withItem(half, item("b")))).toEqual(["a", "b"])
    // one that is too big already stays in this browser, where it still takes more
    const over = project({ items: [large("a"), large("b")] })
    expect(ids(withItem(over, item("c")))).toEqual(["a", "b", "c"])
  })

  it("folds tags that differ only in case", () => {
    expect(cleanTags(["DC1", "dc1", "edge"])).toEqual(["DC1", "edge"])
  })
})

describe("merging two copies of one project", () => {
  const start = project({ items: [item("a"), item("b")] })
  const base = versionOf(start)

  it("takes the other side when this one did not change", () => {
    const remote = project({ name: "Renamed", updatedAt: 2000, items: [item("a")] })
    expect(mergeProject(start, remote, base)).toEqual(remote)
  })

  it("keeps this side when the account did not change", () => {
    const local = project({ name: "Renamed", updatedAt: 2000, items: [item("a")] })
    expect(mergeProject(local, { ...start, ownerId: "ada" }, base)).toEqual({
      ...local,
      ownerId: "ada",
    })
  })

  it("keeps what each side added and drops what either removed", () => {
    const local = project({ updatedAt: 2000, items: [item("a"), item("b"), item("mine")] })
    const remote = project({ updatedAt: 3000, items: [item("b"), item("theirs")] })
    const merged = mergeProject(local, remote, base)
    expect(ids(merged).sort()).toEqual(["b", "mine", "theirs"])
    // newer than both, so every other browser fetches it
    expect(merged.updatedAt).toBeGreaterThan(3000)
  })

  it("keeps an item that was edited here after the other side removed it", () => {
    const local = project({
      updatedAt: 2000,
      items: [item("a", { notes: "still needed", updatedAt: 2000 }), item("b")],
    })
    const remote = project({ updatedAt: 3000, items: [item("b")] })
    expect(ids(mergeProject(local, remote, base)).sort()).toEqual(["a", "b"])
  })

  it("takes the later edit of the same item, whichever project copy is newer", () => {
    const local = project({
      updatedAt: 2500,
      items: [item("a", { name: "later", updatedAt: 2500 }), item("b")],
    })
    const remote = project({
      name: "Theirs",
      updatedAt: 3000,
      items: [item("a", { name: "earlier", updatedAt: 2000 }), item("b")],
    })
    const merged = mergeProject(local, remote, base)
    expect(merged.name).toBe("Theirs")
    expect(merged.items.find((i) => i.id === "a")?.name).toBe("later")
  })

  it("keeps a rename, notes and tags that a later save elsewhere never saw", () => {
    const edited = { ...start, updatedAt: 2000, name: "Renamed", description: "Circuit 4471" }
    const saved = project({ updatedAt: 3000, tags: ["branch"], items: [...start.items, item("c")] })
    for (const merged of [mergeProject(saved, edited, base), mergeProject(edited, saved, base)]) {
      expect(merged).toMatchObject({
        name: "Renamed",
        description: "Circuit 4471",
        tags: ["branch"],
      })
      expect(ids(merged)).toEqual(["a", "b", "c"])
    }
  })

  it("takes the later name when both sides renamed it", () => {
    const local = project({ updatedAt: 2000, name: "Mine" })
    const remote = project({ updatedAt: 3000, name: "Theirs" })
    expect(mergeProject(local, remote, base).name).toBe("Theirs")
  })

  it("never loses an item when nothing is known about the last common copy", () => {
    const local = project({ updatedAt: 2000, items: [item("a")] })
    const remote = project({ updatedAt: 3000, items: [item("b")] })
    expect(ids(mergeProject(local, remote)).sort()).toEqual(["a", "b"])
  })

  it("leaves ownership and sharing to the account", () => {
    const entry = {
      email: "ben@example.com",
      permission: "view" as const,
      addedAt: 1,
      addedBy: "a",
    }
    const local = project({ updatedAt: 2000, name: "New", sharedWith: { old: entry } })
    const merged = mergeProject(
      local,
      project({ ownerId: "ada", sharedWith: { ben: entry } }),
      base
    )
    expect(merged).toMatchObject({ name: "New", ownerId: "ada" })
    expect(Object.keys(merged.sharedWith ?? {})).toEqual(["ben"])
  })

  it("does not call a different key order a difference", () => {
    const a = project({ items: [item("a", { data: { x: 1, y: { p: 1, q: 2 } } })] })
    const b = project({ items: [item("a", { data: { y: { q: 2, p: 1 }, x: 1 } })] })
    expect(sameContent(a, b)).toBe(true)
  })
})
