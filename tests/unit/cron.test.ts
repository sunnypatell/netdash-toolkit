import { describe, expect, it } from "vitest"
import {
  analyzeCron,
  cronWarnings,
  describeCron,
  dstNotes,
  fieldMeaning,
  formatRelativeMs,
  joinFields,
  readCron,
  type CronDialect,
} from "@/lib/cron"
import { elsewhere, readSimple, writeSimple, type SimpleCron } from "@/lib/cron-convert"

// the old parser stepped a minute at a time for 1000 iterations, a 16h40m search window
const FROM = new Date("2026-07-29T18:30:00Z")

function partsIn(date: Date, timeZone: string) {
  const bag: Record<string, string> = {}
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date)) {
    bag[part.type] = part.value
  }
  return bag
}

function nextCronRuns(
  expression: string,
  options: { timeZone?: string; count?: number; from?: Date | null; dialect?: CronDialect } = {}
) {
  const { runs, error, noRuns } = analyzeCron(expression, {
    timeZone: "UTC",
    from: FROM,
    ...options,
  })
  return { runs: runs.map((date) => ({ date })), error: error ?? noRuns }
}

function reading(expression: string, dialect?: CronDialect) {
  const read = readCron(expression, dialect)
  if (!read.ok) throw new Error(`${expression}: ${read.error}`)
  return read.reading
}

const standard = (expression: string, dialect?: CronDialect) =>
  joinFields(reading(expression, dialect).fields)

describe("next runs", () => {
  it("projects weekday 09:00 runs far past the old 16h40m search window", () => {
    const { runs, error } = nextCronRuns("0 9 * * 1-5", {
      timeZone: "America/New_York",
      count: 5,
      from: FROM,
    })
    expect(error).toBeNull()
    expect(runs).toHaveLength(5)
    for (const run of runs) {
      const p = partsIn(run.date, "America/New_York")
      expect(`${p.hour}:${p.minute}`).toBe("09:00")
      expect(["Mon", "Tue", "Wed", "Thu", "Fri"]).toContain(p.weekday)
    }
    // strictly increasing
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].date.getTime()).toBeGreaterThan(runs[i - 1].date.getTime())
    }
  })

  it("projects the monthly preset, which is a month away not minutes", () => {
    const { runs, error } = nextCronRuns("0 0 1 * *", { timeZone: "UTC", count: 3, from: FROM })
    expect(error).toBeNull()
    expect(runs.map((r) => r.date.toISOString())).toEqual([
      "2026-08-01T00:00:00.000Z",
      "2026-09-01T00:00:00.000Z",
      "2026-10-01T00:00:00.000Z",
    ])
  })

  it("ORs day-of-month with day-of-week, as posix cron does", () => {
    const { runs } = nextCronRuns("0 0 13 * 5", { timeZone: "UTC", count: 6, from: FROM })
    const days = runs.map((r) => partsIn(r.date, "UTC"))
    // AND-ing would only ever produce Friday the 13th
    expect(days.some((p) => p.weekday === "Fri" && p.day !== "13")).toBe(true)
    expect(days.some((p) => p.day === "13")).toBe(true)
  })

  it("accepts 7 as a sunday alias", () => {
    const { runs, error } = nextCronRuns("0 9 * * 7", { timeZone: "UTC", count: 3, from: FROM })
    expect(error).toBeNull()
    expect(runs).toHaveLength(3)
    for (const run of runs) expect(partsIn(run.date, "UTC").weekday).toBe("Sun")
  })

  it("handles names, L, nth-weekday, ? and seconds", () => {
    for (const expression of [
      "0 0 * * MON-FRI",
      "0 0 1 JAN,APR,JUL,OCT *",
      "0 0 L * *",
      "0 0 * * 5#3",
      "0 0 ? * MON-FRI",
      "*/30 * * * * *",
      "0 0 0 1 1 * 2030",
    ]) {
      const { runs, error } = nextCronRuns(expression, { timeZone: "UTC", count: 2, from: FROM })
      expect(error, `${expression} failed: ${error}`).toBeNull()
      expect(runs.length, expression).toBeGreaterThan(0)
    }
  })

  // the smoke test above asserts only "some run exists", so a dropped nth qualifier went unnoticed
  it("puts 5#3 on the third friday of the month, not on every friday", () => {
    const { runs, error } = nextCronRuns("0 0 * * 5#3", {
      timeZone: "UTC",
      count: 4,
      from: FROM,
    })
    expect(error).toBeNull()
    expect(runs.map((run) => run.date.toISOString().slice(0, 10))).toEqual([
      "2026-08-21",
      "2026-09-18",
      "2026-10-16",
      "2026-11-20",
    ])
  })

  it("fires a 6-field seconds expression every 30 seconds, not every minute", () => {
    const { runs, error } = nextCronRuns("*/30 * * * * *", {
      timeZone: "UTC",
      count: 3,
      from: FROM,
    })
    expect(error).toBeNull()
    const gaps = runs.slice(1).map((run, i) => run.date.getTime() - runs[i].date.getTime())
    expect(gaps).toEqual([30_000, 30_000])
  })

  it("resolves @daily and reports @reboot honestly instead of silently empty", () => {
    expect(nextCronRuns("@daily", { timeZone: "UTC", count: 1, from: FROM }).runs).toHaveLength(1)
    const reboot = nextCronRuns("@reboot", { timeZone: "UTC", count: 1, from: FROM })
    expect(reboot.runs).toHaveLength(0)
    expect(reboot.error).toMatch(/startup/i)
  })

  it("keeps a daily run at the same local wall clock across a dst transition", () => {
    // 2027-03-14 is spring forward in New York; naive local-hour arithmetic duplicates or skips it
    const { runs } = nextCronRuns("0 3 * * *", {
      timeZone: "America/New_York",
      count: 4,
      from: new Date("2027-03-12T12:00:00Z"),
    })
    expect(runs).toHaveLength(4)
    for (const run of runs) {
      expect(partsIn(run.date, "America/New_York").hour).toBe("03")
    }
    const utcHours = runs.map((r) => r.date.getUTCHours())
    // the utc hour must shift when the offset changes, proving the zone is real
    expect(new Set(utcHours).size).toBe(2)
  })

  it("returns nothing without an error when the caller has no clock yet", () => {
    expect(nextCronRuns("0 9 * * 1-5", { from: null })).toEqual({ runs: [], error: null })
  })

  it("reports invalid expressions instead of silently returning nothing", () => {
    expect(nextCronRuns("not a cron", { from: FROM }).error).toBeTruthy()
    expect(nextCronRuns("", { from: FROM }).error).toBeTruthy()
  })
})

