import { describe, expect, it } from "vitest"
import {
  explainRegex,
  fromOtherDialect,
  plainRegexError,
  readRegexLiteral,
} from "@/lib/regex-explain"
import { REGEX_PRESETS } from "@/lib/regex-presets"
import { runRegexMatch } from "@/lib/regex-run"

const find = (label: string, input: string) => {
  const { pattern, flags } = REGEX_PRESETS.find((preset) => preset.label === label)!
  const result = runRegexMatch({ pattern, flags, input, maxMatches: 100 }, 1000)
  expect(result.error, label).toBeNull()
  return result.matches.map((match) => match.match)
}

describe("presets", () => {
  it.each(REGEX_PRESETS.slice(0, -1).map((preset) => [preset.label, preset.sample] as const))(
    "%s finds something in its own sample",
    (label, sample) => {
      expect(find(label, sample).length).toBeGreaterThan(0)
    }
  )

  it("IPv4: four octets up to 255, and never part of a longer number", () => {
    const label = "IPv4 address"
    expect(find(label, "0.0.0.0 255.255.255.255 (10.0.0.1), at 192.0.2.1.")).toEqual([
      "0.0.0.0",
      "255.255.255.255",
      "10.0.0.1",
      "192.0.2.1",
    ])
    expect(find(label, "256.1.1.1 1.2.3 1.2.3.4.5 01.2.3.4 1.2.3.400")).toEqual([])
  })

  it("IPv4 networks: a prefix from 0 to 32", () => {
    const label = "IPv4 network (CIDR)"
    expect(find(label, "0.0.0.0/0 10.0.0.0/8 192.0.2.0/32")).toHaveLength(3)
    expect(find(label, "10.0.0.0/33 10.0.0.0/240 10.0.0.0")).toEqual([])
  })

  it("IPv6: every place the :: can fall", () => {
    const label = "IPv6 address"
    const good = [
      "::",
      "::1",
      "1::",
      "2001:db8::",
      "2001:db8::1",
      "1:2:3:4:5:6:7:8",
      "1:2:3:4:5:6:7::",
      "1::3:4:5:6:7:8",
      "1:2:3::6:7:8",
      "::2:3:4:5:6:7:8",
      "::ffff:192.0.2.1",
      "FE80::1",
    ]
    for (const address of good)
      expect(find(label, `from ${address} to`), address).toEqual([address])
    for (const bad of ["12:34:56", "1::2::3", "1:2:3:4:5:6:7:8:9", "00:0c:29:11:22:33", "12345::1"])
      expect(find(label, `from ${bad} to`), bad).toEqual([])
  })

  it("MAC: one separator throughout, or the dotted form", () => {
    const label = "MAC address"
    expect(find(label, "00:00:5E:00:53:01 00-00-5e-00-53-02 0000.5e00.5303")).toHaveLength(3)
    expect(find(label, "00:00-5E:00:53:01 00:00:5E:00:53 0g:00:5E:00:53:01")).toEqual([])
  })

  it("host names: whole labels that end in a name, not a number", () => {
    const label = "Host name"
    expect(find(label, "a.example.com, xn--bcher-kva.example and example.xn--p1ai")).toEqual([
      "a.example.com",
      "xn--bcher-kva.example",
      "example.xn--p1ai",
    ])
    expect(find(label, "localhost 192.0.2.1")).toEqual([])
  })

  it("none of the working ones runs away on hostile text", () => {
    const hostile = [
      "a".repeat(5000),
      "1.".repeat(2500),
      "a-".repeat(2500),
      "a.".repeat(2500) + "!",
      "00:".repeat(2000),
      "http://" + ".".repeat(5000),
      "IN=" + "SRC=1 ".repeat(800),
    ]
    for (const preset of REGEX_PRESETS.slice(0, -1)) {
      for (const input of hostile) {
        const { pattern, flags } = preset
        const result = runRegexMatch({ pattern, flags, input, maxMatches: 10 }, 1000)
        expect(result.deadlineHit, preset.label).toBe(false)
        expect(result.scanMs, preset.label).toBeLessThan(700)
      }
    }
  })
})

