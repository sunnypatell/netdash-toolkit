import { isRecord, type Project, type ProjectItem } from "./model"

// what the account held the last time this browser saw it
export interface BaseVersion {
  at: number
  items: string[]
  // missing from what earlier builds stored
  details?: Details
}

export type Details = Pick<Project, "name" | "description" | "tags">

export function versionOf({ updatedAt, items, name, description, tags }: Project): BaseVersion {
  return {
    at: updatedAt,
    items: items.map((item) => item.id),
    details: { name, description, tags },
  }
}

// firestore returns map keys sorted, so key order must not count as a difference
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, stable(value[key])])
  )
}

export function sameContent(a: Project, b: Project): boolean {
  const content = ({ name, description, tags, items }: Project) =>
    JSON.stringify(stable({ name, description, tags, items }))
  return content(a) === content(b)
}

const editedAt = (item: ProjectItem) => item.updatedAt ?? item.createdAt

function mergeItems(newer: Project, older: Project, base?: BaseVersion): ProjectItem[] {
  const known = new Set(base?.items)
  const other = new Map(older.items.map((item) => [item.id, item]))
  const merged: ProjectItem[] = []

  // on one side only: added there, unless the last common copy had it and the other side removed it
  const keepLone = (item: ProjectItem) =>
    !known.has(item.id) || (item.updatedAt ?? 0) > (base?.at ?? 0)

  for (const item of newer.items) {
    const twin = other.get(item.id)
    if (twin) merged.push(editedAt(twin) > editedAt(item) ? twin : item)
    else if (keepLone(item)) merged.push(item)
  }
  const placed = new Set(newer.items.map((item) => item.id))
  for (const item of older.items) {
    if (!placed.has(item.id) && keepLone(item)) merged.push(item)
  }
  return merged
}

// each one on its own, so saving from a browser that never saw a rename does not undo it
function mergeDetails(newer: Project, older: Project, base?: BaseVersion): Details {
  const last = base?.details
  const untouched = (key: keyof Details) =>
    last !== undefined && JSON.stringify(newer[key]) === JSON.stringify(last[key])
  return {
    name: untouched("name") ? older.name : newer.name,
    description: untouched("description") ? older.description : newer.description,
    tags: untouched("tags") ? older.tags : newer.tags,
  }
}

// three-way when a base is known; without one every item from both copies is kept
export function mergeProject(local: Project, remote: Project, base?: BaseVersion): Project {
  // who owns it and who can see it is the account's call, never this browser's
  const { ownerId: _id, ownerEmail: _email, sharedWith: _shared, ...content } = local
  const owner = {
    ...(remote.ownerId && { ownerId: remote.ownerId }),
    ...(remote.ownerEmail && { ownerEmail: remote.ownerEmail }),
    ...(remote.sharedWith && { sharedWith: remote.sharedWith }),
  }

  if (base && local.updatedAt === base.at) return remote
  if (sameContent(local, remote)) return remote
  if (base && remote.updatedAt === base.at) return { ...content, ...owner }

  const [newer, older] = local.updatedAt > remote.updatedAt ? [local, remote] : [remote, local]
  return {
    ...content,
    ...owner,
    ...mergeDetails(newer, older, base),
    items: mergeItems(newer, older, base),
    createdAt: Math.min(local.createdAt || remote.createdAt, remote.createdAt || local.createdAt),
    // past both copies, so every other browser sees a version it does not have
    updatedAt: newer.updatedAt + 1,
  }
}
