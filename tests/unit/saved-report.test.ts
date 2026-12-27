import { describe, expect, it } from "vitest"
import { parseCsv, toCsv } from "@/lib/csv"
import { buildReport, readReport, reportTable } from "@/lib/projects/saved-report"
import { safeHeaderValue, withoutSecrets } from "@/lib/projects/without-secrets"

const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

describe("a report as a project keeps it", () => {
  it("leaves out what there is none of", () => {
    expect(buildReport({ summary: "Nothing found", text: " \n", table: "Host\r\n" })).toEqual({
      summary: "Nothing found",
    })
  })

  it("keeps the start of a long one, in whole lines and rows, and says how much", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `line ${i} é`).join("\n")
    const table = toCsv(
      ["Host", "Note"],
      Array.from({ length: 9000 }, (_, i) => [`host-${i}`, 'said "no", twice'])
    )
    const report = buildReport({ summary: "x", text, table })
    // ten of these fit in one account document
    expect(size(report)).toBeLessThan(100_000)
    const lines = report.text!.split("\n")
    const { rows } = reportTable(report.table!)
    expect(lines.at(-1)).toBe(`line ${lines.length - 1} é`)
    expect(rows.at(-1)).toEqual([`host-${rows.length - 1}`, 'said "no", twice'])
    expect(report.kept).toBe(
      `the first ${lines.length.toLocaleString("en-US")} of 5,000 lines and the first ${rows.length.toLocaleString("en-US")} of 9,000 rows`
    )
  })

  it("shortens one endless line or cell instead of dropping what follows it", () => {
    const report = buildReport({
      summary: "x",
      text: `${"a".repeat(90_000)}\nlast line`,
      table: toCsv(
        ["Name", "Data"],
        [
          ["first", "b".repeat(90_000)],
          ["second", ""],
        ]
      ),
    })
    expect(report.kept).toBeUndefined()
    expect(report.text).toMatch(/^a{5000} \(cut here, 90,000 characters in all\)\nlast line$/)
    expect(reportTable(report.table!).rows.map(([name]) => name)).toEqual(["first", "second"])
  })

  it("reads no more of an imported one than a tool could have saved", () => {
    const { summary, text, table } = readReport({ summary: 7, text: "a".repeat(4_000_000) })
    expect(text!.length).toBeLessThan(100_000)
    expect([summary, table]).toEqual(["", ""])
  })

  it("reads back what an export wrote, formula guard included", () => {
    const rows = [
      ["=1+1", 'a "b", c'],
      ["-5", "two\nlines"],
      ["", ""],
      ["@x", "'quoted'"],
    ]
    expect(parseCsv(toCsv(["A", "B"], rows))).toEqual([["A", "B"], ...rows])
    expect(parseCsv("a\r\n")).toEqual([["a"]])
  })

  it("guards formulas, not numbers, and not a column that has to stay exact", () => {
    const values = ["=1+1", "+1 555 0100", "-5 apples", "-5.0e10", "-1E-7", "-5"]
    const rows = values.map((value) => [value, value])
    expect(toCsv(["Text", "Password"], rows, ["Password"]).trim().split("\r\n").slice(1)).toEqual([
      "'=1+1,=1+1",
      "'+1 555 0100,+1 555 0100",
      "'-5 apples,-5 apples",
      "-5.0e10,-5.0e10",
      "-1E-7,-1E-7",
      "-5,-5",
    ])
  })

  it("names columns for people and drops the ones nothing fills", () => {
    expect(reportTable("days_left,Host name,ttl,limitDbm\r\n3,,60,20\r\n").head).toEqual([
      "Days left",
      "TTL",
      "Limit dBm",
    ])
    // an imported column can carry the name of something every object has
    expect(reportTable("constructor\r\n1\r\n").head).toEqual(["Constructor"])
  })
})

describe("what a report leaves out", () => {
  it("keeps the host of a link that could sign someone in", () => {
    expect(withoutSecrets("Sends to https://example.com/reset?token=8f3a9c2b7d1e4f60, twice")).toBe(
      "Sends to https://example.com/(hidden), twice"
    )
    expect(withoutSecrets("Sends to https://example.com/news?page=2")).toBe(
      "Sends to https://example.com/news?page=2"
    )
  })

  it.each([
    "0;url=https://example.com/reset?token=8f3a9c2b7d1e4f60",
    "https://example.net/a,https://example.com/reset?token=8f3a9c2b7d1e4f60",
    "[reset](https://example.com/reset?token=8f3a9c2b7d1e4f60)",
    "https://example.com/it's?token=8f3a9c2b7d1e4f60",
  ])("finds the link inside %s", (text) => {
    expect(withoutSecrets(text)).not.toContain("8f3a9c2b7d1e4f60")
    expect(withoutSecrets(text)).toContain("(hidden)")
  })

  it("keeps what a header review needs, and never a session", () => {
    expect(safeHeaderValue("Set-Cookie", "sid=abc123; Path=/; HttpOnly")).toBe(
      "sid=(hidden); Path=/; HttpOnly"
    )
    expect(
      safeHeaderValue(
        "set-cookie",
        "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT, sid=abc123; Secure"
      )
    ).toBe("a=(hidden); Expires=Wed, 21 Oct 2026 07:28:00 GMT, sid=(hidden); Secure")
    expect(safeHeaderValue("set-cookie", "abc123; Path=/")).toBe("(hidden); Path=/")
    expect(safeHeaderValue("X-CSRF-Token", "abc123")).toBe("(hidden)")
    expect(safeHeaderValue("Access-Control-Allow-Credentials", "true")).toBe("true")
    expect(safeHeaderValue("cache-control", "max-age=60")).toBe("max-age=60")
  })
})
