"use client"

import { useId, useRef, useState } from "react"
import { AppLink } from "@/components/app-link"
import { ArrowUpRight, ChevronDown, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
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
import type { ProjectItem } from "@/contexts/project-context"
import { cn } from "@/lib/utils"
import { itemKind } from "./item-kind"
import { itemLink } from "./item-link"
import { ItemPreview } from "./item-preview"
import { formatDate, text } from "./format"

interface ItemRowProps {
  item: ProjectItem
  projectName: string
  canEdit: boolean
  onRemove: (itemId: string) => void
  // the row and its delete trigger are gone once this runs, so the list says where focus lands
  onRemoved: () => void
}

export function ItemRow({ item, projectName, canEdit, onRemove, onRemoved }: ItemRowProps) {
  const [open, setOpen] = useState(false)
  const removed = useRef(false)
  const id = useId()
  const nameId = `${id}-name`
  const previewId = `${id}-data`

  const kind = itemKind(text(item.type, "other"))
  const link = itemLink(item)
  const Icon = kind.icon
  const name = text(item.name, "Untitled item")
  const notes = text(item.notes)

  return (
    <li className="bg-card rounded-lg border p-3 sm:p-4">
      <div className="flex items-start gap-3">
        <span
          className="bg-muted text-foreground flex size-9 shrink-0 items-center justify-center rounded-md"
          aria-hidden="true"
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h4 id={nameId} className="text-sm leading-snug font-medium break-words">
            {name}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {kind.label} · saved {formatDate(item.createdAt)}
          </p>
          {notes && <p className="mt-1.5 text-sm break-words">{notes}</p>}
        </div>
        {canEdit && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                className="text-destructive hover:text-destructive -mt-1 -mr-1 shrink-0"
                aria-label={`Delete ${name}`}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent
              onCloseAutoFocus={(event) => {
                if (!removed.current) return
                event.preventDefault()
                onRemoved()
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this item?</AlertDialogTitle>
                <AlertDialogDescription>
                  &quot;{name}&quot; will be removed from {projectName}.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    removed.current = true
                    onRemove(item.id)
                  }}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {link && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={link.href} aria-describedby={nameId}>
              <ArrowUpRight aria-hidden="true" />
              Open in {link.tool.label}
            </AppLink>
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls={open ? previewId : undefined}
          aria-describedby={nameId}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform", open && "rotate-180")}
          />
          {open ? "Hide data" : "Show data"}
        </Button>
        <CopyButton value={JSON.stringify(item.data ?? {}, null, 2)} label={`${name} as JSON`} />
      </div>

      {open && <ItemPreview id={previewId} data={item.data} />}
    </li>
  )
}
