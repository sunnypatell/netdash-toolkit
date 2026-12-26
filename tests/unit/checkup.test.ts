import { afterEach, describe, expect, it, vi } from "vitest"
import {
  blindReason,
  checkLocal,
  checkRows,
  diagnose,
  judgeSite,
  readPlaces,
  reportText,
  runCheckup,
  siteText,
  unsuitableSite,
  type Evidence,
  type NetworkTiming,
  type SiteCheck,
} from "@/lib/net/checkup"
import { clearCache } from "@/lib/net/cache"
import type { Measurement } from "@/lib/net/globalping/types"

const timing = (name: string, median: number | null, extra: Partial<NetworkTiming> = {}) => ({
  name,
  host: `${name.toLowerCase()}.example`,
  samples: median === null ? [] : [median, median, median],
  sent: median === null ? 1 : 3,
  median,
  jitter: median === null ? null : 1,
  exact: false,
  ...extra,
})

const healthy: Evidence = {
  online: true,
  direct: [
    { name: "1.1.1.1", ok: true },
    { name: "8.8.8.8", ok: true },
  ],
  resolvers: [
    { name: "Cloudflare DNS", ok: true },
    { name: "Google DNS", ok: true },
  ],
  v4: { status: "found", ip: "203.0.113.7" },
  v6: { status: "none" },
  trace: { ip: "203.0.113.7", warp: false, gateway: false, postQuantum: true },
  networks: ["Cloudflare", "Google", "Fastly", "Wikipedia"].map((name) => timing(name, 20)),
}

const down = (name: string) => ({ name, ok: false })
const dead: Evidence = {
  online: true,
  direct: [down("1.1.1.1"), down("8.8.8.8")],
  resolvers: [down("Cloudflare DNS"), down("Google DNS")],
  v4: { status: "unknown" },
  v6: { status: "unknown" },
  trace: null,
}

const place = (reachable: boolean, status = 200) => ({
  id: String(Math.random()),
  from: "Ashburn, VA, United States",
  network: "Example (AS64496)",
  reachable,
  ...(reachable ? { status, ms: 80 } : { note: "Timed out" }),
})
const site = (part: Partial<SiteCheck>): SiteCheck => ({
  host: "example.com",
  scheme: "https",
  dns: { status: "found", addresses: ["104.20.23.154"] },
  here: { answer: "answers", ms: 40 },
  places: [place(true), place(true), place(true)],
  ...part,
})
const headline = (evidence: Evidence) => diagnose(evidence).headline

