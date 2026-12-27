import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

// the split's two claims: a panel runs on props alone, and the shell fires nothing on arrival

function Providers({
  children,
  searchParams = "",
  onUrlUpdate,
}: {
  children: React.ReactNode
  searchParams?: string
  onUrlUpdate?: OnUrlUpdateFunction
}) {
  return (
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <AuthProvider>
        <ProjectProvider>{children}</ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

const fetchSpy = vi.fn()

beforeEach(() => {
  fetchSpy.mockReset()
  fetchSpy.mockRejectedValue(new Error("no test may reach the network"))
  vi.stubGlobal("fetch", fetchSpy)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("panels render independently of their shell", () => {
  it("http-headers reads pasted headers at once, on this device", async () => {
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    render(
      <Providers searchParams="?url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Providers>
    )
    await userEvent.click(screen.getByLabelText("Address or raw headers"))
    await userEvent.paste("HTTP/2 200\nx-frame-options: DENY\nserver: nginx")

    expect(
      await screen.findByText(
        "example.com answered 200 OK over HTTP/2: the request worked. It came through nginx."
      )
    ).toBeTruthy()
    expect(screen.getByText("No site may show this page in a frame")).toBeTruthy()
    expect(screen.getByText(/Read from the text you pasted/)).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("http-headers does not pin pasted headers on the address they replaced", async () => {
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    render(
      <Providers searchParams="?url=https%3A%2F%2Fexample.com">
        <HTTPHeaders />
      </Providers>
    )
    const field = screen.getByLabelText("Address or raw headers") as HTMLTextAreaElement
    await userEvent.click(field)
    field.setSelectionRange(0, field.value.length)
    await userEvent.paste("HTTP/2 404\nserver: nginx")

    expect(await screen.findByText(/^The server answered 404 Not Found/)).toBeTruthy()
    expect(screen.queryByText(/example\.com answered/)).toBeNull()
  })

  it("security-headers tells a header that does nothing apart from a missing one", async () => {
    const { SecurityHeaders } = await import("@/components/tools/security-headers")
    render(
      <Providers>
        <SecurityHeaders />
      </Providers>
    )
    await userEvent.click(screen.getByLabelText("Address or raw headers"))
    await userEvent.paste("HTTP/2 200\nstrict-transport-security: max-age=0")

    expect(await screen.findByText("Strict-Transport-Security does nothing")).toBeTruthy()
    expect(
      screen.getAllByText(/max-age=0 tells browsers to forget the rule/).length
    ).toBeGreaterThan(0)
    expect(screen.getByText("No Content-Security-Policy")).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("security-headers explains the grade in a short note, with no list of rare directives", async () => {
    const { SecurityHeaders } = await import("@/components/tools/security-headers")
    render(
      <Providers>
        <SecurityHeaders />
      </Providers>
    )
    await userEvent.click(screen.getByLabelText("Address or raw headers"))
    await userEvent.paste("HTTP/2 200\ncontent-security-policy: default-src 'self'")

    const note = (await screen.findByText(/^The rules follow MDN HTTP Observatory/)).textContent!
    expect(note).toContain("the grade follows the browsers")
    expect(note).not.toMatch(/script-src|sandbox|ALLOW-FROM/)
    // as long as the 4.0.0 note was
    expect(note.length).toBeLessThan(343)
  })

  it("redirect-checker reads the address inside a wrapped link without a request", async () => {
    const { RedirectChecker } = await import("@/components/tools/redirect-checker")
    const inner = encodeURIComponent("https://example.com/invoice")
    const link = `https://eur01.safelinks.protection.outlook.com/?url=${inner}&data=05`
    render(
      <Providers searchParams={`?url=${encodeURIComponent(link)}`}>
        <RedirectChecker />
      </Providers>
    )
    expect(screen.getByText("https://example.com/invoice")).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("port-scanner refuses to spend probes on a range, and says what to do instead", async () => {
    const { PortScanner } = await import("@/components/tools/port-scanner")
    render(
      <Providers searchParams="?host=example.com&ports=22,80,8000-8009">
        <PortScanner />
      </Providers>
    )
    await userEvent.click(screen.getByRole("button", { name: "Test" }))
    expect(screen.getByRole("alert").textContent).toMatch(/Name up to 5 ports; you have 12/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("whois contacts panel finds a nested entity and names redactions", async () => {
    const { Contacts } = await import("@/components/tools/whois-lookup/contacts")
    const { flattenEntities } = await import("@/lib/rdap")
    render(
      <Contacts
        contacts={flattenEntities([
          {
            roles: ["registrar"],
            vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]],
            entities: [
              {
                roles: ["abuse"],
                vcardArray: ["vcard", [["email", {}, "text", "abuse@example.com"]]],
              },
            ],
          },
        ])}
        withheld={["Registrant Name"]}
      />
    )
    expect(screen.getByText("Example Registrar")).toBeTruthy()
    expect(screen.getByRole("link", { name: "abuse@example.com" })).toBeTruthy()
    expect(screen.getByText(/Registrant Name/)).toBeTruthy()
  })

  it("ping refuses a private address before asking any probe", async () => {
    const { default: PingPanel } = await import("@/components/tools/ping-traceroute/ping")
    render(<PingPanel host="192.168.1.1" onHostChange={vi.fn()} />)
    await userEvent.click(screen.getByRole("button", { name: "Ping" }))
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /not a public address \(private\)/
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("traceroute shows the hops a probe returned, and only blames loss that lasts", async () => {
    const { default: TraceroutePanel } =
      await import("@/components/tools/ping-traceroute/traceroute")
    const stats = (avg: number, loss: number) => ({
      min: avg,
      avg,
      max: avg,
      total: 5,
      rcv: loss === 100 ? 0 : 5,
      drop: 0,
      loss,
      stDev: 0,
      jMin: 0,
      jAvg: 0,
      jMax: 0,
    })
    const hop = (ip: string | null, asn: number[], avg: number, loss: number) => ({
      asn,
      resolvedAddress: ip,
      resolvedHostname: ip,
      stats: stats(avg, loss),
      timings: [],
    })
    const reply = (status: number, body: unknown) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }))
    fetchSpy.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? reply(202, { id: "m1", probesCount: 1 })
        : reply(200, {
            id: "m1",
            type: "mtr",
            status: "finished",
            results: [
              {
                probe: { country: "US", state: "NY", city: "New York", asn: 1, network: "Net" },
                result: {
                  status: "finished",
                  rawOutput: "",
                  resolvedAddress: "9.9.9.9",
                  hops: [
                    hop("8.8.8.1", [15169], 2, 40),
                    hop(null, [], 0, 100),
                    hop("9.9.9.9", [19281], 9, 0),
                  ],
                },
              },
            ],
          })
    )
    render(
      <Providers>
        <TraceroutePanel host="9.9.9.9" onHostChange={vi.fn()} />
      </Providers>
    )
    await userEvent.click(screen.getByRole("button", { name: "Trace" }))
    expect(await screen.findByRole("heading", { name: "Reached 9.9.9.9 in 3 hops" })).toBeTruthy()
    expect(screen.getByText("No reply")).toBeTruthy()
    expect(screen.getByText("40%").className).not.toContain("destructive")
    for (const link of screen.getAllByRole("link", { name: "AS19281" })) {
      expect(link.getAttribute("href")).toContain("AS19281")
    }
  })
})

describe("shells put inputs in the url and nothing on the wire", () => {
  it("security-headers honours a shared link and does not scan on arrival", async () => {
    const { SecurityHeaders } = await import("@/components/tools/security-headers")
    render(
      <Providers searchParams="?tab=relay&url=https%3A%2F%2Fexample.com">
        <SecurityHeaders />
      </Providers>
    )
    const field = screen.getByLabelText("Address or raw headers") as HTMLTextAreaElement
    expect(field.value).toBe("https://example.com")
    expect(screen.getByRole("button", { name: "Grade" })).toBeTruthy()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("redirect-checker keeps a link that signs someone in out of the query string", async () => {
    const { RedirectChecker } = await import("@/components/tools/redirect-checker")
    const onUrlUpdate = vi.fn()
    render(
      <Providers onUrlUpdate={onUrlUpdate}>
        <RedirectChecker />
      </Providers>
    )
    const field = screen.getByLabelText("Link or raw headers") as HTMLTextAreaElement
    const link = "https://app.example.com/login?access_token=abc123"
    await userEvent.click(field)
    await userEvent.paste(link)
    await waitFor(() => expect(field.value).toBe(link))
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    for (const [{ searchParams }] of onUrlUpdate.mock.calls) {
      expect(searchParams.get("url")).toBeNull()
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("redirect-checker takes such a link back out when it arrives in the query string", async () => {
    const { RedirectChecker } = await import("@/components/tools/redirect-checker")
    const onUrlUpdate = vi.fn()
    const link = "https://app.example.com/login?access_token=abc123"
    render(
      <Providers searchParams={`?url=${encodeURIComponent(link)}`} onUrlUpdate={onUrlUpdate}>
        <RedirectChecker />
      </Providers>
    )
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.lastCall![0].searchParams.get("url")).toBeNull()
    const field = screen.getByLabelText("Link or raw headers") as HTMLTextAreaElement
    expect(field.value).toBe(link)
    expect(screen.getByText(/seems to hold a password or token/)).toBeTruthy()
  })

  it("port-scanner writes its host back to the query string", async () => {
    const { PortScanner } = await import("@/components/tools/port-scanner")
    const onUrlUpdate = vi.fn()
    render(
      <Providers searchParams="?host=example.com" onUrlUpdate={onUrlUpdate}>
        <PortScanner />
      </Providers>
    )
    await userEvent.type(screen.getByLabelText("Host name or IP address"), "x")
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("host")).toBe("example.comx")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("whois opens an older link on the lookup and waits to be asked", async () => {
    const { WhoisLookup } = await import("@/components/tools/whois-lookup")
    render(
      <Providers searchParams="?q=example.com&tab=nameservers">
        <WhoisLookup />
      </Providers>
    )
    expect((screen.getByLabelText(/^domain, ip/i) as HTMLInputElement).value).toBe("example.com")
    // a shared link must not trigger a third-party rdap request by itself
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("subdomain-finder does not read a stopped search as no names", async () => {
    const { SubdomainFinder } = await import("@/components/tools/subdomain-finder")
    fetchSpy.mockReturnValue(new Promise(() => {}))
    render(
      <Providers searchParams="?domain=example.com">
        <SubdomainFinder />
      </Providers>
    )
    await userEvent.click(screen.getByRole("button", { name: "Find" }))
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }))
    expect(screen.getAllByText(/Stopped before any source answered/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/No names on file/)).toBeNull()
    expect(screen.getByRole("button", { name: "Try again with Cert Spotter" })).toBeTruthy()
  })

  it("keeps the lazily loaded panels free of axe violations", async () => {
    const { HTTPHeaders } = await import("@/components/tools/http-headers")
    const { container } = render(
      <Providers searchParams="?tab=relay">
        <HTTPHeaders />
      </Providers>
    )
    await userEvent.click(screen.getByLabelText("Address or raw headers"))
    await userEvent.paste("HTTP/2 200\nserver: nginx\ncache-control: max-age=60\nset-cookie: a=1")
    await screen.findByRole("heading", { name: "Caching", level: 2 })
    const results = await axe.run(container, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      },
      rules: { "color-contrast": { enabled: false } },
    })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })
})
