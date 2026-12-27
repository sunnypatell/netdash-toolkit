import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { tools } from "@/lib/tool-registry"
import { SITE_URL, THEME_COLORS, canonical, pageMetadata } from "@/lib/site"
import { structuredData } from "@/lib/structured-data"
import { toolMetadata } from "@/lib/tool-metadata"
import { TOOL_SEARCH_COPY } from "@/lib/tool-search-copy"
import { generateStaticParams } from "@/app/og/[name]/route"
import sitemap from "@/app/sitemap"
import robots from "@/app/robots"
import manifest from "@/app/manifest"

// computed from the registry, so they keep holding as tab panels get promoted to tools

describe("canonical urls", () => {
  it("always ends in a slash, because next.config sets trailingSlash", () => {
    // without the slash every canonical points at a redirect rather than a page
    expect(canonical("/")).toBe(`${SITE_URL}/`)
    expect(canonical("/about")).toBe(`${SITE_URL}/about/`)
    expect(canonical("/tools/subnet-calculator")).toBe(`${SITE_URL}/tools/subnet-calculator/`)
  })

  it("is idempotent for a path that already has one", () => {
    expect(canonical("/about/")).toBe(canonical("/about"))
  })
})

describe("sitemap", () => {
  const entries = sitemap()

  it("covers every tool in the registry", () => {
    const urls = new Set(entries.map((e) => e.url))
    for (const tool of tools) {
      expect(urls.has(canonical(`/tools/${tool.slug}`)), `missing ${tool.slug}`).toBe(true)
    }
  })

  it("has no duplicate urls", () => {
    const urls = entries.map((e) => e.url)
    expect(new Set(urls).size).toBe(urls.length)
  })

  it("uses absolute urls with the canonical origin", () => {
    for (const entry of entries) expect(entry.url.startsWith(`${SITE_URL}/`)).toBe(true)
  })

  it("does not list the signed-in only or auth routes", () => {
    const urls = entries.map((e) => e.url).join(" ")
    expect(urls).not.toContain("/projects")
    expect(urls).not.toContain("/auth")
  })

  it("does not give every page the same priority", () => {
    // uniform priorities carry no information for a crawler
    expect(new Set(entries.map((e) => e.priority)).size).toBeGreaterThan(1)
  })
})

describe("robots", () => {
  const result = robots()

  it("points at both sitemaps and disallows the non-public routes", () => {
    // the docs are a separate astro build with their own sitemap
    expect(result.sitemap).toContain(`${SITE_URL}/sitemap.xml`)
    expect(result.sitemap).toContain(`${SITE_URL}/docs/sitemap-index.xml`)
    const rules = Array.isArray(result.rules) ? result.rules[0] : result.rules
    expect(rules.disallow).toContain("/projects/")
    expect(rules.disallow).toContain("/auth/")
    expect(rules.disallow, "every tool page stays open").not.toContain("/tools/")
  })
})

