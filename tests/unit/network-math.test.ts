import { describe, expect, it } from "vitest"
import {
  KM_PER_MILE,
  MAX_WINDOW_BYTES,
  SPEED_OF_LIGHT_KM_S,
  VELOCITY_FACTORS,
  bandwidthDelayBytes,
  compareMeasured,
  parseLoss,
  parsePath,
  roundTripFloor,
  tcpLimits,
  tolerableLoss,
  type TcpPath,
} from "@/lib/network-math"
import { fieldsFrom } from "@/components/tools/network-calculator"

const PATH: TcpPath = {
  bitsPerSecond: 1e9,
  rttMs: 50,
  windowBytes: 65535,
  loss: 0,
  connections: 1,
  mtu: 1500,
}

describe("latency by distance", () => {
  it("uses the defined value of c and a velocity factor per medium", () => {
    expect(SPEED_OF_LIGHT_KM_S).toBe(299792.458)
    // radio through air is within 0.03% of c, not 95% of it
    expect(VELOCITY_FACTORS.wireless).toBeGreaterThan(0.99)
    expect(VELOCITY_FACTORS.fiber).toBeCloseTo(0.67, 2)
    // twisted pair is 0.64 to 0.70, the range the cable calculator uses
    expect(VELOCITY_FACTORS.copper).toBeGreaterThanOrEqual(0.64)
    expect(VELOCITY_FACTORS.copper).toBeLessThanOrEqual(0.7)
  })

  it("gives the 10 ms per 1000 km of fibre and back that operators use", () => {
    expect(roundTripFloor(1000, "fiber")).toBeCloseTo(9.957, 3)
  })

  it("reads a time or a distance from one field", () => {
    expect(parsePath("70 ms", "fiber")).toEqual({ ok: true, rttMs: 70, km: null })
    expect(parsePath("70", "fiber")).toMatchObject({ rttMs: 70 })
    expect(parsePath("0.2 s", "fiber")).toMatchObject({ rttMs: 200 })
    expect(parsePath("1,000 km", "fiber")).toMatchObject({ km: 1000 })
    expect(parsePath("100 m", "copper")).toMatchObject({ km: 0.1 })
    const miles = parsePath("100 mi", "fiber")
    expect(miles).toMatchObject({ ok: true, km: 100 * KM_PER_MILE })
  })

  it("refuses zero and nonsense rather than returning Infinity", () => {
    for (const text of ["0 ms", "0 km", "far", "-5 km"]) {
      expect(parsePath(text, "fiber").ok, text).toBe(false)
    }
  })
})

