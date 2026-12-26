import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ProbeNote } from "@/components/net/probe-note"
import { getToken } from "@/lib/net/globalping/client"

const LIMITS = { create: { type: "user", limit: 500, remaining: 480, reset: 900 } }
const answers = (status: number) =>
  vi.fn<typeof fetch>(async () =>
    Response.json(
      status === 200
        ? { rateLimit: { measurements: LIMITS } }
        : { error: { type: "unauthorized", message: "Unauthorized." } },
      { status }
    )
  )

const field = () => screen.getByLabelText<HTMLInputElement>("Globalping token")
async function save(token: string) {
  await userEvent.type(field(), token)
  await userEvent.click(screen.getByRole("button", { name: "Save" }))
}

beforeEach(() => {
  localStorage.clear()
  render(<ProbeNote />)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("a visitor's own globalping token", () => {
  it("is not kept when globalping refuses it, and the field says so", async () => {
    vi.stubGlobal("fetch", answers(401))
    await save("wrong")
    expect((await screen.findByRole("alert")).textContent).toMatch(/did not accept this token/)
    expect(field().getAttribute("aria-invalid")).toBe("true")
    expect(field().value).toBe("wrong")
    expect(getToken()).toBeNull()
  })

  it("is not kept when it could not be checked", async () => {
    await save("maybe")
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be checked/)
    expect(getToken()).toBeNull()
  })

  it("is checked, kept, and removed again, without losing the keyboard's place", async () => {
    const asked = answers(200)
    vi.stubGlobal("fetch", asked)
    await save("  mine ")
    await waitFor(() => expect(getToken()).toBe("mine"))
    const [url, init] = asked.mock.lastCall!
    expect(String(url)).toBe("https://api.globalping.io/v1/limits")
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer mine")
    const heading = screen.getByText("Using your own Globalping token")
    expect(document.activeElement).toBe(heading)
    expect(screen.getByText(/480 of 500 free tests left/)).toBeTruthy()

    await userEvent.click(screen.getByRole("button", { name: "Remove token" }))
    expect(getToken()).toBeNull()
    expect(field().value).toBe("")
    expect(document.activeElement?.tagName).toBe("SUMMARY")
    expect(new Headers(asked.mock.lastCall![1]?.headers).has("authorization")).toBe(false)
  })
})
