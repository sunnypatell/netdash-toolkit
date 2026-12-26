import { describe, expect, it } from "vitest"
import {
  lossMatters,
  pingOutcome,
  pingText,
  readPingTarget,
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
