import { mergeProject, versionOf, type BaseVersion, type Details } from "./merge"
import {
  isRecord,
  newRecordId,
  normalizePermission,
  normalizeProject,
  normalizeProjects,
  sharedId,
  type Project,
  type SharedProject,
} from "./model"

const PROJECTS_KEY = "netdash-projects"
const DELETED_KEY = "netdash-deleted-projects"
const SYNC_KEY = "netdash-projects-sync"
const SHARED_KEY = "netdash-shared-projects"
const KEYS = [PROJECTS_KEY, DELETED_KEY, SYNC_KEY, SHARED_KEY]

const TOMBSTONE_LIMIT = 200

// id -> the account whose copy still has to go, null when it was deleted signed out
export type Tombstones = ReadonlyMap<string, string | null>

export interface AccountState {
  // when the account was last asked what it holds
  checkedAt: number
  base: Record<string, BaseVersion>
}

export interface SharedCache {
  uid: string
  checkedAt: number
  projects: SharedProject[]
}

export interface Snapshot {
  ready: boolean
  // false when the browser refused the last write, so the work only lives in this tab
  persisted: boolean
  projects: Project[]
  deleted: Tombstones
  accounts: Record<string, AccountState>
  shared: SharedCache | null
}

type Area = Pick<Storage, "getItem" | "setItem" | "removeItem">

const EMPTY: Snapshot = {
  ready: false,
  persisted: true,
  projects: [],
  deleted: new Map(),
  accounts: {},
  shared: null,
}
export const NO_ACCOUNT: AccountState = { checkedAt: 0, base: {} }

function parse(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseTombstones(raw: unknown): Tombstones {
  const out = new Map<string, string | null>()
  if (!Array.isArray(raw)) return out
  for (const entry of raw) {
    // bare strings are the format of an older build
    if (typeof entry === "string") out.set(entry, null)
    else if (Array.isArray(entry) && typeof entry[0] === "string") {
      out.set(entry[0], typeof entry[1] === "string" ? entry[1] : null)
    }
  }
  return out
}

const strings = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : []

function parseDetails(raw: unknown): Details | undefined {
  if (!isRecord(raw) || typeof raw.name !== "string" || typeof raw.description !== "string") {
    return undefined
  }
  return { name: raw.name, description: raw.description, tags: strings(raw.tags) }
}

function parseAccounts(raw: unknown): Record<string, AccountState> {
  if (!isRecord(raw)) return {}
  const out: Record<string, AccountState> = {}
  for (const [uid, value] of Object.entries(raw)) {
    if (!isRecord(value) || !isRecord(value.base)) continue
    const base: Record<string, BaseVersion> = {}
    for (const [id, version] of Object.entries(value.base)) {
      if (!isRecord(version) || typeof version.at !== "number") continue
      base[id] = {
        at: version.at,
        items: strings(version.items),
        details: parseDetails(version.details),
      }
    }
    out[uid] = { checkedAt: typeof value.checkedAt === "number" ? value.checkedAt : 0, base }
  }
  return out
}

function parseShared(raw: unknown): SharedCache | null {
  if (!isRecord(raw) || typeof raw.uid !== "string" || !Array.isArray(raw.projects)) return null
  const projects = raw.projects.flatMap((entry): SharedProject[] => {
    const project = normalizeProject(entry)
    if (!project || !isRecord(entry) || typeof entry.projectPath !== "string") return []
    return [
      {
        ...project,
        id: sharedId(entry.projectPath),
        permission: normalizePermission(entry.permission),
        projectPath: entry.projectPath,
      },
    ]
  })
  return {
    uid: raw.uid,
    checkedAt: typeof raw.checkedAt === "number" ? raw.checkedAt : 0,
    projects,
  }
}

const newestFirst = (projects: Project[]) =>
  [...projects].sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))

// keeps what a full disk stopped this tab from writing
function newestOfEach(stored: Project[], held: Project[]): Project[] {
  const byId = new Map(stored.map((p) => [p.id, p]))
  for (const p of held) {
    if ((byId.get(p.id)?.updatedAt ?? -1) < p.updatedAt) byId.set(p.id, p)
  }
  return [...byId.values()]
}

export function belongsTo(project: Project, uid: string): boolean {
  return !project.ownerId || project.ownerId === uid
}

// what this browser has that the account does not
export function unsynced(snapshot: Snapshot, uid: string): Project[] {
  const base = snapshot.accounts[uid]?.base ?? {}
  return snapshot.projects.filter((p) => belongsTo(p, uid) && base[p.id]?.at !== p.updatedAt)
}

