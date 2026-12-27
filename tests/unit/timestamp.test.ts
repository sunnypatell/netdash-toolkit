import { describe, expect, it } from "vitest"
import {
  CLOCKS,
  detectUnit,
  formatRelativeToNow,
  httpDate,
  instantIn,
  isoIn,
  ldapTime,
  nsToMs,
  ntpHex,
  parseTimestampInput,
  smallestId,
  spanBetween,
  type ReadingId,
} from "@/lib/timestamp"
import {
  isTimeZone,
  sayInZone,
  zoneChanges,
  zonedTimeToEpochMs,
  zoneOffsetMs,
} from "@/lib/timezones"

// a zone with dst, so nothing here passes by reading the ambient clock
process.env.TZ = "America/New_York"

// 24 december 2026, 12:00 in new york, a thursday
const NOW = Date.UTC(2026, 11, 24, 17)

function read(input: string, unit: ReadingId | "auto" = "auto", timeZone = "UTC") {
  const result = parseTimestampInput(input, { unit, timeZone, now: NOW })
  if (!result.ok) throw new Error(`${input}: ${result.error}`)
  return result
}

const iso = (input: string, unit: ReadingId | "auto" = "auto", timeZone = "UTC") =>
  isoIn(read(input, unit, timeZone).ns, "UTC")

describe("detectUnit", () => {
  it("ranks positive values by magnitude", () => {
    expect(detectUnit(1609459200)).toBe("s")
    expect(detectUnit(1609459200000)).toBe("ms")
    expect(detectUnit(1609459200000000)).toBe("us")
    expect(detectUnit(1.7e18)).toBe("ns")
  })

  it("ranks negative values on absolute magnitude, not sign", () => {
    // a sign-blind `num > 9999999999` called every pre-1970 ms/µs/ns timestamp "seconds"
    expect(detectUnit(-1609459200)).toBe("s")
    expect(detectUnit(-1609459200000)).toBe("ms")
    expect(detectUnit(-1609459200000000)).toBe("us")
    expect(detectUnit(-1.7e18)).toBe("ns")
  })

  it("is symmetric around zero", () => {
    for (const value of [1, 1e6, 1609459200, 1.6e12, 1.6e15, 1.6e18]) {
      expect(detectUnit(value), String(value)).toBe(detectUnit(-value))
    }
  })
})

