import { describe, expect, it } from "vitest"
import { NetError } from "@/lib/net/request"
import {
  FIRST_BYTES,
  HISTORY_MAX,
  PLANS,
  cityOf,
  describeSpeedError,
  formatMbps,
  gradeFor,
  isLowerBound,
  isSettled,
  jitter,
  loadFrom,
  loadedLatency,
  loadSentence,
  nextSize,
  parseHistory,
  percentile,
  planBytes,
  ratesOver,
  recordOf,
  resultText,
  sampleRows,
  serverFromMeta,
  serverFromTrace,
  serverTime,
  streamsFor,
  summarize,
  topSpeed,
  trendSentence,
  usesFor,
  verdict,
  type Load,
  type Rate,
  type SpeedRecord,
  type SpeedRun,
  type Transfer,
} from "@/lib/net/speed"

// server-timing as speed.cloudflare.com sent it on 24 dec 2026
const SERVER_TIMING =
  'cfSpeedEdge;dur=3, cfSpeedWorker;dur=12, cfL4;desc="?proto=TCP&rtt=7932&min_rtt=7734&delivery_rate=467331&ts=30&x=0"'

const META = {
  hostname: "speed.cloudflare.com",
  clientIp: "192.0.2.10",
  httpProtocol: "HTTP/1.1",
  asn: 64500,
  asOrganization: "EXAMPLE-FIBRE",
  country: "CA",
  city: "Toronto",
  colo: { iata: "YYZ", lat: 43.6772, lon: -79.6306, cca2: "CA", city: "Toronto" },
}

const steady = (mbps: number, count = 20): Rate[] =>
  Array.from({ length: count }, (_, i) => ({ at: (i + 1) * 250, mbps }))

const load = (over: Partial<Load> = {}): Load => ({
  mbps: 200,
  live: 200,
  rates: steady(200),
  latency: [40, 42, 44, 46],
  bytes: 125_000_000,
  ms: 5000,
  ...over,
})

const run = (over: Partial<SpeedRun> = {}): SpeedRun => ({
  at: Date.UTC(2026, 11, 24, 21, 0),
  plan: "full",
  phase: "done",
  progress: 1,
  server: serverFromMeta(META),
  idle: [12, 13, 12, 14, 12],
  download: load(),
  upload: load({ mbps: 40, bytes: 25_000_000, latency: [30, 31, 32] }),
  hidden: false,
  ms: 12_000,
  ...over,
})

describe("statistics", () => {
  it("interpolates percentiles and does not reorder its input", () => {
    const values = [4, 1, 3, 2]
    expect(percentile(values, 0.5)).toBe(2.5)
    expect(percentile(values, 0.9)).toBeCloseTo(3.7)
    expect(values).toEqual([4, 1, 3, 2])
    expect(percentile([], 0.5)).toBeNull()
  })

  it("measures jitter as the mean step between neighbours", () => {
    expect(jitter([10, 12, 9, 9])).toBeCloseTo(5 / 3)
    expect(jitter([10])).toBeNull()
  })

  it("takes only cloudflare's own processing out of a round trip", () => {
    expect(serverTime(SERVER_TIMING)).toBe(15)
    expect(serverTime(null)).toBe(0)
  })
})

