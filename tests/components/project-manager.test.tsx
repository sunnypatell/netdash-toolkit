import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { useQueryState } from "nuqs"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { ProjectProvider } from "@/contexts/project-context"
import { ProjectManager } from "@/components/project-manager"
import { tools } from "@/lib/tool-registry"

// signed out by default; a test that needs the cloud prompt flips isConfigured
const auth = {
  user: null,
  loading: false,
  isConfigured: false,
  setSignInOpen: vi.fn(),
}

vi.mock("@/contexts/auth-context", async () => {
  const react = await import("react")
  return {
    useAuth: () => auth,
    AuthProvider: ({ children }: { children: React.ReactNode }) =>
      react.createElement(react.Fragment, null, children),
  }
})

const STORAGE_KEY = "netdash-projects"
const LOADING = tools.filter((t) => t.projectItemType && t.projectItemType !== "report")
const SUBNET_HREF = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  rules: { "color-contrast": { enabled: false } },
}

type SeedItem = { id: string; type: string; name: string } & Record<string, unknown>

function project(id: string, name: string, items: SeedItem[]) {
  return {
    id,
    name,
    description: "Lab network",
    items: items.map((i) => ({ data: {}, createdAt: 1_764_000_000_000, ...i })),
    tags: ["lab"],
    createdAt: 1_763_000_000_000,
    updatedAt: 1_764_000_000_000,
  }
}

function seed(...projects: ReturnType<typeof project>[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(projects))
}

function storedItems(projectId: string): Array<Record<string, unknown>> {
  const all = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Array<{
    id: string
    items: Array<Record<string, unknown>>
  }>
  return all.find((p) => p.id === projectId)?.items ?? []
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <NuqsTestingAdapter hasMemory>
      <ProjectProvider>{children}</ProjectProvider>
    </NuqsTestingAdapter>
  )
}

async function renderPage() {
  const view = render(
    <Providers>
      <ProjectManager />
    </Providers>
  )
  await screen.findByRole("heading", { level: 1, name: "Projects" })
  return view
}

function rowOf(itemName: string): HTMLElement {
  const row = screen.getByRole("heading", { name: itemName }).closest("li")
  expect(row, `no row for ${itemName}`).not.toBeNull()
  return row as HTMLElement
}

function setDesktop(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop && query.includes("min-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

async function violationsOf(root: HTMLElement) {
  const results = await axe.run(
    { include: [root], exclude: [["[data-radix-focus-guard]"]] } as unknown as HTMLElement,
    AXE_OPTIONS
  )
  return results.violations.map((v) => ({
    id: v.id,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)),
  }))
}