describe("parseTimestampInput", () => {
  it("reads iso 8601 with an offset exactly, not as its leading digits", () => {
    const result = read("2021-01-01T00:00:00Z")
    expect(nsToMs(result.ns)).toBe(1609459200000)
    expect(result.kind).toBe("iso")
    expect(iso("2021-01-01T05:30:00+05:30")).toBe("2021-01-01T00:00:00.000Z")
  })

  it("reads offset-less iso input in the selected zone and says so", () => {
    const result = read("2021-01-01T00:00:00", "auto", "America/New_York")
    expect(nsToMs(result.ns)).toBe(1609477200000)
    expect(result.note).toMatch(/America\/New_York/)
  })

  // rfc 9557, section 4.1
  it("reads the zone a time names in brackets", () => {
    const read = (text: string) => {
      const result = parseTimestampInput(text, { timeZone: "America/New_York" })
      return result.ok ? [Number(nsToMs(result.ns)) / 1000, result.note] : [result.error]
    }
    const berlin = [1767600000, "Read in Europe/Berlin time, as the text says."]
    expect(read("2026-01-05T09:00:00[Europe/Berlin]")).toEqual(berlin)
    expect(read("2026-01-05T09:00:00[!Europe/Berlin][u-ca=hebrew]")).toEqual(berlin)
    expect(read("2026-01-05T09:00:00[+09:00]")).toEqual([1767571200, null])
    // a browser knows BST as bangladesh
    expect(read("2026-01-05T09:00:00[BST]")).toEqual([1767600000, "BST read as UTC+01:00."])
    // an offset decides, and only a different one is worth a word
    expect(read("2026-01-05T09:00:00+01:00[Europe/Berlin]")).toEqual([1767600000, null])
    expect(read("2022-07-08T00:14:07Z[Europe/Paris]")).toEqual([1657239247, null])
    expect(read("2022-07-08T00:14:07+01:00[Europe/Paris]")).toEqual([
      1657235647,
      "The offset in the text was used, although Europe/Paris is at UTC+02:00 at that moment.",
    ])
    expect(read("2026-01-05T09:00:00[Foo/Bar]")).toEqual([
      1767621600,
      'No offset in the text, so it was read as America/New_York time. "Foo/Bar" was not understood.',
    ])
  })

  it("treats a bare iso date as midnight in the selected zone", () => {
    expect(nsToMs(read("2021-01-01").ns)).toBe(1609459200000)
    expect(nsToMs(read("2021-01-01", "auto", "Asia/Tokyo").ns)).toBe(1609459200000 - 9 * 3600000)
  })

  it("auto-detects the unix scales, before 1970 too", () => {
    for (const input of ["1609459200", "1609459200000", "1609459200000000"]) {
      expect(iso(input), input).toBe("2021-01-01T00:00:00.000Z")
    }
    expect(read("1700000000000000000").unit).toBe("ns")
    expect(iso("1700000000000000000")).toBe("2023-11-14T22:13:20.000Z")
    expect(read("-1609459200000").unit).toBe("ms")
    expect(iso("-1609459200000")).toBe("1919-01-01T00:00:00.000Z")
    expect(iso("0")).toBe("1970-01-01T00:00:00.000Z")
  })

  it("honours an explicit unit over auto-detection", () => {
    expect(iso("1609459200", "ms")).toBe("1970-01-19T15:04:19.200Z")
  })

  it("keeps every digit of a nanosecond value", () => {
    const { ns } = read("1700000000123456789")
    expect(instantIn(ns, "ns")).toBe("1700000000123456789")
    expect(instantIn(ns, "us")).toBe("1700000000123456")
    expect(isoIn(ns, "UTC")).toBe("2023-11-14T22:13:20.123456789Z")
    expect(isoIn(read("2023-11-14T22:13:20.123456Z").ns, "UTC")).toBe("2023-11-14T22:13:20.123456Z")
  })

  it("accepts exponents, hex, separators and the wrappers people paste", () => {
    expect(iso("1e9")).toBe("2001-09-09T01:46:40.000Z")
    expect(iso("0x65538c80")).toBe("2023-11-14T15:04:32.000Z")
    expect(iso("1,700,000,000")).toBe("2023-11-14T22:13:20.000Z")
    for (const input of [
      "@1700000000",
      "/Date(1700000000000)/",
      "<t:1700000000:F>",
      '"exp": 1700000000,',
      "date: Tue, 14 Nov 2023 22:13:20 GMT",
      "whenCreated: 20231114221320.0Z",
    ]) {
      expect(iso(input), input).toBe("2023-11-14T22:13:20.000Z")
    }
  })

  it("rejects junk and out-of-range values with a message", () => {
    for (const input of [
      "",
      "   ",
      "not a date",
      "2021-13-45",
      "1e999",
      "zzzz 5",
      "9".repeat(400),
    ]) {
      const result = parseTimestampInput(input, { now: NOW })
      expect(result.ok, input).toBe(false)
      if (!result.ok) expect(result.error, input).toBeTruthy()
    }
    const huge = parseTimestampInput("999999999999999999999", { unit: "ms", now: NOW })
    expect(huge.ok).toBe(false)
    if (!huge.ok) expect(huge.error).toMatch(/range/i)
    expect(parseTimestampInput("1".padEnd(309, "0"), { unit: "s", now: NOW }).ok).toBe(false)
  })
})