describe("the diagnosis names one culprit", () => {
  it("a healthy line, with ipv6 missing, is a healthy line", () => {
    expect(diagnose(healthy)).toMatchObject({ tone: "ok", headline: "Your connection works." })
  })

  it("no network at all", () => {
    expect(headline({ ...dead, online: false })).toBe("This device is offline.")
  })

  it("a network with nothing behind it, and a router that proves it on the desktop", () => {
    expect(headline(dead)).toContain("nothing on the internet answers")
    const local = {
      gateway: { ip: "192.168.1.1", sent: 5, received: 5, avg: 2 },
      dnsServers: [],
      adapters: [],
    }
    expect(headline({ ...dead, local })).toBe(
      "Your router works, but the internet behind it does not."
    )
  })

  it("dns, when addresses answer and no name does", () => {
    const evidence = { ...dead, direct: healthy.direct }
    expect(headline(evidence)).toBe("Your connection works, but DNS does not.")
    expect(checkRows(evidence, false, false).find((row) => row.id === "dns")?.mark).toBe("problem")
  })

  it("does not blame dns when only dns over https is blocked", () => {
    const evidence = { ...healthy, resolvers: dead.resolvers }
    expect(headline(evidence)).toBe("Your connection works.")
    expect(checkRows(evidence, false, false).find((row) => row.id === "dns")?.mark).toBe("note")
  })

  it("an imposter answer, and a sign-in page", () => {
    const direct = [{ name: "1.1.1.1", ok: false, imposter: true }, down("8.8.8.8")]
    expect(headline({ ...healthy, direct })).toContain("answers in place of real sites")
  })

  it("a sign-in page, which outranks the router that serves it", () => {
    const local = {
      gateway: { ip: "192.168.1.1", sent: 5, received: 5, avg: 2 },
      dnsServers: [],
      adapters: [],
      portal: true,
    }
    expect(headline({ ...dead, local })).toBe("This network wants you to sign in first.")
    // everything else works, so whatever swaps plain pages is no hotspot waiting for its form
    expect(headline({ ...healthy, local })).toContain("answers in place of real sites")
  })

  it("a blocker is not an outage", () => {
    const evidence = { ...dead, walled: true }
    expect(headline(evidence)).toBe("The internet works, but something blocks this check.")
    expect(checkRows(evidence, false, false).some((row) => row.mark === "problem")).toBe(false)
  })

  it("dns that answers while no ordinary request does", () => {
    const networks = healthy.networks!.map(({ name }) => timing(name, null))
    expect(diagnose({ ...healthy, networks })).toMatchObject({
      tone: "warning",
      headline: "Your connection works, but ordinary web requests fail.",
    })
  })

  it("ipv6 that swallows requests", () => {
    expect(headline({ ...healthy, v6: { status: "stalled" } })).toContain("IPv6 is broken")
  })

  it("one silent network, a slow line and an unsteady one", () => {
    const [first, ...rest] = healthy.networks!
    expect(headline({ ...healthy, networks: [timing("Google", null), ...rest] })).toBe(
      "Your connection works, but Google does not answer."
    )
    const slow = healthy.networks!.map(({ name }) => timing(name, 400))
    expect(headline({ ...healthy, networks: slow })).toContain("slow to respond")
    const lossy = [{ ...first, samples: [20], sent: 3 }, ...rest]
    expect(headline({ ...healthy, networks: lossy })).toContain("unsteady")
  })

  it("the router, when the desktop saw it drop pings on a slow line", () => {
    const local = {
      gateway: { ip: "192.168.1.1", sent: 5, received: 3, avg: 80 },
      dnsServers: [],
      adapters: [],
    }
    const networks = healthy.networks!.map(({ name }) => timing(name, 400))
    expect(headline({ ...healthy, networks, local })).toContain("link to your router is weak")
  })
})

describe("one site: everyone or only you", () => {
  const says = (part: Partial<SiteCheck>) => headline({ ...healthy, site: site(part) })
  const nowhere = [place(false), place(false), place(false)]
  const failed = { answer: "failed" } as const

  it("down for everyone", () => {
    expect(says({ here: failed, places: nowhere })).toBe(
      "Your connection works, but example.com is down for everyone."
    )
  })

  it("only you", () => {
    expect(says({ here: failed })).toBe("example.com is up, but not for you.")
  })

  it("up, which leaves the headline to the connection", () => {
    const result = diagnose({ ...healthy, site: site({}) })
    expect(result.headline).toBe("Your connection works.")
    expect(result.detail).toContain("example.com answers here and from 3 of 3 places.")
  })

  it("up here and not elsewhere", () => {
    expect(says({ places: [place(true), place(false), place(false)] })).toContain("not everywhere")
    expect(says({ places: nowhere })).toContain("not everywhere")
  })

  it("never blames the visitor when this page could not have seen an answer", () => {
    expect(says({ here: failed, blind: "it refuses requests made by other pages" })).toBe(
      "Your connection works, and example.com is up."
    )
    expect(judgeSite(site({ scheme: "http", here: { answer: "blocked" } })).kind).toBe("blind")
  })

  it("never calls a site down when nobody else could be asked", () => {
    expect(
      judgeSite(site({ here: failed, places: undefined, placesError: new Error("x") }))
    ).toEqual({ kind: "unknown", short: "No answer here, and the outside check could not run" })
    const lost = { ...place(false), lost: true }
    expect(judgeSite(site({ here: failed, places: [lost, lost, lost] })).kind).toBe("unknown")
    expect(says({ here: failed, places: [place(false), lost, lost] })).toContain("seems to be down")
    expect(judgeSite(site({ places: [place(true), place(true), lost] })).short).toBe(
      "Answers here and from 2 of 2 places"
    )
  })

  it("does not blame the visitor alone when others fail too", () => {
    expect(says({ here: failed, places: [place(true), place(false), place(false)] })).toBe(
      "Your connection works, but example.com answers only in some places."
    )
  })

  it("a public name with a private address is not down", () => {
    const dns = { status: "found", addresses: ["10.0.0.5"] } as const
    expect(says({ dns, here: failed, places: [] })).toContain("on a private network")
    expect(judgeSite(site({ dns, places: [] })).kind).toBe("up")
  })

  it("names the port when one was given", () => {
    expect(says({ port: 8443, here: failed, places: nowhere })).toBe(
      "Your connection works, but example.com:8443 gives nobody a web page."
    )
  })

  it("a missing name, a bad certificate, an error page and a site without https", () => {
    const missing = { status: "missing", addresses: [] } as const
    expect(says({ dns: missing, here: failed, places: [] })).toContain("does not exist in DNS")
    const empty = { status: "empty", addresses: [] } as const
    expect(says({ dns: empty, here: failed, places: [] })).toContain("example.com has no address")
    expect(says({ here: failed, certificate: "The certificate has expired" })).toContain(
      "browsers refuse example.com"
    )
    // a 503 may only be a site turning probes away, so it is not called down
    expect(says({ places: [place(true, 503), place(true, 502)] })).toContain(
      "answers with an error"
    )
    expect(says({ here: failed, places: nowhere, plainOnly: true })).toContain("without HTTPS")
  })

  it("a dead connection outranks the site", () => {
    expect(headline({ ...dead, site: site({ here: failed, places: nowhere }) })).toContain(
      "nothing on the internet answers"
    )
  })
})

