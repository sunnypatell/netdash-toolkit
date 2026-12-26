import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppLink } from "@/components/app-link"

const prefetch = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch }) }))

// each route is fetched once per page load, so every case needs its own
const link = (href: string) => {
  render(<AppLink href={href}>go</AppLink>)
  return screen.getByRole("link")
}
const hover = (element: HTMLElement) => fireEvent.pointerEnter(element, { pointerType: "mouse" })

beforeEach(() => {
  vi.useFakeTimers()
  prefetch.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, "connection")
})

describe("what a link fetches ahead", () => {
  it("waits for a pointer to rest, and forgets one that passed over", () => {
    const element = link("/a/?q=1")
    hover(element)
    vi.advanceTimersByTime(60)
    fireEvent.pointerLeave(element)
    vi.advanceTimersByTime(500)
    expect(prefetch).not.toHaveBeenCalled()
    hover(element)
    vi.advanceTimersByTime(100)
    expect(prefetch).toHaveBeenCalledExactlyOnceWith("/a/?q=1")
  })

  it("fetches a route once, whatever its parameters", () => {
    const element = link("/b/?q=1")
    fireEvent.pointerDown(element)
    cleanup()
    fireEvent.pointerDown(link("/b/?q=2"))
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it("fetches on focus, for the keyboard", () => {
    fireEvent.focus(link("/c/"))
    vi.advanceTimersByTime(100)
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it("fetches nothing when the browser asks for less data", () => {
    Object.defineProperty(navigator, "connection", {
      value: { saveData: true },
      configurable: true,
    })
    fireEvent.pointerDown(link("/d/"))
    expect(prefetch).not.toHaveBeenCalled()
  })
})