describe("formats that count from somewhere else", () => {
  it.each([
    ["132539328000000000", "filetime", "2021-01-01T00:00:00.000Z"],
    ["637450560000000000", "ticks", "2021-01-01T00:00:00.000Z"],
    ["631152000", "cocoa", "2021-01-01T00:00:00.000Z"],
    ["631152000000000000", "cocoa_ns", "2021-01-01T00:00:00.000Z"],
    ["44197", "excel", "2021-01-01T00:00:00.000Z"],
    ["3818448000", "ntp", "2021-01-01T00:00:00.000Z"],
    ["13379123456789012", "webkit", "2024-12-19T23:10:56.789012Z"],
  ] as const)("converts %s as %s", (input, unit, expected) => {
    expect(iso(input, unit)).toBe(expected)
  })

  it.each([
    ["132539328000000000", "filetime"],
    ["637450560000000000", "ticks"],
    ["44197.5", "excel"],
    ["3913056000", "ntp"],
    // it read as unix microseconds in the year 2393
    ["13379123456789012", "webkit"],
  ])("names %s without being told", (input, unit) => {
    expect(read(input).unit).toBe(unit)
  })

  it("offers the other formats the same digits fit", () => {
    expect(read("631152000").unit).toBe("s")
    expect(read("631152000").others.map((other) => other.id)).toContain("cocoa")
  })

  it("reads both halves of an ntp timestamp, and writes it back", () => {
    expect(iso("e94ef400.80000000")).toBe("2024-01-15T00:00:00.500Z")
    expect(ntpHex(read("2024-01-15T00:00:00.5Z").ns)).toBe("e94ef400.80000000")
    // the count restarts when 32 bits run out
    expect(iso("00000000.00000000")).toBe("2036-02-07T06:28:16.000Z")
  })

  it("says active directory's never is not a date", () => {
    const never = parseTimestampInput("9223372036854775807", { now: NOW })
    expect(never.ok).toBe(false)
    if (!never.ok) expect(never).toMatchObject({ meaning: true, error: /never/ })
  })

  it("survives a round trip through every clock", () => {
    const { ns } = read("2021-01-01T00:00:00Z")
    for (const { id } of CLOCKS) expect(read(instantIn(ns, id), id).ns, id).toBe(ns)
  })

  it("renders the small scales rounded down, off a non-round instant", () => {
    const { ns } = read("2021-01-01T00:00:00.500Z")
    expect(instantIn(ns, "s")).toBe("1609459200")
    expect(instantIn(ns, "ms")).toBe("1609459200500")
    expect(instantIn(ns, "cocoa")).toBe("631152000")
    expect(instantIn(ns, "excel")).toBe("44197.000006")
    expect(instantIn(ns, "filetime")).toBe("132539328005000000")
  })
})

