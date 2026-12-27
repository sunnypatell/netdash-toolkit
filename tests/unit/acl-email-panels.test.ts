// @vitest-environment happy-dom
import { createElement, type ReactNode } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import axe from "axe-core"
import { EmailDiagnostics } from "@/components/tools/email-diagnostics"
import EmailReportView from "@/components/tools/email-diagnostics/report"
import type { Ask } from "@/lib/email/dns"
import { diagnoseEmail } from "@/lib/email/report"

// each panel mounted alone on props: the tool level suites only ever see the default tab

// project persistence needs a provider, which the indexes own; these test the wiring around it
vi.mock("@/components/ui/save-to-project", () => ({
  SaveToProject: () => createElement("button", {}, "Save to Project"),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))
vi.mock("@/components/ui/load-from-project", () => ({
  LoadFromProject: () => createElement("button", {}, "Load from Project"),
}))
for (const name of ["ResizeObserver", "IntersectionObserver"] as const) {
  if (!(name in window)) {
    // @ts-expect-error assigning a test double onto the global
    window[name] = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn()
}

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: {
    type: "tag",
    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  },
  rules: { "color-contrast": { enabled: false } },
}

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, AXE_OPTIONS)
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.slice(0, 3).map((node) => node.html.slice(0, 160)),
  }))
}

// a zone as "TYPE name" to values; anything else exists but is empty
const askZone =
  (zone: Record<string, string[]>): Ask =>
  async (name, type) => ({
    ok: true,
    exists: true,
    values: zone[`${type} ${name}`] ?? [],
    ttl: 300,
    alias: null,
    signed: false,
  })

const MAIL_ZONE = {
  "MX example.com": ["20 alt.example.com.", "10 mail.example.com."],
  "A mail.example.com": ["192.0.2.10"],
  "A alt.example.com": ["192.0.2.11"],
  "TXT example.com": ["v=spf1 a mx include:x.example -all"],
  "TXT x.example": ["v=spf1 ip4:192.0.2.0/28 -all"],
  "A example.com": ["192.0.2.1"],
  "TXT _dmarc.example.com": ["v=DMARC1; p=reject; rua=mailto:d@example.com"],
  "TXT s1._domainkey.example.com": [`v=DKIM1; k=ed25519; t=y; p=${btoa("k".repeat(32))}`],
}

async function emailReport(zone: Record<string, string[]>, selectors: string[] = []) {
  const report = await diagnoseEmail("example.com", { selectors, ask: askZone(zone) })
  return createElement(EmailReportView, { report })
}

const panels = [
  ["email report", () => emailReport(MAIL_ZONE, ["s1"])],
  ["email report (nothing published)", () => emailReport({})],
  ["email report (no mail)", () => emailReport({ "MX example.com": ["0 ."] })],
] as const

afterEach(cleanup)

describe("panels render standalone", () => {
  it.each(panels)("%s mounts on its own with no axe violations", async (name, element) => {
    const { container } = render(await element())
    expect(container.textContent?.trim().length ?? 0, `${name} rendered nothing`).toBeGreaterThan(0)
    const violations = await violationsOf(container)
    expect(violations, `${name}:\n${JSON.stringify(violations, null, 2)}`).toEqual([])
  })
})

