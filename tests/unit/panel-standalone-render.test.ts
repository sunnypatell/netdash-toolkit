// @vitest-environment happy-dom
import { createElement, type ReactElement } from "react"
import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

import FiberPanel from "@/components/tools/cable-calculator/fiber"
import CopperPanel from "@/components/tools/cable-calculator/copper"
import { IPv6Reference } from "@/components/tools/ipv6-reference"
import { IPv6Tools } from "@/components/tools/ipv6-tools"
import { IPConverter } from "@/components/tools/ip-converter"
import { IPEnumerator } from "@/components/tools/ip-enumerator"

// links prefetch through the router, which only exists inside next
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// every panel mounted alone with no shell handing it state, since the tool suites see only tab one

vi.mock("@/lib/firebase", () => ({
  isFirebaseConfigured: () => false,
  auth: null,
  db: null,
  googleProvider: null,
  ensureAuth: async () => null,
  ensureFirestore: async () => null,
  hasStoredSession: async () => false,
  writeSessionHint: () => {},
}))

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

function mount(element: ReactElement, searchParams = "", onUrlUpdate?: OnUrlUpdateFunction) {
  return render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      children: createElement(AuthProvider, {
        children: createElement(ProjectProvider, { children: element }),
      }),
    })
  )
}

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, AXE_OPTIONS)
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.slice(0, 3).map((node) => node.html.slice(0, 160)),
  }))
}

const panels = [
  ["fiber", () => createElement(FiberPanel)],
  ["copper", () => createElement(CopperPanel)],
  ["ipv6 reference", () => createElement(IPv6Reference)],
  ["ipv6 tools", () => createElement(IPv6Tools)],
  ["ip converter", () => createElement(IPConverter)],
  ["ip enumerator", () => createElement(IPEnumerator)],
] as const

afterEach(cleanup)

describe("panels render standalone", () => {
  it.each(panels)("%s mounts on its own with no axe violations", async (name, element) => {
    const { container } = mount(element())
    expect(container.textContent?.trim().length ?? 0, `${name} rendered nothing`).toBeGreaterThan(0)
    const violations = await violationsOf(container)
    expect(violations, `${name}:\n${JSON.stringify(violations, null, 2)}`).toEqual([])
  })

  it.each(panels)("%s renders its own heading, so it works at its own url", (_name, element) => {
    mount(element())
    expect(screen.getAllByRole("heading").length).toBeGreaterThan(0)
  })
})

describe("no panel keeps a calculate button, because nothing needs a trigger", () => {
  it.each(panels)("%s", (_name, element) => {
    mount(element())
    expect(screen.queryByRole("button", { name: /^calculate/i })).toBeNull()
  })
})