describe("ids that carry a time", () => {
  it("reads the ids the platforms document", () => {
    // discord's own example, and x's from its snowflake announcement era
    expect(read("175928847299117063")).toMatchObject({ unit: "discord", kind: "id" })
    expect(iso("175928847299117063")).toBe("2016-04-30T11:18:25.796Z")
    expect(iso("1212092628029698048", "x")).toBe("2019-12-31T19:26:16.771Z")
  })

  it("offers the other platforms for a bare id, and none for a link", () => {
    const bare = read("1212092628029698048")
    expect(bare.others.map((other) => other.id)).toContain("x")
    const link = read("https://x.com/TwitterDev/status/1212092628029698048")
    expect(link.label).toMatch(/^X/)
    expect(link.others).toEqual([])
    expect(isoIn(link.ns, "UTC")).toBe("2019-12-31T19:26:16.771Z")
  })

  it("reads uuid 1 and 7, ulid and objectid, and says a uuid 4 has no time", () => {
    // the rfc 9562 test vectors
    expect(iso("017F22E2-79B0-7CC3-98C4-DC0C0C07398F")).toBe("2022-02-22T19:22:22.000Z")
    expect(iso("C232AB00-9414-11EC-B3C8-9F6BDECED846")).toBe("2022-02-22T19:22:22.000Z")
    expect(iso("1EC9414C-232A-6B00-B3C8-9F6BDECED846")).toBe("2022-02-22T19:22:22.000Z")
    expect(iso("01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe("2016-07-30T23:54:10.259Z")
    expect(iso("507f1f77bcf86cd799439011")).toBe("2012-10-17T21:13:27.000Z")
    const random = parseTimestampInput("919108f7-52d1-4320-9bac-f847db4148a8", { now: NOW })
    expect(random).toMatchObject({ ok: false, meaning: true })
    // appendix b.1 puts a time in a version 8, so only its maker can say
    const custom = parseTimestampInput("2489E9AD-2EE2-8E00-8EC9-32D5F69181C0", { now: NOW })
    expect(custom).toMatchObject({ error: expect.stringMatching(/program that made it/) })
  })

  it("gives the smallest id for a moment, which reads back as that moment", () => {
    const { ns } = read("2024-01-15T00:00:00Z")
    for (const id of ["discord", "x"] as const) expect(read(smallestId(ns, id)!, id).ns).toBe(ns)
    expect(smallestId(read("2005-01-01").ns, "x")).toBeNull()
  })
})

describe("written dates", () => {
  it.each([
    ["Tue, 14 Nov 2023 22:13:20 GMT", "UTC"],
    ["Tue, 14 Nov 2023 17:13:20 -0500", "UTC"],
    ["Tuesday, 14-Nov-23 22:13:20 GMT", "UTC"],
    ["Tue Nov 14 22:13:20 UTC 2023", "UTC"],
    ["Nov 14 22:13:20 2023 GMT", "UTC"],
    ["[14/Nov/2023:22:13:20 +0000]", "UTC"],
    ["14 November 2023 10:13:20 PM UTC", "UTC"],
    ["November 14th, 2023 5:13:20pm", "America/New_York"],
    ["2023/11/14 22:13:20", "UTC"],
    ["2023-11-14 22:13:20.000 +0000 UTC", "UTC"],
    ["2023-11-14 22:13:20+00", "UTC"],
    ["2023-11-14 10:13:20 PM", "UTC"],
    ["2023-11-14 5:13:20 p.m. EST", "UTC"],
    ["11/14/2023 22:13:20", "UTC"],
    ["14.11.2023 22:13:20", "UTC"],
    ["20231114T221320Z", "UTC"],
    ["20231114221320.0Z", "UTC"],
    ["20231114221320", "UTC"],
  ])("reads %s in %s", (input, zone) => {
    expect(iso(input, "auto", zone)).toBe("2023-11-14T22:13:20.000Z")
  })

  it("reads a date with no zone in the chosen zone, never the browser's", () => {
    expect(iso("Jan 5 2024 10:00", "auto", "Asia/Tokyo")).toBe("2024-01-05T01:00:00.000Z")
  })

  it("does not guess at a clock that contradicts itself", () => {
    expect(iso("2024-01-05 12:30 AM")).toBe("2024-01-05T00:30:00.000Z")
    for (const input of ["2024-01-05 14:00 AM", "Jan 5 2024 14:00 AM"]) {
      expect(parseTimestampInput(input), input).toMatchObject({
        ok: false,
        error: expect.stringMatching(/14 .* AM/i),
      })
    }
  })

  it("says what it assumed", () => {
    expect(read("Oct 11 22:14:15").note).toMatch(/No year.*2026/)
    expect(read("Mar 1 00:00:00").note).toMatch(/2026/)
    expect(read("02/03/2024").note).toMatch(/month\/day\/year/)
    expect(iso("02/03/2024")).toBe("2024-02-03T00:00:00.000Z")
    expect(read("Tue Nov 14 22:13:20 CST 2023").note).toMatch(/CST read as UTC-06:00/)
  })

  it("takes a syslog date from last year when this year's is months ahead", () => {
    const result = parseTimestampInput("Dec 30 10:00:00", { now: Date.UTC(2026, 0, 5) })
    expect(result.ok && isoIn(result.ns, "UTC")).toBe("2025-12-30T10:00:00.000Z")
  })
})

describe("relative times", () => {
  const ny = (input: string) =>
    sayInZone(nsToMs(read(input, "auto", "America/New_York").ns), "America/New_York")

  it.each([
    ["now", "Thursday 24 December 2026, 12:00:00"],
    ["3 hours ago", "Thursday 24 December 2026, 09:00:00"],
    ["now-15m", "Thursday 24 December 2026, 11:45:00"],
    ["in 2 days", "Saturday 26 December 2026, 12:00:00"],
    ["+1d 2h", "Friday 25 December 2026, 14:00:00"],
    ["a week ago", "Thursday 17 December 2026, 12:00:00"],
    ["2 months ago", "Saturday 24 October 2026, 12:00:00"],
    ["next month", "Sunday 24 January 2027, 12:00:00"],
    ["today", "Thursday 24 December 2026, 00:00:00"],
    ["yesterday noon", "Wednesday 23 December 2026, 12:00:00"],
    ["tomorrow at 9am", "Friday 25 December 2026, 09:00:00"],
    ["5pm tomorrow", "Friday 25 December 2026, 17:00:00"],
    ["next friday 5pm", "Friday 25 December 2026, 17:00:00"],
    ["next thursday", "Thursday 31 December 2026, 00:00:00"],
    ["last monday 08:30", "Monday 21 December 2026, 08:30:00"],
    ["17:45", "Thursday 24 December 2026, 17:45:00"],
  ])("%s is %s", (input, expected) => {
    expect(ny(input)).toBe(expected)
  })

  it("keeps the wall clock when a day crosses a clock change", () => {
    const result = parseTimestampInput("tomorrow noon", {
      timeZone: "America/New_York",
      now: Date.UTC(2026, 2, 7, 17),
    })
    // 8 march 2026 is 23 hours long, so 24 hours later would be 13:00
    expect(result.ok && isoIn(result.ns, "America/New_York")).toBe("2026-03-08T12:00:00.000-04:00")
  })

  it("ends a month where the target month ends", () => {
    const result = parseTimestampInput("1 month ago", { now: Date.UTC(2026, 2, 31, 12) })
    expect(result.ok && isoIn(result.ns, "UTC")).toBe("2026-02-28T12:00:00.000Z")
  })

  it.each([
    "300000 years ago",
    "in 99999999 years",
    "999999999 days ago",
    "now-99999y",
    // the zone has no era, so this one came out as the year 2564
    "2900 years 112 days ago",
    "30000000 hours and 1 day ago",
    `${"9".repeat(320)} seconds ago`,
  ])("says that %s is out of range", (input) => {
    for (const timeZone of ["UTC", "America/New_York"]) {
      expect(parseTimestampInput(input, { now: NOW, timeZone })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/out of range/),
      })
    }
  })

  it("tells a capital M, a month, from a small one", () => {
    const at = (text: string) => {
      const result = parseTimestampInput(text, { now: Date.parse("2026-12-26T15:00:00Z") })
      return result.ok ? new Date(nsToMs(result.ns)).toISOString().slice(0, 16) : result.error
    }
    expect(at("now-1M")).toBe("2026-11-26T15:00")
    expect(at("now-1m")).toBe("2026-12-26T14:59")
    expect(at("in 1Y 2M")).toBe("2028-02-26T15:00")
    // capitals all the way still mean minutes
    expect(at("1H 30M ago")).toBe("2026-12-26T13:30")
    expect(at("3 MINUTES AGO")).toBe("2026-12-26T14:57")
  })

  it("does not guess a direction or a word it does not know", () => {
    for (const input of ["3 hours", "in 3 parsecs", "someday", "friday-ish", "25:00"]) {
      expect(parseTimestampInput(input, { now: NOW }).ok, input).toBe(false)
    }
  })
})

