import { afterEach, describe, expect, it, vi } from "vitest"
import {
  adapterAddresses,
  connectionClues,
  familyStates,
  judgeWebRtc,
  parseCandidate,
  parseTrace,
  publicAddress,
  readConnection,
  readEdge,
  readPlace,
  uncheckedClues,
  type ConnectionReport,
  type FamilyStates,
  zoneGap,
} from "@/lib/net/providers/connection"
import { clearCache } from "@/lib/net/cache"
import { NetError } from "@/lib/net/request"

const ids = (findings: { id: string }[]) => findings.map((finding) => finding.id)
const NOW = Date.UTC(2026, 11, 24, 12)

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("publicAddress", () => {
  const { signal } = new AbortController()
  const answer = (replies: Record<string, () => Promise<Response>>) =>
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const { host } = new URL(String(input))
      return replies[host]?.() ?? Promise.reject(new TypeError("Failed to fetch"))
    })

  it("asks one service when it answers", async () => {
    const fetchMock = answer({ "api.ipify.org": async () => new Response("203.0.113.7") })
    expect(await publicAddress(4, signal)).toBe("203.0.113.7")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("falls back to the second service when the first is blocked", async () => {
    answer({ "ipv4.icanhazip.com": async () => new Response("203.0.113.7\n") })
    expect(await publicAddress(4, signal)).toBe("203.0.113.7")
  })

  it("does not take a login page for an address", async () => {
    answer({
      "api.ipify.org": async () => new Response("<html>Sign in</html>"),
      "ipv4.icanhazip.com": async () => new Response("<html>Sign in</html>"),
    })
    await expect(publicAddress(4, signal)).rejects.toMatchObject({ kind: "bad-response" })
  })

  it("does not take an ipv4 answer for an ipv6 one", async () => {
    answer({ "api6.ipify.org": async () => new Response("203.0.113.7") })
    await expect(publicAddress(6, signal)).rejects.toBeInstanceOf(NetError)
  })
})

describe("familyStates tells a missing family from a failed check", () => {
  const failed = (error: unknown) => ({ status: "rejected", reason: error }) as const
  const works = { status: "fulfilled", value: "203.0.113.7" } as const
  const found = { status: "found", ip: "203.0.113.7" }
  const refused = failed(new NetError("unreachable", "api6.ipify.org", "no"))

  it("none only when the same services answered over the other family", () => {
    expect(familyStates(works, refused)).toEqual({ v4: found, v6: { status: "none" } })
    // a content blocker refuses both at once, whatever the line can do
    expect(familyStates(refused, refused)).toEqual({
      v4: { status: "unknown" },
      v6: { status: "unknown" },
    })
    expect(familyStates(refused, refused, ["203.0.113.7"])).toEqual({
      v4: found,
      v6: { status: "unknown" },
    })
  })

  it("stalled when the request timed out", () => {
    const slow = failed(new NetError("timeout", "api6.ipify.org", "slow"))
    expect(familyStates(works, slow).v6).toEqual({ status: "stalled" })
  })

  it("unknown when the service answered badly", () => {
    for (const error of [
      new NetError("rate-limited", "api6.ipify.org", "429", { status: 429 }),
      new NetError("unreachable", "api6.ipify.org", "503", { status: 503 }),
      new NetError("bad-response", "api6.ipify.org", "html"),
    ]) {
      expect(familyStates(works, failed(error)).v6).toEqual({ status: "unknown" })
    }
  })
})

describe("readConnection", () => {
  it("does not say no ipv6 when a blocker stopped the services that would tell", async () => {
    clearCache()
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { host, pathname } = new URL(String(input))
      if (pathname === "/meta") return Response.json({ clientIp: "203.0.113.7", country: "NL" })
      // a broken reverse zone, which is not the same as no reverse name
      if (host === "cloudflare-dns.com" || host === "dns.google")
        return Response.json({ Status: 2 })
      throw new TypeError("Failed to fetch")
    })
    const report = await readConnection(new AbortController().signal, () => {})
    expect(report).toMatchObject({
      v4: { status: "found", ip: "203.0.113.7" },
      v6: { status: "unknown" },
      tor: null,
    })
    expect(report.names).toBeUndefined()
  })
})