describe("results arrive from the query string", () => {
  it("fiber loss follows the link", () => {
    // a link from before ports were known, so the typed 10 dB budget still applies
    mount(createElement(FiberPanel), "?budget=10")
    // os2 at 1310 nm is 0.4 dB/km, so 500 m is 0.2 dB plus 2 x 0.75 dB connectors
    expect(screen.getByText("1.7 dB")).toBeTruthy()
    expect(screen.getByText("8.3 dB")).toBeTruthy()
    cleanup()

    mount(createElement(FiberPanel), "?grade=om3&wavelength=850&length=350&lengthUnit=m")
    expect(screen.getByText(/10GBASE-SR is specified only to 300 m/)).toBeTruthy()
  })

  it("copper limits follow the category", () => {
    mount(createElement(CopperPanel), "?category=cat5e&permanentLink=90&patchCord=10")
    // 2.5GBASE-T reaches 100 m on cat5e per ieee 802.3 clause 126
    expect(screen.getByText("2.5GBASE-T")).toBeTruthy()
    expect(screen.getByText(/does not support 10GBASE-T at any length/)).toBeTruthy()
    cleanup()

    mount(createElement(CopperPanel), "?category=cat6&permanentLink=90&patchCord=10")
    expect(screen.getByText(/10GBASE-T is specified only to 55 m/)).toBeTruthy()
  })

  it("ipv6 derivations follow the address", () => {
    mount(
      createElement(IPv6Tools),
      "?ip6=2001%3Adb8%3A%3A1&prefix=64&mac=00%3A11%3A22%3A33%3A44%3A55"
    )
    expect(screen.getAllByText("2001:0db8:0000:0000:0000:0000:0000:0001").length).toBeGreaterThan(0)
    // rfc 5952 4.1: no leading zeros, so not ff02::1:ff00:0001
    expect(screen.getByText("ff02::1:ff00:1")).toBeTruthy()
    expect(screen.queryByText("ff02::1:ff00:0001")).toBeNull()
    expect(screen.getByText("2001:db8::211:22ff:fe33:4455")).toBeTruthy()
    expect(screen.getByText("fe80::211:22ff:fe33:4455")).toBeTruthy()
    cleanup()

    mount(createElement(IPv6Tools), "?ip6=fe80%3A%3A1")
    expect(screen.getAllByText(/link-local/i).length).toBeGreaterThan(0)
  })

  it("clears the ipv6 result when the address stops being valid", async () => {
    mount(createElement(IPv6Tools), "?q=2001%3Adb8%3A%3A1%2F64")
    expect(screen.getByText("ff02::1:ff00:1")).toBeTruthy()

    const address = screen.getByLabelText("IPv6 address, prefix or MAC")
    await userEvent.clear(address)
    await userEvent.type(address, "not-an-address")

    await waitFor(() => expect(screen.queryByText("ff02::1:ff00:1")).toBeNull())
    expect(address.getAttribute("aria-invalid")).toBe("true")
  })

  it.each(["64abc", "2e1", "6 4"])(
    "rejects an ipv6 prefix of %j instead of reading its leading digits",
    (prefix) => {
      // parseInt read 64abc as /64 and 2e1 as /2, so a typo still produced a network prefix
      mount(createElement(IPv6Tools), `?ip6=2001%3Adb8%3A%3A1&prefix=${encodeURIComponent(prefix)}`)
      const field = screen.getByLabelText("IPv6 address, prefix or MAC")
      expect(field.getAttribute("aria-invalid")).toBe("true")
      expect(screen.queryByText("2001:db8::/64")).toBeNull()
      expect(screen.queryByText("::/2")).toBeNull()
    }
  )

  it("the ip converter round-trips a high address from a link", () => {
    // 3232235777 is above the signed 32-bit ceiling, so a `<<` would wrap it
    mount(createElement(IPConverter), "?format=decimal&value=3232235777")
    expect(screen.getAllByText("192.168.1.1").length).toBeGreaterThan(0)
    expect(screen.getAllByText(/^0xC0A80101$/i).length).toBeGreaterThan(0)
    // a leading zero is what inet_aton and browsers read as octal, 0o is not
    expect(screen.getAllByText("030052000401").length).toBeGreaterThan(0)
    cleanup()

    mount(createElement(IPConverter), "?format=hex&value=0xFFFFFFFF")
    expect(screen.getAllByText("255.255.255.255").length).toBeGreaterThan(0)
    expect(screen.getAllByText("4294967295").length).toBeGreaterThan(0)
  })

  it("the enumerator handles a /31 as a point-to-point link", () => {
    mount(createElement(IPEnumerator), "?cidr=192.0.2.10%2F31")
    expect(screen.getAllByText(/RFC 3021/).length).toBeGreaterThan(0)
    expect(screen.getAllByText("192.0.2.10").length).toBeGreaterThan(0)
    expect(screen.getAllByText("192.0.2.11").length).toBeGreaterThan(0)
    // neither address is reserved, so the include toggles cannot apply
    expect(screen.getByLabelText(/include network address/i)).toHaveProperty("disabled", true)
  })

  it("the enumerator excludes network and broadcast on a /28 by default", () => {
    mount(createElement(IPEnumerator), "?cidr=192.168.1.0%2F28")
    const list = screen.getByRole("list", { name: "Addresses on this page" })
    const items = within(list)
      .getAllByRole("listitem")
      .map((node) => node.textContent?.trim())
    expect(items).toHaveLength(14)
    expect(items[0]).toContain("192.168.1.1")
    expect(items.some((text) => text?.startsWith("192.168.1.0"))).toBe(false)
  })
})

describe("edits are written back to the query string", () => {
  it("fiber writes the cable length", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(FiberPanel), "?length=500&lengthUnit=m", onUrlUpdate)

    const length = screen.getByLabelText("Cable length", { selector: "input" })
    await userEvent.clear(length)
    await userEvent.type(length, "800")

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("length")).toBe("800")
  })

  it("the ipv6 calculator writes the address", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(IPv6Tools), "?ip6=2001%3Adb8%3A%3A1", onUrlUpdate)

    const address = screen.getByLabelText("IPv6 address, prefix or MAC")
    await userEvent.clear(address)
    await userEvent.type(address, "fe80::1")

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("q")).toBe("fe80::1")
  })

  it("the enumerator writes the cidr", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(IPEnumerator), "?cidr=192.168.1.0%2F28", onUrlUpdate)

    const cidr = screen.getByLabelText("Prefix, range or wildcard")
    await userEvent.clear(cidr)
    await userEvent.type(cidr, "10.0.0.0/30")

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("q")).toBe("10.0.0.0/30")
  })
})