describe("output", () => {
  it("writes the formats other systems ask for", () => {
    const { ns } = read("1700000000")
    expect(httpDate(ns)).toBe("Tue, 14 Nov 2023 22:13:20 GMT")
    expect(ldapTime(ns)).toBe("20231114221320.0Z")
    expect(isoIn(ns, "Asia/Kolkata")).toBe("2023-11-15T03:43:20.000+05:30")
  })

  it("measures between two times, exactly and on a calendar", () => {
    const from = read("2024-01-31T00:00:00Z").ns
    const to = read("2025-03-01T06:30:05.250Z").ns
    const span = spanBetween(to, from, "UTC")
    expect(span.elapsed).toBe("395 days 6 hours 30 minutes 5 seconds")
    expect(span.calendar).toBe("1 year 1 month 1 day")
    expect(span.seconds).toBe("34,151,405.25")
    expect(spanBetween(from, from, "UTC")).toMatchObject({
      elapsed: "no time at all",
      calendar: null,
    })
  })
})

// the same clock time at both ends is a whole number of days, whatever the clocks did in between
describe("calendar spans over a clock change", () => {
  it.each([
    ["America/New_York", "2026-02-07T17:00:00Z", "2026-03-08T16:00:00Z", "1 month 1 day"],
    ["Europe/London", "2026-02-28T09:00:00Z", "2026-03-30T08:00:00Z", "1 month 2 days"],
    ["Europe/London", "2026-09-20T08:00:00Z", "2026-10-25T08:30:00Z", "1 month 4 days"],
    ["UTC", "2026-01-05T10:00:00.900Z", "2026-02-07T10:00:00.100Z", "1 month 1 day"],
    ["UTC", "2026-01-05T10:00:00.900Z", "2026-03-05T10:00:00.100Z", "1 month 27 days"],
  ])("%s, %s to %s", (zone, from, to, calendar) => {
    expect(spanBetween(read(from).ns, read(to).ns, zone).calendar).toBe(calendar)
  })
})

