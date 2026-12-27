import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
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
import { handOff, ROUTED } from "@/lib/tool-handoff"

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

// what the address provider says once the router has moved
const arrive = async () => {
  window.dispatchEvent(new Event(ROUTED))
  await new Promise((done) => setTimeout(done, 5))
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
    // the tool writes to its address, and a write made before the router's is lost
    expect(onInput).not.toHaveBeenCalled()
    await arrive()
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

describe("what the search box finds besides tools", () => {
  it.each([
    ["desktop app", "Desktop app"],
    ["download app", "Desktop app"],
    ["windows", "Desktop app"],
    ["linux", "Desktop app"],
    ["offline", "Work offline"],
    ["login", "Accounts and saved projects"],
    ["how do i sign in", "Accounts and saved projects"],
    ["delete my account", "Accounts and saved projects"],
    ["report a bug", "Report a problem on GitHub"],
    ["github", "Report a problem on GitHub"],
    ["mac", "MAC Address Formatter"],
    ["download", "Bandwidth Calculator"],
  ])("puts the right one first for %j", (text, label) => {
    show(<Dashboard />)
    fireEvent.change(box(), { target: { value: text } })
    expect(picked().textContent).toContain(label)
  })

  it("opens github in a new tab and leaves this one where it was", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const user = userEvent.setup()
    show(<Dashboard />)
    await user.type(box(), "desktop app{Enter}")
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(
        expect.stringMatching(/^https:.*\/releases\/latest$/),
        "_blank",
        "noopener"
      )
    )
    open.mockRestore()
  })

  it("does not offer the desktop app inside the desktop app", () => {
    window.netdash = {} as NonNullable<typeof window.netdash>
    show(<Dashboard />)
    fireEvent.change(box(), { target: { value: "desktop app" } })
    expect(screen.queryByRole("option", { name: /^Desktop app/ })).toBeNull()
    delete window.netdash
  })
})

describe("reading an address without a connection", () => {
  const engine = "@/lib/quick-answer"
  beforeEach(() => void vi.resetModules())
  afterEach(() => {
    vi.doUnmock(engine)
    vi.resetModules()
  })

  it("says that it could not load, and reads the text once it can", async () => {
    vi.doMock(engine, () => {
      throw new Error("Failed to load chunk")
    })
    const { useQuickEngine } = await import("@/components/use-quick-answer")
    const { result } = renderHook(() => useQuickEngine("10.20.0.0/22"))
    expect(result.current).toEqual({ engine: null, failed: false })
    await waitFor(() => expect(result.current.failed).toBe(true))
    vi.doUnmock(engine)
    act(() => void window.dispatchEvent(new Event("online")))
    await waitFor(() => expect(result.current.engine).not.toBeNull())
    expect(result.current.failed).toBe(false)
  })

  it("saves what it needs only once a worker can keep it, and never on data saver", async () => {
    const loads = vi.fn()
    vi.doMock(engine, () => {
      loads()
      return {}
    })
    vi.stubGlobal("requestIdleCallback", (run: () => void) => run())
    const worker = Object.assign(new EventTarget(), { controller: null })
    const link = { saveData: true }
    vi.stubGlobal("navigator", { serviceWorker: worker, connection: link })
    const { keepQuickAnswer } = await import("@/components/use-quick-answer")
    keepQuickAnswer()
    worker.dispatchEvent(new Event("controllerchange"))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(loads).not.toHaveBeenCalled()

    link.saveData = false
    keepQuickAnswer()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(loads).not.toHaveBeenCalled()
    worker.dispatchEvent(new Event("controllerchange"))
    await waitFor(() => expect(loads).toHaveBeenCalledTimes(1))
    vi.unstubAllGlobals()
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

  it("hands text to the tool it was meant for and to no other", async () => {
    handOff("jwt-decoder", "token")
    await arrive()
    const seen = vi.fn()
    const page = (slug: string) => (
      <ToolShell slug={slug}>
        <textarea aria-label="text" onInput={seen} />
      </ToolShell>
    )
    show(page("json-formatter"))
    expect(seen).not.toHaveBeenCalled()
    cleanup()
    show(page("jwt-decoder"))
    expect(seen).toHaveBeenCalledOnce()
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
