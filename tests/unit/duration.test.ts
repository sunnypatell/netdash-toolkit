import { describe, expect, it } from "vitest"
import { parseDuration } from "@/lib/duration"

describe("parseDuration", () => {
  it.each([
    ["90 min", 5400],
    ["1h 30m", 5400],
    ["1h30m", 5400],
    ["1 hour and 30 minutes", 5400],
    ["1:30", 5400],
    ["1:30:15", 5415],
    ["an hour", 3600],
    ["half an hour", 1800],
    ["2.5 days", 216000],
    ["1,500 ms", 1.5],
    ["250 µs", 0.00025],
    ["8h, 45m, 36s", 31536],
    ["2 weeks", 1209600],
    ["1 mo", 2592000],
    ["1 y", 31536000],
  ])("reads %s", (text, seconds) => {
    expect(parseDuration(text)).toBeCloseTo(seconds, 9)
  })

  it("needs a unit unless the field has one of its own", () => {
    expect(parseDuration("70")).toBeNull()
    expect(parseDuration("70", 0.001)).toBeCloseTo(0.07, 12)
  })

  it.each(["", "soon", "5 parsecs", "1h banana", "-5 min", "1:75"])("rejects %j", (text) => {
    expect(parseDuration(text)).toBeNull()
  })
})
