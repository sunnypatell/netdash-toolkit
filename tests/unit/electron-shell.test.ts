import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { assetPath, serve } from "@/electron/app-protocol"
import { CONTENT_SECURITY_POLICY } from "@/electron/csp"
import { contextItems } from "@/electron/menu"
import { mergeSaved } from "@/electron/migration"
import { APP_ORIGIN } from "@/electron/navigation"
import { resolveCommandPath, toolEnvironment } from "@/electron/network/system"
import { placeWindow } from "@/electron/state"
import { compareVersions } from "@/electron/updates"

// the parts of the shell that need no window: serving, placing, migrating, comparing

vi.mock("electron", () => ({}))

describe("serving the export", () => {
  let root = ""
  const get = (path: string, method = "GET") =>
    serve(root, new Request(`${APP_ORIGIN}${path}`, { method }))

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "netdash-out-"))
    mkdirSync(join(root, "tools", "dns-lookup"), { recursive: true })
    writeFileSync(join(root, "index.html"), "home")
    writeFileSync(join(root, "404.html"), "missing")
    writeFileSync(join(root, "tools", "dns-lookup", "index.html"), "dns")
    writeFileSync(join(root, "app.js"), "js")
    mkdirSync(join(root, "tools", "a", "__next.!x", "tools"), { recursive: true })
    writeFileSync(join(root, "tools", "a", "__next.!x", "tools", "__PAGE__.txt"), "nested")
    writeFileSync(join(root, "tools", "a", "__next.!y.tools.__PAGE__.txt"), "flat")
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it("serves pages and files with the web build's headers", async () => {
    const page = await get("/tools/dns-lookup/?name=a")
    expect([page.status, await page.text()]).toEqual([200, "dns"])
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(page.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY)
    expect(page.headers.get("x-content-type-options")).toBe("nosniff")
    expect((await get("/app.js")).headers.get("content-type")).toMatch(/^text\/javascript/)
  })

  it("sends every header the web build sends, apart from the one about https", async () => {
    const { headers } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8"))
    const everywhere: { key: string; value: string }[] = headers.find(
      (block: { source: string }) => block.source === "/(.*)"
    ).headers
    const page = await get("/")
    const shared = everywhere.filter(({ key }) => key !== "Strict-Transport-Security")
    expect(shared.length).toBeGreaterThan(4)
    expect(shared.map(({ key }) => [key, page.headers.get(key)])).toEqual(
      shared.map(({ key, value }) => [key, value])
    )
  })

  it("adds the trailing slash relative links depend on, and keeps the query", async () => {
    const moved = await get("/tools/dns-lookup?name=a")
    expect(moved.status).toBe(308)
    expect(moved.headers.get("location")).toBe(`${APP_ORIGIN}/tools/dns-lookup/?name=a`)
  })

  it("answers an unknown path with the 404 page", async () => {
    for (const path of ["/nope/", "/tools/", "/%zz", "/..%2f..%2fpackage.json"]) {
      const missing = await get(path)
      expect([path, missing.status, await missing.text()]).toEqual([path, 404, "missing"])
    }
  })

  it("finds a route's data in the layout of either build system", async () => {
    const nested = await get("/tools/a/__next.!x.tools.__PAGE__.txt?_rsc=1")
    expect([nested.status, await nested.text()]).toEqual([200, "nested"])
    expect(await (await get("/tools/a/__next.!y.tools.__PAGE__.txt")).text()).toBe("flat")
  })

  it("only answers its own host, and only reads", async () => {
    expect((await serve(root, new Request("app://other/"))).status).toBe(404)
    expect((await get("/", "POST")).status).toBe(405)
    const head = await get("/", "HEAD")
    expect([head.status, await head.text()]).toEqual([200, ""])
  })

  it.each([
    "/../secret",
    "/%2e%2e/secret",
    "/..%5csecret",
    "/C:/secret",
    "/a%00b",
    "/app.js::$DATA",
  ])("never leaves the folder for %s", (path) => expect(assetPath(root, path)).toBeNull())
})

