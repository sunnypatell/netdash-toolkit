// @vitest-environment happy-dom
import { createElement, type ReactElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { DataUnitConverter } from "@/components/tools/data-unit-converter"
import { UptimeCalculator } from "@/components/tools/uptime-calculator"
import { CronParser } from "@/components/tools/cron-parser"
import { TimestampConverter } from "@/components/tools/timestamp-converter"
import { LoremGenerator } from "@/components/tools/lorem-generator"
import { PasswordGenerator } from "@/components/tools/password-generator"
import { WifiQRGenerator } from "@/components/tools/wifi-qr"
import { RandomGenerator } from "@/components/tools/random-generator"
import { OUILookup } from "@/components/tools/oui-lookup"

// links prefetch through the router, which only exists inside next
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// inputs live in the url, but a generated secret never may; each panel is also mounted alone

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
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn()
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}
Object.defineProperty(navigator, "clipboard", {
  value: { writeText: vi.fn().mockResolvedValue(undefined) },
  configurable: true,
})

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: {
    type: "tag",
    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  },
  // no layout engine here, so contrast is asserted from tokens elsewhere
  rules: { "color-contrast": { enabled: false } },
}

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, AXE_OPTIONS)
  return results.violations.map((v) => ({
    id: v.id,
    nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)),
  }))
}

function mount(
  Tool: () => ReactElement | null,
  searchParams = "",
  onUrlUpdate?: OnUrlUpdateFunction
) {
  // children go in the props object: createElement's variadic form does not satisfy the props type
  return render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      children: createElement(AuthProvider, {
        children: createElement(ProjectProvider, { children: createElement(Tool) }),
      }),
    })
  )
}

/** every value any url update carried, so a secret leak cannot hide in one call */
function allUrlValues(onUrlUpdate: ReturnType<typeof vi.fn>): string[] {
  return onUrlUpdate.mock.calls.flatMap((call) => [...call[0].searchParams.values()] as string[])
}

afterEach(cleanup)