describe("reading every dialect into one shape", () => {
  it("expands ranges that wrap past the end, which croner refuses", () => {
    expect(standard("0 22-2 * * *")).toBe("0 22,23,0,1,2 * * *")
    expect(standard("0 0 * * FRI-MON")).toBe("0 0 * * 5,6,0,1")
    expect(standard("0 0 * NOV-FEB *")).toBe("0 0 * 11,12,1,2 *")
    // the stride carries across the boundary
    expect(standard("0 22-2/2 * * *")).toBe("0 22,0,2 * * *")
  })

  it("leaves ordinary expressions as they were written", () => {
    for (const expression of ["0 9 * * 1-5", "*/15 * * * *", "0 0 L * *", "0 0 * * 5#3"]) {
      expect(standard(expression)).toBe(expression)
    }
    expect(standard("  0   9 * * 1-5 ")).toBe("0 9 * * 1-5")
  })

  it("makes wrap-around ranges schedulable", () => {
    const { runs, error } = nextCronRuns("0 22-2 * * *", { count: 5 })
    expect(error).toBeNull()
    expect(runs.map((r) => r.date.getUTCHours())).toEqual([22, 23, 0, 1, 2])
  })

  it("gives a start with a step its end, and projects it", () => {
    // it was described and then refused as a syntax error
    expect(standard("5/15 * * * *")).toBe("5-59/15 * * * *")
    const { runs } = nextCronRuns("5/15 * * * *", { count: 4 })
    expect(runs.map((r) => r.date.getUTCMinutes())).toEqual([35, 50, 5, 20])
  })

  it("writes sunday as 0 wherever it was 7, which kubernetes needs", () => {
    expect(standard("0 9 * * 7")).toBe("0 9 * * 0")
    expect(standard("0 9 * * 5-7")).toBe("0 9 * * 5,6,0")
    expect(standard("0 9 * * 7#2")).toBe("0 9 * * 0#2")
  })

  // cronie and robfig both run these at the first value, and croner refuses them
  it.each([
    ["*/90 * * * *", "0 * * * *", "Every hour"],
    ["0 */36 * * *", "0 0 * * *", "At 00:00, every day"],
    ["10-20/15 * * * *", "10 * * * *", "At 10 minutes past the hour"],
    ["0 0 */40 * *", "0 0 */31 * *", "At 00:00, on day 1 of the month"],
    ["0 0 * * */9", "0 0 * * */7", "At 00:00, only on Sunday"],
    ["0 0 * * 7-7", "0 0 * * 0-0", "At 00:00, only on Sunday"],
  ])("runs a step longer than its field once: %s", (expression, plain, words) => {
    expect(standard(expression)).toBe(plain)
    expect(describeCron(expression).description).toBe(words)
    expect(nextCronRuns(expression).runs).not.toHaveLength(0)
  })

  it("keeps the star of a day field, which decides how the two combine", () => {
    const { runs } = nextCronRuns("0 0 */40 * 5", { count: 2 })
    expect(runs.map((r) => r.date.toISOString().slice(0, 10))).toEqual(["2027-01-01", "2027-10-01"])
  })

  it("tells the six field dialects apart", () => {
    expect(reading("*/30 * * * * *").dialect).toBe("seconds")
    expect(reading("0 0 9 ? * 2-6").dialect).toBe("quartz")
    expect(reading("0 9 ? * 2-6 *").dialect).toBe("aws")
    expect(reading("cron(0 9 ? * MON-FRI *)").dialect).toBe("aws")
    expect(reading("0 0 0 1 1 ? 2030").dialect).toBe("quartz")
  })

  it("counts sunday as 1 for quartz and aws", () => {
    expect(standard("0 0 9 ? * 2-6")).toBe("0 9 * * 1-5")
    expect(standard("0 9 ? * 2-6 *")).toBe("0 9 * * 1-5")
    expect(standard("0 0 9 ? * 6#3")).toBe("0 9 * * 5#3")
    expect(standard("0 0 9 ? * L")).toBe("0 9 * * 6")
    expect(standard("0 0 9 * * 2-6", "quartz")).toBe("0 9 * * 1-5")
    // the name is fine there, only 0 is not
    expect(standard("0 0 9 ? * SUN")).toBe("0 9 * * SUN")
    expect(standard("cron(0 9 ? * SUN-THU *)")).toBe("0 9 * * SUN-THU")
  })

  it("reads a year at the end the way it describes it", () => {
    // the words said "only in 2030" while the runs were an error
    expect(describeCron("0 0 1 1 * 2030").description).toMatch(/2030/)
    const { runs } = nextCronRuns("0 0 1 1 * 2030", { count: 3 })
    expect(runs.map((r) => r.date.toISOString())).toEqual(["2030-01-01T00:00:00.000Z"])
  })

  it("takes a whole crontab line or a yaml line", () => {
    expect(reading("17 3 * * 1 /usr/bin/backup --all").command).toBe("/usr/bin/backup --all")
    expect(standard("17 3 * * 1 root /usr/bin/backup")).toBe("17 3 * * 1")
    expect(reading("@daily /usr/bin/backup")).toMatchObject({ command: "/usr/bin/backup" })
    expect(standard("- cron: '15 4,5 * * *'  # twice")).toBe("15 4,5 * * *")
  })

  it("names the field that is wrong, and what would be right", () => {
    const errorOf = (expression: string, dialect?: CronDialect) => {
      const read = readCron(expression, dialect)
      return read.ok ? "" : read.error
    }
    expect(errorOf("60 9 * * *")).toMatch(/Minute 60 is out of range\. Use 0 to 59/)
    expect(errorOf("0 9 * FOO *")).toMatch(/Month cannot be "FOO"/)
    expect(errorOf("0 9 * * 8")).toMatch(/Day of week 8/)
    expect(errorOf("*/0 * * * *")).toMatch(/step of 0/)
    expect(errorOf("H 2 * * *")).toMatch(/Jenkins/)
    expect(errorOf("1 2 3")).toMatch(/3 fields/)
    expect(errorOf("0 9 * * *", "quartz")).toMatch(/Quartz takes 6 or 7 fields/)
    expect(errorOf("0 0 9 13 * 6", "quartz")).toMatch(/only one of the two day fields/)
    expect(errorOf("0 0 9 ? * 0", "quartz")).toMatch(/Day of week 0/)
    // CronExpression.checkIncrementRange, which looks at a step only where no range is given
    expect(errorOf("0 */60 * * * ?")).toMatch(/Quartz refuses a step of 60 .* Use 1 to 59/)
    expect(errorOf("0 0-10/60 * * * ?")).toBe("")
    expect(errorOf("@fortnightly")).toMatch(/not a macro/)
  })

  it("refuses the lists of days that quartz and aws refuse", () => {
    const read = (expression: string) => readCron(expression)
    // quartz runs 2,4#2 on the second monday only
    for (const expression of [
      "0 0 9 ? * 2#1,2#3",
      "0 0 9 ? * 2,4#2",
      "cron(0 9 ? * 3#1,6#3 *)",
      "0 0 9 ? * 2L,6L",
      "0 0 1W,15W * *",
    ]) {
      expect(read(expression), expression).toMatchObject({ error: /has to stand alone/ })
    }
    expect(standard("0 9 * * 1#1,1#3")).toBe("0 9 * * 1#1,1#3")
    expect(standard("0 0 9 ? * MON,WED")).toBe("0 9 * * MON,WED")
  })
})

