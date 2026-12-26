import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { getToolBySlug, tools } from "@/lib/tool-registry"
import { LEGACY_TYPE_TOOLS, SAVED_ITEM_TYPES, itemKind } from "@/lib/projects/item-kind"
import {
  hrefForSave,
  itemLink,
  openLink,
  readSavedRef,
  reportHref,
  safeItemHref,
  savedSearch,
} from "@/lib/projects/item-link"

const saving = tools.filter((t) => t.projectItemType)
const loading = saving.filter((t) => t.projectItemType !== "report")
const reporting = saving.filter((t) => t.projectItemType === "report")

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
    const loadable = SAVED_ITEM_TYPES.filter((type) => type !== "report")
    expect([...inSource].sort()).toEqual(loadable.sort())
  })

  it.each(loading.map((t) => [t.projectItemType!, t] as const))(
    "%s is labelled and linked by its tool",
    (type, tool) => {
      const kind = itemKind({ type })
      expect(kind.label).toBe(tool.label)
      expect(kind.tool?.slug).toBe(tool.slug)
      expect(itemLink({ type })).toEqual({ href: `/tools/${tool.slug}/`, tool })
    }
  )

  it("keeps the types only the old form offered pointed at tools that still exist", () => {
    for (const [type, slug] of Object.entries(LEGACY_TYPE_TOOLS)) {
      expect(getToolBySlug(slug!), `${type} -> ${slug}`).toBeDefined()
      // a type a tool saves must come from the registry, not from this frozen map
      expect(SAVED_ITEM_TYPES, `${type} is saved by a tool now`).not.toContain(type)
      expect(itemKind({ type }).label).toBe(getToolBySlug(slug!)!.label)
    }
  })

  it("falls back to a plain label for the catch-all and for an unknown type", () => {
    expect(itemKind({ type: "other" }).label).toBe("Other")
    expect(itemKind({ type: "other" }).tool).toBeUndefined()
    expect(itemKind({ type: "" }).label).toBe("Other")
    expect(itemKind({ type: "from-a-newer-build" }).label).toBe("from-a-newer-build")
    expect(itemLink({ type: "other" })).toBeNull()
  })
})

describe("a report comes from many tools", () => {
  it.each(reporting.map((tool) => [tool.slug, tool] as const))("%s names itself", (slug, tool) => {
    const item = { type: "report", href: `/tools/${slug}/?q=example.com` }
    expect(itemKind(item)).toEqual({ type: "report", label: tool.label, tool })
  })

  it("does not take the name of a tool that saves something else, or none", () => {
    for (const href of [undefined, 7, "/tools/subnet-calculator/", "/tools/nope/", "//lookup/"]) {
      expect(itemKind({ type: "report", href })).toEqual({ type: "report", label: "Report" })
      expect(itemLink({ type: "report", href })).toBeNull()
    }
  })

  it("links to its question only when the tool waits for a press", () => {
    const link = (slug: string) =>
      itemLink({ type: "report", href: `/tools/${slug}/?q=example.com` })?.href
    for (const { slug, runtime } of reporting) {
      const expected = { open: undefined, link: `/tools/${slug}/` }
      expect(link(slug), slug).toBe(
        runtime?.starts ? expected[runtime.starts] : `/tools/${slug}/?q=example.com`
      )
    }
    expect(link("lookup")).toBe("/tools/lookup/")
    expect(link("my-connection")).toBeUndefined()
  })
})

describe("a saved item's href is untrusted", () => {
  const valid = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

  it("keeps a tool route with its query, for every tool that loads its items", () => {
    expect(safeItemHref(valid, "subnet")).toBe(valid)
    for (const tool of loading) {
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

  it("keeps the route but not a query too long to store", () => {
    expect(hrefForSave("/tools/subnet-calculator/", `?q=${"a".repeat(2100)}`, "subnet")).toBe(
      "/tools/subnet-calculator/"
    )
  })

  it("escapes slashes someone typed, which would otherwise cost the whole query", () => {
    const search = "?need=HQ+//+main+200&q=10.0.0.0/20"
    const href = hrefForSave("/tools/vlsm-planner/", search, "vlsm")
    expect(href).toBe("/tools/vlsm-planner/?need=HQ+%2F%2F+main+200&q=10.0.0.0/20")
    const back = new URL(href!, "https://example.com").searchParams
    expect([...back]).toEqual([...new URLSearchParams(search)])
    expect(hrefForSave("/tools/wifi-qr/", "?ssid=a\\b", "wifi-qr")).toBe(
      "/tools/wifi-qr/?ssid=a%5Cb"
    )
  })

  it("leaves out the item the tool was opened with", () => {
    expect(hrefForSave("/tools/vlsm-planner/", "?saved=p1.a&growth=20", "vlsm")).toBe(
      "/tools/vlsm-planner/?growth=20"
    )
    expect(hrefForSave("/tools/vlsm-planner/", "?saved=p1.a", "vlsm")).toBe("/tools/vlsm-planner/")
  })

  it("records nothing off a tool route, or on a tool that does not save this type", () => {
    expect(hrefForSave("/projects/", "?a=1", "subnet")).toBeUndefined()
    expect(hrefForSave("/", "", "subnet")).toBeUndefined()
    expect(hrefForSave("/tools/dns-tools/", "?q=example.com", "subnet")).toBeUndefined()
  })
})

describe("opening an item from a project", () => {
  const href = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

  it("names the item beside the query it was saved with, or alone without one", () => {
    expect(openLink("p1", { id: "a", type: "subnet", href })?.href).toBe(`${href}&saved=p1.a`)
    // v3 lists were never in the address, so a bare link opened an empty tool
    expect(openLink("p1", { id: "a", type: "routing" })?.href).toBe(
      "/tools/routing-tools/?saved=p1.a"
    )
  })

  it("does not name an item no tool can load", () => {
    expect(openLink("p1", { id: "a", type: "mtu" })?.href).toBe("/tools/mtu-calculator/")
    expect(openLink("p1", { id: "a", type: "other" })).toBeNull()
    const report = { id: "a", type: "report", href: "/tools/ssl-checker/?host=example.com" }
    expect(openLink("p1", report)?.href).toBe(report.href)
    expect(reportHref("p1", "a")).toBe("/projects/?project=p1&item=a")
  })

  it("reads its own links back and refuses anything else", () => {
    const query = new URL(openLink("p-1", { id: "a_2", type: "vlsm" })!.href, "https://example.com")
    expect(readSavedRef(query.searchParams.get("saved"))).toEqual({
      projectId: "p-1",
      itemId: "a_2",
    })
    for (const text of [null, "", "p1", "p1.", ".a", "p1.a.b", "p1/a", "p1.a b"]) {
      expect(readSavedRef(text), String(text)).toBeNull()
    }
  })

  it("gives back only a query it would render", () => {
    expect(savedSearch({ type: "subnet", href })).toBe("?ip=192.0.2.0&prefix=24")
    expect(savedSearch({ type: "subnet", href: "/tools/vlsm-planner/?q=1" })).toBe("")
    expect(savedSearch({ type: "subnet" })).toBe("")
  })
})
