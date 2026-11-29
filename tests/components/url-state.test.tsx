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

  it("opens on the ipv6 tab and computes it when the link says so", async () => {
    mount("?tab=ipv6&ip6=2001%3Adb8%3A%3A1&prefix6=48")
    // rfc 5952 compressed form of the /48 network
    expect(await screen.findByText("2001:db8::")).toBeTruthy()
  })

  it("writes edits back to the query string", async () => {
    const onUrlUpdate = vi.fn()
    mount("?ip=192.168.1.1&prefix=24", onUrlUpdate)

    const prefix = screen.getByLabelText(/prefix length/i)
    await userEvent.clear(prefix)
    await userEvent.type(prefix, "30")

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const last = onUrlUpdate.mock.calls.at(-1)?.[0]
    expect(last.searchParams.get("prefix")).toBe("30")
  })

  it("recomputes from a bad input to a good one without a stale result", async () => {
    mount("?ip=192.168.1.1&prefix=24")
    expect(await screen.findByText("192.168.1.0")).toBeTruthy()

    const address = screen.getByLabelText(/^ip address$/i)
    await userEvent.clear(address)
    await userEvent.type(address, "not-an-ip")

    // the old answer must not linger next to invalid input
    await waitFor(() => expect(screen.queryByText("192.168.1.0")).toBeNull())
    expect(screen.getByText(/invalid ipv4 address/i)).toBeTruthy()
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
    ["?ip=192.168.1.1&prefix=24abc", "192.168.1.0"],
    ["?ip=192.168.1.1&prefix=2e1", "192.0.0.0"],
    ["?tab=ipv6&ip6=2001%3Adb8%3A%3A1&prefix6=48abc", "2001:db8::"],
  ])("rejects %s instead of reading its leading digits", async (search, staleNetwork) => {
    // parseInt read 24abc as 24 and 2e1 as 2, so a mistyped prefix silently computed a network
    const { container } = mount(search)
    expect(await screen.findByText(/prefix length must be/i)).toBeTruthy()
    expect(screen.queryByText(staleNetwork)).toBeNull()
    const prefix = screen.getByLabelText(/prefix length/i)
    expect(prefix.getAttribute("aria-invalid")).toBe("true")
    const describedBy = prefix.getAttribute("aria-describedby") ?? ""
    expect(container.querySelector(`#${describedBy.split(" ")[0]}`)?.textContent).toMatch(
      /prefix length must be/i
    )
  })

  it("accepts a dotted mask in the ipv4 prefix field", async () => {
    mount("?ip=10.1.1.7&prefix=255.255.255.192")
    expect(await screen.findByText("10.1.1.0/26")).toBeTruthy()
    expect(screen.getByText("10.1.1.63")).toBeTruthy()
  })

  it("names a non-contiguous mask instead of guessing", async () => {
    mount("?ip=10.1.1.7&prefix=255.0.255.0")
    expect(await screen.findByText(/contiguous/i)).toBeTruthy()
    expect(screen.queryByText("10.1.1.0")).toBeNull()
  })

  it("splits a pasted address/prefix into both fields", async () => {
    const onUrlUpdate = vi.fn()
    mount("?ip=192.168.1.1&prefix=24", onUrlUpdate)
    const address = screen.getByLabelText(/^ip address$/i) as HTMLInputElement
    await userEvent.clear(address)
    await userEvent.click(address)
    await userEvent.paste("10.1.1.7/26")

    await waitFor(() => expect(screen.getByText("10.1.1.0/26")).toBeTruthy())
    expect(address.value).toBe("10.1.1.7")
    expect((screen.getByLabelText(/prefix length/i) as HTMLInputElement).value).toBe("26")
    expect(screen.getByText("10.1.1.63")).toBeTruthy()
  })

  it("splits a pasted ipv6 address/prefix too", async () => {
    mount("?tab=ipv6&ip6=2001%3Adb8%3A%3A1&prefix6=64")
    const address = screen.getByLabelText(/^ipv6 address$/i) as HTMLInputElement
    await userEvent.clear(address)
    await userEvent.click(address)
    await userEvent.paste("2001:db8:abcd::1/48")

    await waitFor(() => expect(screen.getByText("/48")).toBeTruthy())
    expect(address.value).toBe("2001:db8:abcd::1")
  })

  it("leaves a typed slash where it is, so the prefix never jumps fields mid-keystroke", async () => {
    mount("?ip=192.168.1.1&prefix=24")
    const address = screen.getByLabelText(/^ip address$/i) as HTMLInputElement
    await userEvent.clear(address)
    await userEvent.type(address, "10.1.1.7/26")
    expect(address.value).toBe("10.1.1.7/26")
    expect((screen.getByLabelText(/prefix length/i) as HTMLInputElement).value).toBe("24")
  })
})

describe("subnet calculator host counts", () => {
  it.each([
    ["24", "256", "254"],
    // rfc 3021: both addresses of a /31 are usable, and a /32 is one host
    ["31", "2", "2"],
    ["32", "1", "1"],
    ["0", "4294967296", "4294967294"],
  ])("a /%s has %s addresses and %s usable hosts", async (prefix, total, usable) => {
    mount(`?ip=192.0.2.10&prefix=${prefix}`)
    await screen.findByRole("region", { name: "Host Information" })
    expect(resultValue("Host Information", "Total Addresses")).toBe(total)
    expect(resultValue("Host Information", "Usable Hosts")).toBe(usable)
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
    await screen.findByText("192.0.2.10/31")
    await userEvent.click(screen.getByRole("button", { name: /export csv/i }))

    expect(downloads).toHaveLength(1)
    const lines = downloads[0].content.split("\r\n")
    expect(lines[0]).toBe("Property,Value")
    expect(lines).toContain("network,192.0.2.10")
    expect(lines).toContain("cidr,192.0.2.10/31")
    // toCsv terminates every record, the last one included
    expect(downloads[0].content.endsWith("\r\n")).toBe(true)
  })
})