export function pendingDeletes(snapshot: Snapshot, uid: string): string[] {
  return [...snapshot.deleted].filter(([, owner]) => !owner || owner === uid).map(([id]) => id)
}

// localstorage is the one copy every tab shares: each change re-reads it, applies itself, and writes back
export function createProjectStore(area: () => Area | null) {
  let snapshot = EMPTY
  const raw = new Map<string, string | null>()
  const listeners = new Set<() => void>()

  const read = (key: string): string | null => {
    try {
      return area()?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  const publish = (next: Snapshot) => {
    if (next === snapshot) return
    snapshot = next
    for (const listener of listeners) listener()
  }

  const write = (key: string, value: unknown): boolean => {
    const text = value === null ? null : JSON.stringify(value)
    if (raw.get(key) === text) return true
    try {
      if (text === null) area()?.removeItem(key)
      else area()?.setItem(key, text)
      raw.set(key, text)
      return true
    } catch {
      return false
    }
  }

  // another tab may have written since this one last looked
  const refresh = () => {
    const changed = KEYS.filter((key) => raw.get(key) !== read(key))
    if (snapshot.ready && changed.length === 0) return
    for (const key of KEYS) raw.set(key, read(key))
    const value = (key: string) => parse(raw.get(key) ?? null)
    const deleted = parseTombstones(value(DELETED_KEY))
    const stored = normalizeProjects(value(PROJECTS_KEY))
    publish({
      ready: true,
      persisted: snapshot.persisted,
      deleted,
      projects: newestFirst(
        (snapshot.persisted ? stored : newestOfEach(stored, snapshot.projects)).filter(
          (p) => !deleted.has(p.id)
        )
      ),
      accounts: parseAccounts(value(SYNC_KEY)),
      shared: parseShared(value(SHARED_KEY)),
    })
  }

  const commit = (change: (now: Snapshot) => Partial<Snapshot>) => {
    refresh()
    const patch = change(snapshot)
    if (Object.keys(patch).length === 0) return
    const next: Snapshot = { ...snapshot, ...patch }
    if (patch.projects) next.projects = newestFirst(patch.projects)
    // tombstones first: a crash after this line hides a project, it never brings one back
    if (patch.deleted) {
      next.deleted = new Map([...patch.deleted].slice(-TOMBSTONE_LIMIT))
      write(DELETED_KEY, [...next.deleted])
    }
    if (patch.projects) next.persisted = write(PROJECTS_KEY, next.projects)
    // a newer base beside older stored projects would later push the old text over the new
    if (patch.accounts && next.persisted) write(SYNC_KEY, next.accounts)
    if (patch.shared !== undefined) write(SHARED_KEY, next.shared)
    publish(next)
  }

  const editAccount = (
    now: Snapshot,
    uid: string,
    change: (state: AccountState) => AccountState
  ): Record<string, AccountState> => ({
    ...now.accounts,
    [uid]: change(now.accounts[uid] ?? NO_ACCOUNT),
  })

  const without = <T>(record: Record<string, T>, ids: readonly string[]): Record<string, T> =>
    Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)))

  // copies of these are gone from here only, so their account is read again when it returns
  const recheck = (now: Snapshot, ids: readonly string[]): Record<string, AccountState> =>
    Object.fromEntries(
      Object.entries(now.accounts).map(([uid, state]) => [
        uid,
        ids.some((id) => id in state.base)
          ? { checkedAt: 0, base: without(state.base, ids) }
          : state,
      ])
    )

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => EMPTY,
    refresh,

    // null when the project is not here
    edit(id: string, change: (project: Project) => Project): Project | null {
      let result: Project | null = null
      commit((now) => ({
        projects: now.projects.map((p) => (p.id === id ? (result = change(p)) : p)),
      }))
      return result
    },

    add(projects: Project[]) {
      const ids = projects.map((p) => p.id)
      commit((now) => ({
        projects: [...projects, ...now.projects.filter((p) => !ids.includes(p.id))],
        ...(ids.some((id) => now.deleted.has(id)) && {
          deleted: new Map([...now.deleted].filter(([id]) => !ids.includes(id))),
        }),
      }))
    },

    // the tombstone outlives a reload, so the copy in the account goes too, whenever that is possible
    remove(id: string, uid: string | null) {
      commit((now) => {
        const project = now.projects.find((p) => p.id === id)
        const projects = now.projects.filter((p) => p.id !== id)
        // left here by another account, whose own copy is not this one's to delete
        if (project && uid && !belongsTo(project, uid)) {
          return { projects, accounts: recheck(now, [id]) }
        }
        return { projects, deleted: new Map(now.deleted).set(id, project?.ownerId ?? uid) }
      })
    },

    // folds copies read from the account into this browser; complete means the account holds nothing else
    receive(uid: string, remote: Project[], complete: boolean) {
      commit((now) => {
        const base = { ...now.accounts[uid]?.base }
        const projects = new Map(now.projects.map((p) => [p.id, p]))
        for (const copy of remote) {
          if (now.deleted.has(copy.id)) {
            base[copy.id] = versionOf(copy)
            continue
          }
          const local = projects.get(copy.id)
          projects.set(copy.id, local ? mergeProject(local, copy, base[copy.id]) : copy)
          base[copy.id] = versionOf(copy)
        }
        if (complete) {
          const held = new Set(remote.map((p) => p.id))
          for (const [id, version] of Object.entries(base)) {
            if (held.has(id)) continue
            delete base[id]
            // deleted on another device; an edit made here since then is kept and saved again
            if (projects.get(id)?.updatedAt === version.at) projects.delete(id)
          }
        }
        return {
          projects: [...projects.values()],
          accounts: editAccount(now, uid, (state) => ({ ...state, base })),
        }
      })
    },

    // after a write: the account holds `stored`, and this browser sent it `sent`
    settle(uid: string, sent: Project, stored: Project) {
      commit((now) => ({
        projects: now.projects.map((p) => {
          if (p.id !== sent.id) return p
          return p.updatedAt === sent.updatedAt ? stored : mergeProject(p, stored, versionOf(sent))
        }),
        accounts: editAccount(now, uid, (state) => ({
          ...state,
          base: { ...state.base, [sent.id]: versionOf(stored) },
        })),
      }))
    },

    // the account no longer holds these, so nothing is left to hide
    confirmDeleted(uid: string, ids: readonly string[]) {
      commit((now) => ({
        deleted: new Map([...now.deleted].filter(([id]) => !ids.includes(id))),
        accounts: editAccount(now, uid, (state) => ({ ...state, base: without(state.base, ids) })),
      }))
    },

    // a base entry with neither a project nor a tombstone would hide the account's copy for good
    dropOrphans(uid: string) {
      commit((now) => {
        const present = new Set([...now.projects.map((p) => p.id), ...now.deleted.keys()])
        const orphans = Object.keys(now.accounts[uid]?.base ?? {}).filter((id) => !present.has(id))
        if (orphans.length === 0) return {}
        return {
          accounts: editAccount(now, uid, (state) => ({
            ...state,
            base: without(state.base, orphans),
          })),
        }
      })
    },

    markChecked(uid: string) {
      commit((now) => ({
        accounts: editAccount(now, uid, (state) => ({ ...state, checkedAt: Date.now() })),
      }))
    },

    setShared(shared: SharedCache | null) {
      commit(() => ({ shared }))
    },

    // other people's projects always go; the user's own stay or go as they chose
    signedOut(uid: string, keep: boolean) {
      commit((now) => {
        if (keep) return { shared: null }
        const base = now.accounts[uid]?.base ?? {}
        return {
          shared: null,
          projects: now.projects.filter((p) => p.ownerId !== uid && !(p.id in base)),
          deleted: new Map([...now.deleted].filter(([, owner]) => owner !== uid)),
          accounts: without(now.accounts, [uid]),
        }
      })
    },

    // the account is gone: whatever stays here is plain local work again
    disown(uid: string) {
      commit((now) => ({
        shared: null,
        projects: now.projects.map((p) => {
          if (p.ownerId !== uid) return p
          const { ownerId: _id, ownerEmail: _email, sharedWith: _shared, ...rest } = p
          return rest
        }),
        deleted: new Map([...now.deleted].filter(([, owner]) => owner !== uid)),
        accounts: without(now.accounts, [uid]),
      }))
    },

    // projects another account left on this device, handed to whoever is signed in now
    claim(ids: readonly string[]) {
      commit((now) => ({
        projects: now.projects.map((p) => {
          if (!ids.includes(p.id)) return p
          const { ownerId: _id, ownerEmail: _email, sharedWith: _shared, ...rest } = p
          // the other account keeps its copy, and two accounts must not merge into one project
          return { ...rest, id: newRecordId() }
        }),
        accounts: recheck(now, ids),
      }))
    },
  }
}

export type ProjectStore = ReturnType<typeof createProjectStore>

export const projectStore = createProjectStore(() =>
  typeof localStorage === "undefined" ? null : localStorage
)

export function isProjectKey(key: string | null): boolean {
  // null is localStorage.clear()
  return key === null || KEYS.includes(key)
}
