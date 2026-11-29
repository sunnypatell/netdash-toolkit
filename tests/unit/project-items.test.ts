import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { getToolBySlug, tools } from "@/lib/tool-registry"
import {
  ITEM_KINDS,
  LEGACY_TYPE_TOOLS,
  SAVED_ITEM_TYPES,
  itemBreakdown,
  itemKind,
} from "@/components/projects/item-kind"
import { hrefForSave, itemLink, safeItemHref } from "@/components/projects/item-link"

const saving = tools.filter((t) => t.projectItemType)

// what the tool components actually pass to SaveToProject, read from the source rather than trusted
function savedTypesInSource(): Set<string> {
  const root = join("components", "tools")
  const found = new Set<string>()
  for (const rel of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!rel.endsWith(".tsx")) continue
    const source = readFileSync(join(root, rel), "utf8")
    for (const m of source.matchAll(/<SaveToProject\s[^>]*?itemType="([^"]+)"/g)) found.add(m[1])
  }
  return found
}

describe("project item kinds come from the tool registry", () => {
  it("covers every type a tool saves, as read from the tool source", () => {
    const inSource = savedTypesInSource()
    // the hand-kept breakdown listed 13 types and missed 7 of these 11
    expect(inSource.size, "the source scan found nothing to check").toBeGreaterThanOrEqual(11)
    expect([...inSource].sort()).toEqual([...SAVED_ITEM_TYPES].sort())
  })

  it.each(saving.map((t) => [t.projectItemType!, t] as const))(
    "%s is labelled, drawn and linked by its tool",
    (type, tool) => {
      const kind = itemKind(type)
      expect(kind.label).toBe(tool.label)
      expect(kind.icon).toBe(tool.icon)
      expect(kind.tool?.slug).toBe(tool.slug)
      expect(itemLink({ type })).toEqual({ href: `/tools/${tool.slug}/`, tool })
    }
  )

  it("the hand-entry form offers every saved type and the catch-all, once each", () => {
    const offered = ITEM_KINDS.map((k) => k.type)
    expect(offered).toEqual([...SAVED_ITEM_TYPES, "other"])
    expect(new Set(offered).size).toBe(offered.length)
  })

  it("keeps the types only the old form offered pointed at tools that still exist", () => {
    for (const [type, slug] of Object.entries(LEGACY_TYPE_TOOLS)) {
      expect(getToolBySlug(slug!), `${type} -> ${slug}`).toBeDefined()
      // a type a tool saves must come from the registry, not from this frozen map
      expect(SAVED_ITEM_TYPES, `${type} is saved by a tool now`).not.toContain(type)
      expect(itemKind(type).label).toBe(getToolBySlug(slug!)!.label)
    }
  })

  it("falls back to a plain label for the catch-all and for an unknown type", () => {
    expect(itemKind("other").label).toBe("Other")
    expect(itemKind("other").tool).toBeUndefined()
    expect(itemKind("").label).toBe("Other")
    expect(itemKind("from-a-newer-build")).toMatchObject({ label: "from-a-newer-build" })
    expect(itemLink({ type: "other" })).toBeNull()
  })

  it("breaks a project down by kind, biggest first", () => {
    const rows = itemBreakdown([
      { type: "bandwidth" },
      { type: "subnet" },
      { type: "bandwidth" },
      { type: "other" },
    ])
    expect(rows.map((r) => [r.label, r.count])).toEqual([
      ["Bandwidth Calculator", 2],
      ["Other", 1],
      ["Subnet Calculator", 1],
    ])
  })
})

