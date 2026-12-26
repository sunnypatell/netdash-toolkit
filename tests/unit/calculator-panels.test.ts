// @vitest-environment happy-dom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { CodesPanel } from "@/components/tools/protocol-reference/codes"
import { HeadersPanel } from "@/components/tools/protocol-reference/headers"

// links prefetch through the router, which only exists inside next
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// each panel mounted alone: no parent, no Tabs root, no nuqs adapter, so a state leak fails here

// happy-dom lacks the browser apis radix touches on mount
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
  // the same wcag 2.2 aa tag set the tool level gate runs
  runOnly: {
    type: "tag",
    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  },
  // no layout engine here, so contrast is asserted from tokens elsewhere
  rules: { "color-contrast": { enabled: false } },
}

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, AXE_OPTIONS)
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.slice(0, 3).map((node) => node.html.slice(0, 160)),
  }))
}

const noop = () => {}

const panels = [
  ["protocols", () => createElement(CodesPanel, { table: "protocols", term: "" })],
  ["icmp", () => createElement(CodesPanel, { table: "icmp", term: "" })],
  ["dns codes", () => createElement(CodesPanel, { table: "dns-codes", term: "" })],
  [
    "headers",
    () =>
      createElement(HeadersPanel, { header: "tcp", field: "syn", onHeader: noop, onField: noop }),
  ],
] as const

afterEach(cleanup)

describe("panels render standalone", () => {
  it.each(panels)("%s mounts on its own with no axe violations", async (name, element) => {
    const { container } = render(element())
    expect(container.textContent?.trim().length ?? 0, `${name} rendered nothing`).toBeGreaterThan(0)
    const violations = await violationsOf(container)
    expect(violations, `${name}:\n${JSON.stringify(violations, null, 2)}`).toEqual([])
  })
})

describe("panels compute from props alone", () => {
  it("filters reference rows from the term prop alone", () => {
    render(createElement(CodesPanel, { table: "protocols", term: "EIGRP" }))
    expect(screen.getByText("EIGRP")).toBeTruthy()
    expect(screen.queryByText("OSPFIGP")).toBeNull()
  })

  it("offers the full search instead of an empty table when nothing matches", () => {
    render(createElement(CodesPanel, { table: "icmp", term: "zzzz" }))
    expect(screen.getByText(/Nothing in this table matches zzzz/)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Search every table" }).getAttribute("href")).toMatch(
      /^\/tools\/reference-hub\/?\?q=zzzz$/
    )
  })

  it("reports a pressed header field upward and marks the current one", () => {
    const onField = vi.fn()
    render(createElement(HeadersPanel, { header: "udp", field: null, onHeader: noop, onField }))
    fireEvent.click(screen.getAllByRole("button", { name: "Checksum 2 bytes" })[0])
    expect(onField).toHaveBeenCalledWith("checksum")
    const first = screen.getAllByRole("button", { name: "Source port 2 bytes" })[0]
    expect(first.getAttribute("aria-pressed")).toBe("true")
  })
})
