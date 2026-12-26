import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, describe, expect, it, vi } from "vitest"
import { VLANManager } from "@/components/tools/vlan-manager"

const { save, load } = vi.hoisted(() => ({
  save: vi.fn(),
  load: { data: {} as Record<string, unknown> },
}))
vi.mock("@/components/ui/save-to-project", () => ({
  SaveToProject: (props: { itemData: Record<string, unknown> }) => {
    save(props.itemData)
    return null
  },
}))
vi.mock("@/components/ui/load-from-project", () => ({
  LoadFromProject: ({ onLoad }: { onLoad: (data: Record<string, unknown>) => void }) => (
    <button type="button" onClick={() => onLoad(load.data)}>
      Load
    </button>
  ),
}))

const open = (searchParams = "") =>
  render(
    <NuqsTestingAdapter searchParams={searchParams} hasMemory>
      <VLANManager />
    </NuqsTestingAdapter>
  )
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const config = () => document.querySelector("pre")?.textContent ?? ""

afterEach(cleanup)

describe("vlan manager", () => {
  it("answers from the example with a plan that has nothing wrong", () => {
    open()
    expect(
      screen.getAllByText("5 VLANs, 28 access ports and 1 trunk, and they fit together.")[0]
    ).toBeTruthy()
    expect(config()).toContain("interface range GigabitEthernet1/0/1 - 24")
    expect(screen.queryByText(/problem/)).toBeNull()
  })

  it("never calls a plan fine when a port names a vlan that is gone", () => {
    open()
    type("VLANs", "10 Users 10.0.10.0/24")
    type("Ports", "Gi1/0/1 access 20\nGi1/0/2 trunk 10,20x")
    expect(screen.getByText("Gi1/0/1 uses VLAN 20, which is not in the list.")).toBeTruthy()
    expect(screen.getByText(/"20x" is not a VLAN ID/)).toBeTruthy()
    expect(screen.getAllByText(/2 problems to fix first/)[0]).toBeTruthy()
    expect(screen.getByText(/2 problems above are not solved in this config/)).toBeTruthy()
  })

  it("marks a gateway nobody stated as assumed", () => {
    open("?vlans=10 A 10.0.10.0/24%0A20 B 10.0.20.254/24&ports=")
    expect(screen.getByText("10.0.10.1").textContent).toContain("assumed")
    expect(screen.getByText("10.0.20.254").textContent).not.toContain("assumed")
  })

  it("counts every unread line and draws only the first ones", () => {
    open()
    type("VLANs", Array.from({ length: 300 }, (_, i) => `line ${String(i)}x`).join("\n"))
    expect(screen.getByText("300 lines not used")).toBeTruthy()
    expect(screen.getByText("And 280 more.")).toBeTruthy()
    const described = screen.getByLabelText("VLANs").getAttribute("aria-describedby")!.split(" ")
    const spoken = described.map((id) => document.getElementById(id)?.textContent).join(" ")
    expect(spoken).toMatch(/300 lines not used/)
    expect(spoken).not.toMatch(/Line 1 /)
  })

  it("adds dns servers to the pools and rejects what is not one", () => {
    open()
    type("DNS servers to hand out (optional)", "10.0.10.53, nope")
    expect(screen.getByLabelText("DHCP config").textContent).toContain("dns-server 10.0.10.53")
    expect(screen.getByText('"nope" is not an IPv4 address. Try 10.0.10.53.')).toBeTruthy()
  })

  it("loads an older project and saves one that opens the same", () => {
    load.data = {
      vlans: [{ id: 20, name: "Users", subnets: ["192.168.20.0/24"] }],
      ports: [{ name: "GigabitEthernet1/0/1", mode: "access", accessVlan: 20 }],
      vendor: "aruba-cx",
    }
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    const first = config()
    expect(first).toContain("interface 1/1/1\n")
    expect(first).toContain("vlan access 20")

    load.data = save.mock.lastCall![0] as Record<string, unknown>
    cleanup()
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    expect(config()).toBe(first)
  })
})
