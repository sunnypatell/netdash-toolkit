import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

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
      <AuthProvider>
        <ProjectProvider>{children}</ProjectProvider>
      </AuthProvider>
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
  it("ssl-checker spends one probe per enter, and frees the form when the check lands", async () => {
    const user = userEvent.setup()
    const { SSLChecker } = await import("@/components/tools/ssl-checker")
    render(
      <Url search="?host=example.com">
        <SSLChecker />
      </Url>
    )
    const probes = () => urls().filter((url) => url === "https://api.globalping.io/v1/measurements")
    const answer = (part: string, body: unknown) =>
      pending.filter(({ url }) => url.includes(part)).forEach(({ resolve }) => resolve(json(body)))

    const field = await screen.findByLabelText("Host name")
    await user.type(field, "{Enter}")
    await waitFor(() => expect(probes()).toHaveLength(1))
    expect(urls().some((url) => url.startsWith("https://example.com"))).toBe(false)
    await user.type(field, "{Enter}")
    expect(probes(), "a second enter while checking spent another probe").toHaveLength(1)

    // a service that refuses everything still has to give the form back
    pending
      .filter(({ url }) => !url.includes("certspotter"))
      .forEach(({ resolve }) =>
        resolve({ ok: false, status: 400, headers: new Headers(), json: async () => ({}) })
      )
    answer("certspotter", [])
    await waitFor(() => expect(urls().some((url) => url.includes("networkcalc.com"))).toBe(true))
    answer("networkcalc.com", { status: "HOST_NOT_RESOLVED" })
    // asked at some point after that, so answered for as long as the page waits
    await waitFor(() => {
      answer("dns.google", { Status: 0 })
      expect(screen.getByText("The live certificate could not be checked.")).toBeTruthy()
    })
    expect(await screen.findByRole("button", { name: "Check" })).toBeTruthy()

    await user.type(field, "{Enter}")
    await waitFor(() => expect(probes()).toHaveLength(2))
  })

  it("whois-lookup sends one rdap query per enter", async () => {
    const user = userEvent.setup()
    const { WhoisLookup } = await import("@/components/tools/whois-lookup")
    render(
      <Url search="?q=example.com">
        <WhoisLookup />
      </Url>
    )

    await user.type(screen.getByLabelText(/^domain, ip/i), "{Enter}")
    await waitFor(() =>
      expect(urls()).toEqual(["https://rdap.verisign.com/com/v1/domain/example.com"])
    )
    await user.keyboard("{Enter}")
    expect(urls(), "a second enter while looking up sent a duplicate query").toHaveLength(1)

    pending[0].resolve(json({ ldhName: "example.com" }))
    expect(await screen.findByRole("heading", { name: "Registration" })).toBeTruthy()
    expect(urls()).toHaveLength(1)
  })

  it("email-diagnostics runs one set of lookups per enter", async () => {
    const user = userEvent.setup()
    const { EmailDiagnostics } = await import("@/components/tools/email-diagnostics")
    render(
      <Url>
        <EmailDiagnostics />
      </Url>
    )

    const mxQueries = () => urls().filter((url) => url.includes("type=MX"))
    await user.type(screen.getByLabelText(/^domain$/i), "example.com{Enter}")
    await waitFor(() => expect(mxQueries()).toHaveLength(1))
    await user.keyboard("{Enter}")
    expect(mxQueries(), "a second enter while analysing started a second run").toHaveLength(1)
  })

  it("port-scanner tests a port once per enter, and an older link keeps its ports", async () => {
    const user = userEvent.setup()
    const { PortScanner } = await import("@/components/tools/port-scanner")
    render(
      <Url search="?tab=custom&host=192.0.2.1&ports=443">
        <PortScanner />
      </Url>
    )
    const field = screen.getByLabelText("Host name or IP address")
    await user.clear(field)
    await user.type(field, "45.33.32.156{Enter}")
    const probes = () => urls().filter((url) => url === "https://api.globalping.io/v1/measurements")
    await waitFor(() => expect(probes()).toHaveLength(1))
    expect(urls()).toContain("https://internetdb.shodan.io/45.33.32.156")
    await user.keyboard("{Enter}")
    expect(probes(), "a second enter while testing spent another run").toHaveLength(1)

    const refuse = { ok: false, status: 400, headers: new Headers(), json: async () => ({}) }
    pending.forEach(({ resolve }) => resolve(refuse))
    expect(await screen.findByText(/could not check port 443/i)).toBeTruthy()
    expect(await screen.findByRole("button", { name: "Test" })).toBeTruthy()
  })

  it("cve-lookup asks each source once per enter and keeps only the ids", async () => {
    const user = userEvent.setup()
    const { CVELookup } = await import("@/components/tools/cve-lookup")
    render(
      <Url>
        <CVELookup />
      </Url>
    )
    const field = screen.getByLabelText(/^CVE ids/) as HTMLTextAreaElement
    await user.type(field, "patch cve-2099-10001 on db01.corp.example{Enter}")
    await waitFor(() => expect(urls()).toHaveLength(2))
    expect(urls().join(" ")).not.toContain("corp.example")
    expect(field.value).toBe("CVE-2099-10001")
    await user.type(field, "{Enter}")
    expect(urls(), "a second enter while looking up sent a duplicate query").toHaveLength(2)
  })

  it("http-headers asks one probe per enter, and none on arrival", async () => {
    const user = userEvent.setup()
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    render(
      <Url search="?tab=relay&url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Url>
    )
    const field = screen.getByLabelText("Address or raw headers")
    expect(urls()).toEqual([])

    await user.type(field, "{Enter}")
    await waitFor(() => expect(urls()).toEqual(["https://api.globalping.io/v1/measurements"]))
    await user.type(field, "{Enter}")
    expect(urls(), "a second enter while asking spent another probe").toHaveLength(1)
  })

  it("network-tester runs one check-up per enter, and none for a name it cannot test", async () => {
    const user = userEvent.setup()
    const { NetworkTester } = await import("@/components/tools/network-tester")
    render(
      <Url>
        <NetworkTester />
      </Url>
    )
    const field = screen.getByLabelText("A site that gives you trouble (optional)")
    await user.type(field, "192.168.1.1{Enter}")
    expect(await screen.findByText(/nobody outside your network can test it/)).toBeTruthy()
    expect(urls()).toEqual([])

    await user.clear(field)
    await user.keyboard("{Enter}")
    await waitFor(() => expect(urls()).toContain("https://api.ipify.org/"))
    await user.keyboard("{Enter}")
    expect(urls().filter((url) => url === "https://api.ipify.org/")).toHaveLength(1)
  })
})

