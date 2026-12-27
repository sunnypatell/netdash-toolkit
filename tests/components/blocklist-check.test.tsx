import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BlocklistCheck } from "@/components/tools/blocklist-check"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { clearCache } from "@/lib/net/cache"
import { ZONES } from "@/lib/net/dnsbl"

let answers: Record<string, (url: URL) => Response>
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
    return answer ? Promise.resolve(answer(url)) : Promise.reject(new TypeError("Failed to fetch"))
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

it("does not clear an address that no list could be asked about", async () => {
  const own: Record<string, string> = {
    "example.com 1": "93.184.215.14",
    "example.com 28": "2606:2800:21f:cb07:6820:80da:af6b:8b2c",
  }
  const canaries = ZONES.map(({ canary, zone }) => `${canary}.${zone}`)
  answers["cloudflare-dns.com"] = ({ searchParams }) => {
    const name = searchParams.get("name") ?? ""
    const type = ["A", "AAAA"].indexOf(searchParams.get("type") ?? "") * 27 + 1
    // a reversed ipv6 address is over 60 characters long
    if (name.length > 60) return Response.json({ Status: 2 })
    const data = canaries.includes(name) ? "127.0.0.2" : own[`${name} ${type}`]
    return Response.json(
      data ? { Status: 0, Answer: [{ name, type, TTL: 60, data }] } : { Status: 3 }
    )
  }
  show()
  await userEvent.type(field(), "example.com")
  await userEvent.click(screen.getByRole("button", { name: "Check" }))
  const verdict = await screen.findByText(
    /No listing was found for 1 of its 2 addresses\./,
    {},
    { timeout: 5000 }
  )
  await waitFor(() =>
    expect(verdict.textContent).toContain(
      "2606:2800:21f:cb07:6820:80da:af6b:8b2c could not be checked on any list."
    )
  )
})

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
