import { useState } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { RoutingTools } from "@/components/tools/routing-tools"
import { EigrpPanel } from "@/components/tools/routing-tools/eigrp"
import { OspfPanel } from "@/components/tools/routing-tools/ospf"
import { defaultEigrpConfig, defaultOspfConfig } from "@/lib/routing"

// the new ospf options, summarise and longest match, driven through the ui the way a user would

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  rules: { "color-contrast": { enabled: false } },
}

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, AXE_OPTIONS)
  return results.violations.map((v) => ({
    id: v.id,
    nodes: v.nodes.map((n) => n.html.slice(0, 120)),
  }))
}

function OspfHost() {
  const [config, setConfig] = useState(defaultOspfConfig)
  return <OspfPanel config={config} onConfigChange={setConfig} />
}

function EigrpHost() {
  const [config, setConfig] = useState(defaultEigrpConfig)
  return <EigrpPanel config={config} onConfigChange={setConfig} />
}

function mountTools(searchParams = "", onUrlUpdate?: OnUrlUpdateFunction) {
  return render(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <AuthProvider>
        <ProjectProvider>
          <RoutingTools />
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

const output = () =>
  (screen.getByLabelText("Generated OSPF configuration") as HTMLTextAreaElement).value

const pick = (label: string, option: string) => {
  fireEvent.click(screen.getByLabelText(label))
  fireEvent.click(screen.getByRole("option", { name: option }))
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("ospf options in the panel", () => {
  it("writes the area type the select picks", () => {
    render(<OspfHost />)
    fireEvent.click(screen.getByRole("button", { name: "Add Area" }))
    // the second area defaults to the next free id
    expect(
      (screen.getByLabelText("Area ID", { selector: "#ospf-area-1-id" }) as HTMLInputElement).value
    ).toBe("1")
    fireEvent.click(screen.getAllByLabelText("Area type")[1])
    fireEvent.click(screen.getByRole("option", { name: "Totally stubby (stub no-summary)" }))
    expect(output()).toContain(" area 1 stub no-summary\n")
  })

  it("keys every listed interface when md5 authentication is chosen", () => {
    render(<OspfHost />)
    pick("Authentication", "MD5 (message-digest)")
    fireEvent.change(screen.getByLabelText("MD5 key (up to 16)"), { target: { value: "k3y" } })
    fireEvent.change(screen.getByLabelText("Key ID (1-255)"), { target: { value: "5" } })
    fireEvent.change(screen.getByLabelText("Interfaces in this area to key"), {
      target: { value: "GigabitEthernet0/0, GigabitEthernet0/1" },
    })
    expect(output()).toContain(" area 0 authentication message-digest\n")
    expect(output()).toContain(
      "interface GigabitEthernet0/1\n ip ospf message-digest-key 5 md5 k3y\n"
    )
  })

  it("ties a bad key id and a bad interface name to their own fields", () => {
    render(<OspfHost />)
    pick("Authentication", "MD5 (message-digest)")
    const keyId = screen.getByLabelText("Key ID (1-255)")
    fireEvent.change(keyId, { target: { value: "300" } })
    expect(keyId.getAttribute("aria-invalid")).toBe("true")
    expect(document.getElementById(keyId.getAttribute("aria-describedby")!)?.textContent).toMatch(
      /1-255/
    )
    const interfaces = screen.getByLabelText("Interfaces in this area to key")
    fireEvent.change(interfaces, { target: { value: "Gi0/0, two words!" } })
    expect(interfaces.getAttribute("aria-invalid")).toBe("true")
    expect(
      document.getElementById(interfaces.getAttribute("aria-describedby")!)?.textContent
    ).toMatch(/two words!/)
  })

  it("writes passive interfaces from the textarea, one per line", () => {
    render(<OspfHost />)
    fireEvent.change(screen.getByLabelText("Passive interfaces"), {
      target: { value: "Loopback0\nVlan10, Vlan20" },
    })
    expect(output()).toContain(
      " passive-interface Loopback0\n passive-interface Vlan10\n passive-interface Vlan20\n"
    )
  })

  it("marks a bad router id on the field and keeps it out of the config", () => {
    render(<OspfHost />)
    const routerId = screen.getByLabelText("Router ID")
    fireEvent.change(routerId, { target: { value: "192.0.2" } })
    expect(routerId.getAttribute("aria-invalid")).toBe("true")
    expect(routerId.getAttribute("aria-describedby")).toBe("ospf-router-id-error")
    expect(document.getElementById("ospf-router-id-error")?.textContent).toMatch(/IPv4-format/)
    expect(output()).not.toMatch(/^ router-id/m)
  })

  it("has no axe violations with authentication open", async () => {
    const { container } = render(<OspfHost />)
    pick("Authentication", "Simple password (type 1)")
    expect(await violationsOf(container)).toEqual([])
  })
})

describe("eigrp fields in the panel", () => {
  const eigrpOutput = () =>
    (screen.getByLabelText("Generated EIGRP configuration") as HTMLTextAreaElement).value

  it("ties an out-of-range as number to its field and writes no router block", () => {
    render(<EigrpHost />)
    const as = screen.getByLabelText("AS Number")
    expect(as.getAttribute("aria-invalid")).toBe("false")
    fireEvent.change(as, { target: { value: "70000" } })
    expect(as.getAttribute("aria-invalid")).toBe("true")
    expect(document.getElementById("eigrp-as-error")?.textContent).toMatch(/1 to 65535/)
    expect(eigrpOutput()).not.toMatch(/^router eigrp/m)
  })

  it("keeps a reserved router id out of the config and says why on the field", () => {
    render(<EigrpHost />)
    fireEvent.change(screen.getByLabelText("AS Number"), { target: { value: "100" } })
    const routerId = screen.getByLabelText("Router ID")
    fireEvent.change(routerId, { target: { value: "255.255.255.255" } })
    expect(routerId.getAttribute("aria-describedby")).toBe("eigrp-router-id-error")
    expect(document.getElementById("eigrp-router-id-error")?.textContent).toMatch(/reserved/)
    expect(eigrpOutput()).not.toMatch(/^ eigrp router-id/m)
  })

  it("writes passive interfaces and names the entries it skipped", async () => {
    const { container } = render(<EigrpHost />)
    fireEvent.change(screen.getByLabelText("AS Number"), { target: { value: "100" } })
    fireEvent.change(screen.getByLabelText("Passive interfaces"), {
      target: { value: "Loopback0\nnot an interface" },
    })
    expect(eigrpOutput()).toContain(" passive-interface Loopback0\n")
    expect(eigrpOutput()).not.toMatch(/^ passive-interface not/m)
    expect(document.getElementById("eigrp-passive-error")?.textContent).toMatch(/not an interface/)
    expect(await violationsOf(container)).toEqual([])
  })
})

describe("summarise tab", () => {
  it("opens from the link and returns the covering set", async () => {
    const { container } = mountTools("?tab=summarize")
    const input = await screen.findByLabelText("Prefixes to summarise")
    fireEvent.change(input, { target: { value: "192.0.2.0/25\n192.0.2.128/25, 198.51.100.0/24" } })
    expect(screen.getByText("192.0.2.0/24")).toBeTruthy()
    expect(screen.getByText("198.51.100.0/24")).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Copy covering prefixes, one per line" })
    ).toBeTruthy()
    expect(await violationsOf(container)).toEqual([])
  })

  it("names the tokens it skipped, tied to the field", async () => {
    mountTools("?tab=summarize")
    const input = await screen.findByLabelText("Prefixes to summarise")
    fireEvent.change(input, { target: { value: "192.0.2.0/24, 2001:db8::/32" } })
    expect(input.getAttribute("aria-invalid")).toBe("true")
    expect(input.getAttribute("aria-describedby")).toContain("route-summary-error")
    expect(document.getElementById("route-summary-error")?.textContent).toMatch(
      /2001:db8::\/32 \(IPv6/
    )
  })

  it("announces the result once typing stops, not per keystroke", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    mountTools("?tab=summarize")
    const input = await screen.findByLabelText("Prefixes to summarise")
    const region = () =>
      screen.getByRole("region", { name: "Summary" }).querySelector('[role="status"]')!
    for (const value of ["1", "19", "192.0.2.0/2", "192.0.2.0/24"]) {
      fireEvent.change(input, { target: { value } })
      await act(async () => {
        vi.advanceTimersByTime(80)
      })
      expect(region().textContent).toBe("")
    }
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(region().textContent).toMatch(/Covering prefixes: 1/)
  })

  it("keeps the pasted prefixes out of the url", async () => {
    const onUrlUpdate = vi.fn()
    mountTools("?tab=summarize", onUrlUpdate)
    fireEvent.change(await screen.findByLabelText("Prefixes to summarise"), {
      target: { value: "192.0.2.0/24" },
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })
})

describe("longest match tab", () => {
  it("shows the matching route, why, and every candidate", async () => {
    const { container } = mountTools("?tab=lpm")
    fireEvent.click(await screen.findByRole("button", { name: "Load example" }))
    expect((screen.getByLabelText("Destination address") as HTMLInputElement).value).toBe(
      "192.0.2.70"
    )
    const lookup = screen.getByRole("region", { name: "Route Lookup" })
    expect(lookup.textContent).toContain("192.0.2.64/26")
    expect(lookup.textContent).toMatch(/is the longest prefix containing 192\.0\.2\.70/)

    const rows = screen.getAllByRole("row").slice(1)
    expect(rows.map((row) => row.querySelector("td")?.textContent)).toEqual([
      "192.0.2.64/26",
      "192.0.2.0/24",
      "0.0.0.0/0",
    ])
    expect(rows[0].textContent).toContain("Longest match")
    expect(rows[1].textContent).toContain("Shorter, not used")
    expect(await violationsOf(container)).toEqual([])
  })

  it("ties an unreadable address to the address field", async () => {
    mountTools("?tab=lpm")
    const address = await screen.findByLabelText("Destination address")
    fireEvent.change(address, { target: { value: "192.0.2.0/24" } })
    await waitFor(() => expect(address.getAttribute("aria-invalid")).toBe("true"))
    expect(address.getAttribute("aria-describedby")).toBe("route-lpm-address-error")
  })

  it("lists the lines it could not read", async () => {
    mountTools("?tab=lpm")
    const table = await screen.findByLabelText("Routing table")
    fireEvent.change(table, { target: { value: "192.0.2.0/24 198.51.100.1\n192.0.2.999/24" } })
    expect(document.getElementById("route-lpm-skipped")?.textContent).toMatch(/line 2/)
    expect(table.getAttribute("aria-describedby")).toContain("route-lpm-skipped")
  })
})