describe("describeCron", () => {
  it("describes plain and extended syntax", () => {
    expect(describeCron("0 9 * * 1-5").description).toMatch(/09:00/)
    expect(describeCron("0 0 L * *").description).toMatch(/last day/i)
    expect(describeCron("0 0 * * 5#3").description).toMatch(/third Friday/i)
    expect(describeCron("@reboot").description).toMatch(/startup/i)
    expect(describeCron("0 0 L-2 * *").description).toMatch(/2 days before/i)
  })

  it("surfaces an error string rather than throwing on junk", () => {
    const result = describeCron("nope")
    expect(result.description).toBeNull()
    expect(result.error).toBeTruthy()
    expect(describeCron("").error).toBeTruthy()
  })
})

describe("what one field matches", () => {
  it("lists values instead of repeating the syntax", () => {
    expect(fieldMeaning("minute", "*/15")).toBe("0, 15, 30, 45")
    expect(fieldMeaning("minute", "*")).toBe("every minute")
    expect(fieldMeaning("minute", "*/2")).toMatch(/0, 2, 4, 6, 8, 10 \.\.\. 58 \(30 values\)/)
    expect(fieldMeaning("dayOfWeek", "1-5")).toBe("Monday to Friday")
    expect(fieldMeaning("dayOfWeek", "5#3")).toBe("third Friday of the month")
    expect(fieldMeaning("dayOfWeek", "5L")).toBe("last Friday")
    expect(fieldMeaning("dayOfMonth", "15W")).toBe("Monday to Friday nearest day 15")
  })
})