describe("results arrive from the link, with no Convert button", () => {
  it("data unit converter computes 1 GB on arrival", () => {
    mount(DataUnitConverter, "?value=1&unit=GB")
    // 1 GB = 1000 MB decimal, 953.674316 MiB binary: distinct figures
    expect(screen.getByText("1,000")).toBeTruthy()
    expect(screen.getByText("953.674316")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^convert$/i })).toBeNull()
  })

  it("uptime calculator computes four nines per year on arrival", () => {
    mount(UptimeCalculator, "?uptime=99.99&period=year")
    expect(screen.getByText("52m 34s", { selector: "strong" })).toBeTruthy()
    expect(screen.getByText("Four nines, yours")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^calculate$/i })).toBeNull()
  })

  it("cron parser describes and projects from the link", async () => {
    mount(CronParser, "?cron=0+0+1+*+*&tz=UTC")
    expect(screen.getByText(/day 1 of the month/i)).toBeTruthy()
    await waitFor(() => expect(screen.getAllByText(/^\w+ 1 \w+ \d{4}, 00:00:00$/)).toHaveLength(10))
    expect(screen.queryByRole("button", { name: /^parse$/i })).toBeNull()
  })

  it("timestamp converter resolves the unix epoch from the link", () => {
    mount(TimestampConverter, "?ts=0&tz=UTC")
    expect(screen.getByText("1970-01-01T00:00:00.000Z")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^convert$/i })).toBeNull()
  })

  it("oui lookup answers an address in an old link from this site's own files", async () => {
    const fetchSpy = vi.fn(
      async (_path: RequestInfo | URL) => new Response("VMware, Inc.\tUS\t0029\n")
    )
    vi.stubGlobal("fetch", fetchSpy)
    try {
      mount(OUILookup, "?mac=00%3A0C%3A29%3A11%3A22%3A33&tab=single&offline=true")
      expect(await screen.findByText("Registered to")).toBeTruthy()
      expect(screen.getByText("VMware, Inc.")).toBeTruthy()
      const paths = fetchSpy.mock.calls.map(([path]) => String(path))
      expect(paths).toHaveLength(1)
      expect(paths[0]).toMatch(/^\/data\/oui\/[\d-]+\/0c\.txt$/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("writes an edit back to the query string", async () => {
    const onUrlUpdate = vi.fn()
    mount(DataUnitConverter, "?value=1&unit=GB", onUrlUpdate)
    fireEvent.change(screen.getByLabelText("Size or speed"), { target: { value: "2 GB" } })
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const params = onUrlUpdate.mock.calls.at(-1)?.[0].searchParams
    expect(params.get("q")).toBe("2 GB")
    expect(params.has("value")).toBe(false)
  })

  it("does not leave a stale figure next to invalid input", () => {
    mount(DataUnitConverter, "?value=-5&unit=GB")
    expect(screen.queryByText("1,000")).toBeNull()
    expect(screen.getByText(/Enter a value of zero or more/)).toBeTruthy()
  })
})

describe("the active tab is in the url", () => {
  it("opens random generator on the MAC tab in the linked notation", async () => {
    mount(RandomGenerator, "?tab=mac&macFormat=dot&count=3")
    const values = await screen.findByRole("region", { name: "Generated values" })
    const lines = (values.textContent ?? "").trim().split("\n")
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i)
  })

  it("opens lorem generator on words and honours the count", () => {
    mount(LoremGenerator, "?mode=words&count=5")
    expect(screen.getByText("5 words")).toBeTruthy()
    expect(screen.getByRole("region", { name: "Generated words" }).textContent).toBe(
      "lorem ipsum dolor sit amet"
    )
  })
})

describe("a pasted device list stays in the page", () => {
  it("keeps a table out of every url update, and links one address", async () => {
    vi.stubGlobal("fetch", async () => new Response(""))
    try {
      const onUrlUpdate = vi.fn()
      mount(OUILookup, "", onUrlUpdate)
      const field = screen.getByLabelText("MAC addresses or a vendor name")
      const table = "10.0.0.1 00:0c:29:11:22:33\n10.0.0.2 00:0c:29:11:22:34"
      fireEvent.change(field, { target: { value: table } })
      expect(await screen.findByText("10.0.0.2")).toBeTruthy()
      for (const value of allUrlValues(onUrlUpdate)) expect(value).not.toContain("00:0c")

      fireEvent.change(field, { target: { value: "00:0c:29:11:22:33" } })
      await waitFor(() => expect(allUrlValues(onUrlUpdate)).toContain("00:0c:29:11:22:33"))
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("generated values never reach the url", () => {
  it("keeps a generated password out of every url update", async () => {
    const onUrlUpdate = vi.fn()
    mount(PasswordGenerator, "?length=24", onUrlUpdate)

    const field = screen.getByLabelText("Generated password") as HTMLTextAreaElement
    await waitFor(() => expect(field.value.length).toBe(24))
    const first = field.value
    fireEvent.click(screen.getByRole("button", { name: /new password/i }))
    await waitFor(() => expect(field.value).not.toBe(first))
    const password = field.value

    // the options are shareable, the secret is not
    for (const value of allUrlValues(onUrlUpdate)) expect(value).not.toContain(password)
    expect(window.location.search).not.toContain(password)
  })

  it("draws a fresh password from the options in the link", async () => {
    const drawn: string[] = []
    for (let visit = 0; visit < 2; visit++) {
      const view = mount(PasswordGenerator, "?length=32&symbols=false")
      const field = screen.getByLabelText("Generated password") as HTMLTextAreaElement
      await waitFor(() => expect(field.value).toMatch(/^[A-Za-z0-9]{32}$/))
      expect(screen.getByText(/32 characters drawn from 62/)).toBeTruthy()
      drawn.push(field.value)
      view.unmount()
    }
    // the same link never makes the same secret twice
    expect(drawn[0]).not.toBe(drawn[1])
  })

  it("keeps a wifi passphrase out of every url update", async () => {
    const onUrlUpdate = vi.fn()
    mount(WifiQRGenerator, "?ssid=Lab-Net", onUrlUpdate)

    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "not-a-real-passphrase" },
    })
    fireEvent.change(screen.getByLabelText("Network name (SSID)"), { target: { value: "Lab-2" } })

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const values = allUrlValues(onUrlUpdate)
    expect(values.some((v) => v.includes("Lab-2"))).toBe(true)
    for (const value of values) expect(value).not.toContain("not-a-real-passphrase")
  })

  it("keeps generated lorem text out of the url and honours the exact count", async () => {
    const onUrlUpdate = vi.fn()
    mount(LoremGenerator, "?mode=words&count=7&classic=true", onUrlUpdate)

    fireEvent.click(screen.getByRole("button", { name: "Generate again" }))
    const words = screen.getByRole("region", { name: "Generated words" })
    await waitFor(() => expect(allUrlValues(onUrlUpdate).length).toBeGreaterThan(0))
    expect(words.textContent?.split(/\s+/)).toHaveLength(7)
    for (const value of allUrlValues(onUrlUpdate)) expect(value.split(/\s+/).length).toBeLessThan(7)
  })

  it("keeps generated addresses out of the url", async () => {
    const onUrlUpdate = vi.fn()
    mount(RandomGenerator, "?tab=ipv4&ip4=private-c&count=5", onUrlUpdate)

    fireEvent.click(await screen.findByRole("button", { name: "Generate again" }))
    const values = await screen.findByRole("region", { name: "Generated values" })
    const addresses = (values.textContent ?? "").trim().split("\n")
    expect(addresses.length).toBe(5)
    for (const address of addresses) expect(address).toMatch(/^192\.168\.\d+\.\d+$/)
    for (const value of allUrlValues(onUrlUpdate)) {
      for (const address of addresses) expect(value).not.toContain(address)
    }
  })
})

describe("the random generator on every tab", () => {
  it.each(["address", "mac", "ula", "port", "uuid"])(
    "%s draws values on arrival with no axe violations",
    async (tab) => {
      const { container } = mount(RandomGenerator, `?tab=${tab}&count=4`)
      const values = await screen.findByRole("region", { name: "Generated values" })
      expect((values.textContent ?? "").trim().split("\n")).toHaveLength(4)
      const violations = await violationsOf(container)
      expect(violations, `${tab}:\n${JSON.stringify(violations, null, 2)}`).toEqual([])
    }
  )
})