describe("a reply that lands late is dropped", () => {
  it("a probe's reply does not replace headers pasted while it was on its way", async () => {
    const user = userEvent.setup()
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    render(
      <Url search="?url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Url>
    )
    const field = screen.getByLabelText("Address or raw headers")
    await user.type(field, "{Enter}")
    await waitFor(() => expect(urls()).toHaveLength(1))

    await user.click(field)
    await user.paste("HTTP/2 200\nx-pasted: yes")
    expect(await screen.findByText("x-pasted")).toBeTruthy()

    pending[0].resolve({
      ok: true,
      status: 202,
      headers: new Headers(),
      json: async () => ({ id: "late", probesCount: 1 }),
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    pending[1]?.resolve(
      json({
        id: "late",
        status: "finished",
        results: [
          {
            probe: { country: "US", state: "VA", city: "Ashburn", asn: 1, network: "Net" },
            result: {
              status: "finished",
              rawOutput: "HTTP/2.0 200",
              rawHeaders: "x-probed: yes",
              rawBody: null,
              statusCode: 200,
              statusCodeName: "",
              timings: {},
              tls: null,
            },
          },
        ],
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(screen.queryByText("x-probed"), "the stale probe reply won").toBeNull()
    expect(screen.getByText("x-pasted")).toBeTruthy()
  })
})