describe("email report states what it actually found", () => {
  it("orders mx records by preference", async () => {
    const { container } = render(await emailReport(MAIL_ZONE))
    const text = container.querySelector("#mx")?.textContent ?? ""
    expect(text).toContain("mail.example.com")
    expect(text.indexOf("mail.example.com")).toBeLessThan(text.indexOf("alt.example.com"))
  })

  it("says a null mx domain accepts no mail rather than listing a blank server", async () => {
    render(await emailReport({ "MX example.com": ["0 ."] }))
    expect(screen.getByText(/null MX says that this domain takes no mail/)).toBeTruthy()
  })

  it("shows the spf lookup budget over the whole tree", async () => {
    render(await emailReport(MAIL_ZONE))
    expect(screen.getByText("3 of 10 DNS lookups")).toBeTruthy()
  })

  it("claims no count of allowed servers when the spf record depends on the sender", async () => {
    const zone = { ...MAIL_ZONE, "TXT example.com": ["v=spf1 include:%{i}.x.example -all"] }
    const { container } = render(await emailReport(zone))
    const text = container.querySelector("#spf")?.textContent
    expect(text).toContain("At least 1 of 10 DNS lookups")
    expect(text).toContain("Which servers it allows depends on who is sending")
  })

  it("explains the end of an included record apart from the end of the main one", async () => {
    const { container } = render(await emailReport(MAIL_ZONE))
    const text = container.querySelector("#spf")?.textContent ?? ""
    expect(text.match(/Ends this list\./g)).toHaveLength(1)
    expect(text.match(/Mail from any other server fails\./g)).toHaveLength(1)
  })

  it("does not take a revoked wildcard for a domain that signs nothing when it sends mail", async () => {
    const revoked = { "TXT no-such-selector-7f3a._domainkey.example.com": ["v=DKIM1; p="] }
    const dkim = async (zone: Record<string, string[]>) => {
      const { container } = render(await emailReport({ ...zone, ...revoked }))
      return container.querySelector("#dkim")?.textContent
    }
    const { "TXT s1._domainkey.example.com": _, ...sends } = MAIL_ZONE
    expect(await dkim(sends)).toMatch(/revokes every selector that has no record of its own\.$/)
    const silent = { "MX example.com": ["0 ."], "TXT example.com": ["v=spf1 -all"] }
    expect(await dkim(silent)).toMatch(/of its own, which is how a domain says it signs no mail/)
  })

  it("marks a dkim key in testing mode", async () => {
    render(await emailReport(MAIL_ZONE, ["s1"]))
    expect(screen.getByText("testing")).toBeTruthy()
  })

  it("answers the spoofing question first and hands over a record to publish", async () => {
    const { container } = render(await emailReport({ "MX example.com": ["10 mail.example.com."] }))
    expect(container.textContent).toMatch(/^Can someone send fake mail as example\.com\?/)
    expect(screen.getByText("Yes.")).toBeTruthy()
    expect(screen.getAllByText("_dmarc.example.com").length).toBeGreaterThan(0)
    const links = screen.getAllByRole("link", { name: "Adjust it in the record builder" })
    expect(links[0].getAttribute("href")).toContain("/tools/dns-record-builder")
  })

  it("leads someone whose own mail lands in spam to the message and to the blocklists", async () => {
    const { container } = render(await emailReport(MAIL_ZONE, ["s1"]))
    const section = container.querySelector("#spam")!
    expect(section.previousElementSibling?.getAttribute("aria-label")).toBe("What to do")
    expect(section.textContent).toMatch(/probably not the reason/)
    const hrefs = [...section.querySelectorAll("a")].map((link) => link.getAttribute("href"))
    expect(hrefs[0]).toMatch(/^\/tools\/email-header-analyzer/)
    expect(hrefs[1]).toMatch(/^\/tools\/blocklist-check\/?\?q=example\.com$/)
  })
})

describe("email-diagnostics index", () => {
  const withUrl = (children: ReactNode, search = "") =>
    createElement(NuqsTestingAdapter, { searchParams: search, hasMemory: true, children })
  const check = () => fireEvent.click(screen.getByRole("button", { name: "Check" }))

  afterEach(() => vi.unstubAllGlobals())

  it("fills the domain from an older link and waits to be asked", () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal("fetch", fetchImpl)
    render(withUrl(createElement(EmailDiagnostics), "?domain=example.com"))
    expect(screen.getByLabelText("Domain")).toHaveProperty("value", "example.com")
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("refuses input that is not a domain instead of querying dns", () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal("fetch", fetchImpl)
    render(withUrl(createElement(EmailDiagnostics)))
    fireEvent.change(screen.getByLabelText("Domain"), { target: { value: "not a domain" } })
    check()
    expect(screen.getByText(/is not a valid domain/)).toBeTruthy()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("reports a failure, not a missing record, when no resolver answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("blocked")
      })
    )
    render(withUrl(createElement(EmailDiagnostics)))
    fireEvent.change(screen.getByLabelText("Domain"), { target: { value: "example.com" } })
    check()
    const alert = await screen.findByRole("alert", {}, { timeout: 8000 })
    expect(alert.textContent).toMatch(/Try again/)
    expect(screen.queryByText(/record was found/)).toBeNull()
  }, 10_000)
})