describe("analyzeCron", () => {
  it("reports a valid expression with a description and runs", () => {
    const result = analyzeCron("0 9 * * 1-5", { timeZone: "UTC", count: 5, from: FROM })
    expect(result.error).toBeNull()
    expect(result.runs).toHaveLength(5)
    expect(result.description).toBeTruthy()
  })

  it("stays valid when no date can match", () => {
    const result = analyzeCron("0 0 31 2 *", { timeZone: "UTC", from: FROM })
    expect(result.error).toBeNull()
    expect(result.description).toBeTruthy()
    expect(result.noRuns).toMatch(/never runs/)
  })

  it("projects days counted back from the end of the month", () => {
    const { runs } = analyzeCron("0 0 L-2 * *", {
      count: 3,
      from: new Date("2026-02-01T00:00:00Z"),
    })
    expect(runs.map((date) => date.toISOString().slice(0, 10))).toEqual([
      "2026-02-26",
      "2026-03-29",
      "2026-04-28",
    ])
  })

  it("projects a list that mixes days with ones counted from the end", () => {
    const { runs } = analyzeCron("0 0 1,L-3 * *", {
      count: 3,
      from: new Date("2026-02-01T12:00:00Z"),
    })
    expect(runs.map((date) => date.toISOString().slice(0, 10))).toEqual([
      "2026-02-25",
      "2026-03-01",
      "2026-03-28",
    ])
  })

  it("skips a month that is too short to count that far back in", () => {
    const from = new Date("2026-12-27T00:00:00Z")
    const days = (text: string) =>
      analyzeCron(text, { count: 3, from }).runs.map((date) => date.toISOString().slice(0, 10))
    expect(days("0 0 L-29 2 *")).toEqual([])
    expect(days("0 0 L-28 2 *")).toEqual(["2028-02-01", "2032-02-01", "2036-02-01"])
    expect(days("0 0 L-30 * *")).toEqual(["2027-01-01", "2027-03-01", "2027-05-01"])
    // the other day field still counts
    expect(days("0 0 L-29 2 1")).toEqual(["2027-02-01", "2027-02-08", "2027-02-15"])
  })

  it("is invalid, but does not throw, for junk and empty input", () => {
    for (const expression of ["", "   ", "x y z", "60 99 * * *"]) {
      const result = analyzeCron(expression, { from: FROM })
      expect(result.reading, expression).toBeNull()
      expect(result.error, expression).toBeTruthy()
      expect(result.runs, expression).toEqual([])
    }
  })
})

