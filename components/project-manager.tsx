"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import dynamic from "next/dynamic"
import { parseAsString, useQueryStates } from "nuqs"
import { Download, Plus, RefreshCw, Upload } from "lucide-react"
import { toast } from "sonner"
import { AppLink } from "@/components/app-link"
import { DETAIL_HEADING_ID, ProjectDetail } from "@/components/projects/project-detail"
import type { ItemFormValues } from "@/components/projects/item-form-dialog"
import { ProjectFormDialog } from "@/components/projects/project-form-dialog"
import { LIST_HEADING_ID, ProjectList, optionId } from "@/components/projects/project-list"
import { syncText } from "@/components/projects/sync-status"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useStoredHere } from "@/components/use-is-electron"
import { useAuth } from "@/contexts/auth-context"
import { useProjects } from "@/contexts/project-context"
import { dateStamp, downloadTextFile } from "@/lib/download"
import { count } from "@/lib/projects/format"
import type { NewProject } from "@/lib/projects/model"
import { matchesProject } from "@/lib/projects/search"
import { describeImport, exportJson } from "@/lib/projects/transfer"
import { cn } from "@/lib/utils"

const ShareProjectDialog = dynamic(
  () => import("@/components/ui/share-project-dialog").then((m) => m.ShareProjectDialog),
  { ssr: false }
)

const LINK =
  "text-link focus-visible:ring-ring rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2"

const IMPORT_MAX = 5_000_000

// tailwind's lg; below it the list and the detail are separate views
const bothViewsShown = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(min-width: 64rem)").matches

const reason = (error: unknown) =>
  error instanceof Error ? error.message : "Try again in a moment."

