// @vitest-environment happy-dom
import { createElement, type ReactElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { MTUCalculator } from "@/components/tools/mtu-calculator"
import { SubnetMaskConverter } from "@/components/tools/subnet-mask-converter"
import { MACFormatter } from "@/components/tools/mac-formatter"
import { PortReference } from "@/components/tools/port-reference"
import { BandwidthCalculator } from "@/components/tools/bandwidth-calculator"
import { NetworkCalculator } from "@/components/tools/network-calculator"
import { ProtocolReference } from "@/components/tools/protocol-reference"
import { VLSMPlanner } from "@/components/tools/vlsm-planner"
import { VLANManager } from "@/components/tools/vlan-manager"

// links prefetch through the router, which only exists inside next
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// every input in the query string, bar long vlsm lists and the vlan/port tables, which are unbounded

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

function mount(
  Tool: () => ReactElement | null,
  searchParams = "",
  onUrlUpdate?: OnUrlUpdateFunction
) {
  // children goes in the props object: the adapter types it as required, so a third arg will not do
  return render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      children: createElement(
        AuthProvider,
        null,
        createElement(ProjectProvider, null, createElement(Tool))
      ),
    })
  )
}

/** every value any url update carried, so a leak cannot hide in one call */
function allUrlValues(onUrlUpdate: ReturnType<typeof vi.fn>): string[] {
  return onUrlUpdate.mock.calls.flatMap((call) => [...call[0].searchParams.values()] as string[])
}

afterEach(cleanup)