beforeEach(() => {
  // next inlines this from trailingSlash: true at build time; unset, Link strips the slash
  vi.stubEnv("__NEXT_TRAILING_SLASH", "true")
  localStorage.clear()
  auth.isConfigured = false
  setDesktop(false)
  window.history.replaceState(null, "", "/")
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("a saved item reopens the tool it came from", () => {
  it("labels and links every type a tool loads back from the registry", async () => {
    const user = userEvent.setup()
    seed(
      project(
        "p1",
        "Site A",
        LOADING.map((t, i) => ({ id: `i${i}`, type: t.projectItemType!, name: `${t.slug} result` }))
      )
    )
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))

    for (const [i, tool] of LOADING.entries()) {
      const link = within(rowOf(`${tool.slug} result`)).getByRole("link", {
        name: `Open in ${tool.label}`,
      })
      expect(link.getAttribute("href")).toBe(`/tools/${tool.slug}/?saved=p1.i${i}`)
    }
  })

  it("opens the saved href, and falls back to the tool route when the href is not safe", async () => {
    const user = userEvent.setup()
    seed(
      project("p1", "Site A", [
        { id: "a", type: "subnet", name: "Office LAN", href: SUBNET_HREF },
        { id: "b", type: "subnet", name: "Imported", href: "https://example.com/tools/x/" },
        { id: "c", type: "subnet", name: "Elsewhere", href: "/tools/dns-tools/?q=example.com" },
        { id: "d", type: "vlsm", name: "Doubled", href: "/tools/vlsm-planner//example.com" },
        { id: "e", type: "other", name: "Hand note" },
      ])
    )
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))

    const hrefOf = (name: string) => within(rowOf(name)).getByRole("link").getAttribute("href")
    // the tool loads the named item, since an address holds only part of what was saved
    expect(hrefOf("Office LAN")).toBe(`${SUBNET_HREF}&saved=p1.a`)
    expect(hrefOf("Imported")).toBe("/tools/subnet-calculator/?saved=p1.b")
    expect(hrefOf("Elsewhere")).toBe("/tools/subnet-calculator/?saved=p1.c")
    expect(hrefOf("Doubled")).toBe("/tools/vlsm-planner/?saved=p1.d")
    expect(within(rowOf("Hand note")).queryByRole("link")).toBeNull()
  })

  it("previews the saved data as fields, with the json still a copy away", async () => {
    const user = userEvent.setup()
    seed(
      project("p1", "Site A", [
        {
          id: "a",
          type: "subnet",
          name: "Office LAN",
          data: {
            version: "ipv4",
            input: { address: "192.0.2.0", prefix: 24 },
            results: { firstUsable: "192.0.2.1", hosts: ["192.0.2.1", "192.0.2.2"] },
          },
        },
      ])
    )
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))
    const row = rowOf("Office LAN")

    expect(within(row).queryByText("First usable")).toBeNull()
    const toggle = within(row).getByRole("button", { name: /show data/i })
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    await user.click(toggle)

    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "")
    expect(region, "aria-controls names nothing").not.toBeNull()
    expect(within(region!).getByText("First usable").tagName).toBe("DT")
    const value = within(region!).getByText("192.0.2.1")
    expect(value.className).toMatch(/font-mono/)
    expect(within(region!).getByText("192.0.2.1, 192.0.2.2")).toBeTruthy()
    expect(region!.textContent, "raw json is not the default view").not.toContain('"firstUsable"')

    expect(within(row).getByRole("button", { name: "Copy Office LAN as JSON" })).toBeTruthy()
    await user.click(within(row).getByRole("button", { name: /hide data/i }))
    expect(within(row).queryByText("First usable")).toBeNull()
  })

  it("shows a report as it was saved, names its tool, and opens at the one in the address", async () => {
    const user = userEvent.setup()
    vi.stubGlobal("isSecureContext", true)
    seed(
      project("p1", "Case 12", [
        {
          id: "r",
          type: "report",
          name: "example.com",
          href: "/tools/ssl-checker/?host=example.com",
          data: {
            summary: "Trusted for 75 more days.",
            text: "Issuer: R11",
            table: "Host,days_left\r\nexample.com,75\r\nexample.net,3\r\n",
            kept: "the first 2 of 9 rows",
          },
        },
        { id: "o", type: "report", name: "example.org", href: "/tools/lookup/?q=example.org" },
      ])
    )
    const { baseElement } = render(
      <NuqsTestingAdapter hasMemory searchParams="?project=p1&item=r">
        <ProjectProvider>
          <ProjectManager />
        </ProjectProvider>
      </NuqsTestingAdapter>
    )
    await screen.findByRole("region", { name: "Case 12" })
    const row = rowOf("example.com")
    expect(document.activeElement).toBe(within(row).getByRole("heading"))
    expect(row.textContent).toContain("SSL/TLS Checker, saved")
    expect(within(row).getByText("Trusted for 75 more days.")).toBeTruthy()
    expect(within(row).getByText("Issuer: R11")).toBeTruthy()
    expect(within(row).getByRole("columnheader", { name: "Days left" })).toBeTruthy()
    expect(within(row).getByText("Only the first 2 of 9 rows were kept.")).toBeTruthy()
    expect(within(row).getByRole("link").getAttribute("href")).toBe(
      "/tools/ssl-checker/?host=example.com"
    )
    // it would look the name up again on arrival, so the tool opens empty and says only that
    expect(
      within(rowOf("example.org")).getByRole("link", { name: "Open Lookup" }).getAttribute("href")
    ).toBe("/tools/lookup/")
    expect(await violationsOf(baseElement)).toEqual([])

    await user.click(within(row).getByRole("button", { name: "Copy report on example.com" }))
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toMatch(/### example\.com[^]*Issuer: R11/)
    )
  })
})

const HIDDEN = /(^|\s)hidden(\s|$)/

