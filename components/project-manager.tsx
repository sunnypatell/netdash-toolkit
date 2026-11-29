"use client"

import { useEffect, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { Cloud, CloudOff, FolderOpen, Loader2, Plus } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useProjects } from "@/contexts/project-context"
import { useAuth } from "@/contexts/auth-context"
import { tools } from "@/lib/tool-registry"
import { cn } from "@/lib/utils"
import type { NewItem } from "@/components/projects/add-item-dialog"
import {
  DETAIL_HEADING_ID,
  ITEMS_HEADING_ID,
  ProjectDetail,
  ProjectDetailEmpty,
} from "@/components/projects/project-detail"
import {
  ProjectFormDialog,
  type ProjectFormValues,
} from "@/components/projects/project-form-dialog"
import {
  LIST_HEADING_ID,
  ProjectList,
  optionId,
  type ListTab,
  type Selection,
} from "@/components/projects/project-list"

// sharing is the only firestore dependency here, so the sdk stays off this route's first load
const ShareProjectDialog = dynamic(
  () => import("@/components/ui/share-project-dialog").then((m) => m.ShareProjectDialog),
  { ssr: false }
)

// the registry only carries projectItemType when a tool renders SaveToProject, so this cannot over-promise
const SAVE_CAPABLE_COUNT = tools.filter((t) => t.projectItemType).length

// tailwind's lg; below it the list and the detail are separate views
const bothViewsShown = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(min-width: 64rem)").matches