describe("cloudflare and geojs answers", () => {
  const TRACE =
    "fl=1494f31\nh=speed.cloudflare.com\nip=203.0.113.7\ncolo=AMS\nhttp=h3\nloc=NL\ntls=TLSv1.3\nwarp=off\ngateway=on\nkex=X25519MLKEM768\n"

  it("reads the trace and refuses anything that is not one", () => {
    expect(parseTrace(TRACE)).toEqual({
      ip: "203.0.113.7",
      http: "HTTP/3",
      tls: "TLSv1.3",
      country: "NL",
      colo: "AMS",
      warp: false,
      gateway: true,
      postQuantum: true,
    })
    expect(parseTrace('<html><body class="login">ip=1</body></html>')).toBeNull()
  })

  it("reads the data centre in both shapes cloudflare has used", () => {
    const base = { clientIp: "2001:DB8:0:0::1" }
    expect(readEdge({ ...base, colo: { iata: "AMS", city: "Amsterdam" } })).toMatchObject({
      ip: "2001:db8::1",
      colo: { code: "AMS", city: "Amsterdam" },
    })
    expect(readEdge({ ...base, colo: "AMS" }).colo?.code).toBe("AMS")
  })

  it("drops the city when the database only knows the country", () => {
    const geo = { ip: "8.8.8.8", country_code: "US", city: "Somewhere", region: "Kansas" }
    expect(readPlace({ ...geo, accuracy: 1000 })).toMatchObject({ country: "United States" })
    expect(readPlace({ ...geo, accuracy: 1000 }).city).toBeUndefined()
    // america/chicago is the middle of the map, not a clue about someone in new york
    const middle = readPlace({ ...geo, accuracy: 1000, timezone: "America/Chicago" })
    expect(middle.timezone).toBeUndefined()
    expect(readPlace({ ...geo, accuracy: 20 })).toMatchObject({ city: "Somewhere", accuracyKm: 20 })
    // geojs sends this pair when it knows no provider
    expect(readPlace({ ...geo, asn: 64512, organization_name: "Unknown" }).provider).toBeUndefined()
  })
})

describe("connectionClues", () => {
  const clues = (report: ConnectionReport) => ids(connectionClues(report, "Europe/Amsterdam", NOW))
  const edge = { ip: "203.0.113.7", asn: 64496, provider: "Example Networks", country: "NL" }
  const home: ConnectionReport = {
    v4: { status: "found", ip: "203.0.113.7" },
    v6: { status: "none" },
    edge,
    trace: { warp: false, gateway: false, postQuantum: true },
    place: { timezone: "Europe/Paris" },
    tor: false,
    names: { "203.0.113.7": "203-0-113-7.home.example.net" },
  }

  it("says nothing without evidence", () => {
    expect(clues(home)).toEqual([])
    expect(uncheckedClues(home)).toEqual([])
  })

  it("names what it could not look for", () => {
    expect(uncheckedClues({ ...home, edge: null, trace: null, place: null, tor: null })).toEqual([
      "who owns the address",
      "whether its time zone matches yours",
      "Cloudflare WARP",
      "Tor",
    ])
  })

  it("notices that two services saw two addresses", () => {
    expect(clues({ ...home, edge: { ...edge, ip: "198.51.100.9" } })).toEqual(["two-addresses"])
    // the other family is not a second address
    expect(clues({ ...home, edge: { ...edge, ip: "2001:db8::1" } })).toEqual([])
  })

  it("compares offsets, not zone names", () => {
    expect(zoneGap("Europe/Amsterdam", "Europe/Paris", NOW)).toBeNull()
    expect(zoneGap("Europe/Amsterdam", "America/Toronto", NOW)).toEqual({
      browser: "UTC+01:00",
      address: "UTC-05:00",
    })
    expect(zoneGap("Europe/Amsterdam", undefined, NOW)).toBeNull()
    expect(zoneGap("Europe/Amsterdam", "Not/AZone", NOW)).toBeNull()
  })

  it("names a tor exit, a hosting network, a relay and a clock mismatch", () => {
    expect(clues({ ...home, tor: true })).toEqual(["tor"])
    expect(clues({ ...home, edge: { ...edge, asn: 9009, provider: "M247" } })).toEqual(["hosting"])
    expect(clues({ ...home, edge: { ...edge, asn: 36183 } })).toEqual(["relay"])
    expect(clues({ ...home, place: { timezone: "Asia/Tokyo" } })).toEqual(["timezone"])
  })

  it("reads carrier-grade nat out of a reverse name, and not out of a word that contains nat", () => {
    const named = (name: string) => connectionClues({ ...home, names: { ip: name } }, "UTC", NOW)
    const title = (name: string) => named(name).find((clue) => clue.id === "cgnat")?.title
    expect(title("cgnat-12.provider.example")).toContain("probably shares this address")
    expect(title("198-51.cgn.provider.example")).toContain("probably shares this address")
    // an office does this too, so it is not blamed on a provider
    expect(title("nat-7.campus.example.edu")).toContain("probably shared with other people")
    expect(title("natalie.provider.example")).toBeUndefined()
    expect(title("signature.provider.example")).toBeUndefined()
  })
})

