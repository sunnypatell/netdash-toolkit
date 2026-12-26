import { useInsertionEffect } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseAsString, useQueryStates } from "nuqs"
import { UrlStateProvider } from "@/components/url-state-provider"

const route = vi.hoisted(() => ({ page: "/", search: "" }))
vi.mock("next/navigation", () => ({
  usePathname: () => route.page,
  useSearchParams: () => new URLSearchParams(route.search),
}))

const seen: string[] = []

function Tool() {
  const [{ q }, setQuery] = useQueryStates({ q: parseAsString.withDefault("") })
  seen.push(q)
  return <input value={q} onChange={(event) => void setQuery({ q: event.target.value })} />
}

const app = () => (
  <UrlStateProvider>
    <Tool key={route.page} />
  </UrlStateProvider>
)
const field = () => screen.getByRole<HTMLInputElement>("textbox")
const shown = () => field().value
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const settle = () => act(() => new Promise((done) => setTimeout(done, 120)))

// next renders the arriving page first, and only then writes the address
async function navigate(rerender: (ui: React.ReactElement) => void, href: string) {
  Object.assign(route, { page: href.split("?")[0], search: href.split("?")[1] ?? "" })
  rerender(app())
  history.pushState({}, "", href)
  await settle()
}

beforeEach(() => {
  history.replaceState({}, "", "/tools/a/?q=first")
  Object.assign(route, { page: "/tools/a/", search: "q=first" })
  seen.length = 0
})
afterEach(cleanup)

describe("the query a tool reads from the address", () => {
  it("is never the one the previous page had", async () => {
    const { rerender } = render(app())
    await settle()
    expect(shown()).toBe("first")
    seen.length = 0
    await navigate(rerender, "/tools/b/")
    expect([...new Set(seen)]).toEqual([""])
    seen.length = 0
    await navigate(rerender, "/tools/c/?q=third")
    expect([...new Set(seen)]).toEqual(["third"])
  })

  it("follows a link to the same tool, and goes where the tool writes it", async () => {
    render(app())
    await act(async () => history.pushState({}, "", "/tools/a/?q=second"))
    await settle()
    expect(shown()).toBe("second")
    type("typed")
    await settle()
    expect(shown()).toBe("typed")
    expect(location.search).toBe("?q=typed")
  })

  it("does not land on the next page when the tool was left mid-write", async () => {
    const { rerender } = render(app())
    await settle()
    // a second write inside the throttle window is still queued when the page goes
    type("one")
    type("two")
    await navigate(rerender, "/tools/b/")
    expect(location.pathname + location.search).toBe("/tools/b/")
    expect(shown()).toBe("")
  })

  it("takes an address written from an insertion effect, which is where next writes it", async () => {
    const complaint = vi.spyOn(console, "error").mockImplementation(() => {})
    function Router({ href }: { href: string }) {
      useInsertionEffect(() => history.pushState({}, "", href), [href])
      return app()
    }
    const { rerender } = render(<Router href="/tools/a/?q=first" />)
    await settle()
    rerender(<Router href="/tools/a/?q=later" />)
    await settle()
    expect(shown()).toBe("later")
    expect(complaint).not.toHaveBeenCalled()
    complaint.mockRestore()
  })
})
