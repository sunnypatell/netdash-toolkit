import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import {
  categories,
  getToolBySlug,
  isOffline,
  offlineToolCount,
  searchTools,
  getRelatedTools,
  relatedToolTable,
  RELATED_MAX,
  tools,
} from "@/lib/tool-registry"
import { toolModulePath } from "../load-tool"

// architectural rules, not behaviour: anything that can drift from the registry gets a test

const repoRoot = join(__dirname, "../..")
const toolsDir = join(repoRoot, "components/tools")
const routesDir = join(repoRoot, "app/(shell)/tools")

// shared component directories under components/tools, so they have no registry entry
const SHARED_DIRS = new Set(["shared"])

const sourceOf = (slug: string) => {
  const parts: string[] = []

  const path = join(toolsDir, `${slug}.tsx`)
  if (existsSync(path)) parts.push(readFileSync(path, "utf8"))

  // both are read, never one or the other: stopping at the shell hid all 24 panel files below
  const dir = join(toolsDir, slug)
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (f.endsWith(".tsx")) parts.push(readFileSync(join(dir, f), "utf8"))
    }
  }

  return parts.length > 0 ? parts.join("\n") : null
}

const NETWORK_CALL =
  /\bfetch\s*\(|(?:=|\?\?)\s*fetch\b|\b(?:requestRaw|getJson|getText)\s*(?:<[^>()]*>)?\(|\brequest\s*<|\belectronNetwork\.|\brunDesktop\s*(?:<[^>()]*>)?\(|new (?:WebSocket|EventSource|RTCPeerConnection|XMLHttpRequest)\b/

// where the helpers are defined, not where a tool uses them
const PLUMBING = new Set(["lib/net/request.ts", "lib/desktop.ts"])

// a tool that needs the network reaches it through modules, so the check walks its imports
const FOLLOWED = /^(?:components\/(?:tools|net)|lib)\//

function resolveModule(spec: string, from: string): string | null {
  const base = spec.startsWith("@/")
    ? join(repoRoot, spec.slice(2))
    : spec.startsWith(".")
      ? join(dirname(from), spec)
      : null
  if (!base) return null
  return (
    [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
      existsSync
    ) ?? null
  )
}

const pathOf = (file: string) => relative(repoRoot, file).replaceAll("\\", "/")

function networkCallers(entry: string): string[] {
  const seen = new Set<string>()
  const found: string[] = []
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "")
    const callsRequest = /\brequest\b[^;]*from "[^"]*\/request"/.test(src)
    if (!PLUMBING.has(pathOf(file)) && (callsRequest || NETWORK_CALL.test(src)))
      found.push(pathOf(file))
    const specs = [
      ...src.matchAll(/^(?:import|export)\s+(?!type\b)[^"]*?from\s+"([^"]+)"/gm),
      ...src.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
    ]
    for (const [, spec] of specs) {
      const next = resolveModule(spec, file)
      if (next && FOLLOWED.test(pathOf(next))) queue.push(next)
    }
  }
  return found
}

describe("tool registry", () => {
  it("has a unique slug per tool", () => {
    const slugs = tools.map((t) => t.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it("points every tool at a component file that exists", () => {
    for (const tool of tools) {
      expect(sourceOf(tool.slug), `${tool.slug} has no component file`).not.toBeNull()
    }
  })

  it("references a category that exists", () => {
    const ids = new Set(categories.map((c) => c.id))
    for (const tool of tools) {
      expect(ids.has(tool.category), `${tool.slug} -> ${tool.category}`).toBe(true)
    }
  })

  it("gives every tool searchable keywords", () => {
    for (const tool of tools) {
      expect(tool.keywords.length, `${tool.slug} has no keywords`).toBeGreaterThan(0)
    }
  })

  it("leaves no orphaned tool component outside the registry", () => {
    // network-analyzer was unreachable for months, and a panel directory can go orphaned the same way
    const registered = new Set(tools.map((t) => t.slug))
    const onDisk = readdirSync(toolsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.name.endsWith(".tsx"))
      .map((entry) => entry.name.replace(/\.tsx$/, ""))
    const orphans = onDisk.filter((name) => !registered.has(name) && !SHARED_DIRS.has(name))
    expect(orphans, `unreachable tool components: ${orphans.join(", ")}`).toEqual([])
  })

  it("gives every tool exactly one shape on disk", () => {
    // two agents once shipped both conventions, leaving six tools whose panel directory went unread
    const both = tools
      .map((t) => t.slug)
      .filter(
        (name) => existsSync(join(toolsDir, `${name}.tsx`)) && existsSync(join(toolsDir, name))
      )
    expect(both, `both a file and a directory: ${both.join(", ")}`).toEqual([])
  })

  it("only declares projectItemType when the tool actually saves to a project", () => {
    // the registry promised persistence for 12 tools that never rendered SaveToProject
    const liars = tools
      .filter((t) => t.projectItemType)
      .filter((t) => !sourceOf(t.slug)?.includes("SaveToProject"))
      .map((t) => t.slug)
    expect(liars, `declare projectItemType but never save: ${liars.join(", ")}`).toEqual([])
  })

  it("declares runtime.offline=false for exactly the tools that do network i/o", () => {
    // derived from the source: the dashboard advertised "100% offline" while 12 tools called fetch
    const mismatches: string[] = []
    for (const tool of tools) {
      const callers = networkCallers(toolModulePath(tool.slug))
      const doesIO = callers.length > 0
      const declaredOffline = tool.runtime?.offline !== false
      if (doesIO && declaredOffline) {
        mismatches.push(`${tool.slug}: declared offline but reaches ${callers[0]}`)
      }
      if (!doesIO && !declaredOffline) {
        mismatches.push(`${tool.slug}: declared non-offline but does no network i/o`)
      }
    }
    expect(mismatches, mismatches.join("; ")).toEqual([])
  })

  it("says where the data goes for every non-offline tool", () => {
    // a desktop-only local call reaches no third party, so the capability is the honest disclosure
    for (const tool of tools.filter((t) => t.runtime?.offline === false)) {
      const disclosed =
        (tool.runtime?.thirdParty?.length ?? 0) + (tool.runtime?.desktopOnly?.length ?? 0)
      expect(disclosed, `${tool.slug} does i/o but discloses no destination`).toBeGreaterThan(0)
    }
  })

  it("counts offline tools honestly", () => {
    expect(offlineToolCount()).toBe(tools.filter(isOffline).length)
    expect(offlineToolCount()).toBeLessThan(tools.length)
  })

  it("finds tools by label, description, and keyword", () => {
    expect(searchTools("subnet").some((t) => t.slug === "subnet-calculator")).toBe(true)
    expect(searchTools("jwt").some((t) => t.slug === "jwt-decoder")).toBe(true)
    expect(searchTools("")).toEqual([])
  })

  it.each([
    ["dns lookup", "dns-tools"],
    ["tls cert", "ssl-checker"],
    ["nslookup", "dns-tools"],
    ["dig", "dns-tools"],
    ["mtr", "ping-traceroute"],
    ["ipcalc", "subnet-calculator"],
    ["subent", "subnet-calculator"],
    ["travceroute", "ping-traceroute"],
    ["  Subnet   Calculator ", "subnet-calculator"],
  ])("ranks %j to %s first", (query, slug) => {
    expect(searchTools(query)[0]?.slug).toBe(slug)
  })

  it("requires every word of a multi-word query to match", () => {
    expect(searchTools("dns zzzz")).toEqual([])
  })

  it("keeps typo tolerance off short words, where one edit reaches anything", () => {
    expect(searchTools("ipz")).toEqual([])
  })

  it("curates related tools from real slugs, never the tool itself", () => {
    for (const [slug, related] of Object.entries(relatedToolTable)) {
      expect(getToolBySlug(slug), slug).toBeDefined()
      expect(related, slug).not.toContain(slug)
      expect(new Set(related).size, `${slug} lists a tool twice`).toBe(related.length)
      for (const r of related) expect(getToolBySlug(r), `${slug} -> ${r}`).toBeDefined()
    }
  })

  it("puts curated tools first and fills from the category", () => {
    const subnet = getRelatedTools(getToolBySlug("subnet-calculator")!)
    expect(subnet.map((t) => t.slug).slice(0, 2)).toEqual([
      "cidr-reference",
      "subnet-mask-converter",
    ])
    for (const tool of tools) {
      const related = getRelatedTools(tool)
      expect(related.length).toBeLessThanOrEqual(RELATED_MAX)
      expect(related.map((t) => t.slug)).not.toContain(tool.slug)
    }
  })

  it("resolves a tool by slug", () => {
    expect(getToolBySlug("subnet-calculator")?.title).toBeTruthy()
    expect(getToolBySlug("does-not-exist")).toBeUndefined()
  })
})

describe("every tool has exactly one route", () => {
  const routes = readdirSync(routesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

  it("registry and routes agree", () => {
    expect(routes.length, "no routes, so this proves nothing").toBeGreaterThan(0)
    expect(routes.sort()).toEqual(tools.map((t) => t.slug).sort())
  })

  it("each route renders its own tool under its own metadata", () => {
    for (const slug of routes) {
      const page = readFileSync(join(routesDir, slug, "page.tsx"), "utf8")
      expect(page, slug).toContain(`toolMetadata("${slug}")`)
      expect(page, slug).toContain(`<ToolShell slug="${slug}">`)
      expect(page, slug).toContain(`@/components/tools/${slug}"`)
    }
  })
})
