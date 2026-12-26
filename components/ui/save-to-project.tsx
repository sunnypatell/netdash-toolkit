"use client"

import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { Save } from "lucide-react"
import { toast } from "sonner"
import { BusyButton } from "@/components/ui/busy-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { canEditProject, useProjects, type ProjectItem } from "@/contexts/project-context"
import { hrefForSave } from "@/lib/projects/item-link"
import { DESCRIPTION_MAX, NAME_MAX } from "@/lib/projects/model"
import { projectStore } from "@/lib/projects/store"
import { searchHoldsSecret } from "@/lib/url-encode"

interface SaveToProjectProps {
  itemType: ProjectItem["type"]
  itemName: string
  // a function when the data is only worth building for someone who saves it
  itemData: Record<string, unknown> | (() => Record<string, unknown>)
  // left out for a report, whose address names the tool
  toolSource?: string
  // the inputs behind this result, when the fields may hold something newer by now
  query?: Record<string, string>
  variant?: "default" | "outline" | "ghost" | "secondary"
  size?: "default" | "sm" | "lg" | "icon"
  className?: string
  disabled?: boolean
}

const LAST_KEY = "netdash-last-project"

function searchWith(query: Record<string, string> | undefined): string {
  if (!query) return window.location.search
  const params = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value)
    else params.delete(key)
  }
  return `?${params}`
}

function lastProject(): string {
  try {
    return localStorage.getItem(LAST_KEY) ?? ""
  } catch {
    return ""
  }
}