describe("results arrive from the link, with no Calculate button", () => {
  it("bandwidth calculator answers an old transfer link with its own overhead", () => {
    // 1 GB over 100 Mbit/s with the old default of 10% overhead is 88.9 s
    mount(BandwidthCalculator, "?size=1&sizeUnit=GB&speed=100&speedUnit=Mbps")
    expect(screen.getByText("1m 28s", { selector: "strong" })).toBeTruthy()
    cleanup()

    // 1 GiB is 1073741824 bytes, so it takes 8.59 s and not 8 s
    mount(BandwidthCalculator, "?size=1&sizeUnit=GiB&speed=1&speedUnit=Gbps&overhead=0")
    expect(screen.getByText("8.59s", { selector: "strong" })).toBeTruthy()
  })

  it("bandwidth calculator solves for the field left empty", () => {
    mount(BandwidthCalculator, "?tab=download-size")
    // 100 Mbit/s for an hour is 45e9 bytes, which is 41.91 GiB
    expect(screen.getByText("45 GB", { selector: "strong" })).toBeTruthy()
    expect(screen.getByText(/^41\.91 GiB/)).toBeTruthy()
    cleanup()

    mount(BandwidthCalculator, "?size=1+GB&speed=&time=80+s&overhead=0")
    expect(screen.getByText("100 Mbps", { selector: "strong" })).toBeTruthy()
  })

  it("mtu calculator derives MSS on arrival", async () => {
    mount(MTUCalculator, "?mtu=1500&ip=ipv4&transport=tcp")
    expect(await screen.findByText("1460", { selector: "strong" })).toBeTruthy()
    expect(screen.getByText("1440", { selector: "strong" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^calculate$/i })).toBeNull()
  })

  it("mtu calculator applies encapsulation from an old link", async () => {
    mount(MTUCalculator, "?mtu=1500&ip=ipv4&transport=tcp&encap=gre")
    // 1500 - 24 = 1476, so the mss is 1436
    expect(await screen.findByText("1476", { selector: "strong" })).toBeTruthy()
    expect(screen.getByText("1436", { selector: "strong" })).toBeTruthy()
  })

  it("mtu calculator flags an RFC 8200 violation from the link alone", async () => {
    mount(MTUCalculator, "?mtu=1300&ip=ipv6&transport=tcp&encap=gre")
    expect(await screen.findByText(/needs links that carry 1280 bytes \(RFC 8200\)/)).toBeTruthy()
  })

  it("subnet mask converter converts on arrival", async () => {
    mount(SubnetMaskConverter, "?mask=26")
    expect(await screen.findByText("11111111.11111111.11111111.11000000")).toBeTruthy()
    expect(screen.getByText("255.255.255.192")).toBeTruthy()
    expect(screen.getByText("0xffffffc0")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /^convert$/i })).toBeNull()
  })

  it("subnet mask converter accepts a wildcard through the link", async () => {
    mount(SubnetMaskConverter, "?mask=0.0.0.255")
    expect(
      await screen.findByText(/^Wildcard 0\.0\.0\.255 is a \/24, mask 255\.255\.255\.0/)
    ).toBeTruthy()
  })

  it("mac formatter formats on arrival", async () => {
    mount(MACFormatter, "?mac=001a2b3c4d5e")
    expect(await screen.findByText("021a:2bff:fe3c:4d5e")).toBeTruthy()
    expect(screen.getByText("001a-2b3c-4d5e")).toBeTruthy()
    expect(screen.getByText("00000000 00011010 00101011 00111100 01001101 01011110")).toBeTruthy()
  })

  it("network calculator answers an old ip math link and says where it went", () => {
    mount(NetworkCalculator, "?tab=ipmath&ip1=10.0.0.5&ip2=10.0.3.200")
    const href = screen.getByRole("link", { name: "10.0.0.0/22" }).getAttribute("href")
    expect(href).toMatch(/^\/tools\/subnet-calculator\/?\?q=10\.0\.0\.0%2F22$/)
    expect(screen.getByRole("link", { name: "CIDR Workbench" })).toBeTruthy()
  })

  it("network calculator names what limits an old throughput link", () => {
    mount(NetworkCalculator, "?tab=throughput&bandwidth=1000&rtt=50&window=65535")
    // 65535 bytes every 50 ms, against the 6.25 MB the path holds
    expect(screen.getByText("10.49 Mbps", { selector: "strong" })).toBeTruthy()
    expect(screen.getByText(/window is the limit/, { selector: "div" })).toBeTruthy()
    expect(screen.getByText(/^6,250,000 bytes/)).toBeTruthy()
  })

  it("port reference filters by category from the link", async () => {
    mount(PortReference, "?category=vpn")
    expect(await screen.findByText("WireGuard")).toBeTruthy()
    expect(screen.getByText("L2TP")).toBeTruthy()
    expect(screen.queryByText("HTTPS")).toBeNull()
  })

  it("port reference searches from the link and shows the registered name", async () => {
    mount(PortReference, "?q=8443")
    expect(await screen.findByText("pcsync-https")).toBeTruthy()
  })

  it("port reference finds a program on either transport, whatever the port is for", async () => {
    // syslog is udp 514, and tcp 514 belongs to another service
    mount(PortReference, "?q=514")
    expect(await screen.findByText(/Get-NetTCPConnection -LocalPort 514 /)).toBeTruthy()
    expect(screen.getByText(/Get-NetUDPEndpoint -LocalPort 514\b/)).toBeTruthy()
    expect(screen.queryByRole("link", { name: /Test port 514/ })).toBeNull()
  })

  it("protocol reference opens the icmp tab from the link", async () => {
    mount(ProtocolReference, "?tab=icmp&q=Timestamp")
    expect(await screen.findByText("Timestamp Reply")).toBeTruthy()
  })

  it("vlsm planner plans the linked block with no Calculate button", async () => {
    mount(VLSMPlanner, "?tab=results&network=192.168.0.0&prefix=24")
    // defaults start with 120, 50 and 10 hosts, so /25, /26 and /28 in that order
    for (const subnet of ["192.168.0.0/25", "192.168.0.128/26", "192.168.0.192/28"]) {
      expect(await screen.findByRole("link", { name: subnet })).toBeTruthy()
    }
    expect(screen.queryByRole("button", { name: /calculate/i })).toBeNull()
  })

  it("vlsm planner reports an unfittable block instead of a stale plan", async () => {
    mount(VLSMPlanner, "?tab=results&network=192.168.0.0&prefix=28")
    expect(
      await screen.findByText(
        "Main office needs a /25, which is larger than 192.168.0.0/28 itself."
      )
    ).toBeTruthy()
    expect(screen.queryByRole("table", { name: "Subnets" })).toBeNull()
    expect(screen.getByRole("button", { name: "Export" })).toHaveProperty("disabled", true)
  })

  it.each(["24abc", "2e1"])(
    "vlsm planner rejects a base prefix of %s instead of planning its leading digits",
    async (prefix) => {
      // parseInt read 24abc as /24 and 2e1 as /2, then planned that block without a word
      mount(VLSMPlanner, `?tab=planning&network=192.168.0.0&prefix=${prefix}`)
      expect(
        await screen.findByText(/prefix length must be a whole number from 0 to 32/i)
      ).toBeTruthy()
      const field = await screen.findByLabelText("Parent network")
      expect(field.getAttribute("aria-invalid")).toBe("true")
      expect(
        document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent
      ).toMatch(/prefix length/i)
      expect(screen.queryByRole("table")).toBeNull()
    }
  )

  it("vlsm planner names what its copy button copies", async () => {
    mount(VLSMPlanner, "?tab=results&network=192.168.0.0&prefix=24")
    expect(await screen.findByRole("button", { name: "Copy plan as Markdown table" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Copy free blocks" })).toBeTruthy()
  })

  it("vlan manager writes the vendor an old config link names", () => {
    mount(VLANManager, "?tab=config&vendor=aruba-cx")
    const config = screen.getByLabelText("Aruba AOS-CX VLAN and port config").textContent
    expect(config).toMatch(/no routing/)
    expect(config).not.toMatch(/switchport/)
  })
})

describe("edits are written back to the query string", () => {
  it("subnet mask converter rewrites mask as you type", async () => {
    const onUrlUpdate = vi.fn()
    mount(SubnetMaskConverter, "?mask=24", onUrlUpdate)

    fireEvent.change(screen.getByLabelText("Subnet mask"), { target: { value: "30" } })

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("mask")).toBe("30")
  })

  it("mtu calculator rewrites mtu as you type", async () => {
    const onUrlUpdate = vi.fn()
    mount(MTUCalculator, "?mtu=1500", onUrlUpdate)

    fireEvent.change(screen.getByLabelText("Link MTU"), { target: { value: "9000" } })

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("mtu")).toBe("9000")
  })

  it("bandwidth calculator drops the old unit parameters once a field is edited", async () => {
    const onUrlUpdate = vi.fn()
    mount(BandwidthCalculator, "?size=1&sizeUnit=TB&overhead=0", onUrlUpdate)

    fireEvent.change(screen.getByLabelText("Move this much"), { target: { value: "5 GiB" } })

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const params = onUrlUpdate.mock.calls.at(-1)?.[0].searchParams
    expect(params.get("size")).toBe("5 GiB")
    expect(params.get("overhead")).toBe("0")
    expect(params.has("sizeUnit")).toBe(false)
  })

  it("port reference rewrites the search term", async () => {
    const onUrlUpdate = vi.fn()
    mount(PortReference, "", onUrlUpdate)

    fireEvent.change(screen.getByLabelText("Port number, service or range"), {
      target: { value: "rsync" },
    })

    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("q")).toBe("rsync")
  })
})

