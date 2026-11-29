"use client"

import { useRef, type ReactNode } from "react"
import {
  ChevronRight,
  Download,
  Eye,
  FolderPlus,
  Pencil,
  Shield,
  Upload,
  Users,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { Project, SharedProject } from "@/contexts/project-context"
import type { Permission } from "@/types/sharing"
import { cn } from "@/lib/utils"
import { count, formatDate, text } from "./format"

export type Selection = { kind: "own" | "shared"; id: string }
export type ListTab = "mine" | "shared"

export const LIST_HEADING_ID = "project-list-heading"

// project ids come from storage, the cloud and imports, so they are made safe for an id list
export function optionId({ kind, id }: Selection): string {
  return `project-${kind}-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`
}

export const PERMISSION: Record<Permission, { label: string; icon: typeof Eye }> = {
  view: { label: "Can view", icon: Eye },
  edit: { label: "Can edit", icon: Pencil },
  admin: { label: "Admin", icon: Shield },
}

interface ProjectListProps {
  projects: Project[]
  sharedProjects: SharedProject[]
  showShared: boolean
  tab: ListTab
  onTabChange: (tab: ListTab) => void
  selected: Selection | null
  onSelect: (selection: Selection) => void
  newProject: ReactNode
  onExportAll: () => void
  onImport: (file: File) => void
  saveCapableCount: number
  className?: string
}

export function ProjectList({
  projects,
  sharedProjects,
  showShared,
  tab,
  onTabChange,
  selected,
  onSelect,
  newProject,
  onExportAll,
  onImport,
  saveCapableCount,
  className,
}: ProjectListProps) {
  const fileRef = useRef<HTMLInputElement>(null)

  const mine =
    projects.length === 0 ? (
      <div className="text-muted-foreground flex flex-col items-center rounded-lg border border-dashed px-4 py-8 text-center">
        <FolderPlus className="mb-2 size-8 opacity-60" aria-hidden="true" />
        <p className="text-foreground text-sm font-medium">No projects yet</p>
        <p className="mt-1 text-xs leading-relaxed">
          Save a result from any of the {saveCapableCount} tools that can, or start an empty project
          here.
        </p>
      </div>
    ) : (
      <ul className="space-y-2" aria-label="My projects">
        {projects.map((p) => (
          <li key={p.id}>
            <ProjectOption
              selection={{ kind: "own", id: p.id }}
              project={p}
              selected={selected?.kind === "own" && selected.id === p.id}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
    )

  const shared =
    sharedProjects.length === 0 ? (
      <div className="text-muted-foreground flex flex-col items-center rounded-lg border border-dashed px-4 py-8 text-center">
        <Users className="mb-2 size-8 opacity-60" aria-hidden="true" />
        <p className="text-foreground text-sm font-medium">Nothing shared with you</p>
        <p className="mt-1 text-xs">Projects other people share with you appear here.</p>
      </div>
    ) : (
      <ul className="space-y-2" aria-label="Shared with me">
        {sharedProjects.map((p) => (
          <li key={p.id}>
            <ProjectOption
              selection={{ kind: "shared", id: p.id }}
              project={p}
              selected={selected?.kind === "shared" && selected.id === p.id}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
    )

  return (
    <section
      aria-labelledby={LIST_HEADING_ID}
      className={cn("flex min-w-0 flex-col gap-4", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id={LIST_HEADING_ID}
          tabIndex={-1}
          className="focus-visible:ring-ring focus-visible:ring-offset-background rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
        >
          Projects
        </h2>
        {newProject}
      </div>

      {showShared ? (
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as ListTab)} className="gap-3">
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="mine">Mine ({projects.length})</TabsTrigger>
            <TabsTrigger value="shared">Shared with me ({sharedProjects.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="mine">{mine}</TabsContent>
          <TabsContent value="shared">{shared}</TabsContent>
        </Tabs>
      ) : (
        mine
      )}

      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={onExportAll}
          disabled={projects.length === 0}
        >
          <Download aria-hidden="true" />
          Export all
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={() => fileRef.current?.click()}
        >
          <Upload aria-hidden="true" />
          Import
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
            if (file) onImport(file)
          }}
        />
      </div>
    </section>
  )
}

function ProjectOption({
  selection,
  project,
  selected,
  onSelect,
}: {
  selection: Selection
  project: Project | SharedProject
  selected: boolean
  onSelect: (selection: Selection) => void
}) {
  const id = optionId(selection)
  const items = Array.isArray(project.items) ? project.items.length : 0
  const description = text(project.description)
  const isShared = "permission" in project
  const permission = isShared ? PERMISSION[project.permission] : undefined
  const PermissionIcon = permission?.icon

  return (
    <button
      type="button"
      id={id}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta`}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(selection)}
      className={cn(
        "bg-card hover:bg-muted/40 w-full rounded-lg border p-3 text-left transition-colors",
        "focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
        selected && "border-primary bg-primary/5 hover:bg-primary/5"
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span id={`${id}-name`} className="min-w-0 text-sm font-medium break-words">
          {text(project.name, "Untitled project")}
        </span>
        {/* below lg this opens a separate view, so it says so */}
        <ChevronRight
          className="text-muted-foreground mt-0.5 size-4 shrink-0 lg:hidden"
          aria-hidden="true"
        />
      </span>
      <span id={`${id}-meta`} className="text-muted-foreground mt-1 block text-xs leading-relaxed">
        {description && (
          <span className="text-foreground mb-1 line-clamp-2 block">{description}</span>
        )}
        {isShared && <span className="block">Shared by {text(project.ownerEmail)}</span>}
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span className="tabular">{count(items, "item")}</span>
          <span aria-hidden="true">·</span>
          <span>updated {formatDate(project.updatedAt)}</span>
          {permission && PermissionIcon && (
            <Badge variant="secondary" className="ml-1">
              <PermissionIcon aria-hidden="true" />
              {permission.label}
            </Badge>
          )}
          {!isShared && project.isShared && (
            <Badge variant="outline" className="ml-1">
              <Users aria-hidden="true" />
              Shared
            </Badge>
          )}
        </span>
      </span>
    </button>
  )
}
