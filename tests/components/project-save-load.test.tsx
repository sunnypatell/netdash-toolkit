import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useEffect } from "react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider, useProjects } from "@/contexts/project-context"
import { SaveToProject } from "@/components/ui/save-to-project"
import { LoadFromProject } from "@/components/ui/load-from-project"

// the item shape crosses three trust boundaries: a tool saving it, a file importing it, a tool loading it

const STORAGE_KEY = "netdash-projects"
const SUBNET_HREF = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <NuqsTestingAdapter>
      <AuthProvider>
        <ProjectProvider>{children}</ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

function stored(): Array<{ name: string; items: Array<Record<string, unknown>> }> {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]")
}

function seedOne(type: string) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([
      {
        id: "p1",
        name: "Site A",
        description: "",
        tags: [],
        createdAt: 1,
        updatedAt: 1,
        items: [{ id: "a", type, name: "Saved", data: {}, createdAt: 1 }],
      },
    ])
  )
}

async function saveIntoNewProject(name: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole("button", { name: "Save to project" }))
  const dialog = await screen.findByRole("dialog")
  await user.click(within(dialog).getByRole("button", { name: "New project" }))
  await user.type(within(dialog).getByLabelText("New project name"), name)
  await user.click(within(dialog).getByRole("button", { name: "Save" }))
  return dialog
}

function Probe({ onApi }: { onApi: (api: ReturnType<typeof useProjects>) => void }) {
  const api = useProjects()
  useEffect(() => {
    onApi(api)
  })
  return null
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("saving from a tool", () => {
  it("records the tool route and the query the result was saved from", async () => {
    window.history.replaceState(null, "", SUBNET_HREF)
    render(
      <Providers>
        <SaveToProject
          itemType="subnet"
          itemName="192.0.2.0/24"
          itemData={{ cidr: "192.0.2.0/24" }}
          toolSource="Subnet Calculator"
        />
      </Providers>
    )
    await saveIntoNewProject("Lab")
    await waitFor(() => expect(stored()[0]?.items?.[0]?.href).toBe(SUBNET_HREF))
  })

  it("records no href off a tool route", async () => {
    window.history.replaceState(null, "", "/projects/?a=1")
    render(
      <Providers>
        <SaveToProject
          itemType="subnet"
          itemName="x"
          itemData={{}}
          toolSource="Subnet Calculator"
        />
      </Providers>
    )
    await saveIntoNewProject("Lab")
    await waitFor(() => expect(stored()[0]?.items).toHaveLength(1))
    expect(stored()[0].items[0]).not.toHaveProperty("href")
  })

  it("moves focus into the field that replaces the toggle, both ways", async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <SaveToProject
          itemType="subnet"
          itemName="x"
          itemData={{}}
          toolSource="Subnet Calculator"
        />
      </Providers>
    )
    await user.click(screen.getByRole("button", { name: "Save to project" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "New project" }))
    expect(document.activeElement).toBe(within(dialog).getByLabelText("New project name"))
    // was "Cancel - Select Existing"
    await user.click(within(dialog).getByRole("button", { name: "Choose an existing project" }))
    expect(document.activeElement).toBe(within(dialog).getByRole("combobox", { name: "Project" }))
  })

  it("does not offer save on a new project with no name yet", async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <SaveToProject
          itemType="subnet"
          itemName="x"
          itemData={{}}
          toolSource="Subnet Calculator"
        />
      </Providers>
    )
    await user.click(screen.getByRole("button", { name: "Save to project" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "New project" }))
    expect(within(dialog).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true)
  })
})

describe("loading into a tool", () => {
  it("stays hidden until something compatible is saved", async () => {
    seedOne("vlsm")
    const view = render(
      <Providers>
        <LoadFromProject itemType="subnet" onLoad={() => {}} />
      </Providers>
    )
    await act(async () => {})
    // a disabled "Load from Project" sat in every tool header with nothing to load
    expect(screen.queryByRole("button", { name: /load from project/i })).toBeNull()
    view.unmount()

    seedOne("subnet")
    render(
      <Providers>
        <LoadFromProject itemType="subnet" onLoad={() => {}} />
      </Providers>
    )
    const button = await screen.findByRole("button", { name: "Load from project" })
    expect(button.hasAttribute("disabled")).toBe(false)
  })
})

describe("importing a file", () => {
  async function mountContext() {
    let api: ReturnType<typeof useProjects> | null = null
    render(
      <Providers>
        <Probe
          onApi={(value) => {
            api = value
          }}
        />
      </Providers>
    )
    await waitFor(() => expect(api?.loading).toBe(false))
    return () => api!
  }

  it("keeps a safe href and drops one it would refuse to render", async () => {
    const get = await mountContext()
    await act(async () => {
      await get().importProjects(
        JSON.stringify({
          projects: [
            {
              name: "From a colleague",
              items: [
                { type: "subnet", name: "Kept", href: SUBNET_HREF, data: {} },
                { type: "subnet", name: "Absolute", href: "https://example.com/", data: {} },
                { type: "subnet", name: "Doubled", href: "//example.com/", data: {} },
                { type: "subnet", name: "Other tool", href: "/tools/dns-tools/", data: {} },
                { type: "subnet", name: "Not text", href: { to: "example.com" }, data: {} },
                { name: "No type", href: SUBNET_HREF, data: {} },
              ],
            },
          ],
        })
      )
    })

    const items = stored()[0].items
    const byName = (name: string) => items.find((i) => i.name === name)
    expect(byName("Kept")?.href).toBe(SUBNET_HREF)
    // before this the importer copied every field verbatim, href included
    for (const name of ["Absolute", "Doubled", "Other tool", "Not text", "No type"]) {
      expect(byName(name), name).toBeDefined()
      expect(byName(name), name).not.toHaveProperty("href")
    }
  })

  it("drops an unsafe href handed straight to addItemToProject", async () => {
    const get = await mountContext()
    let id = ""
    await act(async () => {
      id = (await get().addProject({ name: "Lab", description: "", items: [], tags: [] })).id
    })
    await act(async () => {
      await get().addItemToProject(id, {
        type: "subnet",
        name: "Crafted",
        data: {},
        href: "/tools/subnet-calculator/#x",
      })
    })
    expect(stored()[0].items[0]).not.toHaveProperty("href")
  })
})
