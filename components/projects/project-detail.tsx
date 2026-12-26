"use client"

import { useRef, useState } from "react"
import { ChevronLeft, Copy, MoreHorizontal, Pencil, Plus, Users } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useStoredHere } from "@/components/use-is-electron"
import { canEditProject, type Project, type SharedProject } from "@/contexts/project-context"
import { copyText } from "@/lib/clipboard"
import { dateStamp, downloadTextFile } from "@/lib/download"
import { count, formatDate } from "@/lib/projects/format"
import { collaborators, type NewProject } from "@/lib/projects/model"
import { projectReport } from "@/lib/projects/report"
import { matchingItems } from "@/lib/projects/search"
import { exportJson, fileSlug } from "@/lib/projects/transfer"
import { cn } from "@/lib/utils"
import { ItemFormDialog, type ItemFormValues } from "./item-form-dialog"
import { ItemRow } from "./item-row"
import { ProjectFormDialog } from "./project-form-dialog"
import { HEADING_FOCUS } from "./project-list"

export const DETAIL_HEADING_ID = "project-detail-heading"
export const ITEMS_HEADING_ID = "project-items-heading"

interface ProjectDetailProps {
  project: Project | SharedProject
  // why the account will not take this project, when it will not
  refused?: string
  // the item a link led to
  wanted: string | null
  query: string
  onQuery: (query: string) => void
  onBack: () => void
  onUpdate: (values: NewProject) => Promise<boolean>
  // absent while signed out, or on a project someone else shared
  onShare?: () => void
  // how far a delete goes; unset when it is simply gone
  reach?: "this-copy" | "account-later"
  onDelete: () => void
  onLeave: () => void
  onAddNote: (values: ItemFormValues) => Promise<boolean>
  onEditItem: (itemId: string, values: ItemFormValues) => Promise<boolean>
  onRemoveItem: (itemId: string) => void
  className?: string
}

