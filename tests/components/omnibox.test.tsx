import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { CommandPalette, openCommandPalette } from "@/components/command-palette"
import { Dashboard } from "@/components/dashboard"
import { ToolShell } from "@/components/tool-shell"
import { setSlashKey } from "@/components/use-slash-key"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { NAV_BOOT, NAV_BOOT_STYLE } from "@/lib/nav-state"
import { handOff } from "@/lib/tool-handoff"

const push = vi.fn()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, prefetch: vi.fn() }),
  usePathname: () => "/tools/lookup/",
}))

function show(children: React.ReactNode) {
  return render(
    <NuqsTestingAdapter>
      <AuthProvider>
        <ProjectProvider>{children}</ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

const box = () => screen.getByRole("combobox")
const picked = () => screen.getByRole("option", { selected: true })

beforeEach(() => {
  push.mockClear()
  localStorage.clear()
  setSlashKey(true)
})
afterEach(cleanup)

describe("the search box", () => {
  it("answers what it recognises and opens the right tool on enter", async () => {
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.type(box(), "10.20.0.0/22")
    expect(await screen.findByText("255.255.252.0")).toBeTruthy()
    await user.keyboard("{Enter}")
    expect(push).toHaveBeenCalledWith("/tools/subnet-calculator/?q=10.20.0.0%2F22")
  })

  it("moves with the arrow keys and says where it is", async () => {
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.type(box(), "dns")
    const first = picked()
    expect(box().getAttribute("aria-activedescendant")).toBe(first.id)
    await user.keyboard("{ArrowDown}")
    expect(picked()).not.toBe(first)
    await user.keyboard("{ArrowUp}{ArrowUp}")
    expect(picked()).toBe(screen.getAllByRole("option").at(-1))
  })

  it("keeps the line breaks of pasted text and never puts it in an address", async () => {
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.click(box())
    const text = "Failed from 203.0.113.9\nFailed from 198.51.100.7"
    await user.paste(text)
    expect(screen.getByText(/^Pasted, 2 lines/)).toBeTruthy()
    await user.click(await screen.findByRole("option", { name: /Pull out every address/ }))
    expect(push.mock.calls[0][0]).toBe("/tools/ioc-extractor/")
    cleanup()

    const onInput = vi.fn()
    show(
      <ToolShell slug="ioc-extractor">
        <textarea aria-label="text" onInput={(event) => onInput(event.currentTarget.value)} />
      </ToolShell>
    )
    expect(onInput).toHaveBeenCalledWith(text)
  })

  it("says why an address is not one", async () => {
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.type(box(), "999.1.1.1")
    expect(await screen.findByText(/999 is over 255/)).toBeTruthy()
    expect(box().getAttribute("aria-expanded")).toBe("false")
  })

  it("keeps the reason beside the tools, and only guesses when nothing matched", async () => {
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.type(box(), "vlan 5000")
    expect(await screen.findByText(/5000 is not one/)).toBeTruthy()
    expect(screen.getByRole("option", { name: /VLAN Manager/ })).toBeTruthy()
    await user.clear(box())
    await user.type(box(), "subnet")
    expect(screen.queryByText(/a domain\?/)).toBeNull()
    await user.clear(box())
    await user.type(box(), "zzqq")
    expect(screen.getByText(/Is zzqq a domain\?/)).toBeTruthy()
  })
})

describe("the palette", () => {
  it("opens from the menu event, ctrl k and /, and closes on ctrl k", async () => {
    show(<CommandPalette />)
    act(() => openCommandPalette())
    expect(screen.getByRole("dialog")).toBeTruthy()
    fireEvent.keyDown(document.activeElement!, { key: "k", ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.keyDown(document.body, { key: "/" })
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  // 2.1.4: speech input types bare characters by accident
  it("leaves / alone in a text field, and everywhere once it is turned off", () => {
    show(
      <>
        <input aria-label="notes" />
        <CommandPalette />
      </>
    )
    fireEvent.keyDown(screen.getByLabelText("notes"), { key: "/" })
    expect(screen.queryByRole("dialog")).toBeNull()
    setSlashKey(false)
    fireEvent.keyDown(document.body, { key: "/" })
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })
    expect(screen.getByRole("dialog")).toBeTruthy()
  })

  it("sends search to the box on the page when there is one", () => {
    show(
      <>
        <Dashboard />
        <CommandPalette />
      </>
    )
    fireEvent.keyDown(document.body, { key: "/" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(box())
  })
})

describe("the tool shell", () => {
  it("shows a way out when a tool crashes, and the tool again after a reset", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {})
    const user = userEvent.setup()
    let broken = true
    const Tool = () => {
      if (broken) throw new Error("bad value: secret-input")
      return <p>working</p>
    }
    show(
      <ToolShell slug="subnet-calculator">
        <Tool />
      </ToolShell>
    )
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/stopped working/)
    const report = screen.getByRole("link", { name: /report on github/i }).getAttribute("href")
    expect(report).not.toContain("secret-input")
    broken = false
    await user.click(screen.getByRole("button", { name: "Reset this tool" }))
    expect(screen.getByText("working")).toBeTruthy()
    quiet.mockRestore()
  })

  it("hands text to the tool it was meant for and to no other", () => {
    handOff("jwt-decoder", "token")
    const seen = vi.fn()
    show(
      <ToolShell slug="json-formatter">
        <textarea aria-label="json" onInput={seen} />
      </ToolShell>
    )
    expect(seen).not.toHaveBeenCalled()
  })
})

describe("the style that stands in before the first paint", () => {
  it("opens remembered groups and survives a damaged memory", () => {
    const run = new Function(NAV_BOOT)
    localStorage.setItem("netdash-nav-open", '["measure","x]{}*{"]')
    run()
    const css = document.getElementById(NAV_BOOT_STYLE)?.textContent
    expect(css).toContain("[data-nav-group=measure]")
    expect(css).not.toContain("*{")
    document.getElementById(NAV_BOOT_STYLE)?.remove()
    localStorage.setItem("netdash-nav-open", "{not json")
    expect(() => run()).not.toThrow()
  })
})
