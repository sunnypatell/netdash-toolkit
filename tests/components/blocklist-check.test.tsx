import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BlocklistCheck } from "@/components/tools/blocklist-check"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { clearCache } from "@/lib/net/cache"

let answers: Record<string, () => Response>
let asked: URL[]

const hosts = () => asked.map(({ host }) => host)

beforeEach(() => {
  asked = []
  answers = { "cloudflare-dns.com": () => Response.json({ Status: 3 }) }
  clearCache()
  sessionStorage.clear()
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    asked.push(url)
    const answer = answers[url.host]
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("Failed to fetch"))
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () =>
  render(
    <NuqsTestingAdapter hasMemory>
      <AuthProvider>
        <ProjectProvider>
          <BlocklistCheck />
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )

const field = () => screen.getByLabelText("IP address or domain") as HTMLInputElement
const checkOwn = async () =>
  userEvent.click(await screen.findByRole("button", { name: "Check my own address" }))

describe("check my own address", () => {
  it("asks for the address only when pressed, then checks it", async () => {
    answers["api.ipify.org"] = () => new Response("8.8.4.4")
    show()
    expect(asked).toEqual([])

    await checkOwn()
    expect(await screen.findByText("8.8.4.4 is your public address.")).toBeTruthy()
    expect(field().value).toBe("8.8.4.4")
    await waitFor(() =>
      expect(asked.map(({ href }) => href)).toContain("https://isc.sans.edu/api/ip/8.8.4.4?json")
    )
    // with an ipv4 address there is nothing to ask the ipv6 services
    expect(hosts().filter((host) => /^(?:api6|ipv6)\./.test(host))).toEqual([])
  })

  it("falls back to ipv6 and says so", async () => {
    answers["api6.ipify.org"] = () => new Response("2606:4700:4700::1111")
    show()
    await checkOwn()
    expect(
      await screen.findByText(/^2606:4700:4700::1111 is your public IPv6 address\. No IPv4/)
    ).toBeTruthy()
    expect(field().value).toBe("2606:4700:4700::1111")
  })

  it("explains a failure and checks nothing", async () => {
    show()
    await checkOwn()
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be read/)
    expect(field().value).toBe("")
    expect(hosts()).not.toContain("cloudflare-dns.com")

    await userEvent.type(field(), "8")
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