describe("what limits a tcp transfer", () => {
  it("computes the in-flight bytes for a 1 Gbps 50 ms path", () => {
    // 1e9 bit/s * 0.05 s / 8 = 6.25 MB
    expect(bandwidthDelayBytes(1e9, 50)).toBeCloseTo(6_250_000, 6)
    expect(tcpLimits(PATH)!.bdpBytes).toBeCloseTo(6_250_000, 6)
  })

  it("derives the window limit from the window and the round trip", () => {
    // 65535 bytes per 50 ms = 10.4856 Mbps
    const limits = tcpLimits(PATH)!
    expect(limits.window / 1e6).toBeCloseTo(10.4856, 3)
    expect(limits).toMatchObject({ limitedBy: "window", bitsPerSecond: limits.window })
  })

  it("lets a window the size of the bandwidth-delay product fill the line", () => {
    const limits = tcpLimits({ ...PATH, windowBytes: 6_250_000 })!
    expect(limits.window).toBeCloseTo(1e9, 0)
    expect(limits.limitedBy).toBe("link")
    // 1460 data bytes of 1538 on the wire
    expect(limits.link).toBeCloseTo((1e9 * 1460) / 1538, 3)
  })

  it("applies the mathis formula", () => {
    // mss/rtt x sqrt(3/2)/sqrt(p) = 11680 / 0.05 x 122.47
    const limits = tcpLimits({ ...PATH, windowBytes: 1e9, loss: 1e-4 })!
    expect(limits.mathis! / 1e6).toBeCloseTo((11680 / 0.05) * 122.4745 * 1e-6, 2)
    expect(limits.limitedBy).toBe("loss")
  })

  it("matches the cubic response function in rfc 9438 table 1", () => {
    // loss 1e-4 at 100 ms is a window of 187 segments
    const limits = tcpLimits({ ...PATH, rttMs: 100, windowBytes: 1e9, loss: 1e-4 })!
    expect((limits.cubic! * 0.1) / 11680).toBeCloseTo(187, 0)
    expect(limits.loss).toBe(Math.max(limits.cubic!, limits.mathis!))
  })

  it("falls back to reno where cubic would do worse", () => {
    const limits = tcpLimits({
      ...PATH,
      rttMs: 1,
      bitsPerSecond: 1e11,
      windowBytes: 1e9,
      loss: 1e-3,
    })!
    expect(limits.mathis!).toBeGreaterThan(limits.cubic!)
    expect(limits.loss).toBe(limits.mathis)
  })

  it("scales the window and loss limits with connections, not the line", () => {
    const one = tcpLimits({ ...PATH, loss: 1e-4 })!
    const four = tcpLimits({ ...PATH, loss: 1e-4, connections: 4 })!
    expect(four.window).toBeCloseTo(one.window * 4, 3)
    expect(four.loss!).toBeCloseTo(one.loss! * 4, 3)
    expect(four.link).toBe(one.link)
  })

  it("finds the loss rate at which the line takes over again", () => {
    const path = { ...PATH, windowBytes: 1e9 }
    const { link } = tcpLimits(path)!
    const loss = tolerableLoss(path, link)
    expect(tcpLimits({ ...path, loss: loss * 1.01 })!.limitedBy).toBe("loss")
    expect(tcpLimits({ ...path, loss: loss * 0.99 })!.limitedBy).toBe("link")
  })

  it("knows the largest window tcp can announce", () => {
    expect(MAX_WINDOW_BYTES).toBe(65535 * 2 ** 14)
  })

  it("returns null for any unusable input", () => {
    for (const bad of [
      { bitsPerSecond: 0 },
      { rttMs: 0 },
      { windowBytes: 0 },
      { loss: 1 },
      { mtu: 40 },
    ]) {
      expect(tcpLimits({ ...PATH, ...bad }), JSON.stringify(bad)).toBeNull()
    }
  })

  it("reads loss as a percentage, odds or a fraction", () => {
    expect(parseLoss("")).toBe(0)
    expect(parseLoss("0.01%")).toBeCloseTo(1e-4, 12)
    expect(parseLoss("0.01")).toBeCloseTo(1e-4, 12)
    expect(parseLoss("1 in 10,000")).toBeCloseTo(1e-4, 12)
    expect(parseLoss("1e-6")).toBe(1e-6)
    for (const text of ["100%", "lots", "5 in 2"]) expect(parseLoss(text), text).toBeNull()
  })

  it("compares a measured speed with the model", () => {
    const limits = tcpLimits(PATH)!
    expect(compareMeasured(10e6, limits, PATH).fit).toBe("matches")
    expect(compareMeasured(2e6, limits, PATH).fit).toBe("slower")
    // 100 Mbps at 50 ms needs 625,000 bytes in flight, so the window cannot be 64 KiB
    expect(compareMeasured(100e6, limits, PATH)).toEqual({ fit: "faster", inFlightBytes: 625_000 })
  })
})

describe("links from the three-tab version", () => {
  const query = {
    bandwidth: null,
    rtt: null,
    window: null,
    loss: null,
    connections: null,
    mtu: null,
    measured: null,
    tab: null,
    distance: null,
    unit: null,
    ip1: null,
    ip2: null,
  }

  it("keeps the units and defaults of the throughput tab", () => {
    expect(fieldsFrom({ ...query, tab: "throughput", rtt: "80" })).toMatchObject({
      bandwidth: "1000 Mbps",
      rtt: "80 ms",
      window: "65535 B",
    })
  })

  it("turns the latency tab into a distance", () => {
    expect(fieldsFrom({ ...query, distance: "500", unit: "mi" }).rtt).toBe("500 mi")
    expect(fieldsFrom({ ...query, tab: "latency", distance: "500" }).rtt).toBe("500 km")
  })
})
