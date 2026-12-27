import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import { lookUpAll } from "@/components/tools/lookup/bulk-rows"
import { neighbours, roasOf } from "@/lib/net/providers/bgpkit"
import { rankVulns, shodanExposure } from "@/lib/net/providers/internetdb"
import { exchangePorts, peeringNetwork } from "@/lib/net/providers/peeringdb"
import { abuseContacts } from "@/lib/net/providers/abuse"
import { asOverview, ripestat, routeOf } from "@/lib/net/providers/ripestat"
import { hedge, limiter } from "@/lib/net/providers/shared"
import { torStatus } from "@/lib/net/providers/tor"
import { parseTarget } from "@/lib/net/target"
import { reverseNames } from "@/lib/reverse-dns"

type Answer = { status?: number; body: unknown }

// answers by the first pattern that matches the url, and records what was asked
function serve(routes: [RegExp, Answer | "down"][]) {
  const asked: { url: string; headers: Record<string, string> }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      asked.push({ url, headers: (init.headers ?? {}) as Record<string, string> })
      const answer = routes.find(([pattern]) => pattern.test(url))?.[1]
      if (!answer || answer === "down") throw new TypeError("Failed to fetch")
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
    })
  )
  return asked
}

const doh = (type: number, ...data: string[]) => ({
  body: {
    Status: data.length > 0 ? 0 : 3,
    Answer: data.map((value) => ({ name: "x", type, TTL: 60, data: value })),
  },
})

beforeEach(() => clearCache())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("limiter", () => {
  it("never runs more than its size at once", async () => {
    const slot = limiter(2)
    let running = 0
    let most = 0
    const job = async () => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 2))
      running--
    }
    await Promise.all(Array.from({ length: 7 }, () => slot(job)))
    expect(most).toBe(2)
  })

  it("lets an aborted job leave the queue without running", async () => {
    const slot = limiter(1)
    let release = () => {}
    const first = slot(() => new Promise<void>((resolve) => (release = resolve)))
    const controller = new AbortController()
    const waiting = vi.fn(async () => {})
    const second = slot(waiting, controller.signal)
    controller.abort()
    await expect(second).rejects.toThrow()
    release()
    await first
    expect(waiting).not.toHaveBeenCalled()
  })
})

describe("hedge", () => {
  it("does not touch the backup when the first source is quick", async () => {
    const backup = vi.fn(async () => "backup")
    await expect(hedge(async () => "first", backup)).resolves.toBe("first")
    expect(backup).not.toHaveBeenCalled()
  })

  it("asks the backup when the first source is slow, and takes the first answer", async () => {
    vi.useFakeTimers()
    const answer = hedge(
      () => new Promise<string>(() => {}),
      async () => "backup"
    )
    await vi.advanceTimersByTimeAsync(2500)
    await expect(answer).resolves.toBe("backup")
  })

  it("reports the first source's failure when both fail", async () => {
    await expect(
      hedge(
        () => Promise.reject(new Error("first")),
        () => Promise.reject(new Error("second"))
      )
    ).rejects.toThrow("first")
  })
})

