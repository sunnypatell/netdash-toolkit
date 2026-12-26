import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { issuedCertificates } from "@/lib/cert-transparency"
import { clearCache } from "@/lib/net/cache"

describe("issuedCertificates", () => {
  const { signal } = new AbortController()

  beforeEach(clearCache)
  afterEach(() => vi.unstubAllGlobals())

  // each entry is one page, by size; a string is a failure
  function stubPages(pages: (number | "blocked")[]) {
    let id = 0
    const spy = vi.fn(async (_url: string) => {
      const size = pages.shift() ?? 0
      if (size === "blocked") throw new TypeError("Failed to fetch")
      const batch = Array.from({ length: size }, () => {
        id++
        const start = new Date(Date.UTC(2026, 0, 1) + id * 86_400_000).toISOString()
        return { id: String(id), dns_names: ["example.com"], not_before: start, not_after: start }
      })
      return new Response(JSON.stringify(batch))
    })
    vi.stubGlobal("fetch", spy)
    return () => spy.mock.calls.map(([url]) => new URL(url).searchParams)
  }
  const after = (asked: URLSearchParams[]) => asked.map((query) => query.get("after"))

  it("reads to the last page, where the newest certificate is, and not past it", async () => {
    const asked = stubPages([100, 100, 7])
    const { certificates, complete } = await issuedCertificates("example.com", signal)
    expect(certificates).toHaveLength(207)
    expect(certificates[0].id).toBe("207")
    expect(complete).toBe(true)
    expect(after(asked())).toEqual([null, "100", "200"])
  })

  it("asks for wildcards on one host and for every name on a whole domain", async () => {
    const asked = stubPages([1, 1])
    await issuedCertificates("www.example.com", signal)
    await issuedCertificates("example.com", signal, true)
    const [host, domain] = asked()
    expect([host.get("match_wildcards"), host.get("include_subdomains")]).toEqual(["true", null])
    expect([domain.get("match_wildcards"), domain.get("include_subdomains")]).toEqual([
      null,
      "true",
    ])
  })

  it("asks once however many tools want the list", async () => {
    const asked = stubPages([3])
    await Promise.all([
      issuedCertificates("example.com", signal),
      issuedCertificates("example.com", signal),
    ])
    await issuedCertificates("example.com", signal)
    expect(asked()).toHaveLength(1)
  })

  it("keeps what it has when a later page fails, and carries on from there", async () => {
    const asked = stubPages([100, "blocked", 7])
    const cut = await issuedCertificates("example.com", signal)
    expect(cut.certificates).toHaveLength(100)
    expect(cut.complete).toBe(false)
    expect(cut.error).toBeTruthy()
    expect(await issuedCertificates("example.com", signal)).toMatchObject({ complete: true })
    expect(after(asked())).toEqual([null, "100", "100"])
  })

  it("stops at the page limit and says the list is not whole", async () => {
    const asked = stubPages(Array(9).fill(100))
    const list = await issuedCertificates("example.com", signal)
    expect(list).toMatchObject({ complete: false, error: undefined })
    expect(asked()).toHaveLength(5)
  })

  it("throws when the first page fails, so nobody reads it as no certificates", async () => {
    stubPages(["blocked"])
    await expect(issuedCertificates("example.com", signal)).rejects.toThrow(/Could not reach/)
  })
})
