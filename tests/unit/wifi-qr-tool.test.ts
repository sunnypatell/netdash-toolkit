// @vitest-environment happy-dom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { WifiQRGenerator } from "@/components/tools/wifi-qr"

const saved = vi.hoisted(() => ({
  itemData: {} as Record<string, unknown>,
  load: (_data: Record<string, unknown>) => {},
}))
vi.mock("@/components/ui/save-to-project", () => ({
  SaveToProject: (props: { itemData: Record<string, unknown> }) => {
    saved.itemData = props.itemData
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
      children: createElement(WifiQRGenerator),
    })
  )
const password = () => screen.getByLabelText<HTMLInputElement>("Password")
// the page and the print card each hold one
const codeShown = () =>
  waitFor(() =>
    expect(screen.getAllByRole("img", { name: "Wi-Fi code for Lab-Net" })).toHaveLength(2)
  )

afterEach(cleanup)

describe("the password", () => {
  it("is never in what a project saves", async () => {
    mount("?ssid=Lab-Net")
    fireEvent.change(password(), { target: { value: "correct horse" } })
    await codeShown()
    expect(saved.itemData).toEqual({ ssid: "Lab-Net", security: "wpa2", hidden: false })
  })

  it("stays masked in the code text until it is shown", async () => {
    mount("?ssid=Lab-Net")
    fireEvent.change(password(), { target: { value: "correct horse" } })
    await codeShown()
    expect(screen.queryByText(/WIFI:.*correct horse/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Show password" }))
    expect(screen.getByText("WIFI:T:WPA;S:Lab-Net;P:correct horse;;")).toBeTruthy()
  })

  it("can be left off the printed card", async () => {
    mount("?ssid=Lab-Net")
    fireEvent.change(password(), { target: { value: "correct horse" } })
    await codeShown()
    const card = () => document.querySelector("#wifi-print-card")?.textContent
    expect(card()).toContain("correct horse")
    fireEvent.click(screen.getByLabelText("Write the password on the card"))
    expect(card()).not.toContain("correct horse")
    expect(card()).toContain("Lab-Net")
  })

  it("loads whole from an old project, a 64 digit key and a long name included", async () => {
    const key = "a1".repeat(32)
    const ssid = "n".repeat(40)
    mount()
    act(() => saved.load({ ssid, password: key, security: "wpa2", hidden: true, qrString: "x" }))
    await waitFor(() => expect(password().value).toBe(key))
    expect(screen.getByLabelText<HTMLInputElement>("Network name (SSID)").value).toBe(ssid)
    // over 32 bytes is an error to fix, not a name to cut short
    expect(screen.getByText(/40 bytes long, and the limit is 32/)).toBeTruthy()
  })
})

describe("drawing", () => {
  it("draws nothing for a password that cannot work, and says why", () => {
    mount("?ssid=Lab-Net")
    fireEvent.change(password(), { target: { value: "short" } })
    expect(screen.getByText(/8 to 63 characters\. This one is 5/)).toBeTruthy()
    expect(screen.queryByRole("img")).toBeNull()
    expect(screen.queryByRole("button", { name: "PNG" })).toBeNull()
  })

  it("opens on the network in the link", async () => {
    mount("?ssid=Lab-Net&security=open&hidden=true")
    await codeShown()
    expect(screen.queryByLabelText("Password")).toBeNull()
    expect(screen.getByText("WIFI:T:nopass;S:Lab-Net;H:true;;")).toBeTruthy()
  })
})
