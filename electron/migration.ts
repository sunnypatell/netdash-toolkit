import { existsSync } from "fs"
import * as path from "path"
import { BrowserWindow, app, session } from "electron"
import { APP_ORIGIN } from "./navigation"
import { readState, saveState } from "./state"

// versions before 4 served the app from a local port, and what they saved belongs to that origin
const OLD_ORIGINS = ["http://localhost:17890", "http://127.0.0.1:17890"]
const PROJECTS = "netdash-projects"
const TIMEOUT_MS = 8000
const MAX_ATTEMPTS = 3

export type Saved = Record<string, string>

interface Dated {
  id: string
  updatedAt?: number
}

const isDated = (value: unknown): value is Dated =>
  typeof value === "object" && value !== null && typeof (value as Dated).id === "string"

const listOf = (json: string | undefined): Dated[] => {
  try {
    const parsed: unknown = JSON.parse(json ?? "[]")
    return Array.isArray(parsed) ? parsed.filter(isDated) : []
  } catch {
    return []
  }
}

// earlier entries win, except that a project keeps whichever copy was edited last
export function mergeSaved(sources: readonly Saved[]): Saved {
  const merged: Saved = {}
  const projects = new Map<string, Dated>()
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) merged[key] ??= value
    for (const project of listOf(source[PROJECTS])) {
      const kept = projects.get(project.id)
      if (!kept || (project.updatedAt ?? 0) > (kept.updatedAt ?? 0)) {
        projects.set(project.id, project)
      }
    }
  }
  if (projects.size > 0) merged[PROJECTS] = JSON.stringify([...projects.values()])
  return merged
}

interface Dump {
  local: Saved
  // firebase keeps a signed-in session in one object store
  session: { fbase_key: string; value: unknown }[]
}

const SESSION_DB = "firebaseLocalStorageDb"
const SESSION_STORE = "firebaseLocalStorage"

const READ = `(async () => {
  const local = Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
      .filter((key) => /^netdash|^theme$/.test(key))
      .map((key) => [key, localStorage.getItem(key)])
  )
  const known = await indexedDB.databases()
  if (!known.some((db) => db.name === "${SESSION_DB}")) return { local, session: [] }
  const session = await new Promise((resolve) => {
    const open = indexedDB.open("${SESSION_DB}")
    open.onerror = () => resolve([])
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains("${SESSION_STORE}")) return resolve([])
      const all = db.transaction("${SESSION_STORE}").objectStore("${SESSION_STORE}").getAll()
      all.onsuccess = () => { db.close(); resolve(all.result) }
      all.onerror = () => { db.close(); resolve([]) }
    }
  })
  return { local, session }
})()`

const write = (dump: Dump) => `(async (dump) => {
  for (const [key, value] of Object.entries(dump.local)) localStorage.setItem(key, value)
  if (dump.session.length === 0) return
  await new Promise((resolve, reject) => {
    const open = indexedDB.open("${SESSION_DB}", 1)
    open.onupgradeneeded = () =>
      open.result.createObjectStore("${SESSION_STORE}", { keyPath: "fbase_key" })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const work = db.transaction("${SESSION_STORE}", "readwrite")
      for (const entry of dump.session) work.objectStore("${SESSION_STORE}").put(entry)
      work.oncomplete = () => { db.close(); resolve() }
      work.onerror = () => { db.close(); reject(work.error) }
    }
  })
})(${JSON.stringify(dump).replaceAll("<", "\\u003c")})`

async function copy(window: BrowserWindow): Promise<void> {
  const page = window.webContents
  const visit = async (origin: string): Promise<Dump> => {
    await window.loadURL(`${origin}/robots.txt`)
    return page.executeJavaScript(READ)
  }
  // the new origin goes first: whatever was saved there is newer than anything below it
  const current = await visit(APP_ORIGIN)
  const old: Dump[] = []
  for (const origin of OLD_ORIGINS) old.push(await visit(origin))

  const sessions = [current, ...old].find((dump) => dump.session.length > 0)
  await window.loadURL(`${APP_ORIGIN}/robots.txt`)
  await page.executeJavaScript(
    write({
      local: mergeSaved([current, ...old].map((dump) => dump.local)),
      session: sessions?.session ?? [],
    })
  )
}

// only true before the app is ready: chromium creates the folder as it starts
export const hasOldStorage = (): boolean =>
  existsSync(path.join(app.getPath("userData"), "Local Storage"))

export async function migrateStorage(anythingSaved: boolean): Promise<void> {
  const { attempts = 0, done = false } = readState().migration ?? {}
  if (done || attempts >= MAX_ATTEMPTS) return
  if (!anythingSaved) return saveState({ migration: { attempts, done: true } })
  saveState({ migration: { attempts: attempts + 1, done: false } })

  const { defaultSession } = session
  const { protocol } = defaultSession
  protocol.handle("http", () => new Response("", { headers: { "content-type": "text/plain" } }))
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      copy(window),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS)
      }),
    ])
    defaultSession.flushStorageData()
    saveState({ migration: { attempts: attempts + 1, done: true } })
  } catch (error) {
    console.error("[netdash] could not copy the storage of an earlier version:", error)
  } finally {
    clearTimeout(timer)
    window.destroy()
    protocol.unhandle("http")
  }
}