describe("a zone from a link", () => {
  it("is checked before it is used", () => {
    expect(isTimeZone("Mars/Phobos")).toBe(false)
    expect(isTimeZone("")).toBe(false)
    expect(isTimeZone("Europe/Berlin")).toBe(true)
  })

  it("lists its clock changes to the second", () => {
    const year = zoneChanges(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1), "America/New_York")
    expect(year.map((change) => new Date(change.at).toISOString())).toEqual([
      "2026-03-08T07:00:00.000Z",
      "2026-11-01T06:00:00.000Z",
    ])
    expect(zoneChanges(Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1), "UTC")).toEqual([])
  })
})

describe("zone math", () => {
  it("maps wall-clock fields to the right instant on both sides of dst", () => {
    expect(zonedTimeToEpochMs({ year: 2021, month: 1, day: 1, hour: 0 }, "UTC")).toBe(1609459200000)
    expect(zonedTimeToEpochMs({ year: 2021, month: 1, day: 1, hour: 0 }, "America/New_York")).toBe(
      1609477200000
    )
    expect(zonedTimeToEpochMs({ year: 2021, month: 7, day: 1, hour: 12 }, "America/New_York")).toBe(
      Date.UTC(2021, 6, 1, 16, 0, 0)
    )
  })

  it("reports offsets east and west of utc", () => {
    const summer = Date.UTC(2021, 6, 1)
    expect(zoneOffsetMs(summer, "UTC")).toBe(0)
    expect(zoneOffsetMs(summer, "America/New_York")).toBe(-4 * 3600 * 1000)
    expect(zoneOffsetMs(summer, "Asia/Kolkata")).toBe(5.5 * 3600 * 1000)
    expect(zoneOffsetMs(Date.UTC(2021, 0, 1), "America/New_York")).toBe(-5 * 3600 * 1000)
  })
})