describe("list and detail are two views below lg", () => {
  it("swaps the list for the detail on a phone, and back", async () => {
    const user = userEvent.setup()
    seed(project("p1", "Site A", [{ id: "a", type: "subnet", name: "Office LAN" }]))
    await renderPage()

    const list = screen.getByRole("region", { name: "All projects" }).parentElement!
    expect(list.className).not.toMatch(HIDDEN)

    const option = screen.getByRole("button", { name: /Site A/ })
    await user.click(option)

    // tapping a project used to change nothing visible on a phone: the detail sat below the fold
    const detail = screen.getByRole("region", { name: "Site A" })
    expect(list.className).toMatch(HIDDEN)
    expect(list.className).toMatch(/lg:block/)
    expect(detail.className).not.toMatch(HIDDEN)
    // the tapped button is display:none now, so focus has to be put somewhere on purpose
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Site A" }))

    const back = screen.getByRole("button", { name: "Back to projects" })
    expect(back.className).toMatch(/lg:hidden/)
    await user.click(back)

    expect(list.className).not.toMatch(HIDDEN)
    expect(screen.queryByRole("region", { name: "Site A" })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Site A/ }))
  })

  it("leaves focus on the list at lg, where both views stay on screen", async () => {
    const user = userEvent.setup()
    setDesktop(true)
    seed(project("p1", "Site A", []))
    await renderPage()
    const option = screen.getByRole("button", { name: /Site A/ })
    await user.click(option)
    expect(screen.getByRole("region", { name: "Site A" })).toBeTruthy()
    expect(document.activeElement).toBe(option)
    expect(option.getAttribute("aria-current")).toBe("true")
  })
})

describe("focus survives a control that removes itself", () => {
  it("deleting an item lands on the item list heading", async () => {
    const user = userEvent.setup()
    seed(project("p1", "Site A", [{ id: "a", type: "subnet", name: "Office LAN" }]))
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))

    await user.click(within(rowOf("Office LAN")).getByRole("button", { name: "Delete Office LAN" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" })
    )

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Office LAN" })).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Saved items" }))
    )
    expect(storedItems("p1")).toEqual([])
  })

  it("deleting the project lands on the project list heading", async () => {
    const user = userEvent.setup()
    setDesktop(true)
    seed(project("p1", "Site A", []))
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))

    await user.click(screen.getByRole("button", { name: "More for this project" }))
    await user.click(await screen.findByRole("menuitem", { name: "Delete project" }))
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" })
    )

    await waitFor(() => expect(screen.queryByRole("region", { name: "Site A" })).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { level: 2, name: "All projects" })
      )
    )
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")).toEqual([])
  })

  it("creating a project opens it and puts focus on its heading", async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole("button", { name: "New project" }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Name"), "Branch office")
    await user.click(within(dialog).getByRole("button", { name: "Create project" }))

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { level: 2, name: "Branch office" })
      )
    )
  })

  it("an empty name is reported on the field instead of a toast", async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole("button", { name: "New project" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "Create project" }))
    const name = within(dialog).getByLabelText("Name")
    expect(name.getAttribute("aria-invalid")).toBe("true")
    expect(
      document.getElementById(name.getAttribute("aria-describedby") ?? "")?.textContent
    ).toMatch(/name/i)
    expect(document.activeElement).toBe(name)
  })
})

