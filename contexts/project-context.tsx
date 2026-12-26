"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { useAuth, type AuthUser, type Outcome } from "./auth-context"
import {
  PEOPLE_MAX,
  applyPatch,
  canEdit,
  collaborators,
  jsonSafe,
  newRecordId,
  withItem,
  withItemPatch,
  withoutItem,
  type ItemPatch,
  type NewItem,
  type NewProject,
  type Project,
  type ProjectItem,
  type SharedProject,
} from "@/lib/projects/model"
import { belongsTo, isProjectKey, projectStore as store, type Snapshot } from "@/lib/projects/store"
import type { ImportOutcome } from "@/lib/projects/transfer"
import type { IncomingShare } from "@/lib/sharing"
import type { Permission } from "@/types/sharing"
import {
  forgetIndexed,
  formerEmail,
  openCloud,
  useProjectSync,
  type SyncState,
} from "./use-project-sync"

export type { Project, ProjectItem, SharedProject } from "@/lib/projects/model"
export type { SyncState } from "./use-project-sync"

// the saved item a tool page is showing, so that saving again can replace it
export interface OpenItem {
  projectId: string
  itemId: string
  type: ProjectItem["type"]
}

interface ProjectContextType {
  // the user's own, newest first
  projects: Project[]
  sharedProjects: SharedProject[]
  // shares whose project is gone or closed
  deadShares: IncomingShare[]
  // projects another account left on this device; they never sync until claimed
  strayProjects: Project[]
  claimStray: () => void
  loading: boolean
  // false when this browser refused to store the last change
  persisted: boolean
  sync: SyncState
  syncNow: () => Promise<void>
  // brings a page that shows projects up to date, at most every half minute
  freshen: () => void

  addProject: (project: NewProject) => Project
  updateProject: (id: string, patch: Partial<NewProject>) => Promise<void>
  deleteProject: (id: string) => void
  addItemToProject: (projectId: string, item: NewItem) => Promise<void>
  updateItem: (projectId: string, itemId: string, patch: ItemPatch) => Promise<void>
  // puts a new result in place of a saved one
  replaceItem: (projectId: string, itemId: string, item: NewItem) => Promise<void>
  removeItemFromProject: (projectId: string, itemId: string) => Promise<void>
  importProjects: (text: string) => Promise<ImportOutcome>
  findProject: (id: string) => Project | SharedProject | undefined
  openItem: OpenItem | null
  setOpenItem: (item: OpenItem | null) => void

  shareProject: (projectId: string, email: string, permission: Permission) => Promise<string>
  changePermission: (projectId: string, userId: string, permission: Permission) => Promise<void>
  unshareProject: (projectId: string, userId: string) => Promise<void>
  refreshProject: (projectId: string) => Promise<void>
  leaveProject: (projectPath: string) => Promise<void>

  signedOut: (uid: string, keep: boolean) => void
  // empties the account, runs removeUser, and settles what stays in this browser
  deleteAccount: (removeUser: () => Promise<Outcome>, keep: boolean) => Promise<number>
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined)

export function canEditProject(project: Project | SharedProject): boolean {
  return "permission" in project ? canEdit(project.permission) : true
}

// the guard reads the tool registry, which /auth/action would otherwise ship from this provider
async function safeItem(item: NewItem): Promise<NewItem> {
  const { safeItemHref } = await import("@/lib/projects/item-link")
  const { href, ...rest } = item
  const safe = safeItemHref(href, item.type)
  return { ...rest, data: jsonSafe(item.data), ...(safe && { href: safe }) }
}

