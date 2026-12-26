import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useEffect, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { Toaster } from "sonner"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider, useProjects } from "@/contexts/project-context"
import { SaveReport } from "@/components/ui/save-report"
import { SaveToProject } from "@/components/ui/save-to-project"
import { LoadFromProject } from "@/components/ui/load-from-project"

// the item shape crosses three trust boundaries: a tool saving it, a file importing it, a tool loading it

const STORAGE_KEY = "netdash-projects"
const SUBNET_HREF = "/tools/subnet-calculator/?ip=192.0.2.0&prefix=24"

function Providers({ children, search }: { children: React.ReactNode; search?: string }) {
  return (
    <NuqsTestingAdapter searchParams={search} hasMemory>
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
  // with nothing to choose from it starts on the name of the first project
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

  it("keeps a report built on save, with the question it answered", async () => {
    // typed over since the answer came back
    window.history.replaceState(null, "", "/tools/ssl-checker/?host=typing.example&port=8443")
    const text = vi.fn(() => "Issuer: R11")
    render(
      <Providers>
        <SaveReport
          name="example.com"
          summary="Trusted for 75 more days."
          text={text}
          query={{ host: "example.com", port: "" }}
        />
      </Providers>
    )
    expect(text).not.toHaveBeenCalled()
    await saveIntoNewProject("Case 12")
    await waitFor(() => expect(stored()[0]?.items).toHaveLength(1))
    expect(stored()[0].items[0]).toMatchObject({
      type: "report",
      name: "example.com",
      href: "/tools/ssl-checker/?host=example.com",
      data: { summary: "Trusted for 75 more days.", text: "Issuer: R11" },
    })
  })

  it("links a report without its query when that holds a password", async () => {
    window.history.replaceState(
      null,
      "",
      `/tools/cidr-workbench/?a=${encodeURIComponent("ip ospf authentication-key S3cretKey99")}`
    )
    render(
      <Providers>
        <SaveReport name="Joined list" summary="1 range." />
      </Providers>
    )
    await saveIntoNewProject("Case 12")
    await waitFor(() => expect(stored()[0]?.items).toHaveLength(1))
    expect(stored()[0].items[0].href).toBe("/tools/cidr-workbench/")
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
    seedOne("subnet")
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
    await user.click(within(dialog).getByRole("button", { name: "Existing project" }))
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
    expect(within(dialog).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true)
  })

  it("offers the project used last, and saves under the name and notes typed here", async () => {
    const user = userEvent.setup()
    const blank = { description: "", tags: [], items: [], createdAt: 1 }
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([
        { ...blank, id: "p1", name: "Newest", updatedAt: 9 },
        { ...blank, id: "p2", name: "Used last", updatedAt: 1 },
      ])
    )
    localStorage.setItem("netdash-last-project", "p2")
    render(
      <Providers>
        <SaveToProject
          itemType="subnet"
          itemName="192.0.2.0/24"
          itemData={{}}
          toolSource="Subnet Calculator"
        />
      </Providers>
    )
    await user.click(screen.getByRole("button", { name: "Save to project" }))
    const dialog = await screen.findByRole("dialog")
    const name = within(dialog).getByLabelText<HTMLInputElement>("Name")
    expect(name.value).toBe("192.0.2.0/24")
    await user.clear(name)
    await user.type(name, "Office LAN")
    await user.type(within(dialog).getByLabelText("Notes (optional)"), "agreed")
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(stored().find((p) => p.name === "Used last")?.items).toMatchObject([
        { name: "Office LAN", notes: "agreed" },
      ])
    )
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

  it("loads what was saved with one press", async () => {
    const user = userEvent.setup()
    seedOne("subnet")
    const onLoad = vi.fn()
    render(
      <Providers>
        <LoadFromProject itemType="subnet" onLoad={onLoad} />
      </Providers>
    )
    await user.click(await screen.findByRole("button", { name: "Load from project" }))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: /Saved/ }))
    await waitFor(() =>
      expect(onLoad).toHaveBeenCalledWith({}, expect.objectContaining({ id: "a", name: "Saved" }))
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})

