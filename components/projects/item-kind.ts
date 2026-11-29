import { FileText, type LucideIcon } from "lucide-react"
import {
  getToolBySlug,
  tools,
  type ProjectItemType,
  type ToolDefinition,
} from "@/lib/tool-registry"

export interface ItemKind {
  type: string
  label: string
  icon: LucideIcon
  // the tool an item of this type reopens in; absent for "other" and anything unrecognised
  tool?: ToolDefinition
}

// the registry sets projectItemType only where a tool renders SaveToProject, so this is every saved type
const savingTools = new Map<string, ToolDefinition[]>()
for (const tool of tools) {
  if (!tool.projectItemType) continue
  savingTools.set(tool.projectItemType, [...(savingTools.get(tool.projectItemType) ?? []), tool])
}

// types the old hand-entry form offered that no tool saves; frozen, a new saving tool sets projectItemType
export const LEGACY_TYPE_TOOLS: Partial<Record<ProjectItemType, string>> = {
  dns: "dns-tools",
  route: "routing-tools",
  mtu: "mtu-calculator",
  ipv6: "ipv6-tools",
  conflict: "conflict-checker",
  oui: "oui-lookup",
  "port-scan": "port-scanner",
  wireless: "wireless-tools",
  "ssl-check": "ssl-checker",
  whois: "whois-lookup",
  "email-diag": "email-diagnostics",
}

export function toolsSaving(type: string): ToolDefinition[] {
  return savingTools.get(type) ?? []
}

export function itemKind(type: string): ItemKind {
  const tool =
    savingTools.get(type)?.[0] ?? getToolBySlug(LEGACY_TYPE_TOOLS[type as ProjectItemType] ?? "")
  if (tool) return { type, label: tool.label, icon: tool.icon, tool }
  return { type, label: type === "other" || !type ? "Other" : type, icon: FileText }
}

export const SAVED_ITEM_TYPES: readonly string[] = [...savingTools.keys()]

// what the hand-entry form offers: every type a tool saves, then the catch-all
export const ITEM_KINDS: readonly ItemKind[] = [...SAVED_ITEM_TYPES, "other"].map(itemKind)

export function itemBreakdown(
  items: ReadonlyArray<{ type: string }>
): Array<ItemKind & { count: number }> {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  return [...counts]
    .map(([type, count]) => ({ ...itemKind(type), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}
