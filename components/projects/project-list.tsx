"use client"

import type { ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { canEditProject, type Project, type SharedProject } from "@/contexts/project-context"
import { count, formatDate } from "@/lib/projects/format"
import { collaborators } from "@/lib/projects/model"
import type { IncomingShare } from "@/lib/sharing"
import { cn } from "@/lib/utils"

export const LIST_HEADING_ID = "project-list-heading"

export const HEADING_FOCUS =
  "focus-visible:ring-ring focus-visible:ring-offset-background rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-offset-2"

// a shared project's id was chosen by whoever made it
export function optionId(id: string): string {
  return `project-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`
}

interface ProjectListProps {
  projects: Project[]
  sharedProjects: SharedProject[]
  deadShares: IncomingShare[]
  onClearShare: (projectPath: string) => void
  selected: string | null
  onSelect: (id: string) => void
  newProject: ReactNode
  // the search field, above the rows it filters
  search: ReactNode
  empty: ReactNode
  className?: string
}

export function ProjectList({
  projects,
  sharedProjects,
  deadShares,
  onClearShare,
  selected,
  onSelect,
  newProject,
  search,
  empty,
  className,
}: ProjectListProps) {
  const row = (project: Project | SharedProject) => (
    <li key={project.id}>
      <ProjectOption
        project={project}
        selected={selected === project.id}
        onSelect={() => onSelect(project.id)}
      />
    </li>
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
          className={cn("text-base font-semibold", HEADING_FOCUS)}
        >
          All projects
        </h2>
        {newProject}
      </div>
      {search}

      {projects.length > 0 ? (
        <ul aria-label="My projects">{projects.map(row)}</ul>
      ) : (
        <p className="text-muted-foreground text-sm">{empty}</p>
      )}

      {(sharedProjects.length > 0 || deadShares.length > 0) && (
        <div className="space-y-2">
          <h3 className="text-muted-foreground border-b pb-1.5 text-xs font-medium">
            Shared with me
          </h3>
          <ul aria-label="Shared with me">
            {sharedProjects.map(row)}
            {deadShares.map((share) => (
              <li key={share.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <p className="text-muted-foreground min-w-0 text-sm break-words">
                  {share.projectName || "A project"} from {share.ownerEmail || "someone"} is closed
                  to you or was deleted.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onClearShare(share.projectPath)}
                >
                  Clear
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function ProjectOption({
  project,
  selected,
  onSelect,
}: {
  project: Project | SharedProject
  selected: boolean
  onSelect: () => void
}) {
  const id = optionId(project.id)
  const incoming = "permission" in project
  const people = collaborators(project).length
  const facts = [
    count(project.items.length, "item"),
    formatDate(project.updatedAt),
    incoming ? (canEditProject(project) ? "can edit" : "can view") : people > 0 && "shared",
  ].filter(Boolean)

  return (
    <button
      type="button"
      id={id}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-meta`}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        "hover:bg-muted focus-visible:ring-ring flex min-h-11 w-full cursor-pointer items-center gap-2 border-l-2 border-transparent px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset",
        selected && "border-foreground bg-muted"
      )}
    >
      <span className="min-w-0 flex-1">
        <span id={`${id}-name`} className="block text-sm font-medium break-words">
          {project.name}
        </span>
        <span id={`${id}-meta`} className="text-muted-foreground mt-0.5 block text-xs">
          {incoming && project.ownerEmail && (
            <span className="block break-all">{project.ownerEmail}</span>
          )}
          {facts.join(" · ")}
          {project.tags.length > 0 && (
            <span className="block truncate">{project.tags.join(", ")}</span>
          )}
        </span>
      </span>
      {/* below lg this opens a separate view, so it says so */}
      <ChevronRight
        className="text-muted-foreground size-4 shrink-0 lg:hidden"
        aria-hidden="true"
      />
    </button>
  )
}
