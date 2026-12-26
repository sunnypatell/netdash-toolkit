import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { exportSPKI, generateKeyPair, SignJWT } from "jose"
import { JWTDecoder } from "@/components/tools/jwt-decoder"

// the verify section end to end: a real signature, a real key, the verdict tied to the key field

const SECRET = "a-shared-secret-that-is-32-bytes!"

function mount() {
  return render(
    <NuqsTestingAdapter>
      <JWTDecoder />
    </NuqsTestingAdapter>
  )
}

async function hs256(claims: Record<string, unknown> = {}) {
  return new SignJWT({ sub: "user-1", ...claims })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .sign(new TextEncoder().encode(SECRET))
}

const paste = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

const status = (container: HTMLElement) =>
  container.querySelector('span[role="status"].sr-only')?.textContent ?? ""

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("jwt signature verification", () => {
  it("verifies a pasted Bearer token against its secret and says so once", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { container } = mount()
    paste("Token", `Bearer ${await hs256()}`)
    expect(screen.getByText(/Removed the "Bearer" prefix/)).toBeTruthy()

    paste("Key", SECRET)
    expect((await screen.findAllByText("Signature verified")).length).toBeGreaterThan(0)
    expect(screen.getByText(/Read as: Shared secret/)).toBeTruthy()
    await waitFor(() => expect(status(container)).toMatch(/Signature verified\.$/))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("explains a mismatch and points the key field at the reason", async () => {
    mount()
    paste("Token", await hs256())
    paste("Key", "a-different-secret-also-32-bytes!")
    expect((await screen.findAllByText("Signature does not match")).length).toBeGreaterThan(0)

    const key = screen.getByLabelText("Key")
    const reason = document.getElementById(key.getAttribute("aria-describedby")!)
    expect(reason?.textContent).toMatch(/signature does not match/i)
    // a mismatch is not proof the key is malformed, so the field is not marked invalid
    expect(key.getAttribute("aria-invalid")).toBeNull()
  })

  it("marks the key invalid when it is the wrong kind for the alg", async () => {
    const { publicKey } = await generateKeyPair("RS256", { extractable: true })
    mount()
    paste("Token", await hs256())
    paste("Key", await exportSPKI(publicKey))
    const key = screen.getByLabelText("Key")
    await waitFor(() => expect(key.getAttribute("aria-invalid")).toBe("true"))
    const reason = document.getElementById(key.getAttribute("aria-describedby")!)
    expect(reason?.textContent).toMatch(/HMAC/)
  })

  it("drops a stale verdict the moment the key changes", async () => {
    mount()
    paste("Token", await hs256())
    paste("Key", SECRET)
    await screen.findAllByText("Signature verified")
    paste("Key", `${SECRET}x`)
    expect(screen.queryAllByText("Signature verified")).toEqual([])
    expect(await screen.findAllByText("Signature does not match")).not.toEqual([])
  })

  it("tells ordinary clock difference from a token issued in the future", async () => {
    mount()
    paste("Token", await hs256({ iat: Math.floor(Date.now() / 1000) + 600 }))
    expect(screen.getByText(/It was issued .* from now/)).toBeTruthy()
    expect(screen.getByText(/clock is ahead/)).toBeTruthy()

    paste("Token", await hs256({ iat: Math.floor(Date.now() / 1000) + 30 }))
    expect(screen.getByText(/ordinary clock difference/)).toBeTruthy()
  })

  it("says when the secret is one everybody tries", async () => {
    mount()
    fireEvent.click(screen.getByRole("button", { name: "an expired token" }))
    expect(await screen.findByText(/well known secret "secret"/)).toBeTruthy()
  })
})
