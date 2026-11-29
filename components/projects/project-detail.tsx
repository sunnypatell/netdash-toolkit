"use client"

import { useState, type Ref } from "react"
import { ChevronLeft, Download, FileText, FolderOpen, Pencil, Share2, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import type { Project, SharedProject } from "@/contexts/project-context"
import { cn } from "@/lib/utils"
import { AddItemDialog, type NewItem } from "./add-item-dialog"
import { ItemRow } from "./item-row"
import { itemBreakdown } from "./item-kind"
import { PERMISSION } from "./project-list"
import { ProjectFormDialog, type ProjectFormValues } from "./project-form-dialog"
import { count, formatDate, text } from "./format"

export const DETAIL_HEADING_ID = "project-detail-heading"
export const ITEMS_HEADING_ID = "project-items-heading"

const HEADING_FOCUS =
  "focus-visible:ring-ring focus-visible:ring-offset-background rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-offset-2"

interface ProjectDetailProps {
  project: Project | SharedProject
  canEdit: boolean
  // owner-only controls: export, delete, and editing the name and tags
  isOwner: boolean
  canShare: boolean
  onBack: () => void
  onUpdate: (values: ProjectFormValues) => Promise<void>
  onExport: () => void
  onDelete: () => void
  onShare: () => void
  shareButtonRef: Ref<HTMLButtonElement>
  onAddItem: (item: NewItem) => Promise<boolean>
  onRemoveItem: (itemId: string) => void
  onItemRemoved: () => void
  className?: string
}

export function ProjectDetail({
  project,
  canEdit,
  isOwner,
  canShare,
  onBack,
  onUpdate,
  onExport,
  onDelete,
  onShare,
  shareButtonRef,
  onAddItem,
  onRemoveItem,
  onItemRemoved,
  className,
}: ProjectDetailProps) {
  const [editOpen, setEditOpen] = useState(false)
  const items = Array.isArray(project.items) ? project.items : []
  const tags = Array.isArray(project.tags) ? project.tags.filter((t) => typeof t === "string") : []
  const name = text(project.name, "Untitled project")
  const description = text(project.description)
  const permission = "permission" in project ? PERMISSION[project.permission] : undefined
  const PermissionIcon = permission?.icon
  const breakdown = itemBreakdown(items.map((i) => ({ type: text(i.type, "other") })))

  return (
    <section
      aria-labelledby={DETAIL_HEADING_ID}
      className={cn("flex min-w-0 flex-col gap-6 lg:border-l lg:pl-6", className)}
    >
      <Button variant="ghost" size="sm" className="-ml-2 self-start lg:hidden" onClick={onBack}>
        <ChevronLeft aria-hidden="true" />
        Back to projects
      </Button>

      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h2
              id={DETAIL_HEADING_ID}
              tabIndex={-1}
              className={cn("text-xl font-semibold break-words", HEADING_FOCUS)}
            >
              {name}
            </h2>
            {description && <p className="text-muted-foreground text-sm">{description}</p>}
            {/* was a separate "project info" tab holding three facts */}
            <p className="text-muted-foreground flex flex-wrap gap-x-1.5 text-xs">
              <span className="tabular">{count(items.length, "item")}</span>
              <span aria-hidden="true">·</span>
              <span>updated {formatDate(project.updatedAt)}</span>
              <span aria-hidden="true">·</span>
              <span>created {formatDate(project.createdAt)}</span>
              {"permission" in project && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>shared by {text(project.ownerEmail)}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {canShare && (
              <Button
                ref={shareButtonRef}
                size="sm"
                variant="outline"
                aria-label="Share project"
                onClick={onShare}
              >
                <Share2 aria-hidden="true" />
                <span className="hidden sm:inline">Share</span>
              </Button>
            )}
            {isOwner && canEdit && (
              <ProjectFormDialog
                mode="edit"
                open={editOpen}
                onOpenChange={setEditOpen}
                initial={{ name, description, tags }}
                onSubmit={async (values) => {
                  await onUpdate(values)
                  setEditOpen(false)
                }}
              >
                <Button size="sm" variant="outline" aria-label="Edit project">
                  <Pencil aria-hidden="true" />
                  <span className="hidden sm:inline">Edit</span>
                </Button>
              </ProjectFormDialog>
            )}
            {isOwner && (
              <Button size="sm" variant="outline" aria-label="Export project" onClick={onExport}>
                <Download aria-hidden="true" />
                <span className="hidden sm:inline">Export</span>
              </Button>
            )}
            {isOwner && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    aria-label="Delete project"
                  >
                    <Trash2 aria-hidden="true" />
                    <span className="hidden sm:inline">Delete</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this project?</AlertDialogTitle>
                    <AlertDialogDescription>
                      &quot;{name}&quot; and its {count(items.length, "item")} will be deleted for
                      good.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-destructive"
                      onClick={onDelete}
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </div>

        {(permission || tags.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {permission && PermissionIcon && (
              <Badge variant="info">
                <PermissionIcon aria-hidden="true" />
                {permission.label}
              </Badge>
            )}
            {tags.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
                {tags.map((tag, i) => (
                  <li key={`${i}-${tag}`}>
                    <Badge variant="secondary">{tag}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {breakdown.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Items by tool">
            {breakdown.map((kind) => {
              const Icon = kind.icon
              return (
                <li key={kind.type}>
                  <Badge variant="outline" className="gap-1.5 font-normal">
                    <Icon aria-hidden="true" className="text-muted-foreground" />
                    {kind.label}
                    <span className="tabular text-muted-foreground">{kind.count}</span>
                  </Badge>
                </li>
              )
            })}
          </ul>
        )}
      </header>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3
            id={ITEMS_HEADING_ID}
            tabIndex={-1}
            className={cn("text-sm font-semibold", HEADING_FOCUS)}
          >
            Saved items
          </h3>
          {canEdit && <AddItemDialog onAdd={onAddItem} />}
        </div>

        {items.length === 0 ? (
          <div className="text-muted-foreground flex flex-col items-center rounded-lg border border-dashed px-4 py-10 text-center">
            <FileText className="mb-2 size-8 opacity-60" aria-hidden="true" />
            <p className="text-foreground text-sm font-medium">Nothing saved here yet</p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed">
              Use Save to project in a tool and pick this project
              {canEdit ? ", or add an item by hand." : "."}
            </p>
          </div>
        ) : (
          <ul className="space-y-3" aria-labelledby={ITEMS_HEADING_ID}>
            {items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                projectName={name}
                canEdit={canEdit}
                onRemove={onRemoveItem}
                onRemoved={onItemRemoved}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

export function ProjectDetailEmpty({
  hasProjects,
  className,
}: {
  hasProjects: boolean
  className?: string
}) {
  return (
    <section
      aria-labelledby={DETAIL_HEADING_ID}
      className={cn(
        "text-muted-foreground flex min-h-64 flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center",
        className
      )}
    >
      <FolderOpen className="size-10 opacity-60" aria-hidden="true" />
      <h2 id={DETAIL_HEADING_ID} className="text-foreground text-base font-medium">
        No project open
      </h2>
      <p className="max-w-sm text-sm">
        {hasProjects
          ? "Pick a project from the list to see what is saved in it."
          : "Create a project, or save a result from a tool and it will appear here."}
      </p>
    </section>
  )
}
