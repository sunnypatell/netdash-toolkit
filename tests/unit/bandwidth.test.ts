import { describe, expect, it } from "vitest"
import {
  ACTIVITIES,
  COMMON_LINKS,
  DEFAULT_OVERHEAD,
  OVERHEADS,
  countsText,
  formatTransferDuration,
  neededBandwidth,
  parseCounts,
  readSize,
  readSpeed,
  readTime,
  solveTransfer,
  usableRate,
} from "@/lib/bandwidth"
import { fieldsFrom, fromSaved, type TransferFields } from "@/components/tools/bandwidth-calculator"

const solve = (size: string, speed: string, time: string, overheadPercent = 0) =>
  solveTransfer({
    bytes: readSize(size).value,
    bitsPerSecond: readSpeed(speed).value,
    seconds: readTime(time).value,
    overheadPercent,
  })

describe("transfer time arithmetic", () => {
  it("computes 1 GB over 100 Mbps with no overhead", () => {
    // 1e9 bytes = 8e9 bits; 8e9 / 1e8 = 80 s exactly
    expect(solve("1 GB", "100 Mbps", "")).toMatchObject({ solved: "time", seconds: 80 })
  })

  it("applies protocol overhead to the line rate", () => {
    const result = solve("1 GB", "100 Mbps", "", 10)!
    expect(result.usableBitsPerSecond).toBeCloseTo(90_000_000, 6)
    expect(result.seconds).toBeCloseTo(88.888889, 5)
  })

  it("does not confuse GB with GiB, or bits with bytes", () => {
    expect(solve("1 GB", "1 Gbps", "")!.seconds).toBe(8)
    expect(solve("1 GiB", "1 Gbps", "")!.seconds).toBeCloseTo(8.589934592, 9)
    expect(solve("1 GB", "125 MB/s", "")!.seconds).toBe(8)
    expect(solve("1 GB", "125 MBps", "")!.seconds).toBe(8)
  })

  it("solves for size: an hour at 100 Mbps", () => {
    // 1e8 bit/s * 3600 s / 8 = 45e9 bytes
    expect(solve("", "100 Mbps", "1 hour")).toMatchObject({ solved: "size", bytes: 45e9 })
  })

  it("solves for the line speed, overhead included", () => {
    expect(solve("1 GB", "", "80 s")).toMatchObject({ solved: "speed", bitsPerSecond: 1e8 })
    expect(solve("1 GB", "", "80 s", 20)!.bitsPerSecond).toBeCloseTo(1.25e8, 3)
  })

  it("round-trips each unknown through the other two", () => {
    const time = solve("2.5 TB", "1 Gbps", "", 5.1)!
    const input = { bytes: time.bytes, bitsPerSecond: 1e9, seconds: time.seconds }
    const speed = solveTransfer({ ...input, bitsPerSecond: null, overheadPercent: 5.1 })!
    const size = solveTransfer({ ...input, bytes: null, overheadPercent: 5.1 })!
    expect(speed.bitsPerSecond).toBeCloseTo(1e9, 3)
    expect(size.bytes).toBeCloseTo(2.5e12, 0)
  })

  it("checks a deadline when all three are given", () => {
    expect(solve("1 GB", "100 Mbps", "40 s")).toMatchObject({
      solved: "check",
      seconds: 80,
      allowedSeconds: 40,
      neededBitsPerSecond: 2e8,
    })
  })

  it("invents nothing when a field is empty, zero or wrong", () => {
    expect(solve("1 GB", "", "")).toBeNull()
    expect(solve("1 GB", "0 Mbps", "")).toBeNull()
    expect(readSpeed("0 Mbps").error).toMatch(/above zero/)
    expect(readSize("0").error).toMatch(/above zero/)
    expect(readSize("100 Mbps").error).toMatch(/That is a speed/)
    expect(readTime("later").error).toMatch(/8 hours/)
  })

  it("rejects 100% overhead instead of printing Infinity", () => {
    expect(solve("1 GB", "100 Mbps", "", 100)).toBeNull()
    expect(solve("1 GB", "100 Mbps", "", -5)).toBeNull()
  })

  it("says how it read a number with no unit", () => {
    expect(readSize("5")).toMatchObject({ value: 5e9, note: expect.stringContaining("GB") })
    expect(readSpeed("5")).toMatchObject({ value: 5e6, note: expect.stringContaining("Mbps") })
    expect(readTime("5")).toMatchObject({ value: 18000, note: expect.stringContaining("hours") })
  })
})

describe("overhead and links", () => {
  it("derives overhead from bytes on the wire", () => {
    // 1460 of 14 + 1500 + 4 + 8 + 12
    expect(DEFAULT_OVERHEAD).toBeCloseTo((1 - 1460 / 1538) * 100, 1)
    expect(OVERHEADS.find(({ id }) => id === "jumbo")!.percent).toBeCloseTo(
      (1 - 8960 / 9038) * 100,
      1
    )
    expect(OVERHEADS.find(({ id }) => id === "wireguard")!.percent).toBeCloseTo(
      (1 - 1380 / 1538) * 100,
      1
    )
  })

  it("rates Wi-Fi 6 at 80 MHz as 1201, not the 160 MHz figure", () => {
    // 980 subcarriers x 10 bits x 5/6 in 13.6 us, two streams
    const wifi6 = COMMON_LINKS.find(({ name }) => name === "Wi-Fi 6, 80 MHz")!
    expect(wifi6.bitsPerSecond / 1e6).toBeCloseTo(((980 * 10 * 5) / 6 / 13.6) * 2, 0)
  })

  it("does not take packet overhead twice from a radio link", () => {
    const wifi = COMMON_LINKS.find(({ radioShare }) => radioShare !== undefined)!
    expect(usableRate(wifi, 5.1)).toBe(wifi.bitsPerSecond * 0.6)
    expect(usableRate({ name: "", bitsPerSecond: 1e9 }, 5)).toBe(0.95e9)
  })
})

