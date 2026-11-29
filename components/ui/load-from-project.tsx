"use client"

import { useId, useState, useMemo } from "react"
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
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { FolderOpen, FileDown, Users } from "lucide-react"
import { useProjects, type ProjectItem } from "@/contexts/project-context"
import { itemKind } from "@/components/projects/item-kind"
import { toast } from "sonner"

interface CombinedProject {
  id: string
  name: string
  items: ProjectItem[]
  isShared: boolean
  ownerEmail?: string
}

interface LoadFromProjectProps {
  itemType: ProjectItem["type"]
  onLoad: (data: Record<string, unknown>, item: ProjectItem) => void
  variant?: "default" | "outline" | "ghost" | "secondary"
  size?: "default" | "sm" | "lg" | "icon"
  className?: string
  disabled?: boolean
}

export function LoadFromProject({
  itemType,
  onLoad,
  variant = "outline",
  size = "sm",
  className,
  disabled = false,
}: LoadFromProjectProps) {
  const { projects, sharedProjects } = useProjects()
  const [open, setOpen] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState<string>("")
  const [selectedItemId, setSelectedItemId] = useState<string>("")
  const id = useId()
  const kindLabel = itemKind(itemType).label

  const allProjects = useMemo((): CombinedProject[] => {
    const ownProjects: CombinedProject[] = projects.map((p) => ({
      id: p.id,
      name: p.name,
      items: p.items,
      isShared: false,
    }))

    const shared: CombinedProject[] = sharedProjects.map((p) => ({
      id: `shared-${p.id}`,
      name: p.name,
      items: p.items,
      isShared: true,
      ownerEmail: p.ownerEmail,
    }))

    return [...ownProjects, ...shared]
  }, [projects, sharedProjects])

  const projectsWithItems = useMemo(
    () => allProjects.filter((project) => project.items.some((item) => item.type === itemType)),
    [allProjects, itemType]
  )

  const selectedProject = useMemo(
    () => projectsWithItems.find((p) => p.id === selectedProjectId),
    [projectsWithItems, selectedProjectId]
  )
  const availableItems = useMemo(
    () => selectedProject?.items.filter((item) => item.type === itemType) || [],
    [selectedProject, itemType]
  )

  const handleLoad = () => {
    if (!selectedProjectId || !selectedItemId) {
      toast.error("No item selected", { description: "Choose a project and an item to load" })
      return
    }

    const project = projectsWithItems.find((p) => p.id === selectedProjectId)
    const item = project?.items.find((i) => i.id === selectedItemId)

    if (!item) {
      toast.error("Item not found", { description: "The selected item could not be found" })
      return
    }

    try {
      onLoad(item.data, item)
      toast.success("Loaded from project", {
        description: `Loaded "${item.name}" from ${project?.name}`,
      })
      setOpen(false)
      setSelectedProjectId("")
      setSelectedItemId("")
    } catch (error) {
      toast.error("Failed to load", {
        description: error instanceof Error ? error.message : "An error occurred",
      })
    }
  }

  // a disabled button explained nothing; it appears once there is something to load
  if (projectsWithItems.length === 0) return null

  const selectedItem = availableItems.find((i) => i.id === selectedItemId)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className} disabled={disabled}>
          <FolderOpen className="mr-2 h-4 w-4" aria-hidden="true" />
          Load from project
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Load from project</DialogTitle>
          <DialogDescription>
            Load a {kindLabel} result you saved to one of your projects.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="space-y-2">
            <Label htmlFor={`${id}-project`}>Project</Label>
            <Select
              value={selectedProjectId}
              onValueChange={(value) => {
                setSelectedProjectId(value)
                setSelectedItemId("")
              }}
            >
              <SelectTrigger id={`${id}-project`}>
                <SelectValue placeholder="Choose a project" />
              </SelectTrigger>
              <SelectContent>
                {projectsWithItems.map((project) => {
                  const itemCount = project.items.filter((i) => i.type === itemType).length
                  return (
                    <SelectItem key={project.id} value={project.id}>
                      <div className="flex items-center gap-2">
                        <span>{project.name}</span>
                        <span className="text-muted-foreground text-xs">({itemCount} saved)</span>
                        {project.isShared && (
                          <Badge variant="secondary" className="ml-1 text-xs">
                            <Users className="mr-1 h-3 w-3" aria-hidden="true" />
                            Shared
                          </Badge>
                        )}
                      </div>
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </div>

          {selectedProjectId && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-item`}>Saved item</Label>
              <Select value={selectedItemId} onValueChange={setSelectedItemId}>
                <SelectTrigger id={`${id}-item`}>
                  <SelectValue placeholder="Choose an item" />
                </SelectTrigger>
                <SelectContent>
                  {availableItems.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      <div className="flex items-center gap-2">
                        <span>{item.name}</span>
                        <Badge variant="outline" className="text-xs">
                          {item.toolSource}
                        </Badge>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {selectedItem && (
            <div className="bg-muted/50 rounded-lg border p-3">
              <div className="text-sm">
                <p className="font-medium">{selectedItem.name}</p>
                {selectedItem.notes && (
                  <p className="text-muted-foreground mt-1 text-xs">{selectedItem.notes}</p>
                )}
                <p className="text-muted-foreground mt-1 text-xs">
                  Saved {new Date(selectedItem.createdAt).toLocaleString()}
                </p>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={handleLoad} disabled={!selectedItemId}>
            <FileDown className="mr-2 h-4 w-4" aria-hidden="true" />
            Load
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
