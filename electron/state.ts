import { app } from "electron"
import { readFileSync, writeFileSync } from "fs"
import * as path from "path"

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface SavedState {
  bounds?: Bounds
  maximized?: boolean
  // how many times the old storage was looked for, and whether that finished
  migration?: { attempts: number; done: boolean }
}

const file = () => path.join(app.getPath("userData"), "desktop-state.json")

export function readState(): SavedState {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file(), "utf8"))
    return typeof parsed === "object" && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

export function saveState(patch: SavedState): void {
  try {
    writeFileSync(file(), JSON.stringify({ ...readState(), ...patch }))
  } catch (error) {
    // a read-only profile costs the window its place, not the app its start
    console.error("[netdash] could not save the window state:", error)
  }
}

const isBounds = (value: unknown): value is Bounds =>
  typeof value === "object" &&
  value !== null &&
  (["x", "y", "width", "height"] as const).every((key) =>
    Number.isFinite((value as Record<string, unknown>)[key])
  )

const overlap = (start: number, length: number, otherStart: number, otherLength: number) =>
  Math.min(start + length, otherStart + otherLength) - Math.max(start, otherStart)

// only a place the title bar can still be grabbed on some screen; a monitor may be gone
export function placeWindow(
  saved: unknown,
  screens: readonly Bounds[],
  wanted: { width: number; height: number }
): Partial<Bounds> & { width: number; height: number } {
  const [primary] = screens
  if (isBounds(saved)) {
    const visible = screens.some(
      (screen) =>
        overlap(saved.x, saved.width, screen.x, screen.width) >= 100 &&
        saved.y >= screen.y - 10 &&
        saved.y <= screen.y + screen.height - 60
    )
    if (visible) return { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
  }
  return {
    width: Math.min(wanted.width, primary?.width ?? wanted.width),
    height: Math.min(wanted.height, primary?.height ?? wanted.height),
  }
}