describe("bandwidth needed", () => {
  it("adds up what runs at once and leaves room", () => {
    const need = neededBandwidth({ voip: 10, "4k": 2 }, 25, 5e6)
    expect(need.down).toBeCloseTo(872e3 + 30e6 + 5e6, 3)
    expect(need.up).toBeCloseTo(872e3, 3)
    expect(need.lineDown).toBeCloseTo(need.down / 0.75, 3)
  })

  it("derives the phone call from its packets", () => {
    // 160 voice + 12 rtp + 8 udp + 20 ip + 18 ethernet, 50 times a second
    expect(ACTIVITIES.find(({ id }) => id === "voip")!.down).toBe((160 + 12 + 8 + 20 + 18) * 8 * 50)
  })

  it("keeps the plan in a link and drops what it does not know", () => {
    expect(parseCounts("video:12,nope:3,voip:x,web:0")).toEqual({ video: 12, web: 0 })
    expect(countsText(parseCounts("voip:4,video:12"))).toBe("video:12,voip:4")
  })
})

describe("durations", () => {
  it("formats long transfers with every non-zero unit", () => {
    expect(formatTransferDuration(0)).toBe("0.00 ms")
    expect(formatTransferDuration(0.008)).toBe("8.00 ms")
    expect(formatTransferDuration(1)).toBe("1s")
    expect(formatTransferDuration(61)).toBe("1m 1s")
    expect(formatTransferDuration(3661)).toBe("1h 1m 1s")
    expect(formatTransferDuration(90061)).toBe("1d 1h 1m 1s")
  })

  it("carries a value that rounds up into the next unit", () => {
    // 999.9 ms at three significant figures printed as "1.00e+3 ms"
    expect(formatTransferDuration(0.9999)).toBe("1s")
    expect(formatTransferDuration(0.9994)).toBe("999 ms")
    // 59.999 s at two decimals printed as "60s"
    expect(formatTransferDuration(59.999)).toBe("1m 0s")
    expect(formatTransferDuration(59.994)).toBe("59.99s")
    for (let s = 0.99; s < 120; s += 0.0137) {
      const text = formatTransferDuration(s)
      expect(text, `${s}s -> ${text}`).not.toMatch(/e\+|\b60(\.0+)?s\b|\b60m\b|\b1000 ms\b/)
    }
  })
})

describe("saved projects and old links", () => {
  const answer = (fields: Partial<TransferFields>) =>
    solve(fields.size ?? "", fields.speed ?? "", fields.time ?? "", fields.overhead)!

  it("reloads a saved transfer with the answer it was saved with, overhead included", () => {
    const saved = {
      fileSize: "100",
      fileSizeUnit: "GB",
      transferSpeed: "1",
      transferSpeedUnit: "Gbps",
      overhead: "40",
    }
    // it used to come back as 14m 48s
    expect(formatTransferDuration(answer(fromSaved(saved)).seconds)).toBe("22m 13s")
  })

  it("reloads the other old shapes: capacity, and units written as KB and GBps", () => {
    const capacity = {
      time: "1",
      timeUnit: "hours",
      transferSpeed: "100",
      transferSpeedUnit: "Mbps",
    }
    expect(answer(fromSaved(capacity)).bytes).toBe(45e9)
    const bytes = {
      fileSize: "8",
      fileSizeUnit: "KB",
      transferSpeed: "1",
      transferSpeedUnit: "GBps",
      overhead: "0",
    }
    expect(answer(fromSaved(bytes)).seconds).toBeCloseTo(8e-6, 12)
  })

  it("round-trips what it saves now", () => {
    const fields = { size: "2.5 TB", speed: "1 Gbps", time: "", overhead: 12.5 }
    expect(fromSaved(fields)).toEqual(fields)
  })

  const query = {
    tab: null,
    size: null,
    speed: null,
    time: null,
    overhead: null,
    sizeUnit: null,
    speedUnit: null,
    timeUnit: null,
    value: null,
    unit: null,
  }

  it("keeps the units and the 10% default of an old transfer link", () => {
    expect(fieldsFrom({ ...query, size: "5", sizeUnit: "TB" })).toEqual({
      size: "5 TB",
      speed: "100 Mbps",
      time: "",
      overhead: 10,
    })
    expect(fieldsFrom({ ...query, size: "5" })).toMatchObject({ size: "5 GB", overhead: 10 })
  })

  it("maps the download tab to an unknown size with no overhead", () => {
    const fields = fieldsFrom({ ...query, tab: "download-size", time: "2" })
    expect(fields).toEqual({ size: "", speed: "100 Mbps", time: "2 hours", overhead: 0 })
  })

  it("does not take a link that names its units for an old one", () => {
    expect(fieldsFrom({ ...query, speed: "1 Gbps" })).toEqual({
      size: "",
      speed: "1 Gbps",
      time: "",
      overhead: 5.1,
    })
  })

  it("leaves a new link exactly as typed", () => {
    const fields = { size: "5", speed: "1 Gbps", time: "" }
    expect(fieldsFrom({ ...query, ...fields, overhead: "0.9" })).toEqual({
      ...fields,
      overhead: 0.9,
    })
  })
})