describe("a link that names a saved item", () => {
  const seedData = () =>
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
          items: [
            {
              id: "a",
              type: "vlsm",
              name: "Main plan",
              data: { v: 1 },
              notes: "agreed",
              createdAt: 1,
            },
            { id: "b", type: "acl", name: "Edge", data: {}, createdAt: 1 },
          ],
        },
      ])
    )

  it("loads that item once, with nothing pressed", async () => {
    seedData()
    const onLoad = vi.fn()
    render(
      <Providers search="?saved=p1.a">
        <LoadFromProject itemType="vlsm" onLoad={onLoad} />
      </Providers>
    )
    await waitFor(() => expect(onLoad).toHaveBeenCalledTimes(1))
    expect(onLoad).toHaveBeenCalledWith({ v: 1 }, expect.objectContaining({ name: "Main plan" }))
    // another tab changing something must not load it over later edits
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }))
    })
    expect(onLoad).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["was deleted", "?saved=p1.gone"],
    ["belongs to another tool", "?saved=p1.b"],
    ["is not a name at all", "?saved=x"],
  ])("says so when the item %s", async (_why, search) => {
    seedData()
    const onLoad = vi.fn()
    render(
      <Providers search={search}>
        <LoadFromProject itemType="vlsm" onLoad={onLoad} />
        <Toaster />
      </Providers>
    )
    expect(await screen.findByText("That saved item is not here")).toBeTruthy()
    expect(onLoad).not.toHaveBeenCalled()
  })

  it("does not claim to have loaded what the tool could not read", async () => {
    const user = userEvent.setup()
    seedData()
    render(
      <Providers>
        <LoadFromProject itemType="vlsm" onLoad={() => false} />
        <Toaster />
      </Providers>
    )
    await user.click(await screen.findByRole("button", { name: "Load from project" }))
    await user.click(await screen.findByRole("button", { name: /Main plan/ }))
    expect(await screen.findByText("Could not load this item")).toBeTruthy()
  })

  it("offers to replace the opened item, and adds a new one unless that is chosen", async () => {
    const user = userEvent.setup()
    seedData()
    window.history.replaceState(null, "", "/tools/vlsm-planner/?growth=20")
    const onLoad = vi.fn()
    render(
      <Providers search="?saved=p1.a">
        <LoadFromProject itemType="vlsm" onLoad={onLoad} />
        <SaveToProject itemType="vlsm" itemName="Plan" itemData={{ v: 2 }} toolSource="VLSM" />
      </Providers>
    )
    await waitFor(() => expect(onLoad).toHaveBeenCalled())

    await user.click(screen.getByRole("button", { name: "Save to project" }))
    await user.click(await screen.findByRole("button", { name: "Save" }))
    await waitFor(() => expect(stored()[0].items).toHaveLength(3))
    expect(stored()[0].items[0]).toMatchObject({ name: "Main plan", data: { v: 1 } })

    await user.click(screen.getByRole("button", { name: "Save to project" }))
    await user.click(await screen.findByRole("checkbox", { name: "Replace Main plan in Site A" }))
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Main plan")
    expect(screen.getByLabelText<HTMLInputElement>("Notes (optional)").value).toBe("agreed")
    await user.click(screen.getByRole("button", { name: "Replace" }))
    await waitFor(() => expect(stored()[0].items[0].data).toEqual({ v: 2 }))
    expect(stored()[0].items).toHaveLength(3)
    expect(stored()[0].items[0]).toMatchObject({
      id: "a",
      name: "Main plan",
      notes: "agreed",
      href: "/tools/vlsm-planner/?growth=20",
    })
  })

  it("gives a replaced item the new result's name when the tool had named the old one", async () => {
    const user = userEvent.setup()
    seedData()
    function Tool() {
      const [name, setName] = useState("Main plan")
      return (
        <>
          <button onClick={() => setName("Another plan")}>edit</button>
          <SaveToProject itemType="vlsm" itemName={name} itemData={{ v: 2 }} toolSource="VLSM" />
        </>
      )
    }
    const onLoad = vi.fn()
    render(
      <Providers search="?saved=p1.a">
        <LoadFromProject itemType="vlsm" onLoad={onLoad} />
        <Tool />
      </Providers>
    )
    await waitFor(() => expect(onLoad).toHaveBeenCalled())
    await user.click(screen.getByRole("button", { name: "edit" }))
    await user.click(screen.getByRole("button", { name: "Save to project" }))
    await user.click(await screen.findByRole("checkbox", { name: "Replace Main plan in Site A" }))
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Another plan")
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
      id = get().addProject({ name: "Lab", description: "", tags: [] }).id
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
