import { describe, expect, it } from "vitest"
import {
  BINARY_UNITS,
  DATA_UNITS,
  DECIMAL_UNITS,
  convertAll,
  displayString,
  exactString,
  findUnit,
  formatBits,
  formatSize,
  formatSpeed,
  parseNumber,
  parseQuantity,
  toBits,
} from "@/lib/data-units"

// every value comes from IEC 80000-13:2008 / IEEE 1541-2002, not out of the implementation

const bitsOf = (id: string) => findUnit(id)?.bits ?? NaN

describe("decimal and binary multiples are distinct", () => {
  it("uses powers of 1000 for SI prefixes and 1024 for IEC prefixes", () => {
    expect(bitsOf("kB")).toBe(8 * 1000)
    expect(bitsOf("KiB")).toBe(8 * 1024)
    expect(bitsOf("MB")).toBe(8 * 1_000_000)
    expect(bitsOf("MiB")).toBe(8 * 1_048_576)
    expect(bitsOf("GB")).toBe(8 * 1e9)
    expect(bitsOf("GiB")).toBe(8 * 1024 ** 3)
  })

  it("never lets a decimal unit equal its binary namesake", () => {
    for (const pair of [
      ["kB", "KiB"],
      ["MB", "MiB"],
      ["GB", "GiB"],
      ["TB", "TiB"],
      ["PB", "PiB"],
      ["kbit", "Kibit"],
      ["Mbit", "Mibit"],
    ]) {
      expect(bitsOf(pair[0]), pair.join(" vs ")).not.toBe(bitsOf(pair[1]))
      expect(bitsOf(pair[1])).toBeGreaterThan(bitsOf(pair[0]))
    }
  })

  it("labels each unit with its own base, so nothing is filed under the wrong one", () => {
    for (const unit of DECIMAL_UNITS) expect(unit.base, unit.id).toBe("decimal")
    for (const unit of BINARY_UNITS) expect(unit.base, unit.id).toBe("binary")
    expect(BINARY_UNITS.every((u) => /^(Ki|Mi|Gi|Ti|Pi|Ei)/.test(u.symbol))).toBe(true)
  })

  it("keeps every factor exactly representable as a double", () => {
    const power = { "": 0, k: 1, M: 2, G: 3, T: 4, P: 5, E: 6 }
    for (const unit of DATA_UNITS) {
      const prefix = unit.id.replace(/i?(bit|B)$/, "").replace("K", "k") as keyof typeof power
      const base = unit.base === "decimal" ? 1000n : 1024n
      const exact = base ** BigInt(power[prefix]) * (unit.kind === "byte" ? 8n : 1n)
      expect(BigInt(unit.bits), unit.id).toBe(exact)
    }
  })
})

describe("bits are not bytes", () => {
  it("puts exactly 8 bits in a byte at every prefix", () => {
    expect(bitsOf("B")).toBe(8 * bitsOf("bit"))
    expect(bitsOf("kB")).toBe(8 * bitsOf("kbit"))
    expect(bitsOf("MiB")).toBe(8 * bitsOf("Mibit"))
  })

  it("converts 100 Mbit to 12.5 MB, not 100 MB", () => {
    const results = convertAll(100, "Mbit")!
    const mb = results.find((r) => r.unit.id === "MB")!
    expect(mb.value).toBe(12.5)
  })

  it("uses distinct symbols throughout, so nothing collides on case alone", () => {
    const symbols = DATA_UNITS.map((u) => u.symbol)
    expect(new Set(symbols).size).toBe(symbols.length)
    // "kb" vs "kB" was the old ambiguity; the bit units are spelled out now
    expect(symbols).not.toContain("kb")
    expect(symbols).toContain("kbit")
  })
})

describe("conversion", () => {
  it("agrees with the textbook figures", () => {
    const oneGb = convertAll(1, "GB")!
    const get = (id: string) => oneGb.find((r) => r.unit.id === id)!.value
    expect(get("B")).toBe(1e9)
    expect(get("MB")).toBe(1000)
    expect(get("MiB")).toBeCloseTo(953.67431640625, 9)
    expect(get("GiB")).toBeCloseTo(0.93132257461548, 10)
    expect(get("Gbit")).toBe(8)
  })

  it("round trips a value through every unit", () => {
    for (const unit of DATA_UNITS) {
      const bits = toBits(1, unit.id)!
      expect(bits).toBe(unit.bits)
      const back = convertAll(1, unit.id)!.find((r) => r.unit.id === unit.id)!
      expect(back.value).toBe(1)
    }
  })

  it("rejects unusable input rather than rendering NaN", () => {
    expect(convertAll(NaN, "MB")).toBeNull()
    expect(convertAll(-1, "MB")).toBeNull()
    expect(convertAll(1, "not-a-unit")).toBeNull()
  })

  it("handles a 4.7 GB disc in mebibytes", () => {
    const mib = convertAll(4.7, "GB")!.find((r) => r.unit.id === "MiB")!
    expect(mib.value).toBeCloseTo(4482.269287109375, 6)
  })
})