describe("speed from recorded transfers", () => {
  it("adds parallel streams together", () => {
    // four streams of 12.5 MB over one second are 400 Mbps
    const transfers = Array.from({ length: 4 }, () => ({ start: 0, end: 1000, bytes: 12_500_000 }))
    const rates = ratesOver(transfers)
    expect(rates).toHaveLength(4)
    for (const rate of rates) expect(rate.mbps).toBeCloseTo(400)
  })

  it("spreads bytes over the time they took, so a late burst is not a spike", () => {
    const rates = ratesOver([
      { start: 0, end: 1000, bytes: 1_000_000 },
      { start: 1000, end: 2000, bytes: 1_000_000 },
    ])
    expect(rates).toHaveLength(8)
    expect(Math.max(...rates.map((r) => r.mbps))).toBeCloseTo(8)
  })

  it("is not dragged down by one stalled upload", () => {
    // recorded: one 10 MB post stalled for 9.5 s, later 5 MB posts took 0.27 s
    const transfers: Transfer[] = [{ start: 0, end: 9500, bytes: 10_000_000 }]
    for (let i = 0; i < 12; i++) {
      transfers.push({ start: 9500 + i * 270, end: 9770 + i * 270, bytes: 5_000_000 })
    }
    const mean = (transfers.reduce((sum, t) => sum + t.bytes, 0) * 8) / 12_740 / 1000
    expect(mean).toBeLessThan(50)
    expect(topSpeed(ratesOver(transfers))).toBeCloseTo(148.1, 0)
  })

  it("still answers when everything fits in one window or in no time at all", () => {
    const [only] = ratesOver([{ start: 0, end: 80, bytes: 100_000 }])
    expect(only.mbps).toBeCloseTo(10)
    expect(ratesOver([{ start: 5, end: 5, bytes: 100 }])).toEqual([])
    expect(ratesOver([])).toEqual([])
  })

  it("counts zero-length chunks and never loses bytes inside full windows", () => {
    const rates = ratesOver([
      { start: 0, end: 250, bytes: 31_250 },
      { start: 250, end: 250, bytes: 31_250 },
      { start: 250, end: 500, bytes: 0 },
    ])
    expect(rates.map((r) => r.mbps)).toEqual([1, 1])
  })

  it("can leave out the unfinished end of an upload", () => {
    const transfers = [
      { start: 0, end: 1000, bytes: 1_000_000 },
      { start: 0, end: 1500, bytes: 1_500_000 },
    ]
    expect(ratesOver(transfers)).toHaveLength(6)
    expect(ratesOver(transfers, 1000).map((r) => Math.round(r.mbps))).toEqual([16, 16, 16, 16])
    // a cut before the first full window would leave nothing to report
    expect(ratesOver(transfers, 100)).toHaveLength(6)
  })

  it("settles on a steady link and keeps going on one that is still speeding up", () => {
    expect(isSettled(steady(100, 8))).toBe(false)
    expect(isSettled(steady(100, 16))).toBe(true)
    expect(isSettled(steady(100, 16).map((r, i) => ({ ...r, mbps: 10 * (i + 1) })))).toBe(false)
    expect(isSettled(steady(0, 16))).toBe(false)
  })
})

describe("request sizes", () => {
  const size = { mbps: 100, lastBytes: 1_000_000, targetMs: 1000, remaining: 1e9, streams: 1 }

  it("aims for a request that lasts the target time, growing tenfold at most", () => {
    expect(nextSize({ ...size, lastBytes: 5_000_000 })).toBe(12_500_000)
    expect(nextSize({ ...size, lastBytes: FIRST_BYTES })).toBe(1_000_000)
    expect(nextSize({ ...size, mbps: 5000, lastBytes: 25_000_000 })).toBe(25_000_000)
  })

  it("stays small on a slow link and inside the budget", () => {
    expect(nextSize({ ...size, mbps: 0.1 })).toBe(25_000)
    expect(nextSize({ ...size, lastBytes: 5e6, remaining: 4_000_000, streams: 4 })).toBe(1_000_000)
    expect(nextSize({ ...size, remaining: 10_000 })).toBe(0)
  })

  it("uses more streams only when one cannot fill the link", () => {
    expect([1, 20, 300].map(streamsFor)).toEqual([1, 2, 4])
  })

  it("keeps the quick test at 25 MB", () => {
    expect(planBytes(PLANS.quick)).toBe(25_000_000)
  })
})

describe("latency under load", () => {
  it("grades by what a busy link adds", () => {
    expect([4, 5, 30, 60, 200, 400].map(gradeFor)).toEqual(["A+", "A", "B", "C", "D", "F"])
  })

  it("uses the worse direction", () => {
    const s = summarize(run({ upload: load({ latency: [300, 310, 320] }) }))
    expect(s.loaded).toBe(310)
    expect(s.grade).toBe("D")
    expect(loadSentence(s)).toContain("12 ms idle to 310 ms")
  })

  it("gives no grade when the load was too short to fill a buffer", () => {
    const short = load({ ms: 600 })
    expect(loadedLatency(short)).toBeNull()
    expect(isLowerBound(short)).toBe(true)
    const s = summarize(run({ download: short, upload: short }))
    expect(s.grade).toBeNull()
    expect(loadSentence(s)).toBeNull()
  })

  it("does not call a link faster under load an error", () => {
    const s = summarize(run({ idle: [50, 50], download: load({ latency: [40, 40, 40] }) }))
    expect(s.grade).toBe("A+")
  })
})

