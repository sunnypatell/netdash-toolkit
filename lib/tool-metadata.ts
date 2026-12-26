import type { Metadata } from "next"
import { pageMetadata } from "@/lib/site"
import { getToolBySlug, type ToolDefinition } from "@/lib/tool-registry"
import { TOOL_SEARCH_COPY } from "@/lib/tool-search-copy"

export function searchCopyFor(tool: ToolDefinition): { title: string; description: string } {
  return TOOL_SEARCH_COPY[tool.slug] ?? { title: tool.title, description: `${tool.description}.` }
}

export function toolMetadata(slug: string): Metadata {
  const tool = getToolBySlug(slug)
  if (!tool) throw new Error(`no registry entry for ${slug}`)
  return {
    ...pageMetadata({ ...searchCopyFor(tool), path: `/tools/${slug}`, image: slug }),
    keywords: tool.keywords,
  }
}
