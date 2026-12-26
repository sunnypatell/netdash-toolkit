import { safeItemHref } from "./item-link"
import { mergeProject, sameContent } from "./merge"
import { isRecord, normalizeProject, readSharedPath, type Project } from "./model"

export interface ImportOutcome {
  added: number
  updated: number
  unchanged: number
}

// who a project belongs to or was shared with is not the business of whoever gets the file
function portable(project: Project) {
  const { name, description, tags, createdAt, updatedAt, items } = project
  const path = "projectPath" in project ? String(project.projectPath) : ""
  const id = readSharedPath(path)?.project ?? project.id
  return { id, name, description, tags, createdAt, updatedAt, items }
}

export function exportJson(projects: readonly Project[]): string {
  const file = {
    format: "netdash-projects",
    exportedAt: new Date().toISOString(),
    projects: projects.map(portable),
  }
  return JSON.stringify(file, null, 2)
}

export function fileSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  return slug.replace(/^-|-$/g, "").slice(0, 60) || "project"
}

// a name and an item list is what tells a project from any other json file
const looksLikeProject = (value: unknown) =>
  isRecord(value) && typeof value.name === "string" && Array.isArray(value.items)

export function readImport(text: string): Project[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error("This file is not JSON. Choose a file exported from Projects.")
  }
  const list = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.projects)
      ? data.projects
      : [data]

  const projects = list.filter(looksLikeProject).flatMap((entry) => {
    const project = normalizeProject(entry)
    if (!project) return []
    const { ownerId: _id, ownerEmail: _email, sharedWith: _shared, ...rest } = project
    // a file written by hand may carry no dates
    const now = Date.now()
    const items = project.items.map(({ href, ...item }) => {
      const safe = safeItemHref(href, item.type)
      return { ...item, createdAt: item.createdAt || now, ...(safe && { href: safe }) }
    })
    return [{ ...rest, items, createdAt: rest.createdAt || now, updatedAt: rest.updatedAt || now }]
  })
  if (projects.length === 0) {
    throw new Error("No projects in this file. Choose a file exported from Projects.")
  }
  return projects
}

// importing the same file twice changes nothing, and an older backup only puts back what is missing
export function planImport(
  incoming: readonly Project[],
  existing: readonly Project[]
): { projects: Project[]; outcome: ImportOutcome } {
  const byId = new Map(existing.map((p) => [p.id, p]))
  const outcome: ImportOutcome = { added: 0, updated: 0, unchanged: 0 }
  const projects: Project[] = []
  for (const project of incoming) {
    const here = byId.get(project.id)
    if (!here) {
      outcome.added += 1
      projects.push(project)
      byId.set(project.id, project)
      continue
    }
    const merged = mergeProject(project, here)
    if (sameContent(merged, here)) {
      outcome.unchanged += 1
      continue
    }
    outcome.updated += 1
    projects.push(merged)
  }
  return { projects, outcome }
}

export function describeImport({ added, updated, unchanged }: ImportOutcome): string {
  const parts = [
    added && `${added} added`,
    updated && `${updated} updated`,
    unchanged && `${unchanged} already here`,
  ].filter(Boolean)
  return parts.join(", ")
}
