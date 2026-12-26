import type { MetadataRoute } from "next"
import { SITE_NAME, SITE_TAGLINE, THEME_COLORS } from "@/lib/site"
import { getToolBySlug, tools, type ToolDefinition } from "@/lib/tool-registry"

export const dynamic = "force-static"

// launchers show four at most
const SHORTCUTS = ["my-connection", "subnet-calculator", "dns-tools", "ping-traceroute"]

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: `${SITE_NAME}: ${SITE_TAGLINE}`,
    short_name: "NetDash",
    description: `${tools.length} network engineering tools. Free, no account required, and most of them never send your input anywhere.`,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    categories: ["utilities", "developer", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    shortcuts: SHORTCUTS.map(getToolBySlug)
      .filter((tool): tool is ToolDefinition => Boolean(tool))
      .map((tool) => ({
        name: tool.title,
        short_name: tool.label,
        description: tool.description,
        url: `/tools/${tool.slug}/`,
        icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
      })),
  }
}
