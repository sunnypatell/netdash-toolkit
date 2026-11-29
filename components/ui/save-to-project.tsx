"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { FolderPlus, Save, Plus } from "lucide-react"
import { useProjects, type ProjectItem } from "@/contexts/project-context"
import { itemKind } from "@/components/projects/item-kind"
import { hrefForSave } from "@/components/projects/item-link"
import { toast } from "sonner"

interface SaveToProjectProps {
  itemType: ProjectItem["type"]
  itemName: string
  itemData: Record<string, unknown>
  toolSource: string
  variant?: "default" | "outline" | "ghost" | "secondary"
  size?: "default" | "sm" | "lg" | "icon"
  className?: string
}

export function SaveToProject({
  itemType,
  itemName,
  itemData,
  toolSource,
  variant = "outline",
  size = "sm",
  className,
}: SaveToProjectProps) {
  const { projects, addProject, addItemToProject } = useProjects()
  const [open, setOpen] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState<string>("")
  const [createNew, setCreateNew] = useState(false)
  const [newProjectName, setNewProjectName] = useState("")
  const [itemNotes, setItemNotes] = useState("")
  const id = useId()
  const newNameRef = useRef<HTMLInputElement>(null)
  const selectRef = useRef<HTMLButtonElement>(null)

  const switched = useRef(false)

  // the toggle unmounts itself, so focus follows it into the field that replaced it
  const switchTo = (create: boolean) => {
    switched.current = true
    setCreateNew(create)
  }

  useEffect(() => {
    if (!switched.current) return
    switched.current = false
    ;(createNew ? newNameRef : selectRef).current?.focus()
  }, [createNew])

  const handleSave = async () => {
    try {
      let projectId = selectedProjectId
      let projectName = projects.find((p) => p.id === projectId)?.name

      if (createNew && newProjectName.trim()) {
        const newProject = await addProject({
          name: newProjectName.trim(),
          description: `Created from ${toolSource}`,
          items: [],
          tags: [itemType],
        })
        projectId = newProject.id
        projectName = newProject.name
      }

      if (!projectId) {
        toast.error("No project selected", {
          description: "Choose a project or create a new one",
        })
        return
      }

      // read at save time: the query is the tool's state, so the item can reopen exactly this
      const href = hrefForSave(window.location.pathname, window.location.search, itemType)
      await addItemToProject(projectId, {
        type: itemType,
        name: itemName,
        data: itemData,
        toolSource,
        notes: itemNotes || undefined,
        ...(href ? { href } : {}),
      })

      toast.success("Saved to project", {
        description: projectName ? `"${itemName}" is in ${projectName}` : `"${itemName}" saved`,
      })

      setOpen(false)
      setSelectedProjectId("")
      setCreateNew(false)
      setNewProjectName("")
      setItemNotes("")
    } catch (error) {
      toast.error("Could not save", {
        description: error instanceof Error ? error.message : "An error occurred",
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>
          <Save className="mr-2 h-4 w-4" aria-hidden="true" />
          Save to project
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Save to project</DialogTitle>
          <DialogDescription>
            Keep this {itemKind(itemType).label} result in a project, so it can be reopened later.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input id={`${id}-name`} value={itemName} disabled className="bg-muted" />
          </div>

          {!createNew ? (
            <div className="space-y-2">
              <Label htmlFor={`${id}-project`}>Project</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger id={`${id}-project`} ref={selectRef}>
                  <SelectValue placeholder="Choose a project" />
                </SelectTrigger>
                <SelectContent>
                  {projects.length === 0 ? (
                    <SelectItem value="_empty" disabled>
                      No projects yet
                    </SelectItem>
                  ) : (
                    projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name} ({project.items.length}{" "}
                        {project.items.length === 1 ? "item" : "items"})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 w-full"
                onClick={() => switchTo(true)}
              >
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                New project
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={`${id}-new-project`}>New project name</Label>
              <Input
                id={`${id}-new-project`}
                ref={newNameRef}
                placeholder="My network project"
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
              />
              <Button variant="ghost" size="sm" className="mt-2" onClick={() => switchTo(false)}>
                Choose an existing project
              </Button>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor={`${id}-notes`}>Notes (optional)</Label>
            <Textarea
              id={`${id}-notes`}
              placeholder="Anything worth remembering about this result"
              value={itemNotes}
              onChange={(e) => setItemNotes(e.target.value)}
              className="min-h-[80px]"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            disabled={createNew ? !newProjectName.trim() : !selectedProjectId}
          >
            <FolderPlus className="mr-2 h-4 w-4" aria-hidden="true" />
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
