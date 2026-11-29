import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { DNSTools } from "@/components/tools/dns-tools"
import { dnsCache } from "@/lib/network-testing"

// the extra record types end to end: url in, the same doh host out, fields and dig text back

function mount(searchParams: string, onUrlUpdate?: OnUrlUpdateFunction) {
  return render(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <DNSTools />
    </NuqsTestingAdapter>
  )
}

const json = (answer: unknown[]) =>
  new Response(JSON.stringify({ Status: 0, AD: false, Answer: answer }), {
    status: 200,
    headers: { "Content-Type": "application/dns-json" },
  })

beforeEach(() => {
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  dnsCache.clear()
})

describe("dns tools record types", () => {
  it("queries an HTTPS record from the link and lays its parameters out as fields", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json([
        {
          name: "example.com.",
          type: 65,
          TTL: 300,
          data: "1 . alpn=h3,h2 ipv4hint=192.0.2.1 ipv6hint=2001:db8::1",
        },
      ])
    )
    mount("?name=example.com&type=HTTPS&provider=cloudflare")
    fireEvent.click(screen.getByRole("button", { name: /query dns/i }))

    expect(await screen.findByText("ALPN protocols")).toBeTruthy()
    expect(screen.getByText("h3,h2")).toBeTruthy()
    expect(screen.getByText(/ServiceMode/)).toBeTruthy()

    // the hosts contacted are the same doh endpoint as before, nothing new
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.host).toBe("cloudflare-dns.com")
    expect(url.searchParams.get("type")).toBe("HTTPS")
  })

  it("copies the whole answer as dig lines", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json([
        { name: "www.example.com.", type: 5, TTL: 60, data: "example.com." },
        { name: "example.com.", type: 257, TTL: 300, data: '0 issue "ca.example.com"' },
      ])
    )
    const writeText = vi.mocked(navigator.clipboard.writeText)
    writeText.mockClear()
    mount("?name=www.example.com&type=CAA&provider=cloudflare")
    fireEvent.click(screen.getByRole("button", { name: /query dns/i }))

    const copyAll = await screen.findByRole("button", { name: "Copy all 2 records as dig lines" })
    fireEvent.click(copyAll)
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(writeText.mock.calls.at(-1)?.[0]).toBe(
      [
        "www.example.com.\t60\tIN\tCNAME\texample.com.",
        'example.com.\t300\tIN\tCAA\t0 issue "ca.example.com"',
      ].join("\n")
    )
    // every per-record copy is named for what it copies
    expect(screen.getByRole("button", { name: "Copy CAA record data" })).toBeTruthy()
  })

  it("refuses a type the desktop resolver cannot answer and says why, before anything is sent", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
    Object.defineProperty(window, "electronAPI", { value: {}, configurable: true })
    mount("?name=example.com&type=CAA&provider=native")
    const button = (await screen.findByRole("button", { name: /query dns/i })) as HTMLButtonElement
    await waitFor(() => expect(button.disabled).toBe(true))
    const note = document.getElementById("dns-type-unsupported")
    expect(note?.textContent).toMatch(/system resolver/)
    expect(screen.getByLabelText("Record Type").getAttribute("aria-describedby")).toBe(
      "dns-type-unsupported"
    )
    fireEvent.keyDown(screen.getByLabelText("Domain Name"), { key: "Enter" })
    expect(fetchMock).not.toHaveBeenCalled()
    Reflect.deleteProperty(window, "electronAPI")
  })

  it("keeps the url to name, type and provider", async () => {
    const onUrlUpdate = vi.fn()
    mount("?name=example.com&type=A", onUrlUpdate)
    fireEvent.change(screen.getByLabelText("Domain Name"), { target: { value: "example.net" } })
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const params = onUrlUpdate.mock.calls.at(-1)?.[0].searchParams as URLSearchParams
    expect([...params.keys()].sort()).toEqual(["name", "type"])
    expect(params.get("name")).toBe("example.net")
  })

  it("falls back to A when a link names a type it does not offer", () => {
    mount("?name=example.com&type=AXFR")
    expect(screen.getByLabelText("Record Type").textContent).toMatch(/^A \(IPv4/)
  })
})