describe("formatRelativeMs", () => {
  it("renders two coarse units", () => {
    expect(formatRelativeMs(0)).toBe("now")
    expect(formatRelativeMs(90000)).toBe("in 1m 30s")
    expect(formatRelativeMs(90061000)).toBe("in 1d 1h")
    expect(formatRelativeMs(-3600000)).toBe("1h 0m ago")
  })
})

// found by brute-forcing the posix rules against real time, not by reading croner's answer back

describe("? means no specific value in one day field, not both", () => {
  const from = new Date("2026-02-01T00:00:00Z")
  const days = (expression: string, count: number) =>
    nextCronRuns(expression, { timeZone: "UTC", count, from }).runs.map((r) =>
      r.date.toISOString().slice(0, 10)
    )

  it("reads ? as * so the other day field still restricts", () => {
    // croner read a ? in either day field as cancelling both, so a friday-only job fired daily
    expect(standard("0 0 ? * 5")).toBe("0 0 * * 5")
    expect(standard("0 0 13 * ?")).toBe("0 0 13 * *")
  })

  it("fires only on fridays for 0 0 ? * 5", () => {
    expect(days("0 0 ? * 5", 4)).toEqual(["2026-02-06", "2026-02-13", "2026-02-20", "2026-02-27"])
  })

  it("fires only on the 13th for 0 0 13 * ?", () => {
    expect(days("0 0 13 * ?", 3)).toEqual(["2026-02-13", "2026-03-13", "2026-04-13"])
  })
})

describe("the dom/dow OR does not drop a day", () => {
  const firstOfMonth = (expression: string, year: number, month: number) => {
    const first = new Date(Date.UTC(year, month, 1))
    const from = new Date(first.getTime() - 3 * 86400000)
    return nextCronRuns(expression, { timeZone: "UTC", count: 6, from }).runs.map((r) =>
      r.date.toISOString().slice(0, 10)
    )
  }

  it("still fires on 1 March when february had 28 days and the 1st is a weekend", () => {
    // croner omitted this run for 2025, 2026 and 2031; "the 1st, or any monday" includes it
    for (const year of [2025, 2026, 2031]) {
      expect(firstOfMonth("0 0 1 * 1", year, 2), `${year}-03-01`).toContain(`${year}-03-01`)
    }
  })

  it("never drops a first-of-month across nine years", () => {
    for (let year = 2024; year <= 2032; year++) {
      for (let month = 0; month < 12; month++) {
        const iso = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
        expect(firstOfMonth("0 0 1 * 1", year, month), iso).toContain(iso)
      }
    }
  })

  it("keeps the OR when one half is a quartz extension", () => {
    const days = nextCronRuns("0 0 L * 1", {
      timeZone: "UTC",
      count: 8,
      from: new Date("2026-02-01T12:00:00Z"),
    }).runs.map((r) => r.date.toISOString().slice(0, 10))
    expect(days).toContain("2026-02-28") // last day of february
    expect(days).toContain("2026-02-02") // a monday
  })

  // cronie: entry.c flags a day field starting with '*', find_jobs ANDs the fields if either is flagged
  it("ANDs the day fields when either one starts with *, as cronie does", () => {
    const runs = nextCronRuns("0 0 */2 * 1", {
      timeZone: "UTC",
      count: 6,
      from: new Date("2026-02-01T00:00:00Z"),
    }).runs
    // odd days that are also mondays, not every odd day plus every monday
    expect(runs.map((r) => r.date.toISOString().slice(0, 10))).toEqual([
      "2026-02-09",
      "2026-02-23",
      "2026-03-09",
      "2026-03-23",
      "2026-04-13",
      "2026-04-27",
    ])
    for (const run of runs) {
      expect(run.date.getUTCDay()).toBe(1)
      expect(run.date.getUTCDate() % 2).toBe(1)
    }
  })

  it("ANDs a starred day-of-week too", () => {
    // 13th of the month on sun, tue, thu or sat only
    const days = nextCronRuns("0 0 13 * */2", {
      timeZone: "UTC",
      count: 4,
      from: new Date("2026-01-01T00:00:00Z"),
    }).runs.map((r) => r.date)
    expect(days).toHaveLength(4)
    for (const day of days) {
      expect(day.getUTCDate()).toBe(13)
      expect([0, 2, 4, 6]).toContain(day.getUTCDay())
    }
  })

  it("keeps the OR when the same days are written without a leading *", () => {
    // 1-31/2 lists the odd days too, but it does not start with '*', so DOM_STAR stays clear
    const days = nextCronRuns("0 0 1-31/2 * 1", {
      timeZone: "UTC",
      count: 4,
      from: new Date("2026-01-31T12:00:00Z"),
    }).runs.map((r) => r.date.toISOString().slice(0, 10))
    expect(days).toEqual(["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-05"])
  })

  it("leaves a single-restriction expression on the plain engine path", () => {
    const only13th = nextCronRuns("0 0 13 * *", {
      timeZone: "UTC",
      count: 3,
      from: new Date("2026-02-01T00:00:00Z"),
    }).runs.map((r) => r.date.toISOString().slice(0, 10))
    expect(only13th).toEqual(["2026-02-13", "2026-03-13", "2026-04-13"])
  })
})

