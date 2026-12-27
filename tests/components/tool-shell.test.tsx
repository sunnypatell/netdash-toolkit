import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ToolShell } from "@/components/tool-shell"
import { ToolHeader } from "@/components/ui/tool-header"
import { readRecents } from "@/lib/tool-memory"
import { getToolBySlug, tools } from "@/lib/tool-registry"

const { success, copyText, desktopBridge } = vi.hoisted(() => ({
  desktopBridge: vi.fn((): object | null => null),
  success: vi.fn(),
  copyText: vi.fn(async () => true),
}))
vi.mock("sonner", () => ({ toast: { success, error: vi.fn() } }))
vi.mock("@/lib/desktop", async (original) => ({ ...(await original<object>()), desktopBridge }))
vi.mock("@/lib/clipboard", () => ({ copyText }))

function open(slug: string, text = "", heldBack?: true) {
  const { icon, title } = getToolBySlug(slug)!
  return render(
    <ToolShell slug={slug}>
      <ToolHeader icon={icon} title={title} description="" />
      <textarea aria-label="Input" defaultValue={text} data-not-in-link={heldBack} />
    </ToolShell>
  )
}
const says = (pattern: RegExp) => expect(screen.getByText(pattern)).toBeTruthy()

beforeEach(() => {
  history.replaceState({}, "", "/tools/x/")
  success.mockClear()
})
afterEach(cleanup)

describe("where the input goes, said before anything is sent", () => {
  it.each([
    ["subnet-calculator", /^Runs in this tab\. Nothing you enter is sent\./],
    ["subdomain-finder", /^Your browser sends what you enter straight to .+ when you run it$/],
    ["cve-lookup", /^Your browser sends .+ when you run it or open a link to a result$/],
    [
      "my-connection",
      /^Your browser sends your address straight to .+ as soon as this page opens$/,
    ],
  ])("%s", (slug, sentence) => {
    open(slug)
    says(sentence)
  })

  it("says in the desktop app that only the network test leaves", () => {
    desktopBridge.mockReturnValue({})
    open("mtu-calculator")
    says(/^Runs on this device\. Only its network test leaves it/)
    cleanup()
    open("subdomain-finder")
    says(/^This app sends what you enter straight to /)
    desktopBridge.mockReturnValue(null)
  })

  it("names every host in the list a long sentence opens", () => {
    for (const { slug, runtime } of tools.filter(({ runtime }) => runtime?.thirdParty?.length)) {
      const { container, unmount } = open(slug)
      expect(container.querySelector("summary")!.textContent!.length, slug).toBeLessThan(220)
      const listed = [...container.querySelectorAll("details li > span")].map((e) => e.textContent)
      expect(listed, slug).toEqual(runtime!.thirdParty)
      unmount()
    }
  })
})

describe("what Copy link promises", () => {
  const toast = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
    await waitFor(() => expect(success).toHaveBeenCalledOnce())
    return success.mock.lastCall![1].description as string
  }

  it("says the input is in the link when it is", async () => {
    history.replaceState({}, "", "/tools/subnet-calculator/?ip=10.0.0.0")
    open("subnet-calculator")
    expect(await toast()).toBe("It opens this tool with what you entered.")
    expect(copyText).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/tools\/subnet-calculator\/\?ip=10\.0\.0\.0$/)
    )
  })

  it("leaves a sign-in link out of the copy and the recent list", async () => {
    const link = encodeURIComponent("https://example.com/reset?token=abc123")
    history.replaceState({}, "", `/tools/redirect-checker/?url=${link}`)
    open("redirect-checker")
    expect(readRecents()[0]).toMatchObject({ tool: { slug: "redirect-checker" }, search: "" })
    expect(await toast()).toMatch(/password or token, so it is not in the link/)
    expect(copyText).toHaveBeenLastCalledWith(expect.stringMatching(/\/redirect-checker\/$/))
    expect(readRecents()[0].search).toBe("")

    history.replaceState({}, "", "/tools/redirect-checker/?url=example.com")
    fireEvent.click(document.body)
    expect(readRecents()[0].search).toBe("?url=example.com")
  })

  it("says what is left out on purpose", async () => {
    open("jwt-decoder")
    expect(await toast()).toBe(
      `It opens this tool, without ${getToolBySlug("jwt-decoder")!.notInLink}.`
    )
  })

  it("says when the tool held part of it back", async () => {
    history.replaceState({}, "", "/tools/vlan-manager/?vlans=&ports=")
    open("vlan-manager", "10 A # psk Zq9", true)
    expect(await toast()).toBe(
      "It opens this tool with your settings. Part of what you entered is not in the link."
    )
  })

  it("says when the text was too long to be in it", async () => {
    open("regex-tester", "x".repeat(501))
    expect(await toast()).toMatch(/too long for a link/)
  })
})
