// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isChunkError, reloadForNewBuild } from "@/lib/chunk-reload"

const named = (name: string, message = "") => Object.assign(new Error(message), { name })

describe("isChunkError", () => {
  it.each([
    named("ChunkLoadError", "Failed to load chunk /_next/static/chunks/a.js from module 12"),
    new Error("Loading chunk 42 failed."),
    new TypeError("Failed to fetch dynamically imported module: https://x.test/a.js"),
    new TypeError("error loading dynamically imported module: https://x.test/a.js"),
    new TypeError("Importing a module script failed."),
  ])("recognises $message", (error) => {
    expect(isChunkError(error)).toBe(true)
  })

  it.each([
    new TypeError("Failed to fetch"),
    new Error("x is not a function"),
    "ChunkLoadError",
    null,
  ])("leaves %s alone", (error) => {
    expect(isChunkError(error)).toBe(false)
  })
})

describe("reloadForNewBuild", () => {
  const reload = vi.fn()

  beforeEach(() => {
    sessionStorage.clear()
    reload.mockClear()
    vi.spyOn(window.location, "reload").mockImplementation(reload)
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true)
  })
  afterEach(() => vi.restoreAllMocks())

  it("reloads once, then lets the message show", () => {
    const start = 1_800_000_000_000
    expect(reloadForNewBuild(start)).toBe(true)
    expect(reloadForNewBuild(start + 3_000)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("reloads again for a later deploy", () => {
    const start = 1_800_000_000_000
    reloadForNewBuild(start)
    expect(reloadForNewBuild(start + 3_600_000)).toBe(true)
  })

  it("never reloads offline, where there is nothing to load", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    expect(reloadForNewBuild()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it("never reloads without storage, which is the only loop guard", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("denied")
      },
    })
    expect(reloadForNewBuild()).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
