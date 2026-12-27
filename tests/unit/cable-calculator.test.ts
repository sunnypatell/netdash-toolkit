// @vitest-environment happy-dom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { CableCalculator } from "@/components/tools/cable-calculator"

const saved = vi.hoisted(() => ({
  itemData: {} as Record<string, unknown>,
  itemName: "",
  load: (_data: Record<string, unknown>) => {},
}))
vi.mock("@/components/ui/save-to-project", () => ({
  SaveToProject: (props: { itemData: Record<string, unknown>; itemName: string }) => {
    saved.itemData = props.itemData
    saved.itemName = props.itemName
    return null
  },
}))
vi.mock("@/components/ui/load-from-project", () => ({
  LoadFromProject: (props: { onLoad: (data: Record<string, unknown>) => void }) => {
    saved.load = props.onLoad
    return null
  },
}))

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn()

const mount = (searchParams = "") =>
  render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      hasMemory: true,
      children: createElement(CableCalculator),
    })
  )
const says = (text: string | RegExp) => expect(screen.getAllByText(text).length).toBeGreaterThan(0)
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)

afterEach(cleanup)

describe("every tab", () => {
  it.each(["", "?tab=copper&poe=at&cca=true", "?tab=fiber", "?tab=fiber&port=custom"])(
    "%j has no axe violations",
    async (search) => {
      const { container } = mount(search)
      const results = await axe.run(container, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        rules: { "color-contrast": { enabled: false } },
      })
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
    }
  )
})

describe("what works", () => {
  it("answers in the unit that was typed", async () => {
    mount("?speed=10")
    fireEvent.change(field("Distance"), { target: { value: "150 ft" } })
    await waitFor(() => says("Cat6A carries 10 Gbit/s over 150 ft, with 178 ft to spare."))
  })

  it("keeps quiet and names the fix when the distance makes no sense", async () => {
    mount("?dist=far")
    says(/Enter a distance such as 80 m/)
    expect(screen.queryByText(/Gbit\/s over/)).toBeNull()
  })

  it("carries the run over to the loss budget", async () => {
    mount("?speed=10&dist=250%20m")
    fireEvent.click(screen.getByRole("button", { name: "Work out the loss" }))
    await waitFor(() => expect(field("Cable length").value).toBe("250 m"))
    says(/2\.25 dB, which leaves 0\.65 dB to spare in the 2\.9 dB 10GBASE-SR allows/)
  })
})

describe("old links", () => {
  it("open the fibre tab against the budget they were made with", () => {
    mount("?grade=om3&wavelength=850&length=100")
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Fibre loss")
    expect(field("Power budget (dB)").value).toBe("10")
    expect(field("Cable length").value).toBe("100")
  })

  it("keep their unit, and stay on their budget after an edit", async () => {
    mount("?length=500&lengthUnit=ft")
    expect(field("Cable length").value).toBe("500 ft")
    fireEvent.change(field("Cable length"), { target: { value: "2 km" } })
    await waitFor(() => says(/2 km of cable/))
    expect(field("Power budget (dB)").value).toBe("10")
  })

  it("open the copper tab", () => {
    mount("?tab=copper&category=cat6&permanentLink=60&patchCord=5")
    says("This 65 m channel carries 5 Gbit/s on Cat6.")
  })
})

describe("verdicts", () => {
  it("offers another optic on the same fibre when the run is too long", () => {
    mount("?tab=fiber&port=10GBASE-SR&grade=om1&length=150%20m")
    says(/This run is too long: 10GBASE-SR stops at 33 m on OM1/)
    says(/Use 10GBASE-LRM on the same fibre/)
  })

  it("offers low loss connectors when they are all it takes", () => {
    mount("?tab=fiber&port=40GBASE-SR4&grade=om4&length=150%20m")
    says(/This link loses too much: 1\.95 dB/)
    says(/Fit low loss connectors: at 0\.35 dB a pair this link has 0\.35 dB to spare/)
  })

  it("gives the same answer on both tabs for a 40 km optic", () => {
    mount("?speed=10&dist=35%20km&place=outside")
    says("OS2 single-mode fibre with 10GBASE-ER optics can carry 10 Gbit/s over 35 km.")
    fireEvent.click(screen.getByRole("button", { name: "Work out the loss" }))
    says(/This link loses too much: 15\.5 dB/)
    cleanup()
    mount("?tab=fiber&port=10GBASE-ER&length=15%20km")
    says(/needs an attenuator/)
    says(/Works with an attenuator/)
  })

  it("does not pass a powered run on slim cable", () => {
    mount("?tab=copper&poe=at&awg=28&permanentLink=90&patchCord=10")
    says(/below the 42\.5 V it needs/)
    says(/too thin for this much power/)
  })
})

describe("projects", () => {
  it.each([
    "?speed=25&dist=60%20m&place=rack&poe=at",
    "?tab=copper&category=cat6&permanentLink=50&patchCord=4&nvp=0.7&poe=bt3&awg=24&cca=true",
    "?tab=fiber&port=40GBASE-SR4&grade=om4&length=150%20m&connectors=3&pair=low&splices=2&spliceType=mechanical",
    "?tab=fiber&port=custom&grade=os2&wavelength=1550&length=30%20km&budget=20",
  ])("%s survives a save and a load", async (search) => {
    mount(search)
    const before = saved.itemData
    cleanup()
    mount()
    act(() => saved.load(before))
    await waitFor(() => expect(saved.itemData).toEqual(before))
  })

  it("loads what the old tool saved, wavelength included", async () => {
    mount()
    act(() =>
      saved.load({
        type: "fiber",
        fiberType: "os2",
        wavelengthNm: 1550,
        fiberLength: "12",
        lengthUnit: "km",
        connectorPairs: "4",
        spliceCount: "3",
        spliceType: "mechanical",
        powerBudget: "18",
      })
    )
    // 12 km at 0.4, four joins at 0.75, three splices at 0.3
    await waitFor(() => says("8.7 dB"))
    expect(screen.getByLabelText("Wavelength").textContent).toBe("1550 nm")
    expect(saved.itemName).toBe("OS2 1550 nm, 12 km")
  })

  it("reads the wavelength an older item kept on the end of its grade", async () => {
    mount()
    act(() => saved.load({ type: "fiber", fiberType: "os1-1550", fiberLength: "3" }))
    await waitFor(() => expect(screen.getByLabelText("Wavelength").textContent).toBe("1550 nm"))
  })

  it("ignores an item it did not save", () => {
    mount()
    act(() => saved.load({ type: "vlan" }))
    says(/Cat5e carries 1 Gbit\/s over 80 m/)
  })
})