describe("words for the two day fields", () => {
  it("says or where cron means or", () => {
    // cronstrue writes "on day 13 of the month, and on Friday", which is friday the 13th
    expect(describeCron("0 0 13 * 5").description).toBe(
      "At 00:00, on day 13 of the month, or on Friday"
    )
    expect(describeCron("0 0 1 6 1-5").description).toBe(
      "At 00:00, on day 1 of the month, or Monday through Friday, only in June"
    )
  })

  it("keeps and where both have to match", () => {
    expect(describeCron("0 0 */2 * 1").description).toMatch(/, and on Monday/)
  })

  it("says every day when that is what it is", () => {
    expect(describeCron("0 9 * * *").description).toBe("At 09:00, every day")
  })
})

describe("warnings", () => {
  const ids = (expression: string) => cronWarnings(reading(expression)).map((finding) => finding.id)

  it("catches the traps, and stays quiet on a plain schedule", () => {
    expect(ids("0 9 * * 1-5")).toEqual([])
    expect(ids("*/15 * * * *")).toEqual([])
    expect(ids("0 0 1 1 *")).toEqual([])
    expect(ids("* 9 * * *")).toEqual(["every-minute"])
    expect(ids("0 0 13 * 5")).toEqual(["day-rule"])
    expect(ids("*/7 * * * *")).toEqual(["uneven-minute"])
    expect(ids("0 */5 * * *")).toEqual(["uneven-hour"])
    expect(ids("0 0 31 * *")).toEqual(["short-months"])
    expect(ids("0 0 31 1 *")).toEqual([])
    expect(ids("5/15 * * * *")).toEqual(["open-step"])
    expect(ids("0 0 9 * * 1")).toEqual(["weekday-count"])
  })

  it("explains a step longer than its field, unless it does what it says", () => {
    const [warning] = cronWarnings(reading("*/90 * * * *"))
    expect(warning.title).toBe("This does not run every 90 minutes")
    expect(warning.why).toMatch(/\*\/90 means only minute 0\.$/)
    expect(ids("0 0 */31 * *")).toEqual(["long-step-dayOfMonth"])
    expect(ids("*/60 * * * *")).toEqual([])
    expect(ids("0 */24 * * *")).toEqual([])
  })

  it("says that a backwards range may never run", () => {
    const [warning] = cronWarnings(reading("0 22-2 * * *"))
    expect(warning).toMatchObject({ id: "backwards-hour", fix: "0 22,23,0,1,2 * * *" })
    expect(warning.why).toMatch(/Debian and Ubuntu accept it without an error and never run/)
    // debian's parser takes these too and matches no day
    for (const [range, fix] of [
      ["SAT-SUN", "6,0"],
      ["FRI-SUN", "5,6,0"],
      ["6-0", "6,0"],
      ["5-1", "5,6,0,1"],
    ]) {
      const [weekend] = cronWarnings(reading(`0 9 * * ${range}`))
      expect(weekend).toMatchObject({ id: "backwards-dayOfWeek", fix: `0 9 * * ${fix}` })
    }
    expect(ids("0 9 * * 6-7")).toEqual([])
    expect(ids("0 9 * * SUN-SAT")).toEqual([])
    // the job still runs on what is left, checked against debian's own parser
    for (const [expression, skipped] of [
      ["0 9 * * 1,6-0", "days"],
      ["0 9 1 * 6-0", "days"],
      ["0 9 1-31 * 6-0", "days"],
      ["0 22-2,12 * * *", "hours"],
    ]) {
      const { why } = cronWarnings(reading(expression)).find(({ id }) => id.startsWith("back"))!
      expect(why, expression).toMatch(
        new RegExp(`accept it without an error and skip those ${skipped}`)
      )
    }
    for (const expression of ["0 9 */2 * 6-0", "0 9 28-3 * 6-0", "0 22-2,23-1 * * *"]) {
      const { why } = cronWarnings(reading(expression)).find(({ id }) => id.startsWith("back"))!
      expect(why, expression).toMatch(/never run the job/)
    }
    // quartz reads over midnight
    expect(ids("0 0 22-2 ? * *")).toEqual([])
    expect(ids("0 0 12 ? * SAT-SUN")).toEqual([])
  })

  it("offers the fix in full", () => {
    const [warning] = cronWarnings(reading("* 9 * * *"))
    expect(warning.title).toMatch(/60 times a day/)
    expect(warning.fix).toBe("0 9 * * *")
    expect(cronWarnings(reading("*/7 * * * *"))[0].why).toMatch(/run at 56 .* 4 minutes later/)
  })

  // quartz answers "Unexpected end of expression" to a line of five fields
  it("writes the fix in the format it read", () => {
    const fixes = (expression: string, dialect?: CronDialect) =>
      cronWarnings(reading(expression, dialect)).map(({ fix }) => fix)
    expect(fixes("0 * 9 ? * 2-6")).toEqual(["0 0 9 ? * 2-6"])
    expect(fixes("cron(* 9 * * ? *)")).toEqual(["cron(0 9 * * ? *)"])
    expect(fixes("0 0 0 31 * ?")).toEqual(["0 0 0 L * ?"])
    expect(fixes("cron(0 0 31 * ? *)")).toEqual(["cron(0 0 L * ? *)"])
    expect(fixes("0 5/15 * * * *")).toEqual(["0 5-59/15 * * * *"])
    expect(fixes("0 0 22-2 * * *")).toEqual(["0 0 22,23,0,1,2 * * *"])
    // both document 0/15
    expect(fixes("0 0/15 * * * ?")).toEqual([])
    expect(fixes("cron(0/15 * * * ? *)")).toEqual([])
    // and refuse a line with no ? in it
    expect(fixes("0 0 9 * * 2-6", "quartz")).toEqual(["0 0 9 ? * 2-6"])
    expect(fixes("cron(0 9 * * * *)")).toEqual(["cron(0 9 * * ? *)"])
  })
})

