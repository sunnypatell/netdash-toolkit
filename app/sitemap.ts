import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { MetadataRoute } from "next"
import { canonical } from "@/lib/site"
import { tools } from "@/lib/tool-registry"

export const dynamic = "force-static"

// the last dated release: a deploy date would claim every page changed on every push
function lastRelease(): string | undefined {
  const changelog = readFileSync(join(process.cwd(), "CHANGELOG.md"), "utf8")
  return /^## \[[\d.]+\] - (\d{4}-\d{2}-\d{2})/m.exec(changelog)?.[1]
}

// the docs are a separate build with their own sitemap; robots.ts names both
export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = lastRelease()
  return [
    { url: canonical("/"), lastModified, changeFrequency: "weekly", priority: 1 },
    { url: canonical("/about"), lastModified, changeFrequency: "monthly", priority: 0.4 },
    ...["", "/terms", "/privacy", "/acceptable-use", "/credits"].map((page) => ({
      url: canonical(`/legal${page}`),
      lastModified,
      changeFrequency: "yearly" as const,
      priority: 0.2,
    })),
    ...tools.map((tool) => ({
      url: canonical(`/tools/${tool.slug}`),
      lastModified,
      changeFrequency: "monthly" as const,
      priority: tool.popular ? 0.9 : 0.7,
    })),
  ]
}
