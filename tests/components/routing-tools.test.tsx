import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import axe from "axe-core"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RoutingTools } from "@/components/tools/routing-tools"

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

let link = ""
const open = (searchParams = "") => {
  link = searchParams
  return render(
    <NuqsTestingAdapter
      searchParams={searchParams}
      hasMemory
      onUrlUpdate={(event) => (link = event.queryString)}
    >
      <RoutingTools />
    </NuqsTestingAdapter>
  )
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const pick = (label: string, option: string) => {
  fireEvent.click(screen.getByLabelText(label))
  fireEvent.click(screen.getByRole("option", { name: option }))
}
const config = (label: string) => screen.getByLabelText(`${label} config`).textContent ?? ""
const said = (text: string | RegExp) => expect(screen.getAllByText(text)[0]).toBeTruthy()
const describedBy = (label: string) =>
  (field(label).getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ")
const settle = () => new Promise((resolve) => setTimeout(resolve, 80))

async function violationsOf(container: HTMLElement) {
  const results = await axe.run(container, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    rules: { "color-contrast": { enabled: false } },
  })
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.map((node) => node.html.slice(0, 120)),
  }))
}

afterEach(cleanup)

describe("links and tabs", () => {
  it.each([
    ["", "Route lookup"],
    ["?tab=lpm", "Route lookup"],
    ["?tab=summarize", "Summarise"],
    ["?tab=static", "Static routes"],
    ["?tab=ospf", "OSPF"],
    ["?tab=eigrp", "EIGRP"],
    ["?tab=admin-distance", "Admin distance"],
    ["?tab=nope", "Route lookup"],
  ])("opens %s on %s, with no axe violations", async (search, name) => {
    const { container } = open(search)
    expect(screen.getByRole("tab", { name }).getAttribute("aria-selected")).toBe("true")
    expect(await violationsOf(container)).toEqual([])
  })

  it("keeps the open tab in the link and what the others hold in memory", async () => {
    open("?tab=static&routes=10.0.0.0/8%20via%20192.0.2.1")
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Summarise" }))
    await settle()
    expect(link).toBe("?tab=summarize")
    type("Prefixes to summarise", "192.0.2.0/24")
    await settle()
    expect(new URLSearchParams(link).get("prefixes")).toBe("192.0.2.0/24")
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Static routes" }))
    expect(field("Routes").value).toBe("10.0.0.0/8 via 192.0.2.1")
  })

  it("keeps a table that is too long out of the link and says so", async () => {
    open()
    const table = Array.from({ length: 120 }, (_, i) => `10.0.${i}.0/24 192.0.2.${i}`).join("\n")
    type("Routing table", table)
    await settle()
    expect(new URLSearchParams(link).get("table")).toBe("")
    expect(field("Routing table").value).toBe(table)
    said(/too long for the link/)
    // the short field after it still goes along
    type("Destination", "10.0.7.9")
    await settle()
    expect(new URLSearchParams(link).get("to")).toBe("10.0.7.9")
  })

  it("opens a link whose lines were held back empty, and not on the example", async () => {
    open("?tab=ospf&process=77")
    type("Networks and interfaces", "10.50.0.0/16 area 7\nGi0/1 area 7 md5 1 k3y")
    await settle()
    expect(document.querySelector("[data-not-in-link]")).toBeTruthy()
    const sent = link
    cleanup()
    open(sent)
    expect(field("Networks and interfaces").value).toBe("")
    expect(field("Process ID").value).toBe("77")
    expect(document.querySelector("[data-not-in-link]")).toBeNull()
  })

  it("never puts an ospf key in the link", async () => {
    open("?tab=ospf")
    type("Networks and interfaces", "Gi0/1 area 0 md5 1 k3y")
    await settle()
    expect(link).not.toContain("k3y")
    said(/hold a key, so they stay out of the link/)
    expect(config("Cisco IOS and IOS-XE")).toContain("ip ospf message-digest-key 1 md5 k3y")
  })

  it("keeps a key out of the link in every other field too", async () => {
    open("?tab=static")
    type("Routes", "10.0.0.0/8 via 192.0.2.1\nenable secret 5 abc123")
    await settle()
    expect(link).not.toContain("abc123")
    said(/hold a key, so they stay out of the link/)
  })
})

describe("route lookup", () => {
  it("answers from the example and shows why", () => {
    open()
    said("10.1.100.20 goes to 192.0.2.13, by 10.1.100.0/24 (BGP).")
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1)
    expect(rows.map((row) => row.querySelector("td")?.textContent)).toEqual([
      "10.1.100.0/24",
      "10.1.0.0/16",
      "10.0.0.0/8",
      "0.0.0.0/0",
    ])
    expect(rows[0].textContent).toContain("Used")
    said(/is reached by/)
  })

  it("ties a bad address to its field and a line it cannot read to the table", () => {
    open()
    type("Destination", "10.1.0.0/16")
    expect(field("Destination").getAttribute("aria-invalid")).toBe("true")
    expect(describedBy("Destination")).toMatch(/That is a prefix/)
    type("Routing table", "192.0.2.0/24 198.51.100.1\n192.0.2.999/24 198.51.100.1")
    expect(describedBy("Routing table")).toMatch(/Line 2/)
  })

  it("asks which table only when there is more than one", () => {
    open()
    expect(screen.queryByLabelText("Table or VRF")).toBeNull()
    type(
      "Routing table",
      `IP Route Table for VRF "default"
10.1.0.0/16, ubest/mbest: 1/0
    *via 192.0.2.5, Eth1/1, [110/20], 1d02h, ospf-1, intra
IP Route Table for VRF "BLUE"
10.1.0.0/16, ubest/mbest: 1/0
    *via 198.51.100.1, Eth1/9, [20/0], 1d02h, bgp-65001, external`
    )
    said(/goes to 192\.0\.2\.5/)
    pick("Table or VRF", "BLUE")
    said(/goes to 198\.51\.100\.1/)
  })
})