describe("rows", () => {
  it("wait while running and never pass by default when cut short", () => {
    const started: Evidence = { online: true, site: { host: "example.com", scheme: "https" } }
    expect(checkRows(started, true, false).every((row) => row.mark === "waiting")).toBe(true)
    expect(checkRows(started, false, false).some((row) => row.mark === "ok")).toBe(false)
  })

  it("notices two services seeing two addresses", () => {
    const evidence = { ...healthy, trace: { ...healthy.trace!, ip: "198.51.100.9" } }
    const row = checkRows(evidence, false, false).find((one) => one.id === "between")
    expect(row).toMatchObject({ mark: "note" })
    expect(row?.text).toContain("198.51.100.9")
  })

  it("adds the router only on the desktop, and copies out as plain text", () => {
    expect(checkRows(healthy, false, false).map((row) => row.id)).not.toContain("router")
    expect(checkRows(healthy, false, true)[0]).toMatchObject({ id: "router", mark: "unknown" })
    const text = reportText({ ...healthy, site: site({}) }, false)
    expect(text).toMatch(/^Your connection works\./)
    expect(text).toContain("example.com from Ashburn, VA, United States: HTTP 200")
  })
})

describe("reading probes", () => {
  const probe = {
    continent: "EU",
    region: "Western Europe",
    country: "DE",
    state: null,
    city: "Falkenstein",
    asn: 24940,
    network: "Hetzner Online",
    latitude: 50,
    longitude: 12,
    tags: [],
    resolvers: [],
  }

  it("keeps an expired certificate apart from a failed connection", () => {
    const measurement = {
      results: [
        {
          probe,
          result: {
            status: "finished",
            statusCode: 200,
            headers: {},
            timings: { total: 239 },
            tls: { authorized: false, error: "CERT_HAS_EXPIRED" },
          },
        },
        {
          probe,
          result: {
            status: "failed",
            failureSource: "target",
            rawOutput: "Request timed out while establishing the TCP connection.",
          },
        },
        {
          probe,
          result: {
            status: "failed",
            failureSource: "internal",
            rawOutput: "The measurement timed out.",
          },
        },
        { probe, result: { status: "offline", rawOutput: "This probe is currently offline." } },
      ],
    } as unknown as Extract<Measurement, { type: "http" }>
    expect(readPlaces(measurement)).toMatchObject([
      { reachable: true, status: 200, note: "The certificate has expired" },
      { reachable: false, note: "Timed out" },
      { reachable: false, lost: true },
      { reachable: false, lost: true },
    ])
    expect(readPlaces(measurement)[1].lost).toBeUndefined()
  })

  it("knows when the browser would discard a good answer", () => {
    expect(blindReason({ "cross-origin-resource-policy": "same-origin" })).toContain("other pages")
    expect(blindReason({ location: "http://www.example.com/" })).toContain("plain http")
    expect(blindReason({ location: "https://www.example.com/" })).toBeUndefined()
    expect(blindReason({ "cross-origin-resource-policy": "cross-origin" })).toBeUndefined()
  })
})

