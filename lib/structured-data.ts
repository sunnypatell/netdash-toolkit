import { REPO_URL, SITE_NAME, SITE_TAGLINE, canonical } from "@/lib/site"
import { categoryLabelOf, getToolBySlug, type ToolDefinition } from "@/lib/tool-registry"

const author = { "@type": "Person", name: "Sunny Patel", url: "https://sunnypatel.net" }

const app = {
  "@type": "WebApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires JavaScript",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  author,
  license: "https://opensource.org/licenses/MIT",
}

function forHome() {
  const url = canonical("/")
  return [
    { "@type": "WebSite", "@id": `${url}#site`, name: SITE_NAME, alternateName: "NetDash", url },
    {
      ...app,
      "@id": `${url}#app`,
      name: SITE_NAME,
      description: SITE_TAGLINE,
      url,
      applicationCategory: "UtilitiesApplication",
      sameAs: REPO_URL,
    },
  ]
}

function forTool(tool: ToolDefinition) {
  const url = canonical(`/tools/${tool.slug}`)
  const trail = [
    { name: "All tools", item: canonical("/") },
    { name: categoryLabelOf(tool), item: `${canonical("/")}#${tool.category}` },
    { name: tool.title, item: url },
  ]
  return [
    {
      ...app,
      "@id": `${url}#app`,
      name: tool.title,
      description: tool.description,
      url,
      applicationCategory:
        tool.category === "developer" ? "DeveloperApplication" : "UtilitiesApplication",
      featureList: tool.features,
      isPartOf: { "@id": `${canonical("/")}#site` },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: trail.map((step, index) => ({
        "@type": "ListItem",
        position: index + 1,
        ...step,
      })),
    },
  ]
}

// schema.org data for one path: no ratings, review counts or other claims the site cannot back up
export function structuredData(pathname: string) {
  const slug = /^\/tools\/([^/]+)/.exec(pathname)?.[1]
  const tool = slug ? getToolBySlug(slug) : undefined
  const graph = tool ? forTool(tool) : pathname === "/" ? forHome() : null
  return graph && { "@context": "https://schema.org", "@graph": graph }
}
