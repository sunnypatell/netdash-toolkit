import type { Metadata } from "next"
import { SITE_NAME, canonical } from "@/lib/site"
import { getToolBySlug, isOffline } from "@/lib/tool-registry"

export function toolMetadata(slug: string): Metadata {
  const tool = getToolBySlug(slug)
  if (!tool) throw new Error(`no registry entry for ${slug}`)

  const url = canonical(`/tools/${slug}`)
  const privacy = isOffline(tool)
    ? "Runs in your browser; nothing you type leaves it."
    : "Free, no account, and it says which service answers."
  const description = `${tool.description}. ${privacy}`

  return {
    title: tool.title,
    description,
    keywords: tool.keywords,
    alternates: { canonical: url },
    openGraph: { type: "website", siteName: SITE_NAME, title: tool.title, description, url },
    twitter: { card: "summary_large_image", title: tool.title, description },
  }
}
