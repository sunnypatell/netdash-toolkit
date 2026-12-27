import { afterEach, describe, expect, it, vi } from "vitest"
import { clearCache } from "@/lib/net/cache"
import {
  lossMatters,
  pingFromPlaces,
  pingOutcome,
  pingText,
  readPingTarget,
  summarizePing,
  traceFromPlace,
  traceText,
  type PathHop,
  type PingRow,
} from "@/lib/net/ping"

describe("readPingTarget", () => {
  it.each([
    ["example.com", "example.com"],
    ["https://example.com:8443/a?b", "example.com"],
    ["2606:4700::1", "2606:4700::1"],
  ])("lets probes ask about %s", (text, host) =>
    expect(readPingTarget(text)).toMatchObject({ host, hidden: null })
  )

  // a public probe would fail on these, and its result would publish the name
  it.each([
    ["nas", "nas"],
    ["http://Printer:631/ipp", "printer"],
    ["nas.local", "nas.local"],
    ["build.corp", "build.corp"],
    ["192.168.1.1", "192.168.1.1"],
    ["fe80::1%12", "fe80::1%12"],
  ])("keeps %s on this device", (text, host) => {
    expect(readPingTarget(text)).toMatchObject({ host, hidden: expect.any(String) })
  })

  it.each(["", "a b", "10", "10.0.0.0/8", "http://", "-c", "a_b"])("refuses %j", (text) =>
    expect(readPingTarget(text)).toBeNull()
  )

  it("keeps the port for a tcp ping", () => {
    expect(readPingTarget("example.com:8443")?.port).toBe(8443)
    expect(readPingTarget("nas:8080")?.port).toBe(8080)
  })
})

describe("pingOutcome", () => {
  const row = (avg: number | null, extra: Partial<PingRow> = {}): PingRow => ({
    id: String(avg),
    from: "Somewhere",
    network: "",
    latitude: 1,
    longitude: 1,
    avg,
    min: avg,
    max: avg,
    loss: avg === null ? 100 : 0,
    ...extra,
  })
  const ask = { host: "example.com", protocol: "icmp", world: true } as const
  const say = (rows: PingRow[], complete = true, over = {}) =>
    pingText(pingOutcome({ ...ask, ...over }, rows, complete))

  it("counts the places that answered", () => {
    expect(say([row(10), row(20), row(30)])).toBe(
      "example.com answers from all 3 places, median 20 ms."
    )
    expect(say([row(10), row(null)])).toBe("example.com answers from 1 of 2 places, median 10 ms.")
    expect(say([row(1, { latitude: undefined })])).toBe(
      "example.com answers from this device in 1.0 ms."
    )
  })

  it("never turns a probe that could not run into silence", () => {
    const failure = "The name does not resolve"
    expect(say([row(null, { failure }), row(null, { failure })])).toBe(
      "No result for example.com. The name does not resolve."
    )
    expect(say([row(10), row(null, { failure })])).toBe(
      "example.com answers from the one place in 10 ms. 1 more could not run the test."
    )
  })

  it("suggests what is left to try", () => {
    expect(say([row(null)])).toMatch(/try TCP/)
    expect(say([row(null)], true, { protocol: "tcp" })).toMatch(/firewall/)
    expect(say([row(null)], true, { world: false })).toMatch(/port scan/)
  })

  it("does not call a stopped test a finished one", () => {
    expect(say([row(null, { pending: true })], false)).toBe("Stopped before a reply came.")
    expect(say([row(5, { pending: true, latitude: undefined })], false)).toBe(
      "example.com answered from this device before the stop, in 5.0 ms."
    )
    expect(say([row(10), row(12), row(null, { pending: true })], false)).toMatch(
      /^example.com answered from all 2 places before the stop, median 11 ms/
    )
  })
})

