"use client"

import { useEffect, useId, useRef, useState } from "react"
import { ArrowUpRight, ChevronDown, Pencil, Trash2 } from "lucide-react"
import { AppLink } from "@/components/app-link"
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
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import type { ProjectItem } from "@/contexts/project-context"
import { formatDate, formatDateTime } from "@/lib/projects/format"
import { itemKind } from "@/lib/projects/item-kind"
import { openLink } from "@/lib/projects/item-link"
import { itemReport, linkFallsShort } from "@/lib/projects/report"
import { readReport } from "@/lib/projects/saved-report"
import { cn } from "@/lib/utils"
import { ItemFormDialog, type ItemFormValues } from "./item-form-dialog"
import { ItemPreview } from "./item-preview"
import { HEADING_FOCUS } from "./project-list"
import { ReportView } from "./report-view"

interface ItemRowProps {
  item: ProjectItem
  projectId: string
  projectName: string
  canEdit: boolean
  // a link led to this item, so it is unfolded and in view
  wanted: boolean
  onEdit: (itemId: string, values: ItemFormValues) => Promise<boolean>
  onRemove: (itemId: string) => void
  // the row and its delete trigger are gone once this runs, so the list says where focus lands
  onRemoved: () => void
}

const isLong = (text: string) => text.length > 700 || text.split("\n").length > 8

export function ItemRow({
  item,
  projectId,
  projectName,
  canEdit,
  wanted,
  onEdit,
  onRemove,
  onRemoved,
}: ItemRowProps) {
  const [toggled, setOpen] = useState<boolean | null>(null)
  const open = toggled ?? wanted
  const [allNotes, setAllNotes] = useState(false)
  const removed = useRef(false)
  const id = useId()
  const nameId = `${id}-name`
  const previewId = `${id}-data`

  const { name, notes = "" } = item
  const kind = itemKind(item)
  const link = openLink(projectId, item)
  const report = item.type === "report" ? readReport(item.data) : null
  const hasData = report ? Boolean(report.text || report.table) : Object.keys(item.data).length > 0
  const what = report ? "report" : "data"

  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!wanted) return
    // focus alone leaves a report below the fold when its heading is just in view
    heading.current?.scrollIntoView({ block: "start" })
    heading.current?.focus({ preventScroll: true })
  }, [wanted])

  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4
            ref={heading}
            id={nameId}
            tabIndex={wanted ? -1 : undefined}
            className={cn(
              "scroll-mt-6 text-sm leading-snug font-medium break-words",
              HEADING_FOCUS
            )}
          >
            {name}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {kind.label === "Other" ? "Note" : kind.label}, saved{" "}
            {report ? formatDateTime(item.createdAt) : formatDate(item.createdAt)}
          </p>
        </div>
        <div className="-mt-1 flex shrink-0">
          {report ? (
            <CopyButton size="icon" value={() => itemReport(item)} label={`report on ${name}`} />
          ) : (
            (hasData || notes) && (
              <CopyButton
                size="icon"
                value={hasData ? JSON.stringify(item.data, null, 2) : notes}
                label={hasData ? `${name} as JSON` : name}
              />
            )
          )}
          {canEdit && (
            <>
              <ItemFormDialog
                mode="edit"
                initial={{ name, notes }}
                onSubmit={(values) => onEdit(item.id, values)}
              >
                <Button type="button" size="icon" variant="ghost" aria-label={`Edit ${name}`}>
                  <Pencil aria-hidden="true" />
                </Button>
              </ItemFormDialog>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" size="icon" variant="ghost" aria-label={`Delete ${name}`}>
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
                    <AlertDialogDescription className="break-words">
                      {name} is removed from {projectName}.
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
            </>
          )}
        </div>
      </div>

      {report?.summary && (
        <p className="mt-2 max-w-prose text-sm text-pretty break-words">{report.summary}</p>
      )}
      {notes && (
        <p
          className={cn(
            "mt-2 text-sm break-words whitespace-pre-wrap",
            isLong(notes) && !allNotes && "line-clamp-6"
          )}
        >
          {notes}
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {link && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={link.href} aria-describedby={nameId}>
              <ArrowUpRight aria-hidden="true" />
              {/* the tool can open without what was read, and this result is only here */}
              {report && linkFallsShort(item, link) ? "Open" : "Open in"} {link.tool.label}
            </AppLink>
          </Button>
        )}
        {isLong(notes) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={allNotes}
            aria-describedby={nameId}
            onClick={() => setAllNotes((v) => !v)}
          >
            {allNotes ? "Show less" : "Show all text"}
          </Button>
        )}
        {hasData && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-controls={open ? previewId : undefined}
            aria-describedby={nameId}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown aria-hidden="true" className={cn(open && "rotate-180")} />
            {open ? `Hide ${what}` : `Show ${what}`}
          </Button>
        )}
      </div>

      {open &&
        hasData &&
        (report ? (
          <ReportView id={previewId} report={report} />
        ) : (
          <ItemPreview id={previewId} data={item.data} />
        ))}
    </li>
  )
}
