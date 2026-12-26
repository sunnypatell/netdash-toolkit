import { getToolBySlug, type ToolDefinition } from "@/lib/tool-registry"
import { itemKind, toolsSaving } from "./item-kind"

// an imported or shared item is untrusted, so its href is only ever a tool route plus a query
const SHAPE = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(\?[^#\\\s]*)?$/
// well past any saving tool's query; the cap keeps a crafted item from carrying a megabyte
const HREF_MAX = 2000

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
  // rebuilt from the registry, so nothing from the file can come before the query
  return tool && `/tools/${tool.slug}/${match[2] ?? ""}`
}

export interface ItemLink {
  href: string
  tool: ToolDefinition
}

export function itemLink(item: { type: string; href?: unknown }): ItemLink | null {
  const href = safeItemHref(item.href, item.type)
  const saved = href ? getToolBySlug(SHAPE.exec(href)![1]) : undefined
  if (href && saved) return { href, tool: saved }
  const tool = itemKind(item.type).tool
  return tool ? { href: `/tools/${tool.slug}/`, tool } : null
}

// at save time: the tool route plus the query its state lives in, or nothing off a tool route
export function hrefForSave(pathname: string, search: string, type: string): string | undefined {
  const match = /^\/tools\/([a-z0-9-]+)\/?$/.exec(pathname)
  if (!match) return undefined
  const base = `/tools/${match[1]}/`
  return safeItemHref(base + search, type) ?? safeItemHref(base, type)
}