export function ProjectDetail({
  project,
  refused,
  wanted,
  query,
  onQuery,
  onBack,
  onUpdate,
  onShare,
  reach,
  onDelete,
  onLeave,
  onAddNote,
  onEditItem,
  onRemoveItem,
  className,
}: ProjectDetailProps) {
  const [ending, setEnding] = useState(false)
  const storedHere = useStoredHere()
  const ended = useRef(false)
  const menu = useRef<HTMLButtonElement>(null)

  const incoming = "permission" in project
  const editable = canEditProject(project)
  const people = collaborators(project).length
  const { name, description, tags, items } = project
  const matches = matchingItems(project, query)
  const shown = [...(matches ?? items)].reverse()

  const copyReport = async () => {
    if (await copyText(projectReport(project))) {
      toast.success("Report copied", { description: "Markdown, ready to paste into a ticket." })
    } else {
      toast.error("Could not copy the report", {
        description: "Download it from the menu next to the button instead.",
      })
    }
  }

  const download = (kind: "md" | "json") =>
    downloadTextFile(
      kind === "md" ? projectReport(project) : exportJson([project]),
      `${fileSlug(name)}-${dateStamp()}.${kind}`,
      kind === "md" ? "text/plain" : "application/json"
    )

  const ends = incoming
    ? "You lose access until its owner shares it again. What you added stays in it."
    : reach === "this-copy"
      ? `Only the copy ${storedHere} is deleted. The account it belongs to keeps its own.`
      : [
          `Its ${count(items.length, "item")} ${items.length === 1 ? "is" : "are"} deleted for good`,
          people > 0 && `, and ${people === 1 ? "1 person loses" : `${people} people lose`} access`,
          ".",
          reach === "account-later" &&
            " It leaves your account too, the next time you sign in here.",
        ]
          .filter(Boolean)
          .join("")

  const facts = [
    count(items.length, "item"),
    `changed ${formatDate(project.updatedAt)}`,
    incoming
      ? `shared by ${project.ownerEmail || "someone"}, you ${editable ? "can edit" : "can view"}`
      : people > 0 && `shared with ${people === 1 ? "1 person" : `${people} people`}`,
  ].filter(Boolean)

  return (
    <section
      aria-labelledby={DETAIL_HEADING_ID}
      className={cn("flex min-w-0 flex-col gap-6 lg:border-l lg:pl-8", className)}
    >
      <Button
        type="button"
        variant="ghost"
        className="-mb-2 -ml-3 self-start lg:hidden"
        onClick={onBack}
      >
        <ChevronLeft aria-hidden="true" />
        Back to projects
      </Button>

      <header className="space-y-3">
        <div className="space-y-1">
          <h2
            id={DETAIL_HEADING_ID}
            tabIndex={-1}
            className={cn("text-xl font-semibold break-words", HEADING_FOCUS)}
          >
            {name}
          </h2>
          <p className="text-muted-foreground text-sm">{facts.join(" · ")}</p>
        </div>
        {description && (
          <p className="max-w-3xl text-sm break-words whitespace-pre-wrap">{description}</p>
        )}
        {tags.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Tags">
            {tags.map((tag) => (
              <li key={tag}>
                <button
                  type="button"
                  aria-label={`Find projects tagged ${tag}`}
                  onClick={() => onQuery(tag)}
                  className="bg-secondary text-secondary-foreground hover:bg-secondary/80 focus-visible:ring-ring min-h-7 cursor-pointer rounded-md px-2 text-xs outline-none focus-visible:ring-2"
                >
                  {tag}
                </button>
              </li>
            ))}
          </ul>
        )}
        {refused && (
          <p role="status" className="text-warning text-sm">
            Not synced. {refused}
          </p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            disabled={items.length === 0}
            onClick={() => void copyReport()}
          >
            <Copy aria-hidden="true" />
            Copy report
          </Button>
          {onShare && (
            <Button type="button" size="sm" variant="outline" onClick={onShare}>
              <Users aria-hidden="true" />
              Share
            </Button>
          )}
          {editable && (
            <ProjectFormDialog
              mode="edit"
              initial={{ name, description, tags }}
              onSubmit={onUpdate}
            >
              <Button type="button" size="sm" variant="outline">
                <Pencil aria-hidden="true" />
                Edit
              </Button>
            </ProjectFormDialog>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menu}
                type="button"
                size="sm"
                variant="outline"
                aria-label="More for this project"
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => download("md")}>Download report</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download("json")}>Export as JSON</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setEnding(true)}>
                {incoming ? "Leave project" : "Delete project"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div>
        <div className="flex items-center justify-between gap-2 border-b pb-2">
          <h3
            id={ITEMS_HEADING_ID}
            tabIndex={-1}
            className={cn("text-base font-semibold", HEADING_FOCUS)}
          >
            Saved items
          </h3>
          {editable && (
            <ItemFormDialog mode="add" onSubmit={onAddNote}>
              <Button type="button" size="sm" variant="ghost">
                <Plus aria-hidden="true" />
                Add a note
              </Button>
            </ItemFormDialog>
          )}
        </div>

        {matches && (
          <p className="pt-3 text-sm">
            {matches.length} of {items.length} items match.{" "}
            <button
              type="button"
              className="text-link focus-visible:ring-ring rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2"
              onClick={() => onQuery("")}
            >
              Show all
            </button>
          </p>
        )}

        {items.length === 0 ? (
          <p className="text-muted-foreground py-4 text-sm">
            {editable
              ? "Empty. Press Save to project in a tool and choose this project."
              : "Nothing saved here yet."}
          </p>
        ) : (
          <ul className="divide-y" aria-labelledby={ITEMS_HEADING_ID}>
            {shown.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                projectId={project.id}
                projectName={name}
                canEdit={editable}
                wanted={item.id === wanted}
                onEdit={onEditItem}
                onRemove={onRemoveItem}
                onRemoved={() => document.getElementById(ITEMS_HEADING_ID)?.focus()}
              />
            ))}
          </ul>
        )}
      </div>

      <AlertDialog open={ending} onOpenChange={setEnding}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // once it is gone the page decides, because this view goes with it
            if (!ended.current) menu.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">
              {incoming ? `Leave ${name}?` : `Delete ${name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>{ends}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-destructive"
              onClick={() => {
                ended.current = !incoming
                if (incoming) onLeave()
                else onDelete()
              }}
            >
              {incoming ? "Leave" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
