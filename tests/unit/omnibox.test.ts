import { describe, expect, it } from "vitest"
import { searchGroups, type OmniPage } from "@/lib/omnibox"
import type { Project } from "@/lib/projects/model"
import { quickAnswer } from "@/lib/quick-answer"
import { recentInput } from "@/lib/tool-memory"
import { getToolBySlug } from "@/lib/tool-registry"

const pages: OmniPage[] = [
  { id: "page:about", label: "About and changelog", href: "/about/", words: "version" },
  { id: "theme:dark", label: "Dark theme", words: "night mode", run: () => {} },
  {
    id: "page:desktop",
    label: "Desktop app",
    href: "https://github.com/",
    words: "download install windows mac",
    means: ["desktop"],
  },
]

const project: Project = {
  id: "p1",
  name: "Branch office",
  description: "",
  tags: ["berlin"],
  createdAt: 1,
  updatedAt: 1,
  items: [
    {
      id: "i1",
      type: "subnet",
      name: "Printers 10.0.0.0/24",
      data: {},
      createdAt: 1,
      href: "/tools/subnet-calculator/?q=10.0.0.0%2F24",
    },
    {
      id: "i2",
      type: "subnet",
      name: "Printers, crafted",
      data: {},
      createdAt: 1,
      href: "//evil.example",
    },
    {
      id: "i3",
      type: "report",
      name: "printers.example",
      data: { summary: "Trusted until 1 March 2027" },
      createdAt: 1,
      href: "/tools/ssl-checker/?host=printers.example",
    },
  ],
}

const search = (text: string) =>
  searchGroups(text, { answer: quickAnswer(text), projects: [project], pages })
const ids = (text: string) => search(text).map((group) => group.id)
const items = (text: string, id: string) =>
  search(text).find((group) => group.id === id)?.items ?? []

describe("what the search box offers", () => {
  it("puts the tools that take an input before the tools named like it", () => {
    expect(ids("10.20.0.0/22")[0]).toBe("answer")
    expect(items("10.20.0.0/22", "answer")[0].href).toBe(
      "/tools/subnet-calculator/?q=10.20.0.0%2F22"
    )
    expect(ids("dns")[0]).toBe("tools")
  })

  it("carries pasted text beside the address, never in it", () => {
    const log = "Failed from 203.0.113.9\nFailed from 198.51.100.7\nend"
    const pasted = items(log, "answer").find((item) => item.paste)
    expect(pasted?.paste?.text).toBe(log)
    expect(pasted?.href).not.toContain("Failed")
  })

  it("does not search names with a whole document", () => {
    expect(ids("dns ".repeat(200))).not.toContain("tools")
  })

  it("finds a project by its name or tag and links to it", () => {
    expect(items("branch", "projects")[0].href).toBe("/projects/?project=p1")
    expect(items("berlin", "projects")).toHaveLength(1)
  })

  it("opens a saved result where it was saved, and never at a crafted address", () => {
    const hrefs = items("printers", "projects").map((item) => item.href)
    expect(hrefs).toEqual([
      "/tools/subnet-calculator/?q=10.0.0.0%2F24&saved=p1.i1",
      "/tools/subnet-calculator/?saved=p1.i2",
      "/projects/?project=p1&item=i3",
    ])
    expect(items("printers.example", "projects")[0].detail).toBe(
      "SSL/TLS Checker, saved in Branch office"
    )
  })

  it("puts a page first when its own name was typed", () => {
    expect(ids("about")[0]).toBe("pages")
    expect(items("dark mode", "pages")).toHaveLength(1)
    expect(ids("d")).not.toContain("pages")
  })

  it("puts a page before tools that only came up for a part, a typo or a shared word", () => {
    for (const text of ["download the app", "windows", "desktop", "how do i install it"])
      expect(ids(text)[0], text).toBe("pages")
  })

  it("keeps a tool that goes by the name before a page", () => {
    for (const text of ["mac", "download time", "mac address"])
      expect(ids(text)[0], text).toBe("tools")
  })

  it("gives every option its own id", () => {
    for (const text of ["10.20.0.0/22", "8.8.8.8", "example.com", "443", "dns", "printers"]) {
      const all = search(text).flatMap((group) => group.items.map((item) => item.id))
      expect(new Set(all).size, text).toBe(all.length)
    }
  })
})

describe("what a recent tool was last used on", () => {
  const recent = (slug: string, search: string) =>
    recentInput({ tool: getToolBySlug(slug)!, search })

  it("reads the main input out of the address", () => {
    expect(recent("lookup", "?q=8.8.8.8")).toBe("8.8.8.8")
    expect(recent("ping-traceroute", "?host=example.com&tab=trace")).toBe("example.com")
    expect(recent("subnet-calculator", "")).toBeNull()
  })

  it("shortens a long one", () => {
    expect(recent("lookup", `?q=${"a".repeat(200)}`)!.length).toBeLessThanOrEqual(48)
  })
})