describe("summary and static routes", () => {
  it("summarises, and says what one route would add", () => {
    open("?tab=summarize")
    type("Prefixes to summarise", "10.0.0.0/24\n10.0.1.0/24, 10.0.3.0/24\nnope/99")
    said("3 prefixes become 2, with exactly the same 768 addresses.")
    expect(screen.getByLabelText("covering prefixes").textContent).toContain("10.0.0.0/23")
    said(/256 addresses that are not in your list/)
    expect(describedBy("Prefixes to summarise")).toMatch(/nope\/99/)
    pick("Announce with", "OSPF, between areas")
    expect(screen.getByLabelText("summary route config").textContent).toContain(
      "area 1 range 10.0.0.0 255.255.254.0"
    )
  })

  it("converts pasted routes to another platform", () => {
    open("?tab=static&platform=juniper-junos")
    type("Routes", "ip route 10.0.0.0 255.0.0.0 192.0.2.1 200\n10.0.0.0/8")
    said("1 route.")
    expect(config("Juniper Junos")).toContain(
      "set routing-options static route 10.0.0.0/8 preference 200"
    )
    expect(describedBy("Routes")).toMatch(/No next hop/)
    pick("Platform", "VyOS")
    expect(config("VyOS")).toContain(
      "set protocols static route 10.0.0.0/8 next-hop 192.0.2.1 distance 200"
    )
  })
})

describe("ospf and eigrp", () => {
  it("adds up the cost and warns when fast links look the same", () => {
    open("?tab=ospf")
    type("Link speeds along the path", "10G 100M")
    said("This path costs 2 with a 100 Mbps reference.")
    said(/OSPF cannot prefer it/)
    type("Reference bandwidth in Mbps", "10000")
    said("This path costs 101 with a 10 Gbps reference.")
    type("Link speeds along the path", "fast")
    expect(describedBy("Link speeds along the path")).toMatch(/"fast" is not a speed/)
  })

  it("holds the config back until a bad field is fixed", () => {
    open("?tab=ospf")
    type("Router ID (optional)", "192.0.2")
    expect(field("Router ID (optional)").getAttribute("aria-invalid")).toBe("true")
    said("Fix the field marked above to see the config.")
    type("Router ID (optional)", "192.0.2.1")
    pick("Area 1 type", "Totally stubby")
    expect(config("Cisco IOS and IOS-XE")).toContain(" router-id 192.0.2.1\n")
    expect(config("Cisco IOS and IOS-XE")).toContain(" area 1 stub no-summary\n")
    fireEvent.click(screen.getByLabelText("Default route"))
    expect(config("Cisco IOS and IOS-XE")).toContain(" default-information originate\n")
  })

  it("compares eigrp paths and states the formula", () => {
    open("?tab=eigrp")
    said(/^The best path has metric 3,072/)
    said("256 × (10 + 2) = 3,072")
    said(/Set variance to 10 to use it at the same time/)
    type("AS number", "70000")
    expect(describedBy("AS number")).toMatch(/1 to 65535/)
    type("AS number", "65010")
    pick("Mode", "Named, router eigrp NAME")
    expect(config("Cisco IOS and IOS-XE")).toContain("autonomous-system 65010")
    said(/shown as [\d,]+ in show ip route/)
  })

  it("asks for load and reliability only when a k value uses them", () => {
    open("?tab=eigrp")
    expect(screen.queryByLabelText("Load, 1 to 255")).toBeNull()
    type("K values", "1 1 1 0 0")
    type("Load, 1 to 255", "300")
    expect(field("Load, 1 to 255").getAttribute("aria-invalid")).toBe("true")
  })
})

describe("saved projects", () => {
  it("opens an old static item and saves one that opens the same", () => {
    load.data = {
      protocol: "static",
      routes: [{ destination: "10.0.0.0/8", nextHop: "192.0.2.1", adminDistance: "5" }],
    }
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    const first = config("Cisco IOS and IOS-XE")
    expect(first).toContain("ip route 10.0.0.0 255.0.0.0 192.0.2.1 5")
    const saved = save.mock.lastCall![0] as Record<string, unknown>
    expect(saved).toMatchObject({ protocol: "static", tab: "static" })

    cleanup()
    load.data = JSON.parse(JSON.stringify(saved))
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    expect(config("Cisco IOS and IOS-XE")).toBe(first)
  })
})
