import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, describe, expect, it } from "vitest"
import { CIDRReference } from "@/components/tools/cidr-reference"
import { CIDRWorkbench } from "@/components/tools/cidr-workbench"
import { VLSMPlanner } from "@/components/tools/vlsm-planner"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

function mount(Tool: () => React.ReactElement, params: Record<string, string> = {}) {
  return render(
    <NuqsTestingAdapter searchParams={params} hasMemory>
      <AuthProvider>
        <ProjectProvider>
          <Tool />
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

// the answer is on the page twice, once for speech, so read the first
const says = async (text: RegExp | string) =>
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0)

describe("cidr workbench", () => {
  it("merges the linked list and links each prefix to the calculator", async () => {
    mount(CIDRWorkbench, { a: "10.0.0.0/24\n10.0.1.0 255.255.255.0" })
    await says("2 entries merge into 1 prefix, 1 fewer, covering 512 addresses.")
    expect(screen.getByRole("link", { name: "10.0.0.0/23" }).getAttribute("href")).toMatch(
      /^\/tools\/subnet-calculator\/?\?q=10\.0\.0\.0%2F23$/
    )
  })

  it("lists each unusable line with its number and reason", async () => {
    mount(CIDRWorkbench, { a: "10.0.0.0/24\n10.0.0.300\ncore switch" })
    expect(await screen.findByText("2 lines not used")).toBeTruthy()
    expect(screen.getByText("Line 2")).toBeTruthy()
    expect(screen.getByText(/300 is above 255/)).toBeTruthy()
    expect(screen.getByText("Line 3")).toBeTruthy()
  })

  it("compares two lists, and asks for the second when it is missing", async () => {
    mount(CIDRWorkbench, { op: "compare", a: "10.0.0.0/24" })
    expect(await screen.findByText("Paste a second list to set against the first.")).toBeTruthy()

    fireEvent.change(screen.getByLabelText("List B"), { target: { value: "10.0.0.0/25" } })
    await says("A covers everything in B and adds 128 addresses.")
    expect(screen.getByText("Nothing is only in B.")).toBeTruthy()
    const pairs = screen.getByRole("table", { name: "Entries that match only in part" })
    expect(within(pairs).getByText("contains")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Swap A and B" }))
    await says("B covers everything in A and adds 128 addresses.")
  })

  it("writes the chosen format", async () => {
    mount(CIDRWorkbench, { a: "10.0.0.0/8", as: "acl", name: "MGMT", action: "deny" })
    const text = await screen.findByLabelText("merged list as Cisco ACL")
    expect(text.textContent).toBe(
      "ip access-list standard MGMT\n deny 10.0.0.0 0.255.255.255\n permit any"
    )
  })

  it("looks for free space in a parent it names, or one that was given", async () => {
    mount(CIDRWorkbench, { op: "free", a: "10.0.0.0/24\n10.0.3.0/24", size: "/25" })
    await says(/^10\.0\.0\.0\/22 has 512 addresses free/)
    expect(screen.getByText("The next free /25 is 10.0.1.0/25.")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Look inside"), { target: { value: "10.0.0.0/20" } })
    await says(/^10\.0\.0\.0\/20 has 3,584 addresses free/)
  })

  it("switches operation without losing the list", async () => {
    mount(CIDRWorkbench, { a: "10.0.0.0/24\n10.0.0.0/25" })
    fireEvent.click(await screen.findByRole("radio", { name: "Find overlaps" }))
    await says("1 overlap among 2 entries.")
  })
})

describe("vlsm planner", () => {
  it("offers the parent that would hold a list that does not fit", async () => {
    mount(VLSMPlanner, { q: "10.0.0.0/24", need: "A 120\nB 120\nC 120", gw: "first" })
    await says(/10\.0\.0\.0\/24 has 256: 128 addresses short\./)
    fireEvent.click(screen.getByRole("button", { name: "Plan in 10.0.0.0/23 instead" }))
    await says(/^3 subnets fit in 10\.0\.0\.0\/23/)
    expect(screen.getByRole("link", { name: "10.0.1.128/25" })).toBeTruthy()
  })

  it("plans ipv6 in /64 networks and says why", async () => {
    mount(VLSMPlanner, { q: "2001:db8::/48", need: "Office 50" })
    await says(/using 1 of 65,536 \/64 networks/)
    expect(screen.getByText(/each gets a \/64/)).toBeTruthy()
    expect(screen.getByText("2001:db8::1")).toBeTruthy()
  })

  it("opens a plan saved by an older version with the same subnets", async () => {
    const now = "2026-01-01T00:00:00.000Z"
    localStorage.setItem(
      "netdash-projects",
      JSON.stringify([
        {
          id: "p1",
          name: "Head office",
          description: "",
          tags: [],
          createdAt: now,
          updatedAt: now,
          items: [
            {
              id: "i1",
              type: "vlsm",
              name: "VLSM 172.16.0.0/24",
              toolSource: "VLSM Planner",
              createdAt: now,
              data: {
                baseNetwork: "172.16.0.0",
                basePrefix: 24,
                requirements: [
                  { id: "a", name: "Users", hostsRequired: 126, description: "all floors" },
                  { id: "b", name: "Link", hostsRequired: 2 },
                ],
              },
            },
          ],
        },
      ])
    )
    mount(VLSMPlanner)
    fireEvent.click(await screen.findByRole("button", { name: "Load from project" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("button", { name: /VLSM 172\.16\.0\.0\/24/ }))
    // no gateway was reserved then, so 126 hosts still fill a /25
    expect(await screen.findByRole("link", { name: "172.16.0.0/25" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "172.16.0.128/31" })).toBeTruthy()
    expect((screen.getByLabelText("Subnets you need") as HTMLTextAreaElement).value).toBe(
      "Users 126 # all floors\nLink 2"
    )
  })
})

describe("cidr reference", () => {
  it("narrows to the size asked for and prints exact counts", async () => {
    mount(CIDRReference, { q: "65,000 hosts" })
    expect(
      (await screen.findAllByText("The smallest subnet for 65,000 hosts is a /16.")).length
    ).toBe(1)
    const row = screen.getByRole("link", { name: /^\/16/ }).closest("tr")!
    expect(within(row).getByText("65,534")).toBeTruthy()
    // aws, then azure
    expect(within(row).getAllByText("65,531")).toHaveLength(2)
    expect(within(row).getByText("65,532")).toBeTruthy()
  })

  it("still opens from a link to one of its old tabs", async () => {
    mount(CIDRReference, { tab: "all" })
    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "IPv4 prefixes" })).getAllByRole("row")
      ).toHaveLength(34)
    )
  })
})
