import { getToolBySlug, type ToolDefinition } from "@/lib/tool-registry"
import { itemKind, toolsSaving } from "./item-kind"

// an imported or shared item is untrusted, so its href is only ever a tool route plus a query
const SHAPE = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(\?[^#\\\s]*)?$/
// well past any saving tool's query; the cap keeps a crafted item from carrying a megabyte
const HREF_MAX = 2000
// names the saved item in the address of its tool, which then loads the item's own data
export const SAVED_PARAM = "saved"

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

// returns the href only when it is a route of a tool that saves this item's type
export function safeItemHref(href: unknown, type: unknown): string | undefined {
  if (typeof href !== "string" || typeof type !== "string") return undefined
  if (href.length > HREF_MAX || href.includes("//") || hasControlCharacter(href)) return undefined
  const match = SHAPE.exec(href)
  if (!match) return undefined
  // narrower than "any tool": a shared subnet item cannot send someone to a tool that makes requests
  const tool = toolsSaving(type).find((t) => t.slug === match[1])
  if (!tool) return undefined
  // some tools ask as soon as a link names something, and that has to be a press here
  const query = tool.runtime?.starts ? "" : (match[2] ?? "")
  // rebuilt from the registry, so nothing from the file can come before the query
  return `/tools/${tool.slug}/${query}`
}

export interface ItemLink {
  href: string
  tool: ToolDefinition
}

export interface SavedRef {
  projectId: string
  itemId: string
}

export function readSavedRef(text: string | null): SavedRef | null {
  const match = /^([A-Za-z0-9_-]{1,128})\.([A-Za-z0-9_-]{1,128})$/.exec(text ?? "")
  return match ? { projectId: match[1], itemId: match[2] } : null
}

// where an item was saved from; an address alone cannot hold everything a tool saves
export function itemLink(item: { type: string; href?: unknown }): ItemLink | null {
  const href = safeItemHref(item.href, item.type)
  const saved = href ? getToolBySlug(SHAPE.exec(href)![1]) : undefined
  // opening it would send a request, and could not bring this result back
  if (saved?.runtime?.starts === "open") return null
  if (href && saved) return { href, tool: saved }
  const { tool } = itemKind(item)
  return tool ? { href: `/tools/${tool.slug}/`, tool } : null
}

// the same tool with the item's saved data loaded into it, for every type a tool can load
export function openLink(
  projectId: string,
  item: { id: string; type: string; href?: unknown }
): ItemLink | null {
  const link = itemLink(item)
  if (!link || item.type === "report" || toolsSaving(item.type).length === 0) return link
  const mark = link.href.includes("?") ? "&" : "?"
  return { ...link, href: `${link.href}${mark}${SAVED_PARAM}=${projectId}.${item.id}` }
}

// a report is read in its project, because no tool can load it
export function reportHref(projectId: string, itemId: string): string {
  return `/projects/?project=${encodeURIComponent(projectId)}&item=${encodeURIComponent(itemId)}`
}

// the query an item was saved with, for a page that is already on its tool
export function savedSearch(item: { type: string; href?: unknown }): string {
  return SHAPE.exec(safeItemHref(item.href, item.type) ?? "")?.[2] ?? ""
}

// at save time: the tool route plus the query its state lives in, or nothing off a tool route
export function hrefForSave(pathname: string, search: string, type: string): string | undefined {
  const match = /^\/tools\/([a-z0-9-]+)\/?$/.exec(pathname)
  if (!match) return undefined
  const base = `/tools/${match[1]}/`
  const kept = search
    .slice(1)
    .split("&")
    .filter((pair) => pair && !pair.startsWith(`${SAVED_PARAM}=`))
    .join("&")
    // typed slashes are data here, and only escaped ones get past the guard
    .replace(/\/\//g, "%2F%2F")
    .replace(/\\/g, "%5C")
  return safeItemHref(kept ? `${base}?${kept}` : base, type) ?? safeItemHref(base, type)
}
