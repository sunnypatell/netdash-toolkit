import type { MetadataRoute } from "next"
import { canonical } from "@/lib/site"
import { tools } from "@/lib/tool-registry"

export const dynamic = "force-static"

// no dates: nothing records when one page changed, and a shared one sends every crawler through all of them.
// the docs are a separate build with their own sitemap; robots.ts names both
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: canonical("/"), changeFrequency: "weekly", priority: 1 },
    { url: canonical("/about"), changeFrequency: "monthly", priority: 0.4 },
    ...["", "/terms", "/privacy", "/acceptable-use", "/credits"].map((page) => ({
      url: canonical(`/legal${page}`),
      changeFrequency: "yearly" as const,
      priority: 0.2,
    })),
    ...tools.map((tool) => ({
      url: canonical(`/tools/${tool.slug}`),
      changeFrequency: "monthly" as const,
      priority: tool.popular ? 0.9 : 0.7,
    })),
  ]
}