describe("manifest", () => {
  const result = manifest()

  it("states the real tool count rather than a stale number", () => {
    expect(result.description).toContain(String(tools.length))
  })

  it("only offers shortcuts to tools that exist", () => {
    const slugs = new Set(tools.map((t) => t.slug))
    for (const shortcut of result.shortcuts ?? []) {
      const slug = shortcut.url.replace(/^\/tools\//, "").replace(/\/$/, "")
      expect(slugs.has(slug), `shortcut points at unknown tool ${slug}`).toBe(true)
    }
  })

  it("uses the page background of each theme, since neither can read a css variable", () => {
    const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8")
    const backgrounds = [...css.matchAll(/--background: (#[0-9a-f]{6});/g)].map((m) => m[1])
    expect(backgrounds).toEqual([THEME_COLORS.light, THEME_COLORS.dark])
    expect(result.theme_color).toBe(THEME_COLORS.light)
  })

  it("points at icons that are in public/", () => {
    const icons = [
      ...(result.icons ?? []),
      ...(result.shortcuts ?? []).flatMap((s) => s.icons ?? []),
    ]
    expect(icons.some((icon) => icon.purpose === "maskable")).toBe(true)
    for (const { src } of icons) expect(existsSync(join("public", src)), src).toBe(true)
    // asked for by name, whether or not a page links them
    for (const name of ["favicon.ico", "apple-touch-icon.png"])
      expect(existsSync(join("public", name)), name).toBe(true)
  })
})

describe("shipped version", () => {
  // header.tsx renders releases[0].version, so a bump with no entry shipped v3.0.0 on a 3.0.1 build
  it("the changelog's newest entry matches the package version", async () => {
    const [pkg, changelog] = await Promise.all([
      import("../../package.json"),
      import("../../data/changelog.json"),
    ])
    const newest = (changelog.default ?? changelog).releases[0]?.version
    expect(newest, "data/changelog.json has no releases").toBeTruthy()
    expect(newest).toBe((pkg.default ?? pkg).version)
  })
})

describe("registry copy quality, since it drives every title and card", () => {
  it("gives every tool a distinct title and description", () => {
    const titles = tools.map((t) => t.title)
    const descriptions = tools.map((t) => t.description)
    expect(new Set(titles).size, "duplicate titles compete as duplicate pages").toBe(titles.length)
    expect(new Set(descriptions).size).toBe(descriptions.length)
  })

  it("keeps descriptions inside the length search engines actually render", () => {
    for (const tool of tools) {
      expect(tool.description.length, `${tool.slug} description is empty`).toBeGreaterThan(20)
      expect(
        tool.description.length,
        `${tool.slug} description is ${tool.description.length}`
      ).toBeLessThanOrEqual(160)
    }
  })

  it("has no em dashes or en dashes in user-facing copy", () => {
    for (const tool of tools) {
      const copy = `${tool.title} ${tool.label} ${tool.description}`
      expect(copy, `${tool.slug}`).not.toMatch(/[—–]/)
    }
  })

  it("gives every tool search keywords", () => {
    for (const tool of tools) {
      expect(tool.keywords.length, `${tool.slug} has no keywords`).toBeGreaterThan(0)
    }
  })
})

describe("what a search result and a shared link show", () => {
  it("covers every tool, and only tools that exist", () => {
    const slugs = tools.map((tool) => tool.slug)
    expect(slugs.filter((slug) => !TOOL_SEARCH_COPY[slug])).toEqual([])
    expect(Object.keys(TOOL_SEARCH_COPY).filter((slug) => !slugs.includes(slug))).toEqual([])
  })

  it("fits, and is different on every page", () => {
    const copy = Object.entries(TOOL_SEARCH_COPY)
    for (const [slug, { title, description }] of copy) {
      // the template adds 18 more
      expect(title.length, `${slug} title`).toBeLessThanOrEqual(45)
      expect(description.length, `${slug} description`).toBeGreaterThanOrEqual(90)
      expect(description.length, `${slug} description`).toBeLessThanOrEqual(160)
      expect(`${title} ${description}`, slug).not.toMatch(/[—–!]|--/)
    }
    expect(new Set(copy.map(([, c]) => c.title)).size).toBe(copy.length)
    expect(new Set(copy.map(([, c]) => c.description)).size).toBe(copy.length)
  })

  it("gives each tool its own image, and the build renders all of them", () => {
    const rendered = new Set(generateStaticParams().map(({ name }) => `/og/${name}`))
    for (const { slug } of tools) {
      const images = toolMetadata(slug).openGraph?.images as Array<{ url: string }>
      expect(images[0].url).toBe(`/og/${slug}.png`)
      expect(rendered.has(images[0].url), slug).toBe(true)
    }
    expect(rendered.has("/og/home.png")).toBe(true)
  })

  it("states the whole card on every page, because it replaces the layout's", () => {
    const page = pageMetadata({ title: "About", description: "What it is", path: "/about" })
    expect(page.openGraph).toMatchObject({ type: "website", siteName: "NetDash Toolkit" })
    expect(page.twitter).toMatchObject({ card: "summary_large_image", title: "About" })
    expect(page.alternates?.canonical).toBe(canonical("/about"))
  })
})

describe("structured data", () => {
  const graph = (path: string) =>
    (structuredData(path)?.["@graph"] ?? []) as Array<Record<string, unknown>>

  it("describes each tool and where it sits", () => {
    for (const { slug } of tools) {
      const [app, trail] = graph(`/tools/${slug}/`)
      expect(app["@type"]).toBe("WebApplication")
      expect(app.url).toBe(canonical(`/tools/${slug}`))
      expect(trail["@type"]).toBe("BreadcrumbList")
      expect(trail.itemListElement).toHaveLength(3)
    }
  })

  it("claims no ratings, and says nothing on other pages", () => {
    expect(JSON.stringify(graph("/"))).not.toMatch(/aggregateRating|"review/i)
    expect(structuredData("/about/")).toBeNull()
    expect(structuredData("/tools/nope/")).toBeNull()
  })
})

describe("cache rules in vercel.json", () => {
  const { headers } = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>
  }
  const cacheFor = (path: string) =>
    headers
      .filter((rule) => new RegExp(`^${rule.source}$`).test(path))
      .flatMap((rule) => rule.headers)
      .findLast((header) => header.key === "Cache-Control")?.value

  it.each([
    "/_next/static/chunks/a.js",
    "/docs/_astro/print.C9ey.css",
    "/data/oui/2026-12-24/00.txt",
  ])("keeps %s for a year, because its name changes with its content", (path) => {
    expect(cacheFor(path)).toContain("immutable")
  })

  it.each(["/", "/tools/dns-tools/", "/tools/dns-tools/index.txt", "/docs/"])(
    "never keeps %s, which names files the next deploy removes",
    (path) => {
      expect(cacheFor(path)).toBeUndefined()
    }
  )

  // the cdn's copy can be days old, and browsers take that age off a shorter life than this
  it.each(["/sw.js", "/favicon.ico", "/manifest.webmanifest"])("keeps %s for months", (path) => {
    const seconds = Number(/max-age=(\d+)/.exec(cacheFor(path) ?? "")?.[1])
    expect(seconds).toBeGreaterThanOrEqual(90 * 86_400)
  })
})