describe("ripestat", () => {
  it("treats an error envelope with http 200 as a failure", async () => {
    serve([[/network-info/, { body: { status: "error", messages: [["error", "bad resource"]] } }]])
    await expect(ripestat("network-info", { resource: "x" })).rejects.toThrow("bad resource")
  })

  it("asks for the whole answer, which a browser is refused by default for a busy block", async () => {
    const data = { data_overload_warning: true }
    serve([
      [/data_overload_limit=ignore/, { body: { status: "ok", data: { records: 2349 } } }],
      [/stat\.ripe\.net/, { body: { status: "warning", messages: [], data } }],
    ])
    await expect(ripestat("whois", { resource: "12.0.0.0/8" })).resolves.toEqual({ records: 2349 })
  })

  it("leaves the registry's own desk out of the abuse contacts abusix lists", async () => {
    serve([
      [/stat\.ripe\.net/, "down"],
      [/abuse-contacts\.abusix/, doh(16, '"abuse@att.net,hostmaster@arin.net"')],
    ])
    await expect(abuseContacts("12.0.0.0/8")).resolves.toEqual(["abuse@att.net"])
  })

  it("falls back to team cymru, and sends nothing but a safelisted header", async () => {
    const asked = serve([
      [/stat\.ripe\.net/, "down"],
      [/8\.8\.8\.8\.origin\.asn/, doh(16, '"15169 | 8.8.8.0/24 | US | arin | 2023-12-28"')],
      [/as15169\.asn/i, doh(16, '"15169 | US | arin | 2000-03-30 | GOOGLE - Google LLC, US"')],
    ])
    await expect(routeOf("8.8.8.8")).resolves.toEqual({
      prefix: "8.8.8.0/24",
      origins: [{ asn: 15169, holder: { handle: "GOOGLE", name: "Google LLC" } }],
      related: [],
      source: "Team Cymru",
    })
    for (const { headers } of asked) {
      expect(Object.keys(headers).filter((name) => name !== "Accept")).toEqual([])
    }
  })

  it("does not call a wide block unannounced because cymru only knows one address in it", async () => {
    serve([
      [/stat\.ripe\.net/, "down"],
      [/origin\.asn/, doh(16, "3356 | 8.0.0.0/12 | US | arin | 1992-12-01")],
      [/\.asn\.cymru/, doh(16)],
    ])
    await expect(routeOf("8.0.0.0/9")).rejects.toThrow()
  })

  it("keeps not announced apart from could not check", async () => {
    serve([
      [
        /prefix-overview/,
        {
          body: {
            status: "ok",
            data: {
              resource: "198.97.0.1",
              announced: false,
              asns: [],
              related_prefixes: [],
            },
          },
        },
      ],
    ])
    await expect(routeOf("198.97.0.1")).resolves.toMatchObject({ prefix: null, origins: [] })
    serve([])
    clearCache()
    await expect(routeOf("198.97.0.1")).rejects.toThrow()
  })

  it("knows an unassigned number from the empty holder", async () => {
    serve([[/as-overview/, { body: { status: "ok", data: { holder: "", announced: false } } }]])
    await expect(asOverview(400000)).resolves.toEqual({
      asn: 400000,
      holder: null,
      announced: false,
    })
  })
})

describe("bgpkit relationships", () => {
  it("finds a network's providers by asking where it is the customer", async () => {
    const row = {
      other_asn: 3356,
      relation: "downstream",
      families: [{ family: 4, adj_paths: 10 }],
    }
    const asked = serve([
      [/as2rel/, { body: { total: 26, data: [row], meta: { snapshot_date: "2026-12-23" } } }],
    ])
    await expect(neighbours(36692, "providers")).resolves.toEqual({
      total: 26,
      date: "2026-12-23",
      list: [{ asn: 3356, paths: 10, v4: true, v6: false }],
    })
    await neighbours(36692, "customers")
    expect(asked.map(({ url }) => new URL(url).searchParams.get("role"))).toEqual([
      "customer",
      "provider",
    ])
  })
})

describe("bgpkit roas", () => {
  const page = (total: number, prefix: string) => ({
    body: { total, data: [{ prefix, asn: 64500, max_len: 24 }] },
  })

  it("reads every page of a long list", async () => {
    const asked = serve([
      [/page=0/, page(2100, "192.0.2.0/24")],
      [/page=1/, page(2100, "198.51.100.0/24")],
      [/page=2/, page(2100, "203.0.113.0/24")],
    ])
    const { roas, complete } = await roasOf(64500)
    expect(asked).toHaveLength(3)
    expect(roas).toHaveLength(3)
    expect(complete).toBe(true)
  })

  it("says so when a page is missing or the list is too long to read", async () => {
    serve([[/page=0/, page(1500, "192.0.2.0/24")]])
    await expect(roasOf(64500)).resolves.toMatchObject({ complete: false })
    clearCache()
    const asked = serve([[/roas/, page(50_000, "192.0.2.0/24")]])
    await expect(roasOf(64500)).resolves.toMatchObject({ complete: false })
    expect(asked).toHaveLength(8)
  })
})

