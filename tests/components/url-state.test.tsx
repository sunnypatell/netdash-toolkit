import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { SubnetCalculator } from "@/components/tools/subnet-calculator"

const downloads = vi.hoisted(() => [] as { content: string; filename: string }[])
vi.mock("@/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/download")>()),
  downloadTextFile: (content: string, filename: string) =>
    void downloads.push({ content, filename }),
}))

const field = () => screen.getByLabelText(/^address and prefix$/i)

// inputs live in the query string, so a link both reproduces a result and is rewritten on edit

function mount(searchParams = "", onUrlUpdate?: OnUrlUpdateFunction) {
  return render(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <AuthProvider>
        <ProjectProvider>
          <SubnetCalculator />
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

afterEach(cleanup)

describe("subnet calculator url state", () => {
  it("computes on arrival with no interaction at all", async () => {
    mount()
    // the defaults are 192.168.1.1/24, so the network and broadcast follow
    expect(await screen.findByText("192.168.1.0")).toBeTruthy()
    expect(screen.getByText("192.168.1.255")).toBeTruthy()
    expect(screen.getByText("255.255.255.0")).toBeTruthy()
  })

  it("has no Calculate button, because there is nothing for it to do", () => {
    mount()
    expect(screen.queryByRole("button", { name: /^calculate$/i })).toBeNull()
  })

  it("honours a shared link's parameters", async () => {
    mount("?ip=10.20.30.40&prefix=22")
    expect(await screen.findByText("10.20.28.0")).toBeTruthy()
    expect(screen.getByText("10.20.31.255")).toBeTruthy()
    expect(screen.getByText("255.255.252.0")).toBeTruthy()
  })

  it("still opens a link saved when ipv6 had its own tab", async () => {
    mount("?tab=ipv6&ip6=2001%3Adb8%3A%3A1&prefix6=48")
    expect(await screen.findByText("2001:db8::")).toBeTruthy()
    expect((field() as HTMLInputElement).value).toBe("2001:db8::1/48")
  })

  it("writes edits back to the query string and drops the old parameters", async () => {
    const onUrlUpdate = vi.fn()
    mount("?ip=192.168.1.1&prefix=24", onUrlUpdate)
    await userEvent.clear(field())
    await userEvent.type(field(), "10.0.0.1/30")

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const last = onUrlUpdate.mock.calls.at(-1)?.[0]
    expect(last.searchParams.get("q")).toBe("10.0.0.1/30")
    expect(last.searchParams.has("ip")).toBe(false)
  })

  it("recomputes from a bad input to a good one without a stale result", async () => {
    mount("?q=192.168.1.1/24")
    expect(await screen.findByText("192.168.1.0")).toBeTruthy()

    await userEvent.clear(field())
    await userEvent.type(field(), "not-an-ip")

    // the old answer must not linger next to invalid input
    await waitFor(() => expect(screen.queryByText("192.168.1.0")).toBeNull())
    expect(screen.getByText(/invalid ipv4 address/i)).toBeTruthy()
  })

  it("resizes the network from the buttons", async () => {
    mount("?q=10.0.0.0/24")
    await userEvent.click(screen.getByRole("button", { name: "Smaller network" }))
    await waitFor(() => expect(screen.getByText("255.255.255.128")).toBeTruthy())
  })
})

// the value printed beside a ResultCard label
function resultValue(card: string, label: string): string | null | undefined {
  const region = screen.getByRole("region", { name: card })
  const value = within(region).getByText(label).nextElementSibling
  if (!value) return value
  // the copy button sits inside the dd, so its label is not part of the value
  const copy = value.cloneNode(true) as Element
  copy.querySelectorAll("button").forEach((b) => b.remove())
  return copy.textContent
}

describe("subnet calculator prefix parsing", () => {
  it.each([
    ["?q=192.168.1.1/24abc", "192.168.1.0"],
    ["?q=192.168.1.1/2e1", "192.0.0.0"],
    ["?q=2001%3Adb8%3A%3A1/48abc", "2001:db8::"],
  ])("rejects %s instead of reading its leading digits", async (search, staleNetwork) => {
    const { container } = mount(search)
    expect(await screen.findByText(/prefix length must be/i)).toBeTruthy()
    expect(screen.queryByText(staleNetwork)).toBeNull()
    expect(field().getAttribute("aria-invalid")).toBe("true")
    const describedBy = field().getAttribute("aria-describedby") ?? ""
    expect(container.querySelector(`#${CSS.escape(describedBy)}`)?.textContent).toMatch(
      /prefix length must be/i
    )
  })

  it("accepts a dotted mask", async () => {
    mount("?q=10.1.1.7%20255.255.255.192")
    expect(await screen.findByText("10.1.1.0/26")).toBeTruthy()
    expect(screen.getByText("10.1.1.63")).toBeTruthy()
  })

  it("names a non-contiguous mask instead of guessing", async () => {
    mount("?ip=10.1.1.7&prefix=255.0.255.0")
    expect(await screen.findByText(/contiguous/i)).toBeTruthy()
    expect(screen.queryByText("10.1.1.0")).toBeNull()
  })
})

describe("subnet calculator host counts", () => {
  it.each([
    ["24", "256", "254"],
    // rfc 3021: both addresses of a /31 are usable, and a /32 is one host
    ["31", "2", "2"],
    ["32", "1", "1"],
    ["0", "4,294,967,296", "4,294,967,294"],
  ])("a /%s has %s addresses and %s usable hosts", async (prefix, total, usable) => {
    mount(`?ip=192.0.2.10&prefix=${prefix}`)
    await screen.findByRole("region", { name: "Hosts" })
    expect(resultValue("Hosts", "Total addresses")).toBe(total)
    expect(resultValue("Hosts", "Usable hosts")).toBe(usable)
  })

  it("badges the iana special-purpose blocks the classifier now knows", async () => {
    mount("?ip=100.64.10.1&prefix=10")
    const tags = await screen.findByRole("group", { name: "Result tags" })
    expect(tags.textContent).toMatch(/shared \(cgnat\)/i)
    cleanup()
    mount("?ip=192.0.2.10&prefix=24")
    expect((await screen.findByRole("group", { name: "Result tags" })).textContent).toMatch(
      /documentation/i
    )
  })
})

describe("subnet calculator csv export", () => {
  it("writes rfc 4180 csv through the shared writer", async () => {
    downloads.length = 0
    mount("?ip=192.0.2.10&prefix=31")
    await screen.findByRole("region", { name: "Hosts" })
    await userEvent.click(screen.getByRole("button", { name: "Export" }))
    await userEvent.click(await screen.findByRole("menuitem", { name: "CSV" }))

    expect(downloads).toHaveLength(1)
    const lines = downloads[0].content.split("\r\n")
    expect(lines[0]).toBe("Property,Value")
    expect(lines).toContain("network,192.0.2.10")
    expect(lines).toContain("cidr,192.0.2.10/31")
    // toCsv terminates every record, the last one included
    expect(downloads[0].content.endsWith("\r\n")).toBe(true)
  })
})