describe("summarizePing", () => {
  const rows = (places: [number, number, number][], ip = (_: number) => "192.0.2.1") =>
    places.map(([latitude, longitude, avg], at): PingRow => ({
      id: String(at),
      from: "Somewhere",
      network: "",
      latitude,
      longitude,
      ip: ip(at),
      avg,
      min: avg,
      max: avg,
      loss: 0,
    }))

  // falkenstein, roubaix, amsterdam and london to one server in frankfurt
  it("does not call one server with close neighbours anycast", () => {
    const near: [number, number, number][] = [
      [50.48, 12.37, 5.7],
      [50.69, 3.17, 9],
      [52.37, 4.89, 16],
      [51.51, -0.13, 18],
    ]
    expect(summarizePing(rows(near)).anycast).toBe(false)
  })

  it("needs one address answering faster than light allows from one place", () => {
    const far: [number, number, number][] = [
      [40.7, -74, 5],
      [50.1, 8.7, 5],
      [1.35, 103.8, 5],
      [-33.9, 151.2, 5],
    ]
    expect(summarizePing(rows(far)).anycast).toBe(true)
    expect(summarizePing(rows(far, (at) => `192.0.2.${at}`)).anycast).toBe(false)
  })
})

describe("a name with nothing but an ipv6 address", () => {
  const { signal } = new AbortController()
  const ip = "2001:db8::1"
  const stats = { min: 9, avg: 10, max: 11, total: 4, rcv: 4, drop: 0, loss: 0 }
  const finished = {
    status: "finished",
    rawOutput: "",
    resolvedAddress: ip,
    stats,
    hops: [{ resolvedAddress: ip, resolvedHostname: ip, asn: [], stats }],
  }
  const failed = { status: "failed", rawOutput: "ENODATA v6.example", hops: [] }
  const waiting = { status: "in-progress", rawOutput: "" }

  let versions: (number | undefined)[] = []
  const serve = () => {
    versions = []
    clearCache()
    vi.useFakeTimers()
    const polls = new Map<string, number>()
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const { type, measurementOptions } = JSON.parse(String(init.body))
        versions.push(measurementOptions.ipVersion)
        const id = `${type}-${measurementOptions.ipVersion ?? 4}`
        return Response.json({ id, probesCount: 2 }, { status: 202 })
      }
      const id = url.split("/").at(-1)!
      const [type, version] = id.split("-")
      const done = version === "6" ? finished : failed
      // one place reports a poll later than the other
      const late = polls.get(id) ? done : waiting
      polls.set(id, 1)
      return Response.json({
        id,
        type,
        status: late === waiting ? "in-progress" : "finished",
        results: [done, late].map((result, asn) => ({
          probe: { country: "DE", city: "Berlin", state: null, network: "Example", asn },
          result,
        })),
      })
    })
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("is pinged over ipv6, and never shown as a name that does not resolve", async () => {
    serve()
    const shown: PingRow[] = []
    const request = { host: "v6.example", places: ["DE"], protocol: "icmp", port: 443 } as const
    const run = pingFromPlaces(request, signal, (rows) => shown.push(...rows))
    await vi.runAllTimersAsync()
    const { id, rows } = await run
    expect(id).toBe("ping-6")
    expect(rows.map((entry) => [entry.ip, entry.avg])).toEqual([
      [ip, 10],
      [ip, 10],
    ])
    expect(shown).not.toEqual([])
    expect(shown.flatMap(({ failure }) => failure ?? [])).toEqual([])
    expect(versions).toEqual([undefined, 6])
  })

  it("is traced over ipv6", async () => {
    serve()
    const run = traceFromPlace("v6.example", "DE", "tcp", signal)
    await vi.runAllTimersAsync()
    expect(await run).toMatchObject({ ip, reached: true })
    expect(versions).toEqual([undefined, 6])
  })
})

describe("paths", () => {
  const hop = (at: number, ip: string | null, loss = 0): PathHop => ({
    hop: at,
    ip,
    avg: 1,
    best: 1,
    worst: 1,
    loss,
    sent: 3,
  })
  const path = { from: "this device", ip: null, reached: false }
  const hops = [hop(1, "192.0.2.1"), hop(2, null, 100)]

  it("tells a stopped trace from one whose replies stop", () => {
    expect(traceText({ ...path, hops }, "example.com", false)).toBe("Stopped at hop 1")
    expect(traceText({ ...path, hops }, "example.com", true)).toMatch(/^Replies stop after hop 1/)
    expect(traceText({ ...path, hops, reached: true }, "example.com", true)).toBe(
      "Reached example.com in 2 hops"
    )
  })

  it("blames loss only when it lasts to the end", () => {
    const lossy = [hop(1, "192.0.2.1", 40), hop(2, "192.0.2.2", 30), hop(3, "192.0.2.3", 20)]
    expect(lossMatters(lossy, 0)).toBe(true)
    expect(lossMatters([...lossy, hop(4, "192.0.2.4")], 0)).toBe(false)
  })
})