describe("no stale result beside invalid input", () => {
  it("bandwidth calculator clears the time when the speed goes away", async () => {
    mount(BandwidthCalculator, "?size=1+GB&speed=100+Mbps&overhead=0")
    expect(screen.getByText("1m 20s", { selector: "strong" })).toBeTruthy()

    fireEvent.change(screen.getByLabelText("Over a line of"), { target: { value: "" } })

    await waitFor(() => expect(screen.queryByText("1m 20s", { selector: "strong" })).toBeNull())
  })

  it("subnet mask converter clears the conversions when the mask goes bad", async () => {
    mount(SubnetMaskConverter, "?mask=24")
    expect(await screen.findByText("0xffffff00")).toBeTruthy()

    fireEvent.change(screen.getByLabelText("Subnet mask"), { target: { value: "255.0.255.0" } })

    await waitFor(() => expect(screen.queryByText("0xffffff00")).toBeNull())
    // never a prefix for it, but a wildcard may have gaps
    expect(screen.queryByText("Prefix length")).toBeNull()
    expect(screen.getAllByText(/is not a subnet mask.*valid as an ACL wildcard/)).not.toHaveLength(
      0
    )

    fireEvent.change(screen.getByLabelText("Subnet mask"), { target: { value: "255.255.255" } })
    await waitFor(() => expect(screen.getByText(/A dotted mask has four numbers/)).toBeTruthy())
  })

  it("mac formatter clears the formats when the address goes bad", async () => {
    mount(MACFormatter, "?mac=001a2b3c4d5e")
    expect(await screen.findByText("021a:2bff:fe3c:4d5e")).toBeTruthy()

    fireEvent.change(screen.getByLabelText("MAC addresses"), { target: { value: "nonsense" } })

    await waitFor(() => expect(screen.queryByText("021a:2bff:fe3c:4d5e")).toBeNull())
    expect(screen.getByText(/No MAC address here/)).toBeTruthy()
  })
})

describe("unbounded lists stay out of the url", () => {
  it("vlsm subnets travel in the link until the list is too long for one", async () => {
    const onUrlUpdate = vi.fn()
    mount(VLSMPlanner, "?network=10.0.0.0&prefix=20", onUrlUpdate)
    const list = await screen.findByLabelText("Subnets you need")
    const need = () => onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("need")

    fireEvent.change(list, { target: { value: "Warehouse 30" } })
    await waitFor(() => expect(need()).toBe("Warehouse 30"))

    const long = Array.from({ length: 200 }, (_, i) => `Warehouse ${i} /31`).join("\n")
    fireEvent.change(list, { target: { value: long } })
    // blank, not absent: an absent list would open the example as if it were yours
    await waitFor(() => expect(need()).toBe(""))
    expect((list as HTMLTextAreaElement).value).toBe(long)
    expect(screen.getByText(/too long for the link/)).toBeTruthy()
  })

  it("keeps a vlan list in the link until it is too long for one", async () => {
    const onUrlUpdate = vi.fn()
    mount(VLANManager, "?vendor=cisco-ios", onUrlUpdate)
    const list = screen.getByLabelText("VLANs")

    fireEvent.change(list, { target: { value: "77 Warehouse" } })
    await waitFor(() => expect(allUrlValues(onUrlUpdate)).toContain("77 Warehouse"))

    const long = Array.from({ length: 200 }, (_, i) => `${i + 100} Floor-${i}`).join("\n")
    onUrlUpdate.mockClear()
    fireEvent.change(list, { target: { value: long } })
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(allUrlValues(onUrlUpdate).join("")).not.toContain("Floor")
    expect(list).toHaveProperty("value", long)
    expect(screen.getByText(/too long for the link/)).toBeTruthy()
  })
})