export function ProjectManager() {
  const storedHere = useStoredHere()
  const {
    projects,
    sharedProjects,
    deadShares,
    strayProjects,
    claimStray,
    loading,
    persisted,
    sync,
    syncNow,
    freshen,
    addProject,
    updateProject,
    deleteProject,
    addItemToProject,
    updateItem,
    removeItemFromProject,
    importProjects,
    leaveProject,
  } = useProjects()
  const { user, loading: signingIn, isConfigured, setSignInOpen } = useAuth()

  // a step back in the browser leaves the project, which on a phone is the only list there is
  const [{ project: selected, item: wanted }, setAddress] = useQueryStates(
    { project: parseAsString, item: parseAsString },
    { history: "push" }
  )
  const setSelected = (project: string | null) => void setAddress({ project, item: null })
  const [query, setQuery] = useState("")
  const [arrived, setArrived] = useState(wanted)
  if (wanted !== arrived) {
    setArrived(wanted)
    // the search could be hiding the item a link leads to
    if (wanted) setQuery("")
  }
  const [sharing, setSharing] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  // set by an action that hides or unmounts the focused control, read once the change has committed
  const focusNext = useRef<string | null>(null)
  const created = useRef(false)

  useEffect(() => freshen(), [freshen])

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    const el = document.getElementById(target) ?? document.getElementById(LIST_HEADING_ID)
    el?.focus()
  })

  const own = projects.find((p) => p.id === selected)
  const shared = own ? undefined : sharedProjects.find((p) => p.id === selected)
  const active = own ?? shared
  const stray = !!own && strayProjects.includes(own)
  const syncing = sync.status === "syncing"
  const total = projects.length + sharedProjects.length
  const found = projects.filter((p) => matchesProject(p, query))
  const foundShared = sharedProjects.filter((p) => matchesProject(p, query))

  const open = (id: string) => {
    setSelected(id)
    if (!bothViewsShown()) focusNext.current = DETAIL_HEADING_ID
  }

  const close = (focus: string) => {
    focusNext.current = focus
    setSelected(null)
  }

  const search = (next: string) => {
    setQuery(next)
    // the list is hidden behind the detail on a phone, so a tag has to bring it back
    if (next && !bothViewsShown()) close(LIST_HEADING_ID)
  }

  const attempt = async (work: () => Promise<unknown>, failure: string, success?: string) => {
    try {
      await work()
      if (success) toast.success(success)
      return true
    } catch (error) {
      toast.error(failure, { description: reason(error) })
      return false
    }
  }

  const create = async (values: NewProject) => {
    const project = addProject(values)
    created.current = true
    setQuery("")
    setSelected(project.id)
    return true
  }

  const importFile = async (file: File) => {
    await attempt(async () => {
      if (file.size > IMPORT_MAX)
        throw new Error("This file is over 5 MB, more than a browser keeps.")
      const outcome = await importProjects(await file.text())
      toast.success("Import finished", { description: describeImport(outcome) })
    }, "Nothing was imported")
  }

  if (loading) return <Heading>{null}</Heading>

  return (
    <div className="space-y-6">
      <Heading>
        {!isConfigured ? (
          <p className="text-muted-foreground text-sm">Saved {storedHere} only</p>
        ) : user ? (
          <div key="account" className="flex items-center gap-1">
            <p className="text-muted-foreground text-sm">{syncText(sync)}</p>
            {/* disabling it would drop the focus of whoever just pressed it */}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Sync now"
              aria-disabled={syncing}
              onClick={() => !syncing && void syncNow()}
            >
              <RefreshCw aria-hidden="true" className={cn(syncing && "animate-spin")} />
            </Button>
          </div>
        ) : (
          <div key="sign-in" className="flex flex-wrap items-center gap-3">
            <p className="text-muted-foreground text-sm">Saved {storedHere} only</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={signingIn}
              onClick={() => setSignInOpen(true)}
            >
              Sign in to sync
            </Button>
          </div>
        )}
      </Heading>

      {!persisted && (
        <p role="alert" className="text-destructive text-sm">
          The last change could not be stored {storedHere}, most likely because the storage is full.
          Export your projects before you leave.
        </p>
      )}
      {strayProjects.length > 0 && (
        <p className="text-sm">
          {count(strayProjects.length, "project")} here{" "}
          {strayProjects.length === 1 ? "belongs" : "belong"} to another account and{" "}
          {strayProjects.length === 1 ? "is" : "are"} not synced to yours.{" "}
          <button type="button" className={LINK} onClick={claimStray}>
            Move into my account
          </button>
        </p>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)] lg:items-start">
        <div className={cn("min-w-0 space-y-4", active && "hidden lg:block")}>
          <ProjectList
            projects={found}
            sharedProjects={foundShared}
            deadShares={query ? [] : deadShares}
            onClearShare={(path) =>
              void attempt(() => leaveProject(path), "Could not clear this entry")
            }
            selected={active?.id ?? null}
            onSelect={open}
            newProject={
              <ProjectFormDialog
                mode="create"
                onSubmit={create}
                onCloseAutoFocus={(event) => {
                  // the new project is open now, and below lg its trigger is hidden with the list
                  if (!created.current) return
                  created.current = false
                  event.preventDefault()
                  document.getElementById(DETAIL_HEADING_ID)?.focus()
                }}
              >
                <Button type="button" size="sm" variant={total > 0 ? "outline" : "default"}>
                  <Plus aria-hidden="true" />
                  New project
                </Button>
              </ProjectFormDialog>
            }
            search={
              total > 0 && (
                <Input
                  type="search"
                  aria-label="Search projects"
                  placeholder="Search names, tags, notes and results"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )
            }
            empty={
              query ? (
                foundShared.length === 0 ? (
                  `Nothing saved matches ${query.trim()}.`
                ) : (
                  "None of yours match."
                )
              ) : (
                <>
                  Nothing saved yet. Press Save to project in a tool, for example the{" "}
                  <AppLink href="/tools/subnet-calculator/" className={LINK}>
                    Subnet Calculator
                  </AppLink>
                  .
                </>
              )
            }
          />
          <div className="flex gap-2 border-t pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => fileRef.current?.click()}
            >
              <Upload aria-hidden="true" />
              Import
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={projects.length === 0}
              onClick={() =>
                downloadTextFile(
                  exportJson(projects),
                  `netdash-projects-${dateStamp()}.json`,
                  "application/json"
                )
              }
            >
              <Download aria-hidden="true" />
              Export all
            </Button>
            {/* opened by the button above; a focusable sr-only input drew no focus indicator at all */}
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              aria-label="Project file to import"
              tabIndex={-1}
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void importFile(file)
              }}
            />
          </div>
        </div>

        {active ? (
          <ProjectDetail
            key={active.id}
            project={active}
            refused={sync.refused.get(active.id)}
            wanted={wanted}
            query={query}
            onQuery={search}
            onBack={() => close(optionId(active.id))}
            onUpdate={(values) =>
              attempt(() => updateProject(active.id, values), "Could not save the project")
            }
            onShare={user && own && !stray ? () => setSharing(true) : undefined}
            reach={stray ? "this-copy" : !user && own?.ownerId ? "account-later" : undefined}
            onDelete={() => {
              deleteProject(active.id)
              close(LIST_HEADING_ID)
              toast.success(`Deleted ${active.name}`)
            }}
            onLeave={() => {
              if (!shared) return
              void attempt(
                () => leaveProject(shared.projectPath),
                "Could not leave the project",
                `You left ${active.name}`
              ).then((left) => left && close(LIST_HEADING_ID))
            }}
            onAddNote={({ name, notes }: ItemFormValues) =>
              attempt(
                () => addItemToProject(active.id, { type: "other", name, notes, data: {} }),
                "Could not add the note"
              )
            }
            onEditItem={(itemId, values) =>
              attempt(() => updateItem(active.id, itemId, values), "Could not save the item")
            }
            onRemoveItem={(itemId) =>
              void attempt(
                () => removeItemFromProject(active.id, itemId),
                "Could not delete the item"
              )
            }
          />
        ) : (
          total > 0 && (
            <p className="text-muted-foreground hidden pt-1 text-sm lg:block lg:border-l lg:pl-8">
              Choose a project to see what is saved in it.
            </p>
          )
        )}
      </div>

      {own && sharing && <ShareProjectDialog project={own} open onOpenChange={setSharing} />}
    </div>
  )
}

// drawn before the saved projects are read, so the page is never an empty spinner
function Heading({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <p className="text-muted-foreground mt-1 max-w-2xl text-sm text-pretty">
          Results you saved from a tool, kept as they were, with your notes.
        </p>
      </div>
      {children}
    </div>
  )
}
