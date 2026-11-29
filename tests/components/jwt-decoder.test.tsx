import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { exportSPKI, generateKeyPair, SignJWT } from "jose"
import { JWTDecoder } from "@/components/tools/jwt-decoder"

// the verify card end to end: a real signature, a real key, the verdict tied to the key field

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

const paste = (label: RegExp, value: string) =>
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
    paste(/jwt token/i, `Bearer ${await hs256()}`)
    expect(screen.getByText(/Removed the "Bearer" prefix/)).toBeTruthy()

    paste(/verification key/i, SECRET)
    expect((await screen.findAllByText("Signature verified")).length).toBeGreaterThan(0)
    expect(screen.getByText(/Read as: Shared secret/)).toBeTruthy()
    await waitFor(() => expect(status(container)).toMatch(/^Signature verified/))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("explains a mismatch and points the key field at the reason", async () => {
    mount()
    paste(/jwt token/i, await hs256())
    paste(/verification key/i, "a-different-secret-also-32-bytes!")
    expect((await screen.findAllByText("Verification failed")).length).toBeGreaterThan(0)

    const reason = document.getElementById("jwt-verify-reason")
    expect(reason?.textContent).toMatch(/signature does not match/i)
    const key = screen.getByLabelText(/verification key/i)
    expect(key.getAttribute("aria-describedby")).toBe("jwt-key-hint jwt-verify-reason")
    // a mismatch is not proof the key is malformed, so the field is not marked invalid
    expect(key.getAttribute("aria-invalid")).toBe("false")
  })

  it("marks the key invalid when it is the wrong kind for the alg", async () => {
    const { publicKey } = await generateKeyPair("RS256", { extractable: true })
    mount()
    paste(/jwt token/i, await hs256())
    paste(/verification key/i, await exportSPKI(publicKey))
    await waitFor(() =>
      expect(document.getElementById("jwt-verify-reason")?.textContent).toMatch(/HMAC/)
    )
    expect(screen.getByLabelText(/verification key/i).getAttribute("aria-invalid")).toBe("true")
  })

  it("drops a stale verdict the moment the key changes", async () => {
    mount()
    paste(/jwt token/i, await hs256())
    paste(/verification key/i, SECRET)
    await screen.findAllByText("Signature verified")
    paste(/verification key/i, `${SECRET}x`)
    expect(screen.queryAllByText("Signature verified")).toEqual([])
    expect(await screen.findAllByText("Verification failed")).not.toEqual([])
  })

  it("warns about an iat in the future past the leeway, and respects a wider leeway", async () => {
    mount()
    paste(/jwt token/i, await hs256({ iat: Math.floor(Date.now() / 1000) + 600 }))
    expect(screen.getByText(/past the 60s leeway/)).toBeTruthy()

    paste(/clock-skew leeway/i, "3600")
    expect(screen.queryByText(/past the 3600s leeway/)).toBeNull()
    expect(screen.getByText(/inside the 3600s leeway/)).toBeTruthy()
  })

  it("rejects a leeway that is not whole seconds, tied to its field", () => {
    mount()
    paste(/clock-skew leeway/i, "-5")
    const field = screen.getByLabelText(/clock-skew leeway/i)
    expect(field.getAttribute("aria-invalid")).toBe("true")
    expect(field.getAttribute("aria-describedby")).toContain("jwt-leeway-error")
    expect(document.getElementById("jwt-leeway-error")?.textContent).toMatch(/whole number/)
  })
})
