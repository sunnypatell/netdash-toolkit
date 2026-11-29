import { describe, expect, it } from "vitest"
import { formatBytes, formatDuration } from "@/lib/format"

describe("formatBytes", () => {
  it("picks the unit from the ladder it was asked for", () => {
    expect(formatBytes(1023)).toBe("1023 B")
    expect(formatBytes(1024)).toBe("1.0 KiB")
    expect(formatBytes(1536)).toBe("1.5 KiB")
    expect(formatBytes(1_000_000, { binary: false })).toBe("1.0 MB")
    expect(formatBytes(4 * 1024 ** 3, { decimals: 2 })).toBe("4.00 GiB")
  })

  it("promotes a value that rounds up to a whole next unit", () => {
    // 1048575 B is 1023.999 KiB, which toFixed(1) printed as "1024.0 KiB"
    expect(formatBytes(1048575)).toBe("1.0 MiB")
    expect(formatBytes(999_999, { binary: false })).toBe("1.0 MB")
    expect(formatBytes(1024 ** 3 - 1, { decimals: 2 })).toBe("1.00 GiB")
    expect(formatBytes(1048063)).toBe("1023.5 KiB")
  })

  it("never shows a mantissa of a full base", () => {
    for (const [base, unit] of [
      [1024, "KiB"],
      [1000, "kB"],
    ] as const) {
      for (let bytes = base ** 2 - 2000; bytes < base ** 2; bytes += 7) {
        const text = formatBytes(bytes, { binary: base === 1024 })
        expect(text, String(bytes)).not.toMatch(new RegExp(`^${base}(\\.0+)? ${unit}$`))
      }
    }
  })

  it("stops at the top of the ladder", () => {
    expect(formatBytes(1024 ** 6)).toBe("1024.0 PiB")
    expect(formatBytes(-1)).toBe("0 B")
  })
})

describe("formatDuration", () => {
  it("formats each band", () => {
    expect(formatDuration(340)).toBe("340ms")
    expect(formatDuration(1200)).toBe("1.2s")
    expect(formatDuration(125_000)).toBe("2m 05s")
  })

  it("carries a value that rounds up into the next band", () => {
    // 119.5 s rounded its seconds to 60 independently of the minutes: "1m 60s"
    expect(formatDuration(119_500)).toBe("2m 00s")
    expect(formatDuration(59_999)).toBe("1m 00s")
    expect(formatDuration(999.6)).toBe("1.0s")
    expect(formatDuration(59_940)).toBe("59.9s")
  })

  it("never prints 60 seconds or 1000 ms", () => {
    for (let ms = 990; ms < 200_000; ms += 13.7) {
      const text = formatDuration(ms)
      expect(text, `${ms} -> ${text}`).not.toMatch(/\b60(\.0)?s\b|\b1000ms\b/)
    }
  })
})