describe("formatRelativeToNow", () => {
  it("describes both directions", () => {
    const now = 1609459200000
    expect(formatRelativeToNow(now, now)).toBe("now")
    expect(formatRelativeToNow(now - 3600000, now)).toBe("1 hour ago")
    expect(formatRelativeToNow(now + 7200000, now)).toBe("in 2 hours")
    expect(formatRelativeToNow(now + 31536000000, now)).toBe("in 1 year")
  })
})

describe("a wall clock inside a spring-forward gap resolves forward", () => {
  it("returns 03:30 EDT, not 01:30 EST, for a 02:30 that never happens", () => {
    // 02:00-03:00 does not exist in new york, and the solver settled an hour BEFORE what was asked
    const { ns } = read("2026-03-08T02:30:00", "auto", "America/New_York")
    expect(isoIn(ns, "UTC")).toBe("2026-03-08T07:30:00.000Z")
    expect(sayInZone(nsToMs(ns), "America/New_York")).toContain("03:30")
  })

  it("picks the first of the two occurrences when fall-back repeats an hour", () => {
    // 2026-11-01 01:30 happens twice in new york; the earlier one is EDT
    const epochMs = zonedTimeToEpochMs(
      { year: 2026, month: 11, day: 1, hour: 1, minute: 30 },
      "America/New_York"
    )
    expect(new Date(epochMs).toISOString()).toBe("2026-11-01T05:30:00.000Z")
  })

  it("still round trips every ordinary wall clock, all year, in four zones", () => {
    for (const zone of ["America/New_York", "Europe/London", "Australia/Sydney", "Asia/Kolkata"]) {
      for (let day = 1; day <= 365; day++) {
        const probe = new Date(Date.UTC(2026, 0, day, 12))
        const fields = {
          year: probe.getUTCFullYear(),
          month: probe.getUTCMonth() + 1,
          day: probe.getUTCDate(),
          hour: 12,
          minute: 0,
          second: 0,
        }
        const instant = zonedTimeToEpochMs(fields, zone)
        const label = `${zone} ${fields.year}-${fields.month}-${fields.day}`
        expect(sayInZone(new Date(instant).getTime(), zone), label).toContain("12:00:00")
      }
    }
  })
})

describe("dst gaps and overlaps resolve the same way east and west of utc", () => {
  // temporal "compatible": a gap moves forward by its length, an overlap takes the earlier instant
  const at = (zone: string, fields: Parameters<typeof zonedTimeToEpochMs>[0]) =>
    new Date(zonedTimeToEpochMs(fields, zone)).toISOString()

  it("moves a london gap time forward, like new york", () => {
    // 01:00-02:00 does not exist on 2026-03-29; 01:30 read at GMT is 02:30 BST
    expect(at("Europe/London", { year: 2026, month: 3, day: 29, hour: 1, minute: 30 })).toBe(
      "2026-03-29T01:30:00.000Z"
    )
  })

  it("takes the earlier, BST, occurrence of a repeated london hour", () => {
    expect(at("Europe/London", { year: 2026, month: 10, day: 25, hour: 1, minute: 30 })).toBe(
      "2026-10-25T00:30:00.000Z"
    )
  })

  it("moves a sydney gap time forward", () => {
    // 2026-10-04 02:00 AEST jumps to 03:00 AEDT; 02:30 read at +10 is 03:30 AEDT
    expect(at("Australia/Sydney", { year: 2026, month: 10, day: 4, hour: 2, minute: 30 })).toBe(
      "2026-10-03T16:30:00.000Z"
    )
  })

  it("takes the earlier, AEDT, occurrence of a repeated sydney hour", () => {
    expect(at("Australia/Sydney", { year: 2026, month: 4, day: 5, hour: 2, minute: 30 })).toBe(
      "2026-04-04T15:30:00.000Z"
    )
  })

  it("leaves the new york answers where they were", () => {
    expect(at("America/New_York", { year: 2026, month: 3, day: 8, hour: 2, minute: 30 })).toBe(
      "2026-03-08T07:30:00.000Z"
    )
    expect(at("America/New_York", { year: 2026, month: 11, day: 1, hour: 1, minute: 30 })).toBe(
      "2026-11-01T05:30:00.000Z"
    )
  })
})