describe("clock changes", () => {
  const from = new Date("2027-01-01T00:00:00Z")
  const notes = (expression: string, last?: string) =>
    dstNotes(
      reading(expression).fields,
      "America/New_York",
      from,
      last ? new Date(last) : undefined
    )

  it("names the time that does not exist and the one that happens twice", () => {
    const [spring] = notes("30 2 * * *")
    expect(spring.title).toBe("02:30 does not exist on Sunday 14 March 2027")
    const [autumn] = notes("30 1 * * *")
    expect(autumn.title).toBe("01:30 happens twice on Sunday 7 November 2027")
  })

  it("mentions a change only when the listed runs cross it", () => {
    expect(notes("0 9 * * *", "2027-01-08T00:00:00Z")).toEqual([])
    expect(notes("0 9 * * 1", "2027-03-20T00:00:00Z")[0].title).toMatch(
      /go forward on Sunday 14 March/
    )
    expect(notes("*/5 * * * *", "2027-03-20T00:00:00Z")).toEqual([])
  })
})

describe("the builder and the expression say the same thing", () => {
  const CASES: Array<[SimpleCron, string]> = [
    [{ every: "minutes", step: 1 }, "* * * * *"],
    [{ every: "minutes", step: 15 }, "*/15 * * * *"],
    [{ every: "hours", step: 6, minute: 5 }, "5 */6 * * *"],
    [{ every: "day", hour: 9, minute: 30 }, "30 9 * * *"],
    [{ every: "week", days: [1, 2, 3, 4, 5], hour: 9, minute: 0 }, "0 9 * * 1-5"],
    [{ every: "week", days: [0, 6], hour: 9, minute: 0 }, "0 9 * * 0,6"],
    [{ every: "month", day: 1, hour: 0, minute: 0 }, "0 0 1 * *"],
    [{ every: "month", day: "L", hour: 0, minute: 0 }, "0 0 L * *"],
  ]
  it.each(CASES)("%j is %s", (schedule, expression) => {
    expect(writeSimple(schedule)).toBe(expression)
    expect(readSimple(expression)).toEqual(schedule)
  })

  it("steps aside for anything it cannot show", () => {
    for (const expression of [
      "0 9 1 1 *",
      "0 9 13 * 5",
      "*/7 * * * *",
      "0 9 * * 5#3",
      "0 0 9 * * * 2030",
      "x",
    ]) {
      expect(readSimple(expression), expression).toBeNull()
    }
  })
})

