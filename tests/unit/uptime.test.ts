import { describe, expect, it } from "vitest"
import {
  SLA_LEVELS,
  UPTIME_PERIODS,
  availabilityFor,
  downtimeSeconds,
  errorBudget,
  formatAvailability,
  formatDowntime,
  ninesOf,
  parseAvailability,
  parseOutages,
  periodOf,
  serviceChain,
  slaLevelFor,
  withSpare,
} from "@/lib/uptime"

// derived from the period length each label states, not copied out of the implementation

const seconds = (id: string) => UPTIME_PERIODS.find((p) => p.id === id)!.seconds

describe("period lengths match their labels", () => {
  it("derives seconds from the stated day count", () => {
    for (const period of UPTIME_PERIODS) {
      expect(period.seconds, period.label).toBe(period.days * 86400)
    }
  })
})

describe("downtime arithmetic", () => {
  it("matches the canonical per-year figures", () => {
    expect(downtimeSeconds(90, seconds("year"))).toBeCloseTo(3153600, 3) // 36d 12h
    expect(downtimeSeconds(99, seconds("year"))).toBeCloseTo(315360, 3) // 3d 15h 36m
    expect(downtimeSeconds(99.9, seconds("year"))).toBeCloseTo(31536, 3) // 8h 45m 36s
    expect(downtimeSeconds(99.99, seconds("year"))).toBeCloseTo(3153.6, 3) // 52m 33.6s
    expect(downtimeSeconds(99.999, seconds("year"))).toBeCloseTo(315.36, 4) // 5m 15.36s
    expect(downtimeSeconds(99.9999, seconds("year"))).toBeCloseTo(31.536, 5)
  })

  it("matches the canonical per-30-day-month figures", () => {
    expect(downtimeSeconds(99.9, seconds("month"))).toBeCloseTo(2592, 4) // 43m 12s
    expect(downtimeSeconds(99.99, seconds("month"))).toBeCloseTo(259.2, 5)
    expect(downtimeSeconds(99.95, seconds("month"))).toBeCloseTo(1296, 4)
  })

  it("scales linearly across periods", () => {
    for (const p of [90, 99, 99.9, 99.99]) {
      const perDay = downtimeSeconds(p, seconds("day"))
      expect(downtimeSeconds(p, seconds("week"))).toBeCloseTo(perDay * 7, 6)
      expect(downtimeSeconds(p, seconds("year"))).toBeCloseTo(perDay * 365, 6)
    }
  })

  it("is zero at 100% and the whole period at 0%", () => {
    expect(downtimeSeconds(100, seconds("year"))).toBe(0)
    expect(downtimeSeconds(0, seconds("year"))).toBe(seconds("year"))
  })

  it("inverts back to the availability it came from", () => {
    for (const p of [90, 99, 99.9, 99.99, 99.999]) {
      const down = downtimeSeconds(p, seconds("month"))
      expect(availabilityFor(down, seconds("month"))).toBeCloseTo(p, 9)
    }
  })
})

describe("the nines figures match the actual percentages", () => {
  it("counts nines as -log10 of the unavailability", () => {
    expect(ninesOf(90)).toBeCloseTo(1, 9)
    expect(ninesOf(99)).toBeCloseTo(2, 9)
    expect(ninesOf(99.9)).toBeCloseTo(3, 9)
    expect(ninesOf(99.99)).toBeCloseTo(4, 9)
    expect(ninesOf(99.999)).toBeCloseTo(5, 9)
    expect(ninesOf(99.9999)).toBeCloseTo(6, 9)
    expect(ninesOf(100)).toBe(Infinity)
    expect(ninesOf(0)).toBe(0)
  })

  it("labels every whole-nines level with the count its percentage earns", () => {
    for (const level of SLA_LEVELS.filter((l) => !l.nines.includes("."))) {
      expect(ninesOf(level.percentage), level.label).toBeCloseTo(Number(level.nines), 9)
    }
  })

  it("keeps the level table ascending, so the best match is the last one that fits", () => {
    for (let i = 1; i < SLA_LEVELS.length; i++) {
      expect(SLA_LEVELS[i].percentage).toBeGreaterThan(SLA_LEVELS[i - 1].percentage)
    }
  })

  it("picks the highest level a percentage actually meets", () => {
    expect(slaLevelFor(99.9)?.nines).toBe("3")
    expect(slaLevelFor(99.95)?.nines).toBe("3.5")
    expect(slaLevelFor(99.94)?.nines).toBe("3")
    expect(slaLevelFor(100)?.nines).toBe("6")
    expect(slaLevelFor(50)).toBeNull()
  })
})