describe("a saved item's href is untrusted", () => {
  const valid = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

  it("keeps a tool route with its query, for every saving tool", () => {
    expect(safeItemHref(valid, "subnet")).toBe(valid)
    for (const tool of saving) {
      expect(safeItemHref(`/tools/${tool.slug}/`, tool.projectItemType)).toBe(
        `/tools/${tool.slug}/`
      )
      expect(safeItemHref(`/tools/${tool.slug}/?a=1&b=x%20y`, tool.projectItemType)).toBe(
        `/tools/${tool.slug}/?a=1&b=x%20y`
      )
    }
    // ipv6 addresses carry colons, which must not read as a scheme inside the query
    expect(safeItemHref("/tools/subnet-calculator/?ip=2001:db8::&prefix=48", "subnet")).toBe(
      "/tools/subnet-calculator/?ip=2001:db8::&prefix=48"
    )
  })

  it.each([
    ["an absolute url", "https://example.com/tools/subnet-calculator/"],
    ["a plain http url", "http://example.com/"],
    ["a scheme-relative url", "//example.com/tools/subnet-calculator/"],
    ["a doubled slash after the tool", "/tools/subnet-calculator//example.com"],
    ["a url inside the query", "/tools/subnet-calculator/?next=https://example.com"],
    ["a fragment", "/tools/subnet-calculator/?ip=192.0.2.0#top"],
    ["a bare fragment", "/tools/subnet-calculator/#top"],
    ["a backslash", "/tools/subnet-calculator/\\example.com"],
    ["a leading backslash", "/\\example.com/"],
    ["a backslash in the query", "/tools/subnet-calculator/?a=\\example.com"],
    ["a slug the registry does not have", "/tools/not-a-tool/"],
    ["a path that climbs out", "/tools/../projects/"],
    ["a path below the tool", "/tools/subnet-calculator/extra/"],
    ["no trailing slash", "/tools/subnet-calculator"],
    ["a relative path", "tools/subnet-calculator/"],
    ["a bare host", "example.com/tools/subnet-calculator/"],
    ["another route", "/projects/"],
    ["whitespace", "/tools/subnet-calculator/?ip=192.0.2.0 &prefix=24"],
    ["a newline", "/tools/subnet-calculator/?ip=192.0.2.0\n"],
    ["a control character", "/tools/subnet-calculator/?ip=\u0000"],
    ["an uppercase slug", "/tools/Subnet-Calculator/"],
    ["an oversized query", `/tools/subnet-calculator/?q=${"a".repeat(2100)}`],
  ])("drops %s", (_name, href) => {
    expect(safeItemHref(href, "subnet")).toBeUndefined()
    expect(itemLink({ type: "subnet", href })?.href).toBe("/tools/subnet-calculator/")
  })

  it.each([
    ["a number", 42],
    ["an object", { href: valid }],
    ["an array", [valid]],
    ["null", null],
    ["nothing", undefined],
  ])("drops a non-string href: %s", (_name, href) => {
    expect(safeItemHref(href, "subnet")).toBeUndefined()
  })

  it("only keeps a route of a tool that saves the item's own type", () => {
    // a real tool, but not one that saves subnets, and one that sends requests
    expect(safeItemHref("/tools/dns-tools/?q=example.com", "subnet")).toBeUndefined()
    expect(safeItemHref("/tools/vlsm-planner/", "subnet")).toBeUndefined()
    expect(safeItemHref(valid, "other")).toBeUndefined()
    expect(safeItemHref(valid, 7)).toBeUndefined()
    expect(itemLink({ type: "subnet", href: "/tools/vlsm-planner/" })?.href).toBe(
      "/tools/subnet-calculator/"
    )
    // no tool saves a legacy type, so none of its hrefs survive and it opens the bare tool
    expect(safeItemHref("/tools/ipv6-tools/?ip=2001:db8::1", "ipv6")).toBeUndefined()
    expect(itemLink({ type: "ipv6", href: "/tools/ipv6-tools/?ip=2001:db8::1" })?.href).toBe(
      "/tools/ipv6-tools/"
    )
  })

  it("names the tool from the href it opens", () => {
    expect(itemLink({ type: "subnet", href: valid })).toEqual({
      href: valid,
      tool: getToolBySlug("subnet-calculator"),
    })
  })
})

describe("the href recorded at save time", () => {
  it("is the tool route plus the current query", () => {
    expect(hrefForSave("/tools/subnet-calculator/", "?ip=192.0.2.0&prefix=24", "subnet")).toBe(
      "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"
    )
    // next dev serves the route without the trailing slash before redirecting
    expect(hrefForSave("/tools/subnet-calculator", "", "subnet")).toBe("/tools/subnet-calculator/")
  })

  it("keeps the route but not a query it would refuse to render", () => {
    expect(hrefForSave("/tools/subnet-calculator/", "?next=https://example.com", "subnet")).toBe(
      "/tools/subnet-calculator/"
    )
  })

  it("records nothing off a tool route, or on a tool that does not save this type", () => {
    expect(hrefForSave("/projects/", "?a=1", "subnet")).toBeUndefined()
    expect(hrefForSave("/", "", "subnet")).toBeUndefined()
    expect(hrefForSave("/tools/dns-tools/", "?q=example.com", "subnet")).toBeUndefined()
  })
})