describe("the same schedule elsewhere", () => {
  const forms = (expression: string, zone = "UTC") =>
    Object.fromEntries(elsewhere(reading(expression), zone).map((row) => [row.system, row.text]))

  it("writes a weekday morning for every system", () => {
    expect(forms("0 9 * * 1-5", "Europe/Berlin")).toEqual({
      Crontab: "0 9 * * 1-5",
      "systemd timer": "OnCalendar=Mon..Fri *-*-* 09:00:00 Europe/Berlin",
      "Kubernetes CronJob": 'schedule: "0 9 * * 1-5"\ntimeZone: "Europe/Berlin"',
      "GitHub Actions": '- cron: "0 9 * * 1-5"\n  timezone: "Europe/Berlin"',
      "AWS EventBridge": "cron(0 9 ? * MON-FRI *)",
      Quartz: "0 0 9 ? * MON-FRI",
    })
  })

  it("splits either-or days for systems that need one day field", () => {
    const both = forms("0 0 13 * 5")
    expect(both["AWS EventBridge"]).toBe("cron(0 0 13 * ? *)\ncron(0 0 ? * FRI *)")
    expect(both["systemd timer"]).toBe(
      "OnCalendar=*-*-13 00:00:00 UTC\nOnCalendar=Fri *-*-* 00:00:00 UTC"
    )
  })

  it("says when the two halves of a pair both run", () => {
    const rows = elsewhere(reading("0 0 13 * 5"), "UTC")
    for (const system of ["AWS EventBridge", "Quartz"]) {
      expect(rows.find((row) => row.system === system)?.note).toMatch(/runs twice/)
    }
  })

  it("gives each L, W or # day a schedule of its own", () => {
    const first = forms("0 9 * * 1#1,1#3")
    expect(first.Quartz).toBe("0 0 9 ? * 2#1\n0 0 9 ? * 2#3")
    expect(first["AWS EventBridge"]).toBe("cron(0 9 ? * 2#1 *)\ncron(0 9 ? * 2#3 *)")
    expect(first["systemd timer"]).toBe(
      "OnCalendar=Mon *-*-01..07 09:00:00 UTC\nOnCalendar=Mon *-*-15..21 09:00:00 UTC"
    )
    expect(forms("0 8 * * 5L,1L").Quartz).toBe("0 0 8 ? * 6L\n0 0 8 ? * 2L")
    expect(forms("0 9 * * 1,5,3#2").Quartz).toBe("0 0 9 ? * MON,FRI\n0 0 9 ? * 4#2")
    expect(forms("0 0 1,L-3 * 1#1")).toMatchObject({
      Quartz: "0 0 0 1 * ?\n0 0 0 L-3 * ?\n0 0 0 ? * 2#1",
      "AWS EventBridge": null,
    })
    const rows = elsewhere(reading("0 9 * * 1#1,1#3"), "UTC")
    expect(rows.find(({ system }) => system === "Quartz")?.note).toMatch(/^2 triggers/)
  })

  it("does not hand quartz a step it refuses", () => {
    expect(forms("0 */24 * * *").Quartz).toBe("0 0 0 * * ?")
    expect(forms("*/60 * * * *").Quartz).toBe("0 0 * * * ?")
  })

  it("writes month ends and nth weekdays where they exist", () => {
    expect(forms("0 0 L * *")).toMatchObject({
      Crontab: null,
      "systemd timer": "OnCalendar=*-*~01 00:00:00 UTC",
      "AWS EventBridge": "cron(0 0 L * ? *)",
    })
    expect(forms("0 0 * * 5#3")).toMatchObject({
      "systemd timer": "OnCalendar=Fri *-*-15..21 00:00:00 UTC",
      Quartz: "0 0 0 ? * 6#3",
    })
    expect(forms("0 0 * * 5L")["systemd timer"]).toBe("OnCalendar=Fri *-*~07/1 00:00:00 UTC")
    expect(forms("0 0 15W * *")["systemd timer"]).toBeNull()
  })

  it("does not hand github or crontab something they refuse", () => {
    expect(forms("*/2 * * * *")["GitHub Actions"]).toBeNull()
    expect(forms("*/5 * * * *")["GitHub Actions"]).toBe('- cron: "*/5 * * * *"')
    expect(forms("*/30 * * * * *").Crontab).toBeNull()
    expect(forms("*/15 * * * *")["AWS EventBridge"]).toBe("cron(0/15 * * * ? *)")
    expect(forms("*/15 * * * *")["systemd timer"]).toBe("OnCalendar=*-*-* *:00/15:00 UTC")
  })
})
