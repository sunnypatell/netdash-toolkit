import { afterEach, describe, expect, it, vi } from "vitest"
import { jitterOf, median, networkTime, timeRoundTrips } from "@/lib/browser-ping"

const URL_UNDER_TEST = "https://edge.example/ping"

afterEach(() => vi.restoreAllMocks())

describe("median and jitter", () => {
  it("averages the middle pair and has no answer for nothing", () => {
    expect(median([4, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBeNull()
  })

  it("measures jitter between neighbours, not around the mean", () => {
    expect(jitterOf([10, 14, 12])).toBe(3)
    expect(jitterOf([10])).toBeNull()
  })
})

describe("networkTime", () => {
  const entry = { startTime: 100, requestStart: 110, responseStart: 140 }

  it("takes off what the server says it spent", () => {
    expect(networkTime({ ...entry, serverTiming: [{ duration: 4 }, { duration: 13 }] }, 100)).toBe(
      13
    )
  })

  it("keeps the raw wait when the server claims more than all of it", () => {
    expect(networkTime({ ...entry, serverTiming: [{ duration: 40 }] }, 100)).toBe(30)
  })

  it("has no answer when the host withheld its timing, or the entry is an older one", () => {
    expect(networkTime({ ...entry, requestStart: 0 }, 100)).toBeNull()
    expect(networkTime(entry, 200)).toBeNull()
    expect(networkTime(undefined, 0)).toBeNull()
  })
})

describe("timeRoundTrips", () => {
  // every request takes the next duration on a clock the test owns
  function clock(durations: number[]) {
    let now = 0
    vi.spyOn(performance, "now").mockImplementation(() => now)
    vi.spyOn(performance, "getEntriesByName").mockReturnValue([])
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      now += durations.shift() ?? 0
      return new Response("")
    })
  }
  const { signal } = new AbortController()

  it("drops the request that opened the connection", async () => {
    const fetchMock = clock([250, 20, 22, 24])
    const result = await timeRoundTrips(URL_UNDER_TEST, { signal, samples: 3 })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(result).toMatchObject({ samples: [20, 22, 24], sent: 3, median: 22, exact: false })
  })

  it("sends no custom header, so nothing needs a preflight", async () => {
    const fetchMock = clock([1, 1])
    await timeRoundTrips(URL_UNDER_TEST, { signal, samples: 1 })
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ mode: "no-cors", cache: "no-store" })
    expect(fetchMock.mock.calls[0][1]?.headers).toBeUndefined()
  })

  it("asks a host that never opened only once", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Load failed"))
    const result = await timeRoundTrips(URL_UNDER_TEST, { signal, samples: 5 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ samples: [], sent: 1, median: null })
  })

  it("counts a request that failed halfway as lost", async () => {
    let turn = 0
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (turn++ === 2) throw new TypeError("Failed to fetch")
      return new Response("")
    })
    const result = await timeRoundTrips(URL_UNDER_TEST, { signal, samples: 4 })
    expect(result.sent).toBe(4)
    expect(result.samples).toHaveLength(3)
  })

  it("stops when told to", async () => {
    const controller = new AbortController()
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      controller.abort()
      throw new DOMException("Aborted", "AbortError")
    })
    await expect(
      timeRoundTrips(URL_UNDER_TEST, { signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" })
  })
})
