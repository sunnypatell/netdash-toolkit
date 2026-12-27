import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/site"

export const dynamic = "force-static"

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // saved work, emailed links, and the port table's 200 links to one page: nothing there is for a crawler
      disallow: ["/projects/", "/auth/", "/tools/port-scanner/?ports="],
    },
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}/docs/sitemap-index.xml`],
  }
}