describe("verdict", () => {
  const levels = (r: SpeedRun) =>
    Object.fromEntries(usesFor(summarize(r)).map((use) => [use.id, use.level]))

  it("passes a fast, calm link", () => {
    expect(levels(run())).toEqual({ stream: "good", call: "good", upload: "good", game: "good" })
    expect(verdict(usesFor(summarize(run())))).toBe(
      "Good for 4K streaming, video calls, large uploads and online games."
    )
  })

  it("does not pass calls on a fast link that chokes when busy", () => {
    const bloated = run({ upload: load({ mbps: 20, latency: [900, 950, 1000] }) })
    expect(levels(bloated)).toMatchObject({ stream: "good", call: "poor", game: "poor" })
  })

  it("separates a slow uplink from a fast downlink", () => {
    const uneven = run({ upload: load({ mbps: 2, latency: [30, 30, 30] }) })
    expect(levels(uneven)).toMatchObject({ stream: "good", call: "limited", upload: "poor" })
    expect(usesFor(summarize(uneven)).find((u) => u.id === "call")?.detail).toContain("upload has")
  })

  it("blames the delay that decided it, and never contradicts itself", () => {
    const at = (idle: number, loaded: number) =>
      summarize(
        run({
          idle: [idle, idle],
          download: load({ latency: [loaded, loaded, loaded] }),
          upload: load({ latency: [loaded, loaded, loaded] }),
        })
      )
    const detail = (idle: number, loaded: number, id: string) =>
      usesFor(at(idle, loaded)).find((use) => use.id === id)?.detail
    // a satellite link: the busy line adds little, and the delay is high all the same
    expect(detail(600, 615, "call")).toMatch(/600 ms even on an idle link/)
    expect(loadSentence(at(600, 615))).toBe(
      "Latency goes from 600 ms idle to 615 ms when the link is busy, so large transfers barely slow anything else."
    )
    expect(detail(250, 255, "call")).toMatch(/250 ms even on an idle link/)
    expect(detail(20, 300, "call")).toMatch(/300 ms when the link is busy/)
    expect(detail(190, 212, "call")).toBe(
      "Latency is 190 ms idle and 212 ms on a busy link, so calls lag."
    )
    expect(detail(490, 510, "call")).toMatch(/^Replies take 490 ms idle and 510 ms on a busy link/)
    expect(detail(100, 400, "game")).toMatch(/400 ms while the link is busy/)
    expect(detail(130, 900, "game")).toMatch(/^130 ms to the nearest/)
  })

  it("judges only what was measured", () => {
    const partial = run({ phase: "download", upload: null })
    expect(usesFor(summarize(partial)).map((u) => u.id)).toEqual(["stream", "game"])
    const refused = run({ phase: "download", download: load({ mbps: 6, ms: 130 }), upload: null })
    expect(usesFor(summarize(refused)).map((u) => u.id)).toEqual(["game"])
  })
})

describe("server", () => {
  it("reads /meta and never keeps the address", () => {
    const server = serverFromMeta(META)
    expect(server).toEqual({
      code: "YYZ",
      city: "Toronto",
      asn: 64500,
      network: "EXAMPLE-FIBRE",
      ipVersion: 4,
    })
    expect(JSON.stringify(server)).not.toContain("192.0.2.10")
    expect(serverFromMeta({})).toBeNull()
  })

  it("falls back to the trace, which only knows the airport code", () => {
    expect(serverFromTrace("fl=1\nip=2001:db8::1\ncolo=YYZ\nhttp=http/1.1\n")).toEqual({
      code: "YYZ",
      city: null,
      asn: null,
      network: null,
      ipVersion: 6,
    })
    expect(serverFromTrace("<html>blocked</html>")).toBeNull()
    expect(cityOf("YYZ", [null, { iata: "YYC" }, { iata: "YYZ", city: "Toronto" }])).toBe("Toronto")
    expect(cityOf("XXX", [{ iata: "YYZ", city: "Toronto" }])).toBeNull()
    expect(cityOf("YYZ", null)).toBeNull()
  })
})