describe("mergeSaved", () => {
  const projects = (...list: [id: string, updatedAt: number, name: string][]) =>
    JSON.stringify(list.map(([id, updatedAt, name]) => ({ id, updatedAt, name })))

  it("keeps the newest copy of each project and the first value of anything else", () => {
    const merged = mergeSaved([
      { "netdash-projects": projects(["a", 1, "old a"]), theme: "dark" },
      { "netdash-projects": projects(["a", 5, "new a"], ["b", 2, "b"]), theme: "light" },
      { "netdash-recent": "[1]" },
    ])
    expect(JSON.parse(merged["netdash-projects"])).toEqual([
      { id: "a", updatedAt: 5, name: "new a" },
      { id: "b", updatedAt: 2, name: "b" },
    ])
    expect(merged).toMatchObject({ theme: "dark", "netdash-recent": "[1]" })
  })

  it("does not lose the good copy to a broken one", () => {
    const good = projects(["a", 1, "a"])
    expect(mergeSaved([{ "netdash-projects": "{broken" }, { "netdash-projects": good }])).toEqual({
      "netdash-projects": good,
    })
    expect(mergeSaved([])).toEqual({})
  })
})

describe("placeWindow", () => {
  const screen = { x: 0, y: 0, width: 1920, height: 1040 }
  const right = { x: 1920, y: 0, width: 2560, height: 1400 }
  const wanted = { width: 1400, height: 900 }

  it("returns the window to where it was, on any screen that is still there", () => {
    const saved = { x: 2000, y: 100, width: 1200, height: 800 }
    expect(placeWindow(saved, [screen, right], wanted)).toEqual(saved)
    expect(placeWindow(saved, [screen], wanted)).toEqual(wanted)
  })

  it("falls back when the file holds something else, and fits a small screen", () => {
    for (const saved of [undefined, null, "x", { x: 1 }, { x: "0", y: 0, width: 1, height: 1 }]) {
      expect(placeWindow(saved, [screen], wanted)).toEqual(wanted)
    }
    const small = { x: 0, y: 0, width: 1280, height: 680 }
    expect(placeWindow(undefined, [small], wanted)).toEqual({ width: 1280, height: 680 })
  })
})

describe("the right-click menu", () => {
  const editFlags = { canCut: false, canCopy: false, canPaste: true } as Electron.EditFlags
  const nothing = { isEditable: false, editFlags, selectionText: " ", linkURL: "" }
  const shown = (target: Partial<Parameters<typeof contextItems>[0]>) =>
    contextItems({ ...nothing, ...target }).map((item) => item.role ?? item.label ?? item.type)

  it("offers only what works on the thing under the pointer", () => {
    expect(shown({})).toEqual([])
    expect(shown({ selectionText: "10.0.0.0/8" })).toEqual(["copy"])
    expect(shown({ linkURL: "https://example.com/" })).toEqual(["Copy Link"])
    expect(shown({ linkURL: `${APP_ORIGIN}/tools/` })).toEqual([])
    expect(shown({ isEditable: true })).toEqual(["cut", "copy", "paste", "separator", "selectAll"])
    expect(contextItems({ ...nothing, isEditable: true })[0].enabled).toBe(false)
  })
})

describe("compareVersions", () => {
  it.each([
    ["4.0.0", "3.9.9", 1],
    ["v4.0.0", "4.0.0", 0],
    ["4.0.10", "4.0.9", 1],
    ["4.0", "4.0.1", -1],
    ["4.0.0-beta.1", "4.0.0", -1],
    ["4.0.0", "4.0.0-beta.1", 1],
  ])("orders %s against %s", (a, b, wanted) => expect(compareVersions(a, b)).toBe(wanted))
})

describe("finding system tools", () => {
  const only = (path: string) => (candidate: string) => candidate === path

  it("uses the first unix path that exists, then the search path", () => {
    expect(resolveCommandPath("ping", "linux", only("/usr/bin/ping"))).toBe("/usr/bin/ping")
    expect(resolveCommandPath("ping", "linux", () => false)).toBe("ping")
  })

  it("never uses a bare name on windows, which also looks in the current folder", () => {
    const expected = "C:\\Windows\\System32\\PING.EXE"
    expect(resolveCommandPath("ping", "win32", only(expected), "C:\\Windows\\")).toBe(expected)
    expect(resolveCommandPath("ping", "win32", () => false, "C:\\Windows")).toBeNull()
    expect(resolveCommandPath("ping", "win32", () => true)).toBeNull()
    expect(resolveCommandPath("lsof", "win32", () => true, "C:\\Windows")).toBeNull()
  })

  it("asks unix tools for english and hides the libraries an appimage brings", () => {
    const kept = { NODE_ENV: "test", PATH: "/bin" } as const
    const env = { ...kept, LC_ALL: "de_DE", LD_LIBRARY_PATH: "/tmp/app", LD_PRELOAD: "x" }
    expect(toolEnvironment(env, "linux")).toEqual({ ...kept, LC_ALL: "C", LANGUAGE: "" })
    expect(toolEnvironment(env, "win32")).toBe(env)
  })
})
