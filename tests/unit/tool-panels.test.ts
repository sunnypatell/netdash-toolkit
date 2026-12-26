// @vitest-environment happy-dom
import { createElement } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { EntryTable } from "@/components/tools/shared/entry-table"
import { ReferenceTable } from "@/components/tools/shared/reference-table"
import { Results } from "@/components/tools/reference-hub/results"
import { ENTRIES } from "@/lib/reference/all"
import { TABLE_IDS, tableInfo, type TableId } from "@/lib/reference/entry"

// links prefetch through the router, which only exists inside next
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// each panel mounted alone, no parent and no provider; the tool level suites see only tab one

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
const rowsOf = (table: TableId) => ENTRIES.filter((entry) => entry.table === table)
const results = (q: string, table: TableId | null = null) =>
  createElement(Results, { q, table, onTable: noop, onBrowse: noop, onShown: noop })

afterEach(cleanup)

describe("every bundled table renders standalone", () => {
  it.each(TABLE_IDS)("%s mounts on its own with no axe violations", async (table) => {
    const { container } = render(
      createElement(EntryTable, { table, entries: rowsOf(table).slice(0, 40), term: "" })
    )
    expect(screen.getByRole("table", { name: tableInfo(table).label })).toBeTruthy()
    const violations = await violationsOf(container)
    expect(violations, `${table}:\n${JSON.stringify(violations, null, 2)}`).toEqual([])
  })
})

describe("reference table", () => {
  const rows = [
    { port: "22", name: "SSH" },
    { port: "3389", name: "RDP" },
  ]
  const table = (props: { term?: string; keywords?: (row: { name: string }) => string }) =>
    createElement(ReferenceTable<(typeof rows)[number]>, {
      title: "Ports",
      rows,
      rowKey: (row) => row.port,
      columns: [
        {
          key: "port",
          header: "Port",
          text: (row) => row.port,
          copyLabel: (row) => `port ${row.port}`,
        },
        { key: "name", header: "Service", text: (row) => row.name },
      ],
      ...props,
    })

  it("filters rows on what they show and on their keywords", () => {
    const { rerender } = render(table({ term: "3389" }))
    expect(screen.getByText("RDP")).toBeTruthy()
    expect(screen.queryByText("SSH")).toBeNull()
    expect(screen.getByText("1 of 2")).toBeTruthy()
    rerender(
      table({
        term: "remote desktop",
        keywords: ({ name }) => (name === "RDP" ? "remote desktop" : ""),
      })
    )
    expect(screen.getByText("RDP")).toBeTruthy()
  })

  it("says so instead of showing an empty table when nothing matches", () => {
    render(table({ term: "zzzz" }))
    expect(screen.getByText(/No rows match your search/)).toBeTruthy()
  })

  it("keeps a per-row accessible name on every icon-only copy button", () => {
    render(table({}))
    expect(screen.getByRole("button", { name: "Copy port 22" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Copy port 3389" })).toBeTruthy()
  })
})

describe("reference hub results", () => {
  it("answers with the thing itself and names what else it could be", async () => {
    const { container } = render(results("53"))
    expect(screen.getByText("Port 53: DNS")).toBeTruthy()
    expect(screen.getByRole("region", { name: "Other meanings of 53" })).toBeTruthy()
    const violations = await violationsOf(container)
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([])
  })

  it("puts an address in the range that holds it", () => {
    render(results("169.254.10.4"))
    expect(screen.getByText(/^169\.254\.10\.4 is in 169\.254\.0\.0\/16/)).toBeTruthy()
  })

  it("does not call an ordinary public address reserved", () => {
    render(results("8.8.8.8"))
    expect(screen.getAllByText(/ordinary public address/).length).toBeGreaterThan(0)
    expect(screen.getByRole("link", { name: "See who runs it" }).getAttribute("href")).toMatch(
      /^\/tools\/whois-lookup\/?\?q=8\.8\.8\.8$/
    )
  })

  it("falls back to the full iana list for a port no short table has", async () => {
    render(results("1352"))
    expect(await screen.findByText(/lotusnote/i)).toBeTruthy()
  })

  it("points at the other tables when the chosen one has no match", () => {
    render(results("nxdomain", "ports"))
    expect(screen.getByRole("button", { name: "Search all tables" })).toBeTruthy()
  })
})
