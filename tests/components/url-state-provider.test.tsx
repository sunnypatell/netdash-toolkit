import { useInsertionEffect, type ComponentType } from "react"
import { renderToString } from "react-dom/server"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseAsString, useQueryStates } from "nuqs"
import { CVELookup } from "@/components/tools/cve-lookup"
import { DNSRecordBuilder } from "@/components/tools/dns-record-builder"
import { HTTPHeaders } from "@/components/tools/http-headers"
import { IOCExtractor } from "@/components/tools/ioc-extractor"
import { IPConverter } from "@/components/tools/ip-converter"
import { IPEnumerator } from "@/components/tools/ip-enumerator"
import { Lookup } from "@/components/tools/lookup"
import { MACFormatter } from "@/components/tools/mac-formatter"
import { OUILookup } from "@/components/tools/oui-lookup"
import { RegexTester } from "@/components/tools/regex-tester"
import { URLEncoder } from "@/components/tools/url-encoder"
import { UserAgentParser } from "@/components/tools/user-agent-parser"
import { VLANManager } from "@/components/tools/vlan-manager"
import { WhoisLookup } from "@/components/tools/whois-lookup"
import { UrlStateProvider } from "@/components/url-state-provider"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

const route = vi.hoisted(() => ({ page: "/", search: "" }))
vi.mock("next/navigation", () => ({
  usePathname: () => route.page,
  useSearchParams: () => new URLSearchParams(route.search),
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}))

const seen: string[] = []

function Tool() {
  const [{ q }, setQuery] = useQueryStates({ q: parseAsString.withDefault("") })
  seen.push(q)
  return <input value={q} onChange={(event) => void setQuery({ q: event.target.value })} />
}

const app = () => (
  <UrlStateProvider>
    <Tool key={route.page} />
  </UrlStateProvider>
)
const field = () => screen.getByRole<HTMLInputElement>("textbox")
const shown = () => field().value
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const settle = () => act(() => new Promise((done) => setTimeout(done, 120)))

// next renders the arriving page first, and only then writes the address
async function navigate(rerender: (ui: React.ReactElement) => void, href: string) {
  Object.assign(route, { page: href.split("?")[0], search: href.split("?")[1] ?? "" })
  rerender(app())
  history.pushState({}, "", href)
  await settle()
}

beforeEach(() => {
  history.replaceState({}, "", "/tools/a/?q=first")
  Object.assign(route, { page: "/tools/a/", search: "q=first" })
  seen.length = 0
})
afterEach(cleanup)

describe("the query a tool reads from the address", () => {
  it("is never the one the previous page had", async () => {
    const { rerender } = render(app())
    await settle()
    expect(shown()).toBe("first")
    seen.length = 0
    await navigate(rerender, "/tools/b/")
    expect([...new Set(seen)]).toEqual([""])
    seen.length = 0
    await navigate(rerender, "/tools/c/?q=third")
    expect([...new Set(seen)]).toEqual(["third"])
  })

  it("follows a link to the same tool, and goes where the tool writes it", async () => {
    render(app())
    await act(async () => history.pushState({}, "", "/tools/a/?q=second"))
    await settle()
    expect(shown()).toBe("second")
    type("typed")
    await settle()
    expect(shown()).toBe("typed")
    expect(location.search).toBe("?q=typed")
  })

  it("does not land on the next page when the tool was left mid-write", async () => {
    const { rerender } = render(app())
    await settle()
    // a second write inside the throttle window is still queued when the page goes
    type("one")
    type("two")
    await navigate(rerender, "/tools/b/")
    expect(location.pathname + location.search).toBe("/tools/b/")
    expect(shown()).toBe("")
  })

  it("takes an address written from an insertion effect, which is where next writes it", async () => {
    const complaint = vi.spyOn(console, "error").mockImplementation(() => {})
    function Router({ href }: { href: string }) {
      useInsertionEffect(() => history.pushState({}, "", href), [href])
      return app()
    }
    const { rerender } = render(<Router href="/tools/a/?q=first" />)
    await settle()
    rerender(<Router href="/tools/a/?q=later" />)
    await settle()
    expect(shown()).toBe("later")
    expect(complaint).not.toHaveBeenCalled()
    complaint.mockRestore()
  })
})

