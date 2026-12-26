// @vitest-environment happy-dom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { WirelessTools } from "@/components/tools/wireless-tools"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn()

const mount = (searchParams = "", onUrlUpdate?: OnUrlUpdateFunction) =>
  render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      hasMemory: true,
      children: createElement(AuthProvider, {
        children: createElement(ProjectProvider, { children: createElement(WirelessTools) }),
      }),
    })
  )

const pick = (label: string, option: string | RegExp) => {
  fireEvent.click(screen.getByLabelText(label))
  fireEvent.click(screen.getByRole("option", { name: option }))
}
const says = (text: string | RegExp) => expect(screen.getAllByText(text).length).toBeGreaterThan(0)

afterEach(cleanup)

describe("every tab", () => {
  it.each(["channels", "link", "rates", "power"])("%s has no axe violations", async (tab) => {
    const { container } = mount(`?tab=${tab}`)
    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      rules: { "color-contrast": { enabled: false } },
    })
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
  })
})

describe("channels", () => {
  it("answers for the whole band first", () => {
    mount()
    says(
      "5 GHz at 80 MHz in the United States fits 7 channels side by side. 42, 155 and 171 need no radar checks."
    )
  })

  it("follows the band, and falls back to a width that band has", async () => {
    mount()
    pick("Band", "2.4 GHz")
    await waitFor(() =>
      says("2.4 GHz at 20 MHz in the United States fits 3 channels side by side: 1, 6 and 11.")
    )
  })

  it("explains one channel, including the block it joins", () => {
    mount("?ch=36&width=160")
    says(
      "Channel 36 at 160 MHz, as block 50, uses 5170 to 5330 MHz and must check for radar first (DFS)."
    )
  })

  it("names the clean channels when the picked one overlaps", () => {
    mount("?band=2.4&ch=3")
    says(/Channel 3 at 20 MHz .* overlaps 6 others\. Use 1, 6 or 11 instead\./)
  })

  it("says how wide a channel can go when it cannot go this wide", () => {
    mount("?region=uk&ch=165")
    says("Channel 165 cannot run at 80 MHz here. The widest it goes is 20 MHz.")
  })
})

describe("link budget", () => {
  it("leads with whether it works", () => {
    mount("?tab=link")
    says("This link works with 12.3 dB to spare.")
  })

  it("says how much is missing and what would fix it", () => {
    mount("?tab=link&dist=10km")
    says(/This link does not work: 10 km leaves it 7\.7 dB short\./)
    says(/Find 18 dB more/)
  })

  it("flags power over the limit for the country", () => {
    mount("?tab=link&region=eu&freq=5.5%20GHz")
    says(/35 dBm is over the usual 30 dBm limit in the European Union/)
  })

  it("puts an error on the field that has it, and keeps the rest", () => {
    mount("?tab=link&dist=far&txg=lots")
    expect(screen.getByLabelText("Distance").getAttribute("aria-invalid")).toBe("true")
    expect(screen.getByLabelText("Transmit antenna (dBi)").getAttribute("aria-invalid")).toBe(
      "true"
    )
    expect(screen.getByLabelText("Frequency").getAttribute("aria-invalid")).toBeNull()
  })
})

describe("data rate", () => {
  it("opens the plan an old capacity link asked for", () => {
    mount("?tab=capacity-calculator&std=802.11be&band=6&width=320&streams=4&clients=25")
    // 3920 tones x 10 bits / 13.6 us x 4 streams
    says(/Wi-Fi 7 tops out at 11,529 Mbit\/s here/)
    says(/Shared by 25 busy clients/)
  })

  it("keeps the old tab's unsaid defaults", () => {
    mount("?tab=capacity-calculator")
    says(/Wi-Fi 5 tops out at 867 Mbit\/s here/)
    says(/Shared by 50 busy clients/)
  })

  it("turns a signal and noise reading into a rate", () => {
    mount("?tab=rates&snr=-67%20/%20-95")
    says(/28 dB of SNR carries up to 721 Mbit\/s \(MCS 7\)/)
  })

  it("names the band a generation cannot use", () => {
    mount("?tab=rates&std=802.11ac&band=2.4")
    says("Wi-Fi 5 does not run in the 2.4 GHz band.")
  })

  it("writes an edit back to the link", async () => {
    const onUrlUpdate = vi.fn()
    mount("?tab=rates", onUrlUpdate)
    fireEvent.change(screen.getByLabelText("SNR (dB)"), { target: { value: "20" } })
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    expect(onUrlUpdate.mock.calls.at(-1)?.[0].searchParams.get("snr")).toBe("20")
  })
})

describe("dBm and mW", () => {
  it("converts, and reads a received level", () => {
    mount("?tab=power&level=-67")
    says("-67 dBm is 200 pW. As a Wi-Fi signal that is good.")
    cleanup()
    mount("?tab=power&level=100%20mW")
    says("20 dBm is 100 mW.")
  })
})

it("opens on the channel plan when the link names a tab that is gone", () => {
  mount("?tab=wifi-config&ssid=Lab&band=7&std=802.11zz")
  says(/^5 GHz at 80 MHz/)
})