export function ProjectManager() {
  const {
    projects,
    sharedProjects,
    loading,
    syncing,
    syncEnabled,
    addProject,
    updateProject,
    deleteProject,
    addItemToProject,
    removeItemFromProject,
    addItemToSharedProject,
    removeItemFromSharedProject,
    exportProject,
    exportAllProjects,
    importProjects,
    isProjectOwner,
    canEditProject,
  } = useProjects()
  const { user, isConfigured, signInWithGoogle } = useAuth()

  const [selection, setSelection] = useState<Selection | null>(null)
  const [tab, setTab] = useState<ListTab>("mine")
  const [createOpen, setCreateOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const shareButtonRef = useRef<HTMLButtonElement>(null)
  // set by an action that hides or unmounts the focused control, read once the change has committed
  const focusNext = useRef<string | null>(null)
  const created = useRef(false)

  useEffect(() => {
    const target = focusNext.current
    if (!target) return
    focusNext.current = null
    const el = document.getElementById(target) ?? document.getElementById(LIST_HEADING_ID)
    el?.focus()
  })

  const own = selection?.kind === "own" ? projects.find((p) => p.id === selection.id) : undefined
  const shared =
    selection?.kind === "shared" ? sharedProjects.find((p) => p.id === selection.id) : undefined
  const active = own ?? shared

  // the context answers "no" without an account, which hid every control from local-only work
  const isOwner = own ? !user || isProjectOwner(own) : false
  const canEdit = own ? !user || canEditProject(own) : shared ? canEditProject(shared) : false

  const select = (next: Selection) => {
    setSelection(next)
    if (!bothViewsShown()) focusNext.current = DETAIL_HEADING_ID
  }

  const back = () => {
    focusNext.current = selection ? optionId(selection) : LIST_HEADING_ID
    setSelection(null)
  }

  const handleCreate = async (values: ProjectFormValues) => {
    const project = await addProject({ ...values, items: [] })
    created.current = true
    setTab("mine")
    setSelection({ kind: "own", id: project.id })
    setCreateOpen(false)
    toast.success("Project created", { description: `"${project.name}" is ready to save into` })
  }

  const handleUpdate = async (values: ProjectFormValues) => {
    if (!own) return
    await updateProject(own.id, values)
    toast.success("Project updated")
  }

  const handleDelete = async () => {
    if (!own) return
    const result = await deleteProject(own.id)
    if (result.success) {
      focusNext.current = LIST_HEADING_ID
      setSelection(null)
      toast.success("Project deleted", { description: `"${own.name}" is gone` })
    } else {
      toast.error("Could not delete the project", {
        description: result.error || "Try again in a moment.",
      })
    }
  }

  const handleAddItem = async (item: NewItem): Promise<boolean> => {
    try {
      if (own) await addItemToProject(own.id, item)
      else if (shared) await addItemToSharedProject(shared.projectPath, item)
      else return false
      toast.success("Item added", { description: `"${item.name}" is saved in this project` })
      return true
    } catch (error) {
      toast.error("Could not add the item", {
        description: error instanceof Error ? error.message : "Try again in a moment.",
      })
      return false
    }
  }

  const handleRemoveItem = async (itemId: string) => {
    try {
      if (own) await removeItemFromProject(own.id, itemId)
      else if (shared) await removeItemFromSharedProject(shared.projectPath, itemId)
      toast.success("Item removed")
    } catch (error) {
      toast.error("Could not remove the item", {
        description: error instanceof Error ? error.message : "Try again in a moment.",
      })
    }
  }

  const handleImport = async (file: File) => {
    try {
      const imported = await importProjects(await file.text())
      setTab("mine")
      toast.success("Import finished", {
        description: `${imported} ${imported === 1 ? "project" : "projects"} added`,
      })
    } catch (error) {
      toast.error("Import failed", {
        description: error instanceof Error ? error.message : "That file is not a project export",
      })
    }
  }

  if (loading) {
    return (
      <div role="status" className="text-muted-foreground flex items-center justify-center py-12">
        <Loader2 className="size-8 animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading projects</span>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* matches the heading shape the other standalone pages use */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="eyebrow">Projects</p>
          <h1 className="flex items-center gap-3 text-3xl font-semibold text-balance sm:text-4xl">
            <FolderOpen className="text-primary size-7 shrink-0" aria-hidden="true" />
            Saved work
          </h1>
          <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed">
            Group calculations and generated configs so you can come back to them.{" "}
            {SAVE_CAPABLE_COUNT} tools save straight into a project, and every saved item reopens
            the tool it came from.
          </p>
        </div>
        {/* one sync control: a second, alert-shaped prompt below it said the same thing */}
        {syncEnabled ? (
          <Badge variant="success">
            <Cloud aria-hidden="true" />
            {syncing ? "Syncing" : "Cloud sync on"}
          </Badge>
        ) : isConfigured ? (
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button variant="outline" size="sm" onClick={() => void signInWithGoogle()}>
              <Cloud aria-hidden="true" />
              Sign in to sync
            </Button>
            <p className="text-muted-foreground text-xs">Saved in this browser until you do</p>
          </div>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            <CloudOff aria-hidden="true" />
            Saved in this browser
          </Badge>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)] lg:items-start">
        <ProjectList
          className={cn(active && "hidden lg:flex")}
          projects={projects}
          sharedProjects={sharedProjects}
          showShared={sharedProjects.length > 0 || syncEnabled}
          tab={tab}
          onTabChange={setTab}
          selected={active ? selection : null}
          onSelect={select}
          onExportAll={exportAllProjects}
          onImport={handleImport}
          saveCapableCount={SAVE_CAPABLE_COUNT}
          newProject={
            <ProjectFormDialog
              mode="create"
              open={createOpen}
              onOpenChange={setCreateOpen}
              onSubmit={handleCreate}
              onCloseAutoFocus={(event) => {
                // the new project is open now, and below lg its trigger is hidden with the list
                if (!created.current) return
                created.current = false
                event.preventDefault()
                document.getElementById(DETAIL_HEADING_ID)?.focus()
              }}
            >
              <Button size="sm">
                <Plus aria-hidden="true" />
                New project
              </Button>
            </ProjectFormDialog>
          }
        />

        {active ? (
          <ProjectDetail
            key={`${selection?.kind}-${active.id}`}
            project={active}
            canEdit={canEdit}
            isOwner={isOwner}
            canShare={!!own && isOwner && syncEnabled}
            onBack={back}
            onUpdate={handleUpdate}
            onExport={() => own && exportProject(own)}
            onDelete={() => void handleDelete()}
            onShare={() => setShareOpen(true)}
            shareButtonRef={shareButtonRef}
            onAddItem={handleAddItem}
            onRemoveItem={(itemId) => void handleRemoveItem(itemId)}
            onItemRemoved={() => document.getElementById(ITEMS_HEADING_ID)?.focus()}
          />
        ) : (
          <ProjectDetailEmpty className="hidden lg:flex" hasProjects={projects.length > 0} />
        )}
      </div>

      {own && (
        <ShareProjectDialog
          project={own}
          open={shareOpen}
          onOpenChange={(open) => {
            setShareOpen(open)
            // the dialog has no trigger of its own, so it would return focus to nothing
            if (!open) requestAnimationFrame(() => shareButtonRef.current?.focus())
          }}
        />
      )}
    </div>
  )
}