describe("out-of-range iso fields are rejected, not rolled over", () => {
  const rejects = (input: string, message: RegExp) => {
    const result = parseTimestampInput(input, { timeZone: "UTC" })
    expect(result.ok, input).toBe(false)
    if (!result.ok) expect(result.error, input).toMatch(message)
  }

  it("rejects an hour, minute or second past the clock face", () => {
    // Date.UTC rolled 25:61:61 into 02:02:01 the next day
    rejects("2024-01-01T25:61:61", /hour 25/i)
    rejects("2024-01-01T23:61:00", /minute 61/i)
    rejects("2024-01-01T23:59:60", /second 60/i)
    rejects("2024-01-01T25:00:00Z", /hour 25/i)
  })

  it("rejects a day the month does not have, with or without an offset", () => {
    // Date.UTC and Date.parse both rolled 2023-02-30 into 2 March
    rejects("2023-02-30", /february 2023 has 28 days/i)
    rejects("2023-02-30T00:00:00Z", /february 2023 has 28 days/i)
    rejects("2024-04-31T12:00:00+02:00", /april 2024 has 30 days/i)
    rejects("2024-13-01", /month 13/i)
  })

  it("still accepts the edges that exist", () => {
    for (const input of ["2024-02-29", "2024-01-31T23:59:59", "2024-12-31T23:59:59.999Z"]) {
      expect(parseTimestampInput(input, { timeZone: "UTC" }).ok, input).toBe(true)
    }
    // ecma-262 date time string format allows 24:00:00 as the end of the day
    expect(iso("2024-01-01T24:00:00")).toBe("2024-01-02T00:00:00.000Z")
    rejects("2024-01-01T24:00:01", /hour 24/i)
  })

  it("does not call a leap second a date that never was", () => {
    rejects("2016-12-31T23:59:60Z", /^Second 60 only exists in a leap second/)
    rejects("2016-12-31T23:59:61Z", /second 61 is out of range/i)
  })

  it("reads a comma fraction with an offset, as it already did without one", () => {
    expect(iso("2024-01-01T12:00:00,5Z")).toBe("2024-01-01T12:00:00.500Z")
  })
})

describe("formatRelativeToNow carries a rounded value into the next unit", () => {
  const now = 1609459200000

  it("says 1 hour, not 60 minutes, at 59.5 minutes", () => {
    expect(formatRelativeToNow(now - 59.5 * 60000, now)).toBe("1 hour ago")
    expect(formatRelativeToNow(now + 59.5 * 1000, now)).toBe("in 1 minute")
    expect(formatRelativeToNow(now - 23.5 * 3600000, now)).toBe("about 1 day ago")
    expect(formatRelativeToNow(now - 6.5 * 86400000, now)).toBe("about 1 week ago")
  })

  it("keeps ordinary rounding inside a unit", () => {
    expect(formatRelativeToNow(now - 59.4 * 60000, now)).toBe("59 minutes ago")
    expect(formatRelativeToNow(now - 90 * 60000, now)).toBe("about 2 hours ago")
  })

  it("says about when the rounding hides something", () => {
    const years = (count: number) => count * 31_536_000_000
    expect(formatRelativeToNow(now - years(2.6), now)).toBe("about 3 years ago")
    expect(formatRelativeToNow(now + years(2), now)).toBe("in 2 years")
  })
})