export function SaveToProject({
  variant = "outline",
  size = "sm",
  className,
  disabled,
  ...item
}: SaveToProjectProps) {
  const [open, setOpen] = useState(false)
  const { openItem, findProject } = useProjects()
  const held =
    openItem?.type === item.itemType
      ? findProject(openItem.projectId)?.items.find(({ id }) => id === openItem.itemId)
      : undefined
  // freshly opened, the tool gives a result its old name back unless someone chose that name
  const [autoNamed, setAutoNamed] = useState<string | null>(null)
  if (held && held.name === item.itemName && autoNamed !== held.id) setAutoNamed(held.id)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className} disabled={disabled}>
          <Save aria-hidden="true" />
          Save to project
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <SaveForm
          {...item}
          keepsName={held !== undefined && autoNamed !== held.id}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function SaveForm({
  itemType,
  itemName,
  itemData,
  toolSource,
  query,
  keepsName,
  onClose,
}: Omit<SaveToProjectProps, "variant" | "size" | "className" | "disabled"> & {
  // the opened item has a name of its own, not one the tool gave its result
  keepsName: boolean
  onClose: () => void
}) {
  const {
    projects,
    sharedProjects,
    addProject,
    addItemToProject,
    replaceItem,
    findProject,
    openItem,
  } = useProjects()
  const router = useRouter()
  const replaceId = useId()
  const choices = [...projects, ...sharedProjects.filter(canEditProject)]
  const openIn =
    openItem?.type === itemType ? choices.find((p) => p.id === openItem.projectId) : undefined
  const opened = openIn?.items.find((item) => item.id === openItem?.itemId)
  const [wantsReplace, setWantsReplace] = useState(false)
  const replacing = wantsReplace && opened !== undefined
  const [typedName, setTypedName] = useState<string | null>(null)
  const [typedNotes, setTypedNotes] = useState<string | null>(null)
  const name = typedName ?? (replacing && keepsName ? opened.name : itemName)
  const notes = typedNotes ?? (replacing ? (opened.notes ?? "") : "")
  const [chosen, setChosen] = useState(() => {
    const last = openIn?.id ?? lastProject()
    return choices.some((p) => p.id === last) ? last : (choices[0]?.id ?? "")
  })
  const [wantsNew, setWantsNew] = useState(false)
  const [newName, setNewName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [built] = useState(() => (typeof itemData === "function" ? itemData() : null))
  const newNameRef = useRef<HTMLInputElement>(null)
  const selectRef = useRef<HTMLButtonElement>(null)
  const switched = useRef(false)
  const creating = !replacing && (wantsNew || choices.length === 0)
  const incomplete = replacing ? false : creating ? !newName.trim() : !chosen

  // the toggle unmounts itself, so focus follows it into the field that replaced it
  useEffect(() => {
    if (!switched.current) return
    switched.current = false
    ;(wantsNew ? newNameRef : selectRef).current?.focus()
  }, [wantsNew])

  const switchTo = (create: boolean) => {
    switched.current = true
    setWantsNew(create)
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (incomplete) return
    setBusy(true)
    setError(null)
    try {
      // read now: the query is the tool's state, so the item reopens exactly this
      const search = searchWith(query)
      const href = hrefForSave(
        window.location.pathname,
        // a report does without its query where a copied link does
        itemType === "report" && searchHoldsSecret(search) ? "" : search,
        itemType
      )
      const project = creating
        ? addProject({ name: newName, description: "", tags: [] })
        : findProject(replacing ? openIn!.id : chosen)
      if (!project) throw new Error("That project is not here any more. Choose another.")
      const item = {
        type: itemType,
        name: name.trim() || itemName,
        data: built ?? (itemData as Record<string, unknown>),
        ...(toolSource && { toolSource }),
        ...(notes.trim() && { notes: notes.trim() }),
        ...(href && { href }),
      }
      if (replacing) await replaceItem(project.id, opened.id, item)
      else await addItemToProject(project.id, item)
      try {
        localStorage.setItem(LAST_KEY, project.id)
      } catch {
        // only a convenience for next time
      }
      const action = {
        label: "Open",
        onClick: () => router.push(`/projects/?project=${encodeURIComponent(project.id)}`),
      }
      if ("permission" in project || projectStore.getSnapshot().persisted) {
        toast.success(replacing ? `Replaced in ${project.name}` : `Saved to ${project.name}`, {
          action,
        })
      } else {
        toast.warning("This browser did not store it", {
          description:
            "Its storage is most likely full. Export your projects before you close this tab.",
          action,
        })
      }
      onClose()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Try again in a moment.")
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Save to project</DialogTitle>
        <DialogDescription>
          {itemType === "report"
            ? "Keeps a dated copy of this result, to read later beside your other work."
            : "Keeps this result with its inputs, so it reopens as it is now."}
          {typeof built?.kept === "string" && ` It is long, so only ${built.kept} are kept.`}
        </DialogDescription>
      </DialogHeader>

      {opened && (
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={replaceId}
            className="mt-0.5"
            checked={replacing}
            onCheckedChange={(checked) => setWantsReplace(checked === true)}
          />
          <Label htmlFor={replaceId} className="block leading-snug font-normal break-words">
            Replace <strong className="font-medium">{opened.name}</strong> in {openIn!.name}
          </Label>
        </div>
      )}

      <Field label="Name">
        {(control) => (
          <Input
            {...control}
            autoComplete="off"
            maxLength={NAME_MAX}
            value={name}
            onChange={(e) => setTypedName(e.target.value)}
          />
        )}
      </Field>

      {replacing ? null : creating ? (
        <Field label="New project name">
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                ref={newNameRef}
                autoComplete="off"
                placeholder="Site A"
                maxLength={NAME_MAX}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              {choices.length > 0 && (
                <Button type="button" variant="outline" onClick={() => switchTo(false)}>
                  Existing project
                </Button>
              )}
            </div>
          )}
        </Field>
      ) : (
        <Field label="Project">
          {(control) => (
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Select value={chosen} onValueChange={setChosen}>
                  <SelectTrigger {...control} ref={selectRef} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                        {"permission" in project && ` (${project.ownerEmail || "shared with you"})`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="button" variant="outline" onClick={() => switchTo(true)}>
                New project
              </Button>
            </div>
          )}
        </Field>
      )}

      <Field label="Notes (optional)">
        {(control) => (
          <Textarea
            {...control}
            maxLength={DESCRIPTION_MAX}
            value={notes}
            onChange={(e) => setTypedNotes(e.target.value)}
          />
        )}
      </Field>

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <BusyButton type="submit" busy={busy} disabled={incomplete}>
          {replacing ? "Replace" : "Save"}
        </BusyButton>
      </DialogFooter>
    </form>
  )
}