describe("unsuitableSite", () => {
  it("explains private and bare addresses", () => {
    expect(unsuitableSite("192.168.1.1")).toContain("private")
    expect(unsuitableSite("8.8.8.8")).toContain("Ping & Traceroute")
    expect(unsuitableSite("2606:4700::1111")).toContain("Ping & Traceroute")
    expect(unsuitableSite("nas.private")).toContain("only your network knows")
    expect(unsuitableSite("example.com")).toBeNull()
  })

  it("keeps only the site of what was typed", () => {
    expect(siteText({ host: "example.com", port: 8443, scheme: "https" })).toBe("example.com:8443")
    expect(siteText({ host: "example.com", scheme: "http" })).toBe("http://example.com")
  })
})

describe("runCheckup", () => {
  afterEach(() => vi.unstubAllGlobals())

  const run = async (answer: (url: URL) => Response | Promise<Response>) => {
    clearCache()
    vi.stubGlobal("window", { location: { href: "https://netdash.example/", protocol: "https:" } })
    vi.stubGlobal("fetch", async (input: string) => answer(new URL(input)))
    const { signal } = new AbortController()
    return runCheckup(null, { signal, update: () => {}, desktop: false })
  }
  const refuse = () => {
    throw new TypeError("Failed to fetch")
  }

  it("tells a blocker from a dead line by asking its own site", async () => {
    const evidence = await run((url) =>
      url.host === "netdash.example" ? new Response("icon") : refuse()
    )
    expect(evidence).toMatchObject({ walled: true, v4: { status: "unknown" } })
    expect(await run(refuse)).toMatchObject({ walled: false })
  })

  it("does not take an answer cut short for somebody else's answer", async () => {
    const cut = () => {
      const body = new ReadableStream({
        pull: (controller) => controller.error(new TypeError("network error")),
      })
      return new Response(body, { headers: { "content-type": "application/json" } })
    }
    const { direct } = await run((url) => (url.host === "1.1.1.1" ? cut() : refuse()))
    expect(direct?.[0]).toEqual({ name: "1.1.1.1", ok: false })
    const page = await run((url) =>
      url.host === "1.1.1.1" ? new Response("<html>Sign in</html>") : refuse()
    )
    expect(page.direct?.[0]).toEqual({ name: "1.1.1.1", ok: false, imposter: true })
    expect(diagnose(page).headline).toContain("answers in place of real sites")
  })
})

describe("checkLocal", () => {
  const { signal } = new AbortController()
  const replies: Record<string, unknown> = {
    interfaces: {
      interfaces: [
        {
          name: "Wi-Fi",
          mac: "00:00:5E:00:53:01",
          internal: false,
          addresses: [
            { address: "192.168.1.20", prefix: 24, family: 4, scope: "private" },
            { address: "fe80::1", prefix: 64, family: 6, scope: "link-local" },
          ],
        },
        { name: "lo", mac: "", internal: true, addresses: [] },
      ],
      dnsServers: ["192.168.1.1"],
      gateway: "192.168.1.1",
    },
    ping: { ip: "192.168.1.1", sent: 2, received: 2, replies: [{ ms: 2 }, { ms: 4 }] },
    dns: { ms: 9, status: "NOERROR" },
    http: { hops: [{ status: 302 }] },
  }

  it("reads the router, its dns and a sign-in page", async () => {
    const run = (async (op: string) => replies[op]) as unknown as Parameters<typeof checkLocal>[1]
    expect(await checkLocal(signal, run)).toEqual({
      gateway: { ip: "192.168.1.1", sent: 2, received: 2, avg: 3 },
      dnsServers: [{ server: "192.168.1.1", ok: true, ms: 9 }],
      adapters: [{ name: "Wi-Fi", addresses: ["192.168.1.20/24"] }],
      portal: true,
    })
  })

  it("does not call a dns server that answers with a failure a working one", async () => {
    const run = (async (op: string) =>
      op === "dns" ? { ms: 9, status: "SERVFAIL" } : replies[op]) as unknown as Parameters<
      typeof checkLocal
    >[1]
    expect((await checkLocal(signal, run)).dnsServers[0].ok).toBe(false)
  })

  it("does not claim a sign-in page when the request itself failed", async () => {
    const run = (async (op: string) => {
      if (op === "interfaces") return replies.interfaces
      throw new Error("no route")
    }) as unknown as Parameters<typeof checkLocal>[1]
    const local = await checkLocal(signal, run)
    expect(local.portal).toBeUndefined()
    expect(local.dnsServers).toEqual([{ server: "192.168.1.1", ok: false }])
  })
})