describe("duration formatting carries between units", () => {
  it("never prints 60 minutes or 24 hours", () => {
    // 119.8 minutes rendered as "1h 60m": the minutes were rounded independently of the hours
    expect(formatDowntime(119.8 * 60)).toBe("1h 59m 48s")
    expect(formatDowntime(86399.6)).toBe("1d 0h 0m")
    for (let s = 0; s < 200000; s += 7) {
      const text = formatDowntime(s)
      expect(text, `${s}s -> ${text}`).not.toMatch(/\b60m\b/)
      expect(text, `${s}s -> ${text}`).not.toMatch(/\b24h\b/)
      expect(text, `${s}s -> ${text}`).not.toMatch(/\b60s\b/)
    }
  })

  it("renders the canonical SLA durations", () => {
    expect(formatDowntime(31536)).toBe("8h 45m 36s")
    expect(formatDowntime(315360)).toBe("3d 15h 36m")
    expect(formatDowntime(3153.6)).toBe("52m 34s")
    expect(formatDowntime(315.36)).toBe("5m 15s")
    expect(formatDowntime(31.536)).toBe("31.54s")
    expect(formatDowntime(3153600)).toBe("36d 12h 0m")
  })

  it("carries a sub-minute value that rounds up to 60s", () => {
    // the integer sweep above never lands on 59.996, which toFixed(2) turns into "60.00"
    expect(formatDowntime(59.996)).toBe("1m 0s")
    expect(formatDowntime(59.994)).toBe("59.99s")
    for (let s = 59.9; s < 60; s += 0.0007) {
      expect(formatDowntime(s), String(s)).not.toMatch(/\b60(\.0+)?s\b/)
    }
  })

  it("handles the ends of the range", () => {
    expect(formatDowntime(0)).toBe("0s")
    expect(formatDowntime(0.5)).toBe("0.500s")
    expect(formatDowntime(NaN)).toBe("-")
  })
})

describe("one field, both directions", () => {
  const percent = (text: string) => {
    const parsed = parseAvailability(text, "month")
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.percent
  }

  it.each([
    ["99.9", 99.9],
    ["99.9%", 99.9],
    ["99,95 %", 99.95],
    ["99.9% uptime", 99.9],
    ["four nines", 99.99],
    ["3 nines", 99.9],
    ["three and a half nines", 99.95],
    ["3.5 nines", 99.95],
    ["0", 0],
    ["100%", 100],
  ])("reads %s as an availability", (text, expected) => {
    expect(percent(text)).toBe(expected)
  })

  it.each([
    ["43m 12s a month", 99.9],
    ["43m 12s", 99.9],
    ["8h 45m 36s per year", 99.9],
    ["8.64 s/day", 99.99],
    ["10 min 4.8s weekly", 99.9],
    ["30 minutes of downtime a day", 97.9166667],
    ["an hour a day", 95.8333333],
  ])("turns %s of downtime into an availability", (text, expected) => {
    expect(percent(text)).toBeCloseTo(expected, 6)
  })

  it.each([
    ["500", /between 0 and 100/],
    ["often", /between 0 and 100/],
    ["2 days a day", /more downtime than a day has/],
    ["-1", /between 0 and 100/],
  ])("refuses %s with a reason", (text, reason) => {
    const parsed = parseAvailability(text, "month")
    expect(parsed.ok ? "" : parsed.error).toMatch(reason)
  })

  it("never rounds an availability up into a better one", () => {
    expect(formatAvailability(99.988426)).toBe("99.9884%")
    expect(formatAvailability(99.99999)).toBe("99.99999%")
    expect(formatAvailability(99.9)).toBe("99.9%")
    expect(formatAvailability(99.95)).toBe("99.95%")
    expect(formatAvailability(50)).toBe("50%")
    expect(formatAvailability(100)).toBe("100%")
    for (const { percentage } of SLA_LEVELS) {
      expect(formatAvailability(percentage)).toBe(`${percentage}%`)
    }
  })
})