describe("failures", () => {
  const host = "speed.cloudflare.com"
  const at = (phase: SpeedRun["phase"]) => run({ phase })

  it("names a limit, a refusal and an outage differently", () => {
    const limited = new NetError("rate-limited", host, "x", { status: 429, retryAfter: 600 })
    expect(describeSpeedError(limited, at("download")).detail).toContain("10 minutes")
    const refused = new NetError("refused", host, "x", { status: 403 })
    expect(describeSpeedError(refused, null).title).toContain("refused")
    const offline = new NetError("offline", host, "x")
    expect(describeSpeedError(offline, null).title).toBe("You are offline")
    expect(describeSpeedError(offline, at("upload")).title).toContain("upload")
  })

  it("admits that a browser cannot tell a dropped link from a refused one", () => {
    const lost = new NetError("unreachable", host, "x")
    expect(describeSpeedError(lost, at("download")).detail).toContain("cannot tell")
    expect(describeSpeedError(lost, null).title).toContain("Could not reach")
  })
})

describe("past runs", () => {
  const record = (over: Partial<SpeedRecord> = {}): SpeedRecord => ({
    ...recordOf(run())!,
    ...over,
  })

  it("keeps only finished runs", () => {
    expect(recordOf(run({ at: 5 }))).toMatchObject({ at: 5, download: 200, upload: 40, grade: "B" })
    expect(recordOf(run({ phase: "upload" }))).toBeNull()
  })

  it("drops anything in storage that is not a run", () => {
    expect(parseHistory(null)).toEqual([])
    expect(parseHistory("{oops")).toEqual([])
    expect(parseHistory('{"a":1}')).toEqual([])
    const [kept, ...rest] = parseHistory(
      JSON.stringify([null, 3, { at: 1 }, { ...record(), grade: "Z", network: 4 }])
    )
    expect(rest).toEqual([])
    expect(kept).toMatchObject({ download: 200, grade: null, network: null })
    const many = Array.from({ length: 30 }, (_, at) => record({ at }))
    expect(parseHistory(JSON.stringify(many))).toHaveLength(HISTORY_MAX)
    expect(parseHistory(JSON.stringify([record()]))).toEqual([record()])
  })

  it("compares a run with earlier ones on the same network only", () => {
    const home = [record({ download: 100 }), record({ download: 200 }), record({ download: 200 })]
    expect(trendSentence(home)).toContain("50% below the median of your 2 earlier runs")
    expect(trendSentence(home.map((r, i) => (i ? { ...r, network: "Phone" } : r)))).toBeNull()
    expect(trendSentence([record(), record(), record()])).toContain("in line with")
    expect(trendSentence([])).toBeNull()
  })
})

describe("sharing", () => {
  it("writes the result as plain text without the address", () => {
    const text = resultText(run())
    expect(text).toContain("Download: 200 Mbps")
    expect(text).toContain("Bufferbloat grade: B")
    expect(text).toContain("Server: Cloudflare Toronto (YYZ)")
    expect(text).toContain("Provider: EXAMPLE-FIBRE (AS64500)")
    expect(text).not.toContain("192.0.2.10")
  })

  it("says what was not measured", () => {
    expect(resultText(run({ phase: "download", upload: null }))).toContain("Upload: not measured")
    expect(resultText(run({ download: load({ ms: 400 }) }))).toContain("Download: at least")
  })

  it("lists every sample", () => {
    expect(sampleRows(run())).toHaveLength(20 + 20 + 5 + 4 + 3)
  })

  it("formats speeds at the precision they deserve", () => {
    expect([0.254, 9.4, 38.44, 99.97, 412.3, 1240].map(formatMbps)).toEqual([
      "0.25 Mbps",
      "9.40 Mbps",
      "38.4 Mbps",
      "100 Mbps",
      "412 Mbps",
      "1.24 Gbps",
    ])
  })
})

it("summarises transfers into a load", () => {
  const transfers = Array.from({ length: 8 }, (_, i) => ({
    start: i * 250,
    end: (i + 1) * 250,
    bytes: 312_500,
  }))
  const result = loadFrom(transfers, [20], 2_500_000)
  expect(result).toMatchObject({ mbps: 10, live: 10, ms: 2000, latency: [20], bytes: 2_500_000 })
})
