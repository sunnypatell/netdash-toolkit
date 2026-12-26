import type { ProjectItemType } from "@/lib/tool-registry"
import type { Permission, ShareEntry } from "@/types/sharing"

export interface ProjectItem {
  id: string
  type: ProjectItemType
  name: string
  data: Record<string, unknown>
  createdAt: number
  // set by a rename or a note, so a merge can tell which copy is newer
  updatedAt?: number
  notes?: string
  toolSource?: string
  // tool route plus query at save time; stored copies are unchecked, so render it through itemLink
  href?: string
}

export interface Project {
  id: string
  name: string
  description: string
  items: ProjectItem[]
  tags: string[]
  createdAt: number
  updatedAt: number
  // absent until the project has been saved to an account
  ownerId?: string
  ownerEmail?: string
  sharedWith?: Record<string, ShareEntry>
}

export interface SharedProject extends Project {
  permission: Permission
  projectPath: string
}

export type NewProject = Pick<Project, "name" | "description" | "tags">
export type NewItem = Omit<ProjectItem, "id" | "createdAt" | "updatedAt">
// data replaces the saved result, and the href that goes with it
export type ItemPatch = Partial<
  Pick<ProjectItem, "name" | "notes" | "data" | "href" | "toolSource">
>

// the sizes firestore.rules accepts
export const NAME_MAX = 300
export const DESCRIPTION_MAX = 10_000
export const PEOPLE_MAX = 50
// bytes, under firestore's 1 MiB per document with room for field names and indexes
export const CLOUD_MAX = 1_000_000
const ITEMS_MAX = 5000
const TAGS_MAX = 100
const TAG_MAX = 50
const HREF_MAX = 2000
// the last instant a Date can hold; anything past it throws when formatted
const LAST_DATE = 8.64e15

// firestore refuses an array directly inside an array, so such data travels as text under this key
const PACKED_KEY = "netdash:json"

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function newRecordId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6))
  return `${Date.now()}-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`
}

function plainText(value: unknown, max: number): string {
  if (typeof value === "string") return value.slice(0, max)
  return typeof value === "number" ? String(value) : ""
}

function toMillis(value: unknown): number | undefined {
  if (typeof value === "number") return value > 0 && value <= LAST_DATE ? value : undefined
  if (typeof value === "string") return toMillis(Date.parse(value))
  if (isRecord(value) && typeof value.seconds === "number") return toMillis(value.seconds * 1000)
  return undefined
}

// the id becomes a firestore document name and a dom id
function safeId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined
}

export function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Map<string, string>()
  for (const entry of value) {
    if (typeof entry !== "string") continue
    const tag = entry.trim().slice(0, TAG_MAX)
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag)
  }
  return [...seen.values()].slice(0, TAGS_MAX)
}

// what survives json, so nothing a tool hands over can break the stored list
export function jsonSafe(data: Record<string, unknown>): Record<string, unknown> {
  const text = JSON.stringify(data, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value
  )
  const parsed: unknown = JSON.parse(text)
  return isRecord(parsed) ? parsed : {}
}