describe("bulk rows", () => {
  const rows = async (...inputs: string[]) => {
    const targets = inputs.map((input) => parseTarget(input)!)
    return lookUpAll(targets, new AbortController().signal, () => {})
  }

  it("does not describe a block by the route of its first address", async () => {
    // cymru only names the narrowest route at 12.0.0.0, though at&t announces the whole /8
    const narrow = doh(16, "6269 | 12.0.0.0/22 | US | arin | 1983-08-23")
    const overview = (data: object) => ({ body: { status: "ok", data } })
    const whole = { asn: 7018, holder: "ATT-INTERNET4 - AT&T Enterprises, LLC" }
    serve([
      [/origin\.asn/, narrow],
      [/12\.0\.0\.0%2F8/, overview({ resource: "12.0.0.0/8", announced: true, asns: [whole] })],
      [/12\.0\.0\.0%2F16/, overview({ resource: "12.0.0.0/16", announced: false, asns: [] })],
    ])
    const [wide, none, inside] = await rows("12.0.0.0/8", "12.0.0.0/16", "12.0.1.0/24")
    expect(wide).toMatchObject({ asns: [7018], prefix: "12.0.0.0/8", note: null })
    expect(none).toMatchObject({ asns: [], prefix: null, note: "Not announced as a whole" })
    expect(inside).toMatchObject({ asns: [6269], prefix: "12.0.0.0/22" })
  })

  it("asks the registry about an as number ripestat has no name for yet", async () => {
    const nameless = { body: { status: "ok", data: { holder: "", announced: false } } }
    const record = { startAutnum: 154081, endAutnum: 154081, name: "NEWCO-AS-AP" }
    serve([
      [/as-overview/, nameless],
      [/autnum\/154081/, { body: record }],
      [/as154081/i, doh(16, "154081 | IN | apnic | 2026-12-22 | NEWCO-AS-AP New Co, IN")],
      [/autnum\/400000/, { status: 404, body: {} }],
      [/as400000/i, doh(16, "400000 |  | arin |  | ")],
      [/autnum\/155215/, { body: { startAutnum: 151553, endAutnum: 155648 } }],
      [/as155215/i, doh(16, "155215 | ID | apnic | 2026-12-01 | ")],
    ])
    const [named, free, unnamed] = await rows("AS154081", "AS400000", "AS155215")
    expect(named).toMatchObject({ asns: [154081], holder: "NEWCO-AS-AP", country: "India" })
    expect(free).toMatchObject({ asns: [], state: "done", note: "Not assigned" })
    expect(unnamed).toMatchObject({ asns: [155215], holder: null, note: null, state: "done" })
  })

  it("keeps a broken zone apart from a name without an address", async () => {
    serve([
      [/broken\.example/, { body: { Status: 2 } }],
      [/empty\.example/, { body: { Status: 0 } }],
    ])
    const [broken, empty] = await rows("broken.example.com", "empty.example.com")
    expect(broken.state).toBe("failed")
    expect(empty).toMatchObject({ state: "done", note: "No address in DNS" })
  })

  it("looks up the ipv4 address a mapped one carries", async () => {
    serve([
      [/8\.8\.8\.8\.origin/, doh(16, "15169 | 8.8.8.0/24 | US | arin | 2023-12-28")],
      [/as15169/, doh(16, "15169 | US | arin | 2000-03-30 | GOOGLE - Google LLC, US")],
    ])
    const [row] = await rows("::ffff:8.8.8.8")
    expect(row).toMatchObject({ address: "8.8.8.8", asns: [15169], holder: "Google LLC" })
  })
})

