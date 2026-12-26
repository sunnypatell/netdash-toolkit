"use client"

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { FolderOpen } from "lucide-react"
import { parseAsString, useQueryState } from "nuqs"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/contexts/auth-context"
import { useProjects, type Project, type ProjectItem } from "@/contexts/project-context"
import { formatDate } from "@/lib/projects/format"
import { SAVED_PARAM, readSavedRef, savedSearch } from "@/lib/projects/item-link"

interface LoadFromProjectProps {
  itemType: ProjectItem["type"]
  // false when the tool could not read this data
  onLoad: (data: Record<string, unknown>, item: ProjectItem) => boolean | void
  variant?: "default" | "outline" | "ghost" | "secondary"
  size?: "default" | "sm" | "lg" | "icon"
  className?: string
  disabled?: boolean
}

interface Group {
  project: Project
  items: ProjectItem[]
}

// past this many rows, finding one by eye stops being quick
const FILTER_FROM = 8

export function LoadFromProject({
  itemType,
  onLoad,
  variant = "outline",
  size = "sm",
  className,
  disabled = false,
}: LoadFromProjectProps) {
  const { projects, sharedProjects, setOpenItem } = useProjects()
  const [open, setOpen] = useState(false)

  const groups = useMemo<Group[]>(
    () =>
      [...projects, ...sharedProjects]
        .map((project) => ({
          project,
          items: project.items.filter((item) => item.type === itemType).reverse(),
        }))
        .filter((group) => group.items.length > 0),
    [projects, sharedProjects, itemType]
  )

  const load = (project: Project, item: ProjectItem): boolean => {
    let read = false
    try {
      read = onLoad(item.data, item) !== false
    } catch (error) {
      console.error("A saved item did not load:", error)
    }
    // an address with settings in it has already filled the tool in
    if (!read && !savedSearch(item)) {
      toast.error("Could not load this item", {
        description:
          "It was saved in a form this tool does not read. Its data is still in the project.",
      })
      return false
    }
    setOpenItem({ projectId: project.id, itemId: item.id, type: itemType })
    return true
  }
  // loading waits a turn, so the tool has rendered with the saved address by then
  const latest = useRef(load)
  useEffect(() => {
    latest.current = load
  })
  const later = useLater()
  useSavedInAddress(itemType, later, latest)

  // a disabled button explained nothing; it appears once there is something to load
  if (groups.length === 0) return null

  const pick = (project: Project, item: ProjectItem) => {
    // the address brings back settings; without its own state the router would undo the load
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + savedSearch(item)
    )
    setOpen(false)
    later(() => {
      if (latest.current(project, item)) toast.success(`Loaded ${item.name}`)
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className} disabled={disabled}>
          <FolderOpen aria-hidden="true" />
          Load from project
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Load from project</DialogTitle>
          <DialogDescription>Replaces what is in the tool now.</DialogDescription>
        </DialogHeader>
        <Picker groups={groups} onPick={pick} />
      </DialogContent>
    </Dialog>
  )
}

type Later = (work: () => void) => void

// nuqs throws away what is set in the same turn as someone else's history change
function useLater(): Later {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return useCallback((work) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(work, 0)
  }, [])
}

// a link from Projects names the item, because most of what a tool saves never fits in an address
function useSavedInAddress(
  itemType: ProjectItem["type"],
  later: Later,
  load: { current: (project: Project, item: ProjectItem) => boolean }
) {
  const { findProject, loading, sync, setOpenItem } = useProjects()
  const { user, loading: signingIn } = useAuth()
  const [text, setText] = useQueryState(
    SAVED_PARAM,
    parseAsString.withOptions({ history: "replace" })
  )
  const done = useRef<string | null>(null)
  // a project someone shared is only here once the account has been read
  const settled =
    !loading && !signingIn && (!user || (sync.status !== "off" && sync.status !== "syncing"))

  const ref = readSavedRef(text)
  const project = ref ? findProject(ref.projectId) : undefined
  const item = project?.items.find((held) => held.id === ref?.itemId && held.type === itemType)

  const finish = useEffectEvent(() => {
    if (text === null) {
      done.current = null
      return
    }
    if (done.current === text || (!item && !settled)) return
    done.current = text
    later(() => {
      // the address describes the tool from here on, so a reload keeps later changes
      void setText(null)
      if (project && item) load.current(project, item)
      else {
        toast.error("That saved item is not here", {
          description: "It was deleted, or it is in another account.",
        })
      }
    })
  })
  useEffect(() => finish(), [text, item, settled])

  useEffect(
    () => () => {
      done.current = null
      setOpenItem(null)
    },
    [setOpenItem]
  )
}

function Picker({
  groups,
  onPick,
}: {
  groups: Group[]
  onPick: (project: Project, item: ProjectItem) => void
}) {
  const [filter, setFilter] = useState("")
  const total = groups.reduce((n, group) => n + group.items.length, 0)
  const wanted = filter.trim().toLowerCase()
  const shown = groups
    .map(({ project, items }) => ({
      project,
      items: items.filter((item) =>
        `${project.name} ${item.name} ${item.notes ?? ""}`.toLowerCase().includes(wanted)
      ),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {total >= FILTER_FROM && (
        <Input
          type="search"
          aria-label="Filter saved items"
          placeholder="Filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="-mx-2 min-h-0 space-y-4 overflow-y-auto px-2">
        {shown.length === 0 && (
          <p role="status" className="text-muted-foreground text-sm">
            Nothing saved matches {filter.trim()}.
          </p>
        )}
        {shown.map(({ project, items }) => (
          <section key={project.id} aria-label={project.name}>
            <h3 className="text-muted-foreground border-b pb-1.5 text-xs font-medium">
              {project.name}
            </h3>
            <ul className="divide-y">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onPick(project, item)}
                    className="hover:bg-muted focus-visible:ring-ring -mx-2 flex min-h-11 w-[calc(100%+1rem)] cursor-pointer items-baseline justify-between gap-4 rounded-md px-2 py-2.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    <span className="min-w-0 font-medium break-words">{item.name}</span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {formatDate(item.createdAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
