// @vitest-environment happy-dom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { DHCPOptions } from "@/components/tools/dhcp-options"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn()

const mount = (searchParams = "", onUrlUpdate = vi.fn()) =>
  render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      hasMemory: true,
      children: createElement(AuthProvider, {
        children: createElement(ProjectProvider, { children: createElement(DHCPOptions) }),
      }),
    })
  )
const says = (text: string | RegExp) => expect(screen.getAllByText(text).length).toBeGreaterThan(0)

afterEach(cleanup)

describe("every job", () => {
  it.each([
    "",
    "?vendor=aruba-instant",
    "?job=routes",
    "?job=search",
    "?job=boot",
    "?job=list",
    "?tab=decode",
    "?tab=decode&hex=0104ffffff000304c0a801013604c0a80101330400015180ff",
    "?tab=decode&hex=zz",
  ])("%j has no axe violations", async (search) => {
    const { container } = mount(search)
    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      rules: { "color-contrast": { enabled: false } },
    })
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
  })
})

describe("encoding", () => {
  it("writes the unifi controller address and its config", () => {
    mount("?vendor=unifi&v=192.168.1.10")
    says(/0104c0a8010a/i)
    const config = [...document.querySelectorAll("pre")].map((block) => block.textContent).join()
    expect(config).toContain("option 43 hex 0104c0a8010a")
  })

  it("keeps the airwave string, which holds a key, out of the address bar", async () => {
    const onUrlUpdate = vi.fn()
    mount("?vendor=aruba-instant", onUrlUpdate)
    const field = screen.getAllByRole<HTMLInputElement>("textbox")[0]
    fireEvent.change(field, { target: { value: "Acme,192.0.2.10,s3cret" } })
    await waitFor(() => expect(field.value).toBe("Acme,192.0.2.10,s3cret"))
    for (const [update] of onUrlUpdate.mock.calls) {
      expect(update.searchParams.toString()).not.toContain("s3cret")
    }
    expect(document.querySelector("[data-not-in-link]")).toBeTruthy()
    // and the link does not pass the example off as what was typed
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const link = onUrlUpdate.mock.lastCall![0].queryString
    cleanup()
    mount(link)
    expect(screen.getAllByRole<HTMLInputElement>("textbox")[0].value).toBe("")
  })
})

describe("decoding", () => {
  it("names every option in a pasted field", () => {
    mount("?tab=decode&hex=0104ffffff000304c0a80101ff")
    says(/Subnet mask/i)
    says("255.255.255.0")
    says("192.168.1.1")
  })

  it("names what a config sets that could not be read", () => {
    const lines = "option ubnt.controller 10.0.0.5;\noption routers 10.0.0.1;"
    mount(`?tab=decode&hex=${encodeURIComponent(lines)}`)
    says(/^Option 3, .*: 10\.0\.0\.1$/)
    says(/^Left out: ubnt\.controller/)
  })
})