describe("the pattern in words", () => {
  const says = (pattern: string, flags = "") =>
    explainRegex(pattern, flags).steps.map((step) => [step.text, step.says])

  it("reads a log pattern", () => {
    expect(says(String.raw`user (?<user>\S+) \d{1,3}?$`)).toEqual([
      ["user ", 'the text "user "'],
      ["(?<user> ... )", "group 1, named user, kept as a result:"],
      ["\\S+", "anything but a space, tab or line break, one or more times"],
      [" ", "a space"],
      ["\\d{1,3}?", "a digit, 1 to 3 times, as few as possible"],
      ["$", "the end of the text"],
    ])
  })

  it("covers every character of the pattern", () => {
    for (const { pattern, flags } of REGEX_PRESETS) {
      const { steps } = explainRegex(pattern, flags)
      const shown = steps.map((step) => step.text.replace(" ... )", "").replace(/ \.\.\. .*/, ""))
      // each group shows its closing half beside the opening one, so compare without brackets
      const strip = (text: string) => text.replace(/[()]|[+*?]|\{[\d,]+\}/g, "").length
      expect(strip(shown.join("")), pattern).toBeLessThanOrEqual(strip(pattern))
      expect(strip(shown.join("")), pattern).toBeGreaterThan(strip(pattern) - 12)
    }
  })

  it("lets the flags change the meaning", () => {
    expect(says("^.$", "ms").map(([, text]) => text)).toEqual([
      "the start of a line",
      "any character",
      "the end of a line",
    ])
  })

  it("reads sets, ranges and escapes", () => {
    expect(says(String.raw`[^\s"-]`)[0][1]).toBe('any character except spaces and line breaks, " -')
    expect(says("[a-fA-F0-9_]")[0][1]).toBe('one of a to f, A to F, digits, "_"')
    expect(says("[:-]")[0][1]).toBe("one of : -")
    expect(says("\\u{1F600}", "u")[0][1]).toBe("the character U+1F600")
    expect(says("\\p{L}+", "u")[0][1]).toBe("a letter, in any script, one or more times")
    expect(says("[\\p{L}--[a-z]]x", "v").map(([text]) => text)).toEqual(["[\\p{L}--[a-z]]", "x"])
  })

  it("names the groups in order", () => {
    expect(explainRegex("(a)(?:b)(?<c>c(d))").groups).toEqual([null, "c", null])
  })

  it("points at a repeat inside a repeat", () => {
    expect(explainRegex("^(a+)+$").nested).toBe("(a+)+")
    expect(explainRegex("(?:\\w*\\s?)*x").nested).toBe("(?:\\w*\\s?)*")
    expect(explainRegex("(a+){2,}").nested).toBe("(a+){2,}")
    expect(explainRegex("(ab)+c+").nested).toBeNull()
    expect(explainRegex("(a+)?b").nested).toBeNull()
  })

  it("names what other engines leave out", () => {
    expect(explainRegex("(?<=a)(b)\\1").unusual).toEqual(["lookaround", "backreferences"])
    expect(explainRegex("(a)b").unusual).toEqual([])
  })
})

describe("patterns written for something else", () => {
  it("rewrites python, pcre and posix spellings", () => {
    expect(fromOtherDialect("(?i)(?P<user>\\w+)@(?P=user)", "g")).toEqual({
      pattern: "(?<user>\\w+)@\\k<user>",
      flags: "gi",
    })
    expect(fromOtherDialect("[[:digit:][:alpha:]]+", "")?.pattern).toBe("[0-9a-zA-Z]+")
    expect(fromOtherDialect("\\Aabc\\z", "")?.pattern).toBe("^abc$")
  })

  it("leaves a javascript pattern alone", () => {
    for (const { pattern, flags } of REGEX_PRESETS)
      expect(fromOtherDialect(pattern, flags)).toBeNull()
    // an escaped backslash before a capital a
    expect(fromOtherDialect("\\\\A", "")).toBeNull()
  })

  it("keeps the ends of the text even with the m flag", () => {
    const { pattern, flags } = fromOtherDialect("\\Aa\\z", "m")!
    expect(new RegExp(pattern, flags).test("a")).toBe(true)
    expect(new RegExp(pattern, flags).test("b\na")).toBe(false)
  })

  it("reads a pasted literal", () => {
    expect(readRegexLiteral("/^\\d+\\/[/a]$/gi")).toEqual({ pattern: "^\\d+\\/[/a]$", flags: "gi" })
    for (const text of ["/etc/init.d/", "\\d+", "//", "/a/x"])
      expect(readRegexLiteral(text)).toBeNull()
  })
})

describe("errors in plain words", () => {
  const error = (pattern: string, flags = "") => {
    try {
      new RegExp(pattern, flags)
      return null
    } catch (thrown) {
      return plainRegexError((thrown as Error).message, pattern)
    }
  }

  it.each([
    ["(a", "", /no closing \)/],
    ["a)", "", /no opening \(/],
    ["[a", "", /no closing \]/],
    ["*a", "", /nothing before it to repeat/],
    ["[z-a]", "", /runs backwards/],
    ["(?P<a>b)", "", /written \(\?<name>/],
    ["(?>a)", "", /atomic groups/],
    ["a++", "", /possessive/],
    ["\\-", "u", /do not allow/],
    ["a\\", "", /lone \\/],
  ])("%s", (pattern, flags, says) => {
    expect(error(pattern, flags)).toMatch(says)
  })
})