describe("peeringdb", () => {
  it("reads the 404 for a network without an entry as no entry", async () => {
    serve([[/peeringdb/, { status: 404, body: { data: [], meta: { error: "Entity not found" } } }]])
    await expect(peeringNetwork(64500)).resolves.toBeNull()
    clearCache()
    serve([[/peeringdb/, { status: 429, body: {} }]])
    await expect(peeringNetwork(64500)).rejects.toMatchObject({ kind: "rate-limited" })
  })

  it("never sends a request it could answer with the whole table", async () => {
    const asked = serve([[/peeringdb/, { body: { data: [] } }]])
    await expect(exchangePorts(Number.NaN)).resolves.toEqual([])
    expect(asked).toHaveLength(0)
    await exchangePorts(3333)
    await exchangePorts(3333)
    expect(asked).toHaveLength(1)
    expect(asked[0].url).toContain("asn=3333")
  })
})

describe("internetdb", () => {
  it("reads 404 as no data and anything else as a failure", async () => {
    serve([[/internetdb/, { status: 404, body: { detail: "No information available" } }]])
    await expect(shodanExposure("198.97.0.1")).resolves.toBeNull()
    serve([[/internetdb/, { status: 429, body: {} }]])
    await expect(shodanExposure("198.97.0.2")).rejects.toMatchObject({ kind: "rate-limited" })
  })
})

describe("vulnerability ranking", () => {
  it("keeps no score apart from a score that could not be read", async () => {
    serve([
      [/epss/, { body: { data: [{ cve: "CVE-2021-44228", epss: "0.99" }] } }],
      [/kev/, "down"],
    ])
    await expect(rankVulns(["CVE-2021-44228", "CVE-2020-0001"])).resolves.toEqual([
      { id: "CVE-2021-44228", exploited: null, likelihood: 0.99 },
      { id: "CVE-2020-0001", exploited: null, likelihood: "none" },
    ])
    serve([[/kev/, { body: { vulnerabilities: [] } }]])
    await expect(rankVulns(["CVE-2020-0002"])).resolves.toEqual([
      { id: "CVE-2020-0002", exploited: false, likelihood: null },
    ])
  })
})

describe("tor", () => {
  it("falls back to the exit list, which cannot rule out other relays", async () => {
    serve([
      [/onionoo/, "down"],
      [/dnsel/, doh(1)],
    ])
    await expect(torStatus("185.220.101.200")).resolves.toEqual({ role: "not-exit", relays: [] })
    clearCache()
    await expect(torStatus("2a0b:f4c2::4")).rejects.toThrow()
  })
})

describe("reverse names", () => {
  it("checks that each name points back", async () => {
    serve([
      [/in-addr/, doh(12, "dns.google.", "fake.example.")],
      [/dns\.google&/, doh(1, "8.8.8.8")],
      [/fake\.example/, doh(1, "192.0.2.1")],
    ])
    await expect(reverseNames("8.8.8.8")).resolves.toEqual([
      { name: "dns.google", confirmed: true },
      { name: "fake.example", confirmed: false },
    ])
  })

  it("lists every name, also the ones it does not check", async () => {
    const all = Array.from({ length: 12 }, (_, at) => `h${at}.example.`)
    serve([
      [/in-addr/, doh(12, ...all)],
      [/h\d+\.example/, doh(1, "8.8.8.8")],
    ])
    const names = await reverseNames("8.8.8.8")
    expect(names.map(({ name }) => `${name}.`)).toEqual(all)
    expect(names.filter(({ confirmed }) => confirmed === null)).toHaveLength(4)
  })

  it("does not say a name points elsewhere when its zone is broken", async () => {
    serve([
      [/in-addr/, doh(12, "host.example.")],
      [/host\.example/, { body: { Status: 2 } }],
    ])
    await expect(reverseNames("8.8.8.8")).resolves.toEqual([
      { name: "host.example", confirmed: null },
    ])
  })
})