function useStore(): Snapshot {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
  useEffect(() => {
    store.refresh()
    const onStorage = (event: StorageEvent) => {
      if (isProjectKey(event.key)) store.refresh()
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])
  return snapshot
}

const NONE: SharedProject[] = []

export function ProjectProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [openItem, setOpenItem] = useState<OpenItem | null>(null)
  const snapshot = useStore()
  const { sync, deadShares, syncNow, freshen, whileStopped, signedOut } = useProjectSync(
    user,
    snapshot
  )

  const uid = user?.uid
  const sharedProjects = uid && snapshot.shared?.uid === uid ? snapshot.shared.projects : NONE
  const strayProjects = useMemo(
    () => (uid ? snapshot.projects.filter((p) => !belongsTo(p, uid)) : []),
    [snapshot.projects, uid]
  )

  const editProject = useCallback(async (id: string, change: (project: Project) => Project) => {
    if (store.edit(id, change)) return
    const shared = store.getSnapshot().shared
    const target = shared?.projects.find((p) => p.id === id)
    if (!shared || !target) throw new Error("That project is not here any more.")
    const cloud = await openCloud()
    const next = await cloud.run(() =>
      cloud.sharing.editSharedProject(cloud.db, target.projectPath, change)
    )
    const latest = store.getSnapshot().shared
    if (!latest || latest.uid !== shared.uid) return
    store.setShared({
      ...latest,
      projects: latest.projects.map((p) =>
        p.projectPath === target.projectPath ? { ...p, ...next } : p
      ),
    })
  }, [])

  const local = useMemo(
    () => ({
      addProject: (input: NewProject): Project => {
        const now = Date.now()
        const blank: Project = {
          id: newRecordId(),
          name: "Untitled project",
          description: "",
          items: [],
          tags: [],
          createdAt: now,
          updatedAt: now,
          ...(uid && { ownerId: uid }),
        }
        const project = { ...applyPatch(blank, input), updatedAt: now }
        store.add([project])
        return project
      },
      updateProject: (id: string, patch: Partial<NewProject>) =>
        editProject(id, (p) => applyPatch(p, patch)),
      deleteProject: (id: string) => store.remove(id, uid ?? null),
      addItemToProject: async (projectId: string, item: NewItem) => {
        const safe = await safeItem(item)
        const added = { ...safe, id: newRecordId(), createdAt: Date.now() }
        await editProject(projectId, (p) => withItem(p, added))
      },
      replaceItem: async (projectId: string, itemId: string, item: NewItem) => {
        const safe = await safeItem(item)
        await editProject(projectId, (p) =>
          withItemPatch(p, itemId, { ...safe, notes: safe.notes ?? "" })
        )
      },
      updateItem: (projectId: string, itemId: string, patch: ItemPatch) =>
        editProject(projectId, (p) => withItemPatch(p, itemId, patch)),
      removeItemFromProject: (projectId: string, itemId: string) =>
        editProject(projectId, (p) => withoutItem(p, itemId)),
      importProjects: async (text: string): Promise<ImportOutcome> => {
        const { readImport, planImport } = await import("@/lib/projects/transfer")
        const incoming = readImport(text)
        store.refresh()
        const plan = planImport(incoming, store.getSnapshot().projects)
        if (plan.projects.length > 0) store.add(plan.projects)
        return plan.outcome
      },
      findProject: (id: string) =>
        snapshot.projects.find((p) => p.id === id) ?? sharedProjects.find((p) => p.id === id),
      claimStray: () => store.claim(strayProjects.map((p) => p.id)),
    }),
    [uid, editProject, snapshot.projects, sharedProjects, strayProjects]
  )

  const sharing = useMemo(() => {
    const signedIn = (): AuthUser & { email: string } => {
      if (!user?.email) throw new Error("Sign in to share a project.")
      return { ...user, email: user.email }
    }
    // the account's copy has to be current first: sharing writes to it, not to this browser's
    const onAccountCopy = async (
      id: string,
      act: (cloud: Awaited<ReturnType<typeof openCloud>>, project: Project) => Promise<void>
    ) => {
      const owner = signedIn()
      const cloud = await openCloud()
      await cloud.run(async () => {
        const project = store.getSnapshot().projects.find((p) => p.id === id)
        if (!project) throw new Error("That project is not here any more.")
        await cloud.sync.pushProject(cloud.db, owner, store, project)
        await act(cloud, project)
        await cloud.sync.refreshProject(cloud.db, owner.uid, store, id)
      })
    }
    return {
      shareProject: async (id: string, email: string, permission: Permission) => {
        const owner = signedIn()
        let sharedTo = email.trim()
        await onAccountCopy(id, async ({ db, sharing }, project) => {
          const target = await sharing.findUserByEmail(db, email)
          if (!target) {
            throw new Error(
              `No account uses ${email.trim()} yet, or its address is not verified. Ask them to sign in to NetDash and verify it.`
            )
          }
          if (target.uid === owner.uid) throw new Error("That is your own address.")
          const people = collaborators(project)
          if (people.length >= PEOPLE_MAX && !people.some(([id]) => id === target.uid)) {
            throw new Error(`A project can be shared with up to ${PEOPLE_MAX} people.`)
          }
          await sharing.shareProject(db, owner, project, target, permission)
          sharedTo = target.email
        })
        return sharedTo
      },
      changePermission: (id: string, userId: string, permission: Permission) =>
        onAccountCopy(id, ({ db, sharing }) =>
          sharing.changePermission(db, signedIn().uid, id, userId, permission)
        ),
      unshareProject: (id: string, userId: string) =>
        onAccountCopy(id, ({ db, sharing }) =>
          sharing.unshareProject(db, signedIn().uid, id, userId)
        ),
      refreshProject: async (id: string) => {
        const owner = signedIn()
        const cloud = await openCloud()
        await cloud.run(() => cloud.sync.refreshProject(cloud.db, owner.uid, store, id))
      },
      leaveProject: async (projectPath: string) => {
        const me = signedIn()
        const cloud = await openCloud()
        await cloud.run(() => cloud.sharing.leaveProject(cloud.db, me.uid, projectPath))
        await syncNow()
      },
      deleteAccount: (removeUser: () => Promise<Outcome>, keep: boolean) =>
        whileStopped(async () => {
          const me = signedIn()
          const cloud = await openCloud()
          const emails = [me.email, formerEmail(me) ?? me.email]
          // the lock is held to the end, or another tab would sync everything back in between
          return cloud.run(async () => {
            let removed = false
            try {
              const { projects } = await cloud.sharing.eraseAccountData(cloud.db, me.uid, emails)
              const problem = await removeUser()
              if (problem !== null) {
                throw new Error(
                  `The account could not be deleted, so your projects go back into it. People you shared with have lost access. ${problem}`
                )
              }
              removed = true
              return projects
            } finally {
              forgetIndexed()
              // without this, the next look at the emptied account would empty this browser too
              if (keep || !removed) store.disown(me.uid)
              else store.signedOut(me.uid, false)
            }
          })
        }),
    }
  }, [user, syncNow, whileStopped])

  const value = useMemo<ProjectContextType>(
    () => ({
      projects: snapshot.projects,
      sharedProjects,
      deadShares,
      strayProjects,
      loading: !snapshot.ready,
      persisted: snapshot.persisted,
      sync,
      syncNow,
      freshen,
      signedOut,
      openItem,
      setOpenItem,
      ...local,
      ...sharing,
    }),
    [
      snapshot,
      sharedProjects,
      deadShares,
      strayProjects,
      sync,
      syncNow,
      freshen,
      signedOut,
      openItem,
      local,
      sharing,
    ]
  )

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
}

export function useProjects() {
  const context = useContext(ProjectContext)
  if (context === undefined) {
    throw new Error("useProjects must be used within a ProjectProvider")
  }
  return context
}