function unpack(data: unknown): Record<string, unknown> {
  if (!isRecord(data)) return {}
  const packed = data[PACKED_KEY]
  if (typeof packed !== "string") return data
  try {
    const parsed: unknown = JSON.parse(packed)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function firestoreTakes(value: unknown, depth = 0): boolean {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return true
  // firestore stops at 20 levels, and the item itself uses some of them
  if (depth > 14) return false
  if (Array.isArray(value)) {
    return value.every((entry) => !Array.isArray(entry) && firestoreTakes(entry, depth + 1))
  }
  if (!isRecord(value)) return false
  return Object.entries(value).every(
    ([key, entry]) => key !== "" && !/^__.*__$/.test(key) && firestoreTakes(entry, depth + 1)
  )
}

function packed(data: Record<string, unknown>): Record<string, unknown> {
  return firestoreTakes(data) ? data : { [PACKED_KEY]: JSON.stringify(data) }
}

function normalizeItem(raw: unknown, fallbackId: string): ProjectItem | null {
  if (!isRecord(raw)) return null
  const notes = plainText(raw.notes, DESCRIPTION_MAX)
  const toolSource = plainText(raw.toolSource, 100)
  const updatedAt = toMillis(raw.updatedAt)
  const href =
    typeof raw.href === "string" && raw.href.startsWith("/tools/") && raw.href.length <= HREF_MAX
      ? raw.href
      : undefined
  return {
    id: safeId(raw.id) ?? fallbackId,
    type: (plainText(raw.type, 40) || "other") as ProjectItemType,
    name: plainText(raw.name, NAME_MAX).trim() || "Untitled item",
    data: unpack(raw.data),
    createdAt: toMillis(raw.createdAt) ?? toMillis(raw.updatedAt) ?? 0,
    ...(updatedAt && { updatedAt }),
    ...(notes && { notes }),
    ...(toolSource && { toolSource }),
    ...(href && { href }),
  }
}

function normalizeItems(raw: unknown): ProjectItem[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  const items: ProjectItem[] = []
  raw.slice(0, ITEMS_MAX).forEach((entry, index) => {
    // the position is a stable id: a random one would change on every read
    const item = normalizeItem(entry, `item-${index}`)
    if (!item) return
    if (ids.has(item.id)) item.id = `${item.id.slice(0, 100)}-${index}`
    ids.add(item.id)
    items.push(item)
  })
  return items
}

function normalizeShares(raw: unknown): Record<string, ShareEntry> | undefined {
  if (!isRecord(raw)) return undefined
  const entries = Object.entries(raw).flatMap(([uid, value]): Array<[string, ShareEntry]> => {
    if (!isRecord(value)) return []
    return [
      [
        uid,
        {
          email: plainText(value.email, 320),
          permission: normalizePermission(value.permission),
          addedAt: toMillis(value.addedAt) ?? 0,
          addedBy: plainText(value.addedBy, 128),
        },
      ],
    ]
  })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function normalizePermission(value: unknown): Permission {
  return value === "edit" || value === "admin" ? value : "view"
}

// storage, the account, a share and a file are all untrusted; every one of them comes through here
export function normalizeProject(raw: unknown, id?: string): Project | null {
  if (!isRecord(raw)) return null
  const createdAt = toMillis(raw.createdAt) ?? toMillis(raw.updatedAt) ?? 0
  const ownerId = plainText(raw.ownerId, 128)
  const ownerEmail = plainText(raw.ownerEmail, 320)
  const sharedWith = normalizeShares(raw.sharedWith)
  return {
    id: id ?? safeId(raw.id) ?? newRecordId(),
    name: plainText(raw.name, NAME_MAX).trim() || "Untitled project",
    description: plainText(raw.description, DESCRIPTION_MAX),
    items: normalizeItems(raw.items),
    tags: cleanTags(raw.tags),
    createdAt,
    updatedAt: toMillis(raw.updatedAt) ?? createdAt,
    ...(ownerId && { ownerId }),
    ...(ownerEmail && { ownerEmail }),
    ...(sharedWith && { sharedWith }),
  }
}

export function normalizeProjects(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return []
  const byId = new Map<string, Project>()
  for (const entry of raw) {
    const project = normalizeProject(entry)
    if (project && !byId.has(project.id)) byId.set(project.id, project)
  }
  return [...byId.values()]
}

// later than the copy it replaces even on a machine whose clock runs behind
export function touch(previous: number): number {
  return Math.max(Date.now(), previous + 1)
}

export function applyPatch(project: Project, patch: Partial<NewProject>): Project {
  return {
    ...project,
    ...(patch.name !== undefined && {
      name: patch.name.trim().slice(0, NAME_MAX) || project.name,
    }),
    ...(patch.description !== undefined && {
      description: patch.description.trim().slice(0, DESCRIPTION_MAX),
    }),
    ...(patch.tags !== undefined && { tags: cleanTags(patch.tags) }),
    updatedAt: touch(project.updatedAt),
  }
}

// one large item would end syncing for everything saved beside it
function withinCloud(before: Project, after: Project): Project {
  if (before.items.length > 0 && cloudSize(after) > CLOUD_MAX && cloudSize(before) <= CLOUD_MAX) {
    throw new Error(
      `This would take ${before.name} over 1 MB, the most an account can hold for one project. Choose another project, or start a new one.`
    )
  }
  return after
}

export function withItem(project: Project, item: ProjectItem): Project {
  if (project.items.length >= ITEMS_MAX) {
    throw new Error(`A project holds up to ${ITEMS_MAX} items. Start a new one.`)
  }
  return withinCloud(project, {
    ...project,
    items: [...project.items, item],
    updatedAt: touch(project.updatedAt),
  })
}

export function withItemPatch(project: Project, itemId: string, patch: ItemPatch): Project {
  // someone else may have deleted it since, and saving into nothing must not look like success
  if (!project.items.some((item) => item.id === itemId)) {
    throw new Error("That saved item was deleted from the project.")
  }
  return withinCloud(project, {
    ...project,
    items: project.items.map((item) => {
      if (item.id !== itemId) return item
      const { notes: _notes, href, ...rest } = item
      const notes = (patch.notes ?? item.notes ?? "").trim().slice(0, DESCRIPTION_MAX)
      // a new result comes with its own address, or with none
      const address = patch.data ? patch.href : href
      return {
        ...rest,
        ...(patch.data && { data: patch.data, createdAt: Date.now() }),
        ...(patch.toolSource && { toolSource: patch.toolSource }),
        ...(address && { href: address }),
        name: (patch.name ?? item.name).trim().slice(0, NAME_MAX) || item.name,
        ...(notes && { notes }),
        updatedAt: touch(item.updatedAt ?? item.createdAt),
      }
    }),
    updatedAt: touch(project.updatedAt),
  })
}

export function withoutItem(project: Project, itemId: string): Project {
  return {
    ...project,
    items: project.items.filter((item) => item.id !== itemId),
    updatedAt: touch(project.updatedAt),
  }
}

// the fields an editor may write, in the form firestore stores them
export function cloudContent(project: Omit<Project, "id">) {
  return {
    name: project.name,
    description: project.description,
    items: project.items.map((item) => ({ ...item, data: packed(item.data) })),
    tags: project.tags,
    updatedAt: project.updatedAt,
  }
}

export function cloudSize(project: Omit<Project, "id">): number {
  return new TextEncoder().encode(JSON.stringify(cloudContent(project))).length
}

export function collaborators(project: Project): Array<[string, ShareEntry]> {
  return Object.entries(project.sharedWith ?? {})
}

export function isShared(project: Project): boolean {
  return collaborators(project).length > 0
}

const SHARED_PATH = /^users\/([^/]{1,128})\/projects\/([^/]{1,128})$/

export function readSharedPath(path: string): { owner: string; project: string } | null {
  const match = SHARED_PATH.exec(path)
  return match && { owner: match[1], project: match[2] }
}

// someone else's project can carry the id of one of the user's own, once a file has gone between them
export function sharedId(path: string): string {
  const parts = readSharedPath(path)
  return parts ? `${parts.owner}-${parts.project}` : path
}

// "admin" was offered once and never allowed more than editing
export function canEdit(permission: Permission): boolean {
  return permission !== "view"
}