const mounted = (Tool: ComponentType) => (
  <UrlStateProvider>
    <AuthProvider>
      <ProjectProvider>
        <Tool />
      </ProjectProvider>
    </AuthProvider>
  </UrlStateProvider>
)
const go = async (search: string) => {
  await act(async () => history.pushState({}, "", `/tools/a/${search}`))
  await settle()
}

describe("text a tool keeps out of its address", () => {
  const many = Array.from({ length: 250 }, (_, i) => `198.51.100.${i}`).join("\n")
  const macs = "00:1b:63:84:45:e6\n00:00:5e:00:53:01"
  const vendors = "MAC addresses or a vendor name"

  it.each<[string, ComponentType, string, string, string, string]>([
    ["ip converter", IPConverter, "IP address or list", many, "?q=192.0.2.7", "192.0.2.7"],
    ["ip enumerator", IPEnumerator, "Prefix, range or wildcard", many, "?q=192.0.2.7", "192.0.2.7"],
    ["mac formatter", MACFormatter, "MAC addresses", macs, "?q=001b.6384.45e6", "001b.6384.45e6"],
    ["mac vendors", OUILookup, vendors, macs, "?q=00:1b:63", "00:1b:63"],
    ["vlan manager", VLANManager, "VLANs", "10 A # psk Zq9", "?vlans=20 B", "20 B"],
    ["url encoder", URLEncoder, "URL or text", "https://a.example/?token=Zq9", "?q=a b", "a b"],
    ["regex tester", RegexTester, "Text to search", many, "?test=short", "short"],
    [
      "user agents",
      UserAgentParser,
      "User agent, request headers or log lines",
      many,
      "?ua=x",
      "x",
    ],
    ["indicators", IOCExtractor, "Text to read", many, "?q=192.0.2.7", "192.0.2.7"],
    ["expiry check", WhoisLookup, "Domains", "a.example", "?tab=bulk&list=b.example", "b.example"],
    [
      "http headers",
      HTTPHeaders,
      "Address or raw headers",
      "HTTP/1.1 200 OK\nServer: nginx",
      "?url=b.example",
      "b.example",
    ],
  ])("%s: stays while nothing newer comes, and gives way to a link", async (...row) => {
    const [, Tool, label, long, search, text] = row
    await go(search.startsWith("?tab") ? "?tab=bulk" : "")
    render(mounted(Tool))
    await settle()
    const box = () => screen.getByLabelText<HTMLTextAreaElement>(label)
    fireEvent.change(box(), { target: { value: long } })
    await settle()
    expect(box().value).toBe(long)
    expect(location.search).not.toContain("Zq9")
    await go(search)
    expect(box().value).toBe(text)
  })

  it.each<[string, ComponentType, string, string, string]>([
    ["mac formatter", MACFormatter, "MAC addresses", macs, ""],
    ["mac vendors", OUILookup, vendors, macs, ""],
    ["lookup", Lookup, "Domain, address, prefix or AS number", "a.example", ""],
    ["cve lookup", CVELookup, "CVE ids, or a product and its version", "nginx 1.18.0", ""],
    ["expiry check", WhoisLookup, "Domains", "a.example", "?tab=bulk"],
  ])("%s: marks what Copy link would leave out", async (_, Tool, label, text, search) => {
    await go(search)
    render(mounted(Tool))
    await settle()
    const marked = () => document.querySelector("[data-not-in-link]") !== null
    expect(marked()).toBe(false)
    fireEvent.change(screen.getByLabelText(label), { target: { value: text } })
    await settle()
    expect(marked()).toBe(true)
    fireEvent.change(screen.getByLabelText(label), { target: { value: "" } })
    await settle()
    expect(marked()).toBe(false)
  })

  it("does not cost a shared spf record its senders when the page loads", async () => {
    const record = "v=spf1 mx include:_spf.example.net ip4:203.0.113.0/24 -all"
    const search = `domain=example.org&value=${encodeURIComponent(record)}`
    Object.assign(route, { search })
    history.replaceState({}, "", `/tools/a/?${search}`)
    const container = document.body.appendChild(document.createElement("div"))
    container.innerHTML = renderToString(mounted(DNSRecordBuilder))
    render(mounted(DNSRecordBuilder), { container, hydrate: true })
    await settle()
    expect(container.textContent).toContain(record)
    await go("?value=v%3Dspf1+-all")
    expect(container.textContent).not.toContain("_spf.example.net")
  })
})
