import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MyConnection } from "@/components/tools/my-connection"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { clearCache } from "@/lib/net/cache"

const META = {
  clientIp: "203.0.113.7",
  asn: 64496,
  asOrganization: "Example Networks",
  country: "NL",
  city: "Exampleville",
  colo: { iata: "AMS", city: "Amsterdam" },
}

const ANSWERS: Record<string, () => Response> = {
  "api.ipify.org/": () => new Response("203.0.113.7"),
  "speed.cloudflare.com/meta": () => Response.json(META),
  "speed.cloudflare.com/cdn-cgi/trace": () =>
    new Response("fl=1\nip=203.0.113.7\ntls=TLSv1.3\nwarp=off\n"),
  "get.geojs.io/v1/ip/geo.json": () =>
    Response.json({
      ip: "203.0.113.7",
      country_code: "NL",
      city: "Exampleville",
      accuracy: 50,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  "cloudflare-dns.com/dns-query": () => Response.json({ Status: 3 }),
}

let answers: typeof ANSWERS

beforeEach(() => {
  answers = { ...ANSWERS }
  clearCache()
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const { host, pathname } = new URL(String(input))
    const answer = answers[host + pathname]
    return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("Failed to fetch"))
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () =>
  render(
    <AuthProvider>
      <ProjectProvider>
        <MyConnection />
      </ProjectProvider>
    </AuthProvider>
  )

describe("what is my ip", () => {
  it("shows the address, the provider and a missing ipv6 without being asked", async () => {
    show()
    expect(await screen.findByText("203.0.113.7")).toBeTruthy()
    expect(await screen.findByText("No IPv6")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Copy IPv4 address" })).toBeTruthy()
    expect(screen.getByRole("link", { name: /Look it up/ }).getAttribute("href")).toMatch(
      /^\/tools\/lookup\/?\?q=203\.0\.113\.7$/
    )
    expect(screen.getByRole("link", { name: /Check the blocklists/ }).getAttribute("href")).toMatch(
      /^\/tools\/blocklist-check\/?\?q=203\.0\.113\.7$/
    )
    await waitFor(() =>
      expect(
        screen.getAllByText(/Your address belongs to Example Networks \(AS64496\)/)[0]
      ).toBeTruthy()
    )
    expect(await screen.findByText(/No sign of a VPN/)).toBeTruthy()
  })

  it("still finds the address when a blocker stops ipify and icanhazip", async () => {
    delete answers["api.ipify.org/"]
    show()
    expect(await screen.findByText("203.0.113.7")).toBeTruthy()
  })

  it("does not say no vpn when nothing could be checked", async () => {
    for (const key of Object.keys(answers)) if (key !== "api.ipify.org/") delete answers[key]
    show()
    expect(await screen.findByText("203.0.113.7")).toBeTruthy()
    expect(await screen.findByText(/Could not check, because the services/)).toBeTruthy()
    expect(screen.queryByText(/No sign of a VPN/)).toBeNull()
    expect(screen.queryByText("None set")).toBeNull()
  })

  it("tests for leaks against the address of that moment, and forgets the test on a new check", async () => {
    class Peer {
      onicecandidate: (event: { candidate: { candidate: string } | null }) => void = () => {}
      createDataChannel() {}
      close() {}
      createOffer = async () => ({})
      setLocalDescription = async () => {
        const candidate = "candidate:2 1 udp 1677729535 8.8.4.4 51803 typ srflx"
        this.onicecandidate({ candidate: { candidate } })
        this.onicecandidate({ candidate: null })
      }
    }
    vi.stubGlobal("RTCPeerConnection", Peer)
    const user = userEvent.setup()
    answers["api.ipify.org/"] = () => new Response("8.8.4.4")
    show()
    expect(await screen.findByText("8.8.4.4")).toBeTruthy()

    // a vpn comes up between the page load and the test
    answers["api.ipify.org/"] = () => new Response("1.0.0.1")
    await user.click(screen.getByRole("button", { name: "Test for leaks" }))
    expect(await screen.findByText(/WebRTC shows 8\.8\.4\.4, which is not/)).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Check again" }))
    expect(await screen.findByText("1.0.0.1")).toBeTruthy()
    expect(screen.queryByText(/WebRTC shows/)).toBeNull()
  })

  it("offers another try when nothing answers", async () => {
    answers = {}
    show()
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    expect(screen.queryByText("No IPv6")).toBeNull()
  })
})
