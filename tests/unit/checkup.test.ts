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
    expect(result.headline).toBe("Your connection works, and example.com is up.")
    expect(result.detail).toContain("example.com answers here and from 3 of 3 places.")
    expect(headline({ ...healthy, v6: { status: "stalled" }, site: site({}) })).toContain("IPv6")
  })

  it("blames the test machine, not the site, when one of three hears nothing", () => {
    const silent = { ...place(false), failure: "silence" } as const
    const { tone, headline, detail } = diagnose({
      ...healthy,
      site: site({ places: [silent, place(true), place(true), { ...place(true), again: true }] }),
    })
    expect({ tone, headline }).toEqual({
      tone: "ok",
      headline: "Your connection works, and example.com is up.",
    })
    expect(detail).toContain(
      "answers here and from 3 of 4 places. One test machine, in Ashburn, VA, United States, got no answer, often because of its own connection. A second one in the same country got through."
    )
    const twice = { ...silent, again: true }
    expect(
      diagnose({
        ...healthy,
        site: site({ places: [silent, place(true), place(true), twice] }),
      }).detail
    ).toBe(
      "Answers here, but from only 2 of 4 places. Both test machines that failed are in one country, so it may be blocked or hard to reach there."
    )
  })

  // ok, timeout, refused, name not found, error page
  const answers = {
    o: place(true),
    t: { ...place(false), failure: "silence" },
    r: { ...place(false), failure: "refused" },
    n: { ...place(false), failure: "name" },
    e: place(true, 503),
  } as const
  const up = "ok: Your connection works, and example.com is up."
  const patchy = "warning: Your connection works, but example.com answers only in some places."
  const partly = "warning: Your connection works, but example.com gives an error in some places."
  const broken = "warning: Your connection works, but example.com answers with an error."
  const here = "warning: example.com works for you, but not everywhere."
  const you = "problem: example.com is up, but not for you."
  const all = "problem: Your connection works, but example.com is down for everyone."
  const maybe = "problem: Your connection works, but example.com seems to be down."
  it.each([
    ["answers", { ooo: up, too: up, roo: here, noo: here, eoo: partly }],
    ["answers", { tto: here, rno: here, eeo: partly, ttt: here, nnn: here, eee: broken }],
    ["failed", { ooo: you, too: you, roo: patchy, noo: patchy, eoo: patchy }],
    ["timeout", { tto: patchy, rno: patchy, eeo: patchy, ttt: all, rrr: all, nnn: all }],
    ["failed", { eee: broken, t: maybe, r: maybe }],
    ["blocked", { ooo: up, too: up, roo: patchy, tto: patchy, eoo: partly, ttt: maybe }],
  ] as const)("your browser %s, and the places %j", (answer, wanted) => {
    const said = Object.keys(wanted).map((mix) => {
      const places = [...mix].map((one) => answers[one as keyof typeof answers])
      const { tone, headline } = diagnose({ ...healthy, site: site({ here: { answer }, places }) })
      return [mix, `${tone}: ${headline}`]
    })
    expect(Object.fromEntries(said)).toEqual(wanted)
  })

  it("says that the name is the trouble when every failure is about the name", () => {
    const { n, t } = answers
    const detail = (places: SiteCheck["places"]) =>
      diagnose({ ...healthy, site: site({ here: failed, places }) }).detail
    expect(detail([n, n, n])).toContain("its DNS is the likely cause")
    expect(detail([n, answers.o, answers.o])).toContain("the name gave no usable address")
    expect(detail([n, t, t])).not.toContain("DNS")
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
    expect(text).toMatch(/^Your connection works, and example\.com is up\./)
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
      { reachable: false, note: "Timed out", failure: "silence" },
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

  const run = async (
    answer: (url: URL, init?: RequestInit) => Response | Promise<Response>,
    target: Parameters<typeof runCheckup>[0] = null
  ) => {
    clearCache()
    vi.stubGlobal("window", { location: { href: "https://netdash.example/", protocol: "https:" } })
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      answer(new URL(input), init)
    )
    const { signal } = new AbortController()
    return runCheckup(target, { signal, update: () => {}, desktop: false })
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

  it("asks one more probe in a country where the only one heard nothing", async () => {
    const ok = {
      status: "finished",
      statusCode: 200,
      headers: {},
      timings: { total: 90 },
      tls: { authorized: true },
    }
    const failed = (rawOutput: string) => ({ status: "failed", failureSource: "target", rawOutput })
    const silent = failed("Request timed out while establishing the TCP connection.")
    const from = (country: string, asn: number, result: object) => ({
      probe: { country, asn, city: "Somewhere", state: null, network: "Example", latitude: asn },
      result,
    })
    const ask = async (first: object, second: object, asn = 2) => {
      const asked: string[][] = []
      const { site } = await run(
        (url, init) => {
          if (url.host === "example.com") return new Response()
          if (url.host === "1.1.1.1") return Response.json({ Status: 0 })
          if (url.host !== "api.globalping.io") return refuse()
          if (init?.method === "POST") {
            const { locations } = JSON.parse(String(init.body)) as {
              locations: { country: string }[]
            }
            asked.push(locations.map(({ country }) => country))
            return Response.json({ id: String(asked.length), probesCount: 1 }, { status: 202 })
          }
          const results = url.pathname.endsWith("/1")
            ? [from("US", 1, first), from("DE", 3, ok), from("SG", 4, ok)]
            : [from("US", asn, second)]
          return Response.json({ id: "1", type: "http", status: "finished", results })
        },
        { host: "example.com" }
      )
      return { asked, heard: site?.places?.map((place) => place.failure ?? "ok") }
    }
    expect(await ask(silent, ok)).toEqual({
      asked: [["US", "DE", "SG"], ["US"]],
      heard: ["silence", "ok", "ok", "ok"],
    })
    // the same machine again proves nothing
    expect((await ask(silent, silent, 1)).heard).toEqual(["silence", "ok", "ok"])
    const refused = await ask(failed("connect ECONNREFUSED 192.0.2.1:443"), ok)
    expect(refused).toEqual({ asked: [["US", "DE", "SG"]], heard: ["refused", "ok", "ok"] })
    expect((await ask(failed("queryA ENOTFOUND example.com"), ok)).heard?.[0]).toBe("name")
  })

  it("asks probes over ipv6 for a site with nothing but an ipv6 address", async () => {
    const asked = async (type: number, data: string) => {
      const options: { ipVersion?: number }[] = []
      await run(
        (url, init) => {
          if (url.searchParams.get("name") === "example.com") {
            const Answer = [{ name: "example.com", type, TTL: 60, data }]
            const mine = url.searchParams.get("type") === (type === 28 ? "AAAA" : "A")
            return Response.json({ Status: 0, Answer: mine ? Answer : [] })
          }
          if (url.host !== "api.globalping.io") return refuse()
          if (init?.method === "POST") {
            options.push(JSON.parse(String(init.body)).measurementOptions)
          }
          return Response.json({ id: "1", type: "http", status: "finished", results: [] })
        },
        { host: "example.com" }
      )
      return options.map(({ ipVersion }) => ipVersion)
    }
    expect(await asked(28, "2606:4700::1111")).toEqual([6])
    expect(await asked(1, "1.1.1.1")).toEqual([undefined])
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