describe("number rendering", () => {
  it("never collapses a small figure to a bare zero", () => {
    expect(displayString(0.0000001)).toMatch(/e-/)
    expect(displayString(0)).toBe("0")
  })

  it("hands raw digits to the clipboard, not grouped ones", () => {
    expect(exactString(1000000)).toBe("1000000")
    expect(displayString(1000000)).toBe("1,000,000")
  })

  it("keeps a copied value parseable back to itself", () => {
    for (const value of [1, 0.5, 12.5, 953.67431640625, 1e9]) {
      expect(Number(exactString(value))).toBeCloseTo(value, 9)
    }
  })
})

describe("reading a typed quantity", () => {
  const read = (text: string, options?: Parameters<typeof parseQuantity>[1]) => {
    const parsed = parseQuantity(text, options)
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.value
  }

  it.each([
    ["1.5 TiB", 1.5 * 8 * 1024 ** 4, "1.5 TiB"],
    ["1,000 MB", 8e9, "1,000 MB"],
    ["1 000 MB", 8e9, "1,000 MB"],
    ["4,7 GB", 4.7 * 8e9, "4.7 GB"],
    ["2 megabytes", 16e6, "2 MB"],
    ["500 kB", 4e6, "500 kB"],
    ["500 KB", 4e6, "500 kB"],
    ["1e3 B", 8000, "1,000 B"],
    ["1 EB", 8e18, "1 EB"],
    ["3 Kibit", 3072, "3 Kibit"],
  ])("reads the size %s", (text, bits, label) => {
    expect(read(text)).toMatchObject({ rate: false, label })
    expect(read(text).bits).toBeCloseTo(bits, 3)
  })

  it.each([
    ["100 Mbps", 1e8, "100 Mbps"],
    ["100mbps", 1e8, "100 Mbps"],
    ["100 Mb/s", 1e8, "100 Mbps"],
    ["100 Mbit/s", 1e8, "100 Mbps"],
    ["9.41 Gbits/sec", 9.41e9, "9.41 Gbps"],
    ["112 MBytes/sec", 896e6, "112 MB/s"],
    ["12.5 MB/s", 1e8, "12.5 MB/s"],
    ["12.5 MBps", 1e8, "12.5 MB/s"],
    ["10GbE", 1e10, "10 Gbps"],
    ["1 megabit per second", 1e6, "1 Mbps"],
    ["86.4 GB/day", 8e6, "86.4 GB a day"],
  ])("reads the speed %s", (text, bits, label) => {
    expect(read(text)).toMatchObject({ rate: true, label })
    expect(read(text).bits).toBeCloseTo(bits, 3)
  })

  it("says how it read a unit people write loosely", () => {
    expect(read("500 mb")).toMatchObject({ bits: 4e9, note: expect.stringContaining("Read as MB") })
    expect(read("500 Mb")).toMatchObject({
      bits: 5e8,
      note: expect.stringContaining("Read as Mbit"),
    })
    expect(read("100 MBPS")).toMatchObject({ bits: 1e8, note: expect.stringContaining("Mbps") })
    expect(read("100 MB").note).toBeNull()
  })

  it("lets the field decide what a bare prefix means", () => {
    expect(read("10G", { expect: "rate" })).toMatchObject({ bits: 1e10, label: "10 Gbps" })
    expect(read("10G", { expect: "size" })).toMatchObject({ bits: 8e10, label: "10 GB" })
    expect(read("2.5 gig", { expect: "rate" }).bits).toBe(2.5e9)
    expect(read("100 MB", { expect: "rate" })).toMatchObject({ bits: 8e8, label: "100 MB/s" })
  })

  it.each([
    ["-5 GB", /zero or more/],
    ["5", /Add a unit/],
    ["5 bananas", /"bananas" is not a unit/],
    ["GB", /number and a unit/],
    ["1.2.3 GB", /number and a unit/],
    ["5 iB", /not a unit/],
    ["5 /s", /not a unit/],
  ])("refuses %s with a reason", (text, reason) => {
    const parsed = parseQuantity(text)
    expect(parsed.ok ? "" : parsed.error).toMatch(reason)
  })

  it("reads grouped numbers without taking their first group for the number", () => {
    expect(parseNumber("1,000")).toBe(1000)
    expect(parseNumber("9,000,000.5")).toBe(9000000.5)
    expect(parseNumber("0,500")).toBe(0.5)
    expect(parseNumber("1,5")).toBe(1.5)
    for (const text of ["", "1,00,000", "1 5 0", "abc", "1500abc"]) {
      expect(parseNumber(text), text).toBeNull()
    }
  })
})

describe("the unit that suits a figure", () => {
  it("picks the largest unit that keeps it at one or more", () => {
    expect(formatSize(1.5 * 1024 ** 4)).toBe("1.649 TB")
    expect(formatSize(2.5e12, "binary")).toBe("2.274 TiB")
    expect(formatSize(500, "binary")).toBe("500 B")
    expect(formatSpeed(949.3e6)).toBe("949.3 Mbps")
    expect(formatBits(1e8, { kind: "byte", rate: true })).toBe("12.5 MB/s")
    expect(formatBits(5e5, { kind: "bit", rate: true, base: "decimal" })).toBe("500 kbps")
  })

  it("carries a figure that rounds up into the next unit", () => {
    expect(formatSize(999.99e6)).toBe("1 GB")
    expect(formatSize(1023 * 1024, "binary")).toBe("1,023 KiB")
    expect(formatSize(0)).toBe("0 B")
  })
})