describe("webrtc", () => {
  const MDNS =
    "candidate:1 1 udp 2113937151 d4267d64-dbb2-474b-8057-15fe543620f6.local 51803 typ host generation 0"
  const reflexive = (ip: string) =>
    `candidate:2 1 udp 1677729535 ${ip} 51803 typ srflx raddr 0.0.0.0 rport 0 generation 0`
  const host = (ip: string) => `candidate:3 1 udp 2113937151 ${ip} 51803 typ host generation 0`

  it("parses a candidate line and skips what is not one", () => {
    expect(parseCandidate(reflexive("198.51.100.9"))).toEqual({
      address: "198.51.100.9",
      port: 51803,
      type: "srflx",
    })
    expect(parseCandidate("")).toBeNull()
  })

  const web = (v4?: string, v6?: string): FamilyStates => ({
    v4: v4 ? { status: "found", ip: v4 } : { status: "unknown" },
    v6: v6 ? { status: "found", ip: v6 } : { status: "none" },
  })

  it("passes when the address is the one websites see", () => {
    const findings = judgeWebRtc([MDNS, reflexive("8.8.4.4")], web("8.8.4.4"))
    expect(ids(findings)).toEqual(["no-leak", "mdns"])
  })

  it("reports an address websites do not see", () => {
    const findings = judgeWebRtc([reflexive("8.8.4.4")], web("1.0.0.1"))
    expect(findings[0]).toMatchObject({ id: "leak", severity: "risk" })
    expect(findings[0].title).toContain("8.8.4.4")
  })

  it("treats a privacy address in the same /64 as the same home", () => {
    const seen = web(undefined, "2a00:1450:4001:81b::1")
    expect(ids(judgeWebRtc([reflexive("2a00:1450:4001:81b:9::5")], seen))).toEqual(["no-leak"])
    expect(ids(judgeWebRtc([reflexive("2a00:1450:4001:999::5")], seen))).toEqual(["leak"])
  })

  it("shows a local address the browser failed to hide, and knows the shared range", () => {
    const findings = judgeWebRtc([host("100.72.1.4"), reflexive("8.8.4.4")], web("8.8.4.4"))
    expect(ids(findings)).toEqual(["no-leak", "local-visible"])
    expect(findings[1].why).toContain("carrier-grade NAT")
  })

  it("does not call silence safe", () => {
    expect(judgeWebRtc([MDNS], web("8.8.4.4"))[0]).toMatchObject({
      id: "no-public",
      severity: "unknown",
    })
    expect(judgeWebRtc([reflexive("8.8.4.4")], web())[0].severity).toBe("unknown")
  })

  it("calls an ipv6 stranger a leak only when the web could not have shown it", () => {
    const lines = [reflexive("8.8.4.4"), reflexive("2a00:1450:4001:81b::5")]
    const states = web("8.8.4.4")
    expect(ids(judgeWebRtc(lines, states))).toEqual(["leak"])
    expect(judgeWebRtc(lines, { ...states, v6: { status: "unknown" } })[0]).toMatchObject({
      id: "no-baseline",
      severity: "unknown",
    })
  })

  it("has nothing to leak when webrtc is off", () => {
    expect(judgeWebRtc(null, web("8.8.4.4"))).toMatchObject([{ id: "off", severity: "ok" }])
  })
})

describe("adapterAddresses", () => {
  it("keeps one row per adapter, without the loopback and link-local addresses", () => {
    const entry = (address: string, prefix: number, scope: "private" | "link-local") =>
      ({ address, prefix, family: address.includes(":") ? 6 : 4, scope }) as const
    const settings = {
      dnsServers: [],
      interfaces: [
        {
          name: "Wi-Fi",
          mac: "00:00:5E:00:53:01",
          internal: false,
          addresses: [
            entry("192.168.1.20", 24, "private"),
            entry("fd00::20", 64, "private"),
            entry("fe80::1", 64, "link-local"),
          ],
        },
        { name: "lo", mac: "", internal: true, addresses: [] },
      ],
    }
    expect(adapterAddresses(settings)).toEqual([
      { name: "Wi-Fi", addresses: ["192.168.1.20/24", "fd00::20/64"] },
    ])
  })
})
