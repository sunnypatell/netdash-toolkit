import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"

// enter submits a networked tool's form once, and a second enter while it is in flight sends nothing

type Pending = { url: string; resolve: (response: unknown) => void }

let pending: Pending[] = []
const fetchSpy = vi.fn(
  (input: RequestInfo | URL) =>
    new Promise((resolve) => {
      pending.push({ url: String(input), resolve })
    })
)

const urls = () => fetchSpy.mock.calls.map(([input]) => String(input))

function json(body: unknown) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
}

function Url({ children, search = "" }: { children: React.ReactNode; search?: string }) {
  return (
    <NuqsTestingAdapter searchParams={search} hasMemory>
      {children}
    </NuqsTestingAdapter>
  )
}

beforeEach(() => {
  pending = []
  fetchSpy.mockClear()
  vi.stubGlobal("fetch", fetchSpy)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("enter submits once and never while busy", () => {
  it("ssl-checker probes once per enter, and frees the form when the check lands", async () => {
    const user = userEvent.setup()
    const { SSLChecker } = await import("@/components/tools/ssl-checker")
    render(
      <Url search="?host=example.com">
        <SSLChecker />
      </Url>
    )

    await user.type(screen.getByLabelText("Hostname"), "{Enter}")
    await waitFor(() => expect(urls()).toEqual(["https://example.com/"]))
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while checking sent a duplicate probe").toEqual([
      "https://example.com/",
    ])

    pending[0].resolve(json(null))
    await waitFor(() => expect(urls()).toHaveLength(2))
    expect(urls()[1]).toMatch(
      /^https:\/\/api\.certspotter\.com\/v1\/issuances\?domain=example\.com/
    )
    pending[1].resolve(json([]))
    expect(await screen.findByText("Certificate transparency log entries")).toBeTruthy()

    await user.keyboard("{Enter}")
    await waitFor(() => expect(urls()).toHaveLength(3))
  })

  it("whois-lookup sends one rdap query per enter", async () => {
    const user = userEvent.setup()
    const { WhoisLookup } = await import("@/components/tools/whois-lookup")
    render(
      <Url search="?q=example.com">
        <WhoisLookup />
      </Url>
    )

    await user.type(screen.getByLabelText(/query/i), "{Enter}")
    await waitFor(() => expect(urls()).toEqual(["https://rdap.org/domain/example.com"]))
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while looking up sent a duplicate query").toHaveLength(1)

    pending[0].resolve(json({ ldhName: "example.com" }))
    expect(await screen.findByRole("tab", { name: "Domain Info" })).toBeTruthy()
    expect(urls()).toHaveLength(1)
  })

  it("email-diagnostics runs one set of lookups per enter", async () => {
    const user = userEvent.setup()
    const { EmailDiagnostics } = await import("@/components/tools/email-diagnostics")
    render(<EmailDiagnostics />)

    const mxQueries = () => urls().filter((url) => url.includes("type=MX"))
    await user.type(screen.getByLabelText(/^domain$/i), "example.com{Enter}")
    await waitFor(() => expect(mxQueries()).toHaveLength(1))
    await user.keyboard("{Enter}")
    expect(mxQueries(), "a second enter while analysing started a second run").toHaveLength(1)
  })

  it("port-scanner starts a scan from the host field, once", async () => {
    const user = userEvent.setup()
    const { PortScanner } = await import("@/components/tools/port-scanner")
    render(
      <Url search="?tab=custom&host=example.com&ports=443">
        <PortScanner />
      </Url>
    )
    await screen.findByRole("button", { name: /scan custom ports/i })

    await user.type(screen.getByLabelText(/target host/i), "{Enter}")
    await waitFor(() => expect(urls()).toEqual([expect.stringMatching(/:\/\/example\.com:443$/)]))
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while scanning probed again").toHaveLength(1)

    pending[0].resolve(json(null))
    // the history row repeats the count once it lands, so read the results card itself
    const results = (await screen.findByText(/scan results - example\.com/i)).closest(
      "[data-slot=card]"
    )
    expect(await within(results as HTMLElement).findByText(/1 open/i)).toBeTruthy()
    expect(urls()).toHaveLength(1)
  })

  it("http-headers relays from the url field, once", async () => {
    const user = userEvent.setup()
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    render(
      <Url search="?tab=relay&url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Url>
    )
    await screen.findByRole("button", { name: /fetch headers via relay/i })

    await user.type(screen.getByLabelText(/website url/i), "{Enter}")
    await waitFor(() =>
      expect(urls()).toEqual([
        `https://api.hackertarget.com/httpheaders/?q=${encodeURIComponent("https://example.com")}`,
      ])
    )
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while relaying sent a second request").toHaveLength(1)
  })

  it("network-tester dns queries once per enter", async () => {
    const user = userEvent.setup()
    const { DNSPanel } = await import("@/components/tools/network-tester/dns-panel")
    render(<DNSPanel />)

    await user.type(screen.getByLabelText("Domain"), "{Enter}")
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const sent = urls().length
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while querying sent a second query").toHaveLength(sent)
  })

  it("oui bulk lookup runs from the list with ctrl+enter, once", async () => {
    const user = userEvent.setup()
    const { OUILookup } = await import("@/components/tools/oui-lookup")
    render(
      <Url search="?tab=bulk">
        <OUILookup />
      </Url>
    )
    const list = await screen.findByLabelText("MAC addresses")

    // the rfc 7042 documentation range sits under an iana prefix the bundle does not carry
    await user.type(list, "00:00:5E:EF:10:00")
    await user.keyboard("{Control>}{Enter}{/Control}")
    await waitFor(() => expect(urls()).toEqual(["https://api.maclookup.app/v2/macs/00005E"]))
    await user.keyboard("{Control>}{Enter}{/Control}")
    expect(urls(), "a second ctrl+enter while looking up sent a second request").toHaveLength(1)
    expect((list as HTMLTextAreaElement).value, "ctrl+enter must not add a line").toBe(
      "00:00:5E:EF:10:00"
    )
  })
})

describe("a reply that lands late is dropped", () => {
  it("a relay reply after switching tabs does not replace the pasted analysis", async () => {
    const user = userEvent.setup()
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    const { container } = render(
      <Url search="?tab=relay&url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Url>
    )

    await user.click(await screen.findByRole("button", { name: /fetch headers via relay/i }))
    await waitFor(() => expect(urls()).toHaveLength(1))

    await user.click(screen.getByRole("tab", { name: /paste curl output/i }))
    await user.type(
      await screen.findByLabelText(/raw response headers/i),
      "HTTP/2 200{enter}x-pasted: yes"
    )
    await user.click(screen.getByRole("button", { name: /analyze pasted headers/i }))
    expect(await screen.findByText("from your own request")).toBeTruthy()

    pending[0].resolve({
      ok: true,
      status: 200,
      text: async () => "HTTP/1.1 200 OK\nx-relayed: yes\n",
    })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(screen.queryByText("unverified - via relay"), "the stale relay reply won").toBeNull()
    expect(screen.getByText("from your own request")).toBeTruthy()
    expect(container.querySelector('[aria-live="polite"]')?.getAttribute("aria-busy")).toBe("false")
  })
})