describe("the page around the projects", () => {
  it("asks to sign in once, not twice", async () => {
    auth.isConfigured = true
    await renderPage()
    expect(screen.getAllByRole("button", { name: /sign in/i })).toHaveLength(1)
    expect(screen.queryByText(/sign in with your google account/i)).toBeNull()
  })

  it("folds the project info tab into the header", async () => {
    const user = userEvent.setup()
    seed(project("p1", "Site A", [{ id: "a", type: "subnet", name: "Office LAN" }]))
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))
    const detail = screen.getByRole("region", { name: "Site A" })
    expect(within(detail).queryByRole("tab")).toBeNull()
    expect(within(detail).getByText(/1 item/)).toBeTruthy()
    expect(within(detail).getByText("lab")).toBeTruthy()
  })

  it("finds a project by what is saved in it, and shows only the items that match", async () => {
    const user = userEvent.setup()
    seed(
      project("p1", "Site A", [
        { id: "a", type: "subnet", name: "Office LAN", data: { cidr: "10.20.0.0/16" } },
        { id: "b", type: "subnet", name: "Guest LAN", data: { cidr: "10.30.0.0/16" } },
      ]),
      project("p2", "Site B", [])
    )
    await renderPage()
    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "10.20.0")
    expect(screen.queryByRole("button", { name: /Site B/ })).toBeNull()
    await user.click(screen.getByRole("button", { name: /Site A/ }))
    expect(screen.queryByRole("heading", { name: "Guest LAN" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Show all" }))
    expect(rowOf("Guest LAN")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Back to projects" }))
    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "nothing like it")
    expect(screen.getByText("Nothing saved matches nothing like it.")).toBeTruthy()
  })

  it("drops a search that would hide the item a link leads to", async () => {
    const user = userEvent.setup()
    const Elsewhere = () => {
      const [, go] = useQueryState("item")
      return <button onClick={() => void go("b")}>Guest LAN, saved in Site A</button>
    }
    seed(
      project("p1", "Site A", [
        { id: "a", type: "subnet", name: "Office LAN" },
        { id: "b", type: "subnet", name: "Guest LAN" },
      ])
    )
    render(
      <Providers>
        <ProjectManager />
        <Elsewhere />
      </Providers>
    )
    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "office")
    await user.click(screen.getByRole("button", { name: /^Site A/ }))
    expect(screen.queryByRole("heading", { name: "Guest LAN" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Guest LAN, saved in Site A" }))
    expect(document.activeElement).toBe(within(rowOf("Guest LAN")).getByRole("heading"))
  })

  it("adds a note that needs no tool, and renames a saved item", async () => {
    const user = userEvent.setup()
    seed(project("p1", "Site A", [{ id: "a", type: "subnet", name: "Office LAN" }]))
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))

    await user.click(screen.getByRole("button", { name: "Add a note" }))
    let dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("Name"), "Call the ISP")
    await user.click(within(dialog).getByRole("button", { name: "Add note" }))
    await waitFor(() => expect(rowOf("Call the ISP")).toBeTruthy())
    expect(within(rowOf("Call the ISP")).queryByRole("link")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Edit Office LAN" }))
    dialog = await screen.findByRole("dialog")
    const name = within(dialog).getByLabelText("Name")
    await user.clear(name)
    await user.type(name, "Office VLAN 20")
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(rowOf("Office VLAN 20")).toBeTruthy())
    expect(storedItems("p1").map((i) => i.name)).toEqual(["Office VLAN 20", "Call the ISP"])
  })

  it("copies the project as a report", async () => {
    const user = userEvent.setup()
    vi.stubGlobal("isSecureContext", true)
    seed(project("p1", "Site A", [{ id: "a", type: "subnet", name: "Office LAN" }]))
    await renderPage()
    await user.click(screen.getByRole("button", { name: /Site A/ }))
    await user.click(screen.getByRole("button", { name: "Copy report" }))
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toMatch(/^# Site A\n[^]*### Office LAN/)
    )
  })

  it("opens the project named in the address", async () => {
    seed(project("p1", "Site A", []), project("p2", "Site B", []))
    render(
      <NuqsTestingAdapter hasMemory searchParams="?project=p2">
        <ProjectProvider>
          <ProjectManager />
        </ProjectProvider>
      </NuqsTestingAdapter>
    )
    expect(await screen.findByRole("region", { name: "Site B" })).toBeTruthy()
  })

  it("imports a file through the import button", async () => {
    await renderPage()
    const file = new File(
      [JSON.stringify({ projects: [{ name: "From a colleague", items: [] }] })],
      "projects.json",
      { type: "application/json" }
    )
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    // the picker is opened by a real button; the input itself is out of the tab order
    expect(input!.hidden).toBe(true)
    await act(async () => {
      fireEvent.change(input!, { target: { files: [file] } })
    })
    expect(await screen.findByRole("button", { name: /From a colleague/ })).toBeTruthy()
  })

  it("has no detectable violations with a project open and an item expanded", async () => {
    const user = userEvent.setup()
    seed(
      project("p1", "Site A", [
        {
          id: "a",
          type: "subnet",
          name: "Office LAN",
          href: SUBNET_HREF,
          notes: "core",
          data: { cidr: "192.0.2.0/24", hosts: [] },
        },
        { id: "b", type: "acl", name: "Edge ACL", data: { rules: [{ action: "permit" }] } },
      ])
    )
    const { baseElement } = await renderPage()
    expect(await violationsOf(baseElement)).toEqual([])

    await user.click(screen.getByRole("button", { name: /Site A/ }))
    await user.click(within(rowOf("Office LAN")).getByRole("button", { name: /show data/i }))
    await user.click(within(rowOf("Edge ACL")).getByRole("button", { name: /show data/i }))
    expect(baseElement.querySelectorAll("*").length).toBeGreaterThan(80)
    expect(await violationsOf(baseElement)).toEqual([])
  })
})