describe("error budget", () => {
  const month = periodOf("month")

  it("counts outages against what the target allows", () => {
    const budget = errorBudget(99.9, month, 1296, null)
    expect(budget.allowed).toBeCloseTo(2592, 6)
    expect(budget.usedShare).toBeCloseTo(0.5, 9)
    expect(budget.left).toBeCloseTo(1296, 6)
    expect(budget.reached).toBeCloseTo(99.95, 9)
  })

  it("says when the budget runs out at this pace", () => {
    // half gone after a third of the month: 1.5 times the even pace, so day 20
    const budget = errorBudget(99.9, month, 1296, 10)
    expect(budget.burnRate).toBeCloseTo(1.5, 9)
    expect(budget.runsOutOnDay).toBe(20)
    expect(errorBudget(99.9, month, 1296, 20).runsOutOnDay).toBeNull()
  })

  it("handles a spent budget and a target with none", () => {
    expect(errorBudget(99.9, month, 9999, 10)).toMatchObject({ left: 0, runsOutOnDay: null })
    expect(errorBudget(100, month, 1, null).usedShare).toBe(Infinity)
    expect(errorBudget(100, month, 0, null).usedShare).toBe(0)
  })

  it("adds up a list of outages, bare numbers as minutes", () => {
    expect(parseOutages("12m, 3m 20s")).toBe(920)
    expect(parseOutages("5\n10; 1h")).toBe(4500)
    expect(parseOutages("")).toBe(0)
    expect(parseOutages("12m, lots")).toBeNull()
  })
})

describe("services that depend on each other", () => {
  it("multiplies services in a row", () => {
    const chain = serviceChain("Web 99.9\nDatabase 99.95")
    expect(chain.percent).toBeCloseTo(99.9 * 0.9995, 9)
    expect(chain.services[0].share).toBeCloseTo(2 / 3, 6)
  })

  it("needs every copy down at once for a redundant service", () => {
    expect(serviceChain("Web 99 x2").percent).toBeCloseTo(99.99, 9)
    expect(serviceChain("ISP A 99.5 | ISP B 99").percent).toBeCloseTo(100 - 0.5 * 0.01, 9)
    expect(serviceChain("ISP A 99.5 | ISP B 99").services[0].name).toBe("ISP A or ISP B")
  })

  it("reads names that end in a number, and values without a name", () => {
    const { services } = serviceChain("Web server 2 99.9%\ndb1: 99,95\n99.5")
    expect(services.map(({ name, copies }) => [name, copies[0]])).toEqual([
      ["Web server 2", 99.9],
      ["db1", 99.95],
      ["Service 3", 99.5],
    ])
  })

  it("splits a list on commas without breaking names or decimal commas", () => {
    const read = (text: string) =>
      serviceChain(text).services.map(({ name, copies }) => [name, ...copies])
    expect(read("99.9,99.95,99.99")).toEqual([
      ["Service 1", 99.9],
      ["Service 2", 99.95],
      ["Service 3", 99.99],
    ])
    expect(read("Web 99.9 x2, Database 99,95; Queue 98")).toEqual([
      ["Web", 99.9, 99.9],
      ["Database", 99.95],
      ["Queue", 98],
    ])
    expect(read("Web server 2, 99.9")).toEqual([["Web server 2", 99.9]])
    expect(read("ISP A 99.5 | ISP B 99, DNS 99.99")).toEqual([
      ["ISP A or ISP B", 99.5, 99],
      ["DNS", 99.99],
    ])
  })

  it("refuses two values in one entry rather than calling the first one a name", () => {
    for (const text of ["99.9 99.95", "Web 99.9 Database 99.95", "Web 50% Database 99"]) {
      expect(serviceChain(text), text).toMatchObject({
        services: [],
        problems: [{ line: 1, text }],
      })
    }
  })

  it("points at the line it could not read instead of skipping it in silence", () => {
    const chain = serviceChain("Web 99.9\nS3\nQueue 120")
    expect(chain.problems).toEqual([
      { line: 2, text: "S3" },
      { line: 3, text: "Queue 120" },
    ])
    expect(chain.services).toHaveLength(1)
  })

  it("shows what a second copy of the weakest service buys", () => {
    const chain = serviceChain("Web 99\nDatabase 99.95")
    const spare = withSpare(chain)!
    expect(spare.name).toBe("Web")
    expect(spare.percent).toBeCloseTo(serviceChain("Web 99 x2\nDatabase 99.95").percent, 9)
  })
})
