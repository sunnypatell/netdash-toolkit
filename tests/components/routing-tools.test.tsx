import { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import axe from "axe-core"
import { OspfPanel } from "@/components/tools/routing-tools/ospf"
import { defaultOspfConfig } from "@/lib/routing"

// the ospf options the lib models, driven through the panel the way a user would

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

const output = () =>
  (screen.getByLabelText("Generated OSPF configuration") as HTMLTextAreaElement).value

const pick = (label: string, option: string) => {
  fireEvent.click(screen.getByLabelText(label))
  fireEvent.click(screen.getByRole("option", { name: option }))
}

afterEach(cleanup)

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
