import {
  getToolBySlug,
  tools,
  type ProjectItemType,
  type ToolDefinition,
} from "@/lib/tool-registry"

export interface ItemKind {
  type: string
  label: string
  // the tool the item came from; absent for "other" and anything unrecognised
  tool?: ToolDefinition
}

const savingTools = new Map<string, ToolDefinition[]>()
for (const tool of tools) {
  if (!tool.projectItemType) continue
  savingTools.set(tool.projectItemType, [...(savingTools.get(tool.projectItemType) ?? []), tool])
}

// types only an older hand-entry form offered, so saved copies still find their tool
export const LEGACY_TYPE_TOOLS: Partial<Record<ProjectItemType, string>> = {
  route: "routing-tools",
  mtu: "mtu-calculator",
  ipv6: "ipv6-tools",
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

// many tools save reports, so the address a report was saved from says which one
function reportTool(href: unknown): ToolDefinition | undefined {
  const slug = typeof href === "string" && /^\/tools\/([a-z0-9-]+)\//.exec(href)?.[1]
  return toolsSaving("report").find((tool) => tool.slug === slug)
}

export function itemKind({ type, href }: { type: string; href?: unknown }): ItemKind {
  const tool =
    type === "report"
      ? reportTool(href)
      : (toolsSaving(type)[0] ?? getToolBySlug(LEGACY_TYPE_TOOLS[type as ProjectItemType] ?? ""))
  if (tool) return { type, label: tool.label, tool }
  if (type === "report") return { type, label: "Report" }
  return { type, label: type === "other" || !type ? "Other" : type }
}

export const SAVED_ITEM_TYPES: readonly string[] = [...savingTools.keys()]
