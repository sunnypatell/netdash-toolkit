import { itemKind } from "./item-kind"
import { isRecord, type Project, type ProjectItem } from "./model"

// what was saved, without the field names, which are the same in every item of a tool
function savedText(value: unknown): string {
  if (Array.isArray(value)) return value.map(savedText).join(" ")
  if (isRecord(value)) return savedText(Object.values(value))
  return typeof value === "string" || typeof value === "number" ? String(value) : ""
}

// a changed item is a new object, so the text of each is built once
const itemTexts = new WeakMap<ProjectItem, string>()

function itemText(item: ProjectItem): string {
  let text = itemTexts.get(item)
  if (text === undefined) {
    text = [item.name, item.notes ?? "", itemKind(item).label, savedText(item.data)]
      .join(" ")
      .toLowerCase()
    itemTexts.set(item, text)
  }
  return text
}

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)
const hasAll = (text: string, words: readonly string[]) => words.every((w) => text.includes(w))

const projectText = (project: Project) =>
  [project.name, project.description, ...project.tags, project.ownerEmail ?? ""]
    .join(" ")
    .toLowerCase()

// "leeds uplinks" is one project and one item in it, so the project's own words count for its items
function itemsMatching(project: Project, words: readonly string[]): ProjectItem[] {
  const own = projectText(project)
  return project.items.filter((item) =>
    words.every((word) => itemText(item).includes(word) || own.includes(word))
  )
}

export function matchesProject(project: Project, query: string): boolean {
  const words = wordsOf(query)
  return hasAll(projectText(project), words) || itemsMatching(project, words).length > 0
}

// the items that made the project match, or null when its own name, notes or tags did
export function matchingItems(project: Project, query: string): ProjectItem[] | null {
  const words = wordsOf(query)
  if (words.length === 0) return null
  const named = hasAll(projectText(project), words)
  const items = named
    ? project.items.filter((item) => hasAll(itemText(item), words))
    : itemsMatching(project, words)
  return items.length === 0 || items.length === project.items.length ? null : items
}
