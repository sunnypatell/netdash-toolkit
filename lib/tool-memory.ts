import { getToolBySlug, type ToolDefinition } from "@/lib/tool-registry"

// per-browser memory of which tools someone uses: recents (with the last input) and pins
const RECENTS_KEY = "netdash-recent-tools"
const PINS_KEY = "netdash-pinned-tools"
const RECENTS_MAX = 6
const PINS_MAX = 12
const CHANGE_EVENT = "netdash:tool-memory"

export interface RecentTool {
  tool: ToolDefinition
  // the tool's query string when it was last used, so opening it resumes the last input
  search: string
}

interface StoredRecent {
  slug: string
  search?: string
}

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    window.dispatchEvent(new Event(CHANGE_EVENT))
  } catch {
    // a full or blocked localStorage must never break navigation
  }
}

// a query string from storage is untrusted: keep it to a single "?..." with no path or fragment
function cleanSearch(search: unknown): string {
  if (typeof search !== "string" || !search.startsWith("?") || /[#\s]/.test(search)) return ""
  return search.length > 2000 ? "" : search
}

function storedRecents(): StoredRecent[] {
  const raw = read(RECENTS_KEY)
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry): StoredRecent[] => {
    // the first format was a bare slug list
    if (typeof entry === "string") return [{ slug: entry }]
    if (entry && typeof entry === "object" && typeof (entry as StoredRecent).slug === "string") {
      return [
        { slug: (entry as StoredRecent).slug, search: cleanSearch((entry as StoredRecent).search) },
      ]
    }
    return []
  })
}

export function readRecents(): RecentTool[] {
  return storedRecents()
    .flatMap(({ slug, search }) => {
      const tool = getToolBySlug(slug)
      return tool ? [{ tool, search: cleanSearch(search) }] : []
    })
    .slice(0, RECENTS_MAX)
}

export function rememberToolVisit(slug: string, search = "") {
  if (!getToolBySlug(slug)) return
  const prev = storedRecents().filter((r) => r.slug !== slug)
  const entry: StoredRecent = { slug, search: cleanSearch(search) }
  const next = [entry, ...prev].slice(0, RECENTS_MAX)
  const current = storedRecents()[0]
  // nuqs rewrites the url on every keystroke; skip the write when nothing moved
  if (current && current.slug === slug && (current.search ?? "") === entry.search) return
  write(RECENTS_KEY, next)
}

export function readPins(): ToolDefinition[] {
  const raw = read(PINS_KEY)
  if (!Array.isArray(raw)) return []
  return raw
    .filter((s): s is string => typeof s === "string")
    .map(getToolBySlug)
    .filter((t): t is ToolDefinition => Boolean(t))
    .slice(0, PINS_MAX)
}

export function isPinned(slug: string): boolean {
  return readPins().some((t) => t.slug === slug)
}

export function togglePin(slug: string): boolean {
  const pins = readPins().map((t) => t.slug)
  const pinned = pins.includes(slug)
  write(PINS_KEY, pinned ? pins.filter((s) => s !== slug) : [...pins, slug].slice(0, PINS_MAX))
  return !pinned
}

// the parameters tools keep their main input in, most telling first
const INPUT_PARAMS =
  "q host hosts name domain url site cve cidr a value ip6 mask ts cron ip network".split(" ")
const INPUT_MAX = 48

// what was looked at last time, so two visits to one tool can be told apart
export function recentInput({ search }: RecentTool): string | null {
  const params = new URLSearchParams(search)
  const value = INPUT_PARAMS.map((name) => params.get(name)?.trim()).find(Boolean)
  if (!value) return null
  return value.length > INPUT_MAX ? `${value.slice(0, INPUT_MAX - 1)}\u2026` : value
}

export function resumeHref(recent: RecentTool): string {
  return `/tools/${recent.tool.slug}/${recent.search}`
}

// same-tab writes fire CHANGE_EVENT; other tabs fire the native storage event
export function subscribeToolMemory(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENTS_KEY || e.key === PINS_KEY || e.key === null) onChange()
  }
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener("storage", onStorage)
  }
}

export function toolMemorySnapshot(): string {
  try {
    return `${localStorage.getItem(RECENTS_KEY) ?? ""}\u0000${localStorage.getItem(PINS_KEY) ?? ""}`
  } catch {
    return ""
  }
}
