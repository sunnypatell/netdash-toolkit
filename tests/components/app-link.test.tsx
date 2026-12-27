import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppLink } from "@/components/app-link"

// each route is fetched once per page load, so every case needs its own
const link = (href: string) => {
  render(<AppLink href={href}>go</AppLink>)
  return screen.getByRole("link")
}
const move = (element: HTMLElement, movement?: number) =>
  fireEvent(
    element,
    Object.assign(new MouseEvent("pointermove", { bubbles: true }), {
      pointerType: "mouse",
      movementX: movement,
      movementY: movement,
    })
  )
const asked = vi.fn()
const setNavigator = (name: string, value: unknown) =>
  Object.defineProperty(navigator, name, { value, configurable: true })

beforeEach(() => {
  vi.useFakeTimers()
  asked.mockClear()
  setNavigator("serviceWorker", { controller: { postMessage: asked } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, "connection")
  Reflect.deleteProperty(navigator, "serviceWorker")
})

describe("what a link fetches ahead", () => {
  it("waits for a pointer to rest, and forgets one that passed over", () => {
    const element = link("/a/")
    move(element, 4)
    vi.advanceTimersByTime(60)
    fireEvent.pointerLeave(element)
    vi.advanceTimersByTime(500)
    expect(asked).not.toHaveBeenCalled()
    move(element, 4)
    vi.advanceTimersByTime(100)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it("fetches a route once, whatever its parameters", () => {
    fireEvent.pointerDown(link("/b/?q=1"))
    cleanup()
    fireEvent.pointerDown(link("/b/?q=2"))
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it("fetches on focus, for the keyboard", () => {
    fireEvent.focus(link("/c/"))
    vi.advanceTimersByTime(200)
    expect(asked, "tabbing past a link is not going there").not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it("ignores links that scroll under a pointer nobody moved", () => {
    const element = link("/e/")
    fireEvent.pointerEnter(element, { pointerType: "mouse" })
    move(element, 0)
    vi.advanceTimersByTime(500)
    expect(asked).not.toHaveBeenCalled()
  })

  it("counts a move from a browser that does not say how far it was", () => {
    move(link("/g/"))
    vi.advanceTimersByTime(100)
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it("asks for the page without what was typed into the tool", () => {
    fireEvent.pointerDown(link("/f/?q=private#result"))
    expect(asked).toHaveBeenCalledExactlyOnceWith({ type: "expected", pathname: "/f/" })
  })

  it("leaves everything to the click when there is no worker yet", () => {
    Reflect.deleteProperty(navigator, "serviceWorker")
    const element = link("/h/")
    move(element, 4)
    fireEvent.focus(element)
    vi.advanceTimersByTime(500)
    fireEvent.pointerDown(element)
    setNavigator("serviceWorker", { controller: { postMessage: asked } })
    fireEvent.pointerDown(element)
    expect(asked, "and still fetches once the worker is there").toHaveBeenCalledTimes(1)
  })

  it("fetches nothing when the browser asks for less data", () => {
    setNavigator("connection", { saveData: true })
    fireEvent.pointerDown(link("/d/"))
    expect(asked).not.toHaveBeenCalled()
  })
})
