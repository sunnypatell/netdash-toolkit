import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
  describeJson,
  INDENT_TEXT,
  inspectJson,
  parseJson,
  sortKeys,
  writeJson,
  type JsonNode,
} from "@/lib/json-format"

function root(source: string): JsonNode {
  const parsed = parseJson(source)
  if (!parsed.ok) throw new Error(parsed.problem.message)
  return parsed.root
}
function problem(source: string) {
  const parsed = parseJson(source)
  if (parsed.ok) throw new Error(`expected ${source} to be rejected`)
  return parsed.problem
}
const warnings = (source: string) => inspectJson(source, root(source)).warnings

describe("agreement with the platform parser", () => {
  it("accepts and preserves every value JSON.stringify can write", () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.constantFrom("", "  ", "\t"), (value, indent) => {
        const source = JSON.stringify(value, null, 3)
        expect(JSON.parse(writeJson(root(source), indent))).toEqual(JSON.parse(source))
      })
    )
  })

  it("writes exactly what JSON.stringify writes for plain documents", () => {
    fc.assert(
      fc.property(fc.array(fc.dictionary(fc.stringMatching(/^[a-z]+$/), fc.integer())), (value) => {
        const source = JSON.stringify(value)
        expect(writeJson(root(source))).toBe(source)
        expect(writeJson(root(source), "  ")).toBe(JSON.stringify(value, null, 2))
      })
    )
  })

  it("rejects exactly what JSON.parse rejects", () => {
    const pieces = ["{", "}", "[", "]", ",", ":", '"a"', '"', "1", "-", "0", ".5", "e1", "true"]
    const more = ["nul", "null", " ", "\n", "\\", '"\\n"', '"\\x"', "'b'", "//", "\u00a0"]
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...pieces, ...more), { maxLength: 9 }), (parts) => {
        const source = parts.join("")
        let valid = true
        try {
          JSON.parse(source)
        } catch {
          valid = false
        }
        expect(parseJson(source).ok, JSON.stringify(source)).toBe(valid)
      }),
      { numRuns: 5000 }
    )
  })
})

describe("formatting", () => {
  const input = '{"a":1,"b":{"c":[]},"d":{}}'

  it("indents with spaces or a real tab, and leaves empty brackets closed", () => {
    expect(writeJson(root(input), INDENT_TEXT["2"])).toBe(
      '{\n  "a": 1,\n  "b": {\n    "c": []\n  },\n  "d": {}\n}'
    )
    expect(writeJson(root(input), INDENT_TEXT["4"])).toContain('\n    "a": 1')
    expect(writeJson(root(input), INDENT_TEXT.tab)).toContain('\n\t\t"c": []')
  })

  it("keeps key order, number spelling and repeated keys, which JSON.parse does not", () => {
    const source = '{"b":1,"10":1.10,"2":1e2,"id":12345678901234567890,"z":-0,"b":2}'
    expect(writeJson(root(source))).toBe(source)
  })

  it("keeps the escapes as they were written", () => {
    const source = '["\\u00e9","é","\\/"]'
    expect(writeJson(root(source))).toBe(source)
  })

  it("sorts keys at every level and leaves lists alone", () => {
    const sorted = sortKeys(root('{"b":[3,1],"a":{"d":1,"c":2},"\\u0061b":0}'))
    expect(writeJson(sorted)).toBe('{"a":{"c":2,"d":1},"\\u0061b":0,"b":[3,1]}')
  })

  it("does not change the document it sorts", () => {
    const node = root('{"b":{"d":1,"c":2},"a":0}')
    sortKeys(node)
    expect(writeJson(node)).toBe('{"b":{"d":1,"c":2},"a":0}')
  })

  it("handles nesting far past where JSON.stringify gives up", () => {
    const depth = 60_000
    const source = "[".repeat(depth) + "]".repeat(depth)
    expect(writeJson(root(source))).toBe(source)
    expect(inspectJson(source, root(source)).stats.depth).toBe(depth)
  })

  it("accepts a bare scalar and a byte order mark", () => {
    expect(writeJson(root("42"))).toBe("42")
    expect(writeJson(root('\ufeff{"a":null}'))).toBe('{"a":null}')
  })
})

describe("errors say where and what to do", () => {
  it.each([
    ['{"a": 1,}', 1, 8, /remove this comma/i],
    ["{'a': 1}", 1, 2, /double quotes, not single/i],
    ["{a: 1}", 1, 2, /key a needs double quotes/i],
    ['{\n  "a": 1\n  "b": 2\n}', 3, 3, /comma is missing/i],
    ['{\n  "a" 1\n}', 2, 7, /colon has to follow/i],
    ['["a\nb"]', 1, 2, /not closed before the end of the line/i],
    ['["\\d"]', 1, 3, /\\d is not an escape/i],
    ["[True]", 1, 2, /JSON writes true/i],
    ["[NaN]", 1, 2, /no NaN/i],
    ["[007]", 1, 2, /cannot start with a zero/i],
    ["[1] // done", 1, 5, /nothing may follow/i],
    ['{"a":1}\n{"a":2}', 2, 1, /holds one value/i],
    ["[1, // one\n2]", 1, 5, /no comments/i],
    ["[1,,2]", 1, 4, /two commas/i],
    ['{"a":[1}', 1, 8, /expected \] here/i],
  ])("%j", (source, line, column, message) => {
    expect(problem(source)).toMatchObject({ line, column })
    expect(problem(source).message).toMatch(message)
  })

  it("names the bracket that was never closed", () => {
    expect(problem('{\n"a": [1, 2').message).toMatch(/\[ from line 2.*2 brackets/)
  })

  it("puts the caret under the character, tabs and long lines included", () => {
    const long = problem(`{"a": "${"x".repeat(500)}", b: 1}`)
    expect(long.excerpt[long.caret]).toBe("b")
    expect(long.excerpt.length).toBeLessThan(80)
    const tabbed = problem("{\n\t\t'a': 1}")
    expect(tabbed.excerpt[tabbed.caret]).toBe("'")
  })
})

describe("what other readers would lose", () => {
  it("names a number JavaScript cannot hold, and what it becomes", () => {
    expect(warnings('{"id":9007199254740993}')[0].message).toContain("9007199254740992")
    expect(warnings('{"id":12345678901234567890}')).toHaveLength(1)
    expect(warnings('{"n":1e400}')[0].message).toContain("Infinity")
    expect(warnings('{"n":0.12345678901234567890}')).toHaveLength(1)
  })

  it("stays quiet about numbers that survive", () => {
    const source = "[9007199254740991,-42,1.5,1e3,1.10,100000000000000000000,0.1,3.141592653589793]"
    expect(warnings(source)).toEqual([])
    expect(warnings('{"id":"9007199254740993"}')).toEqual([])
  })

  it("names each repeated key once, with its line", () => {
    const found = warnings('{"a":1,\n"a":2,\n"a":3,"b":1,"b":2}')
    expect(found.map((warning) => warning.kind)).toEqual(["duplicate-key", "duplicate-key"])
    expect(found[0].message).toMatch(/^Line 2: the key "a"/)
  })

  it("compares keys by what they mean and only within one object", () => {
    expect(warnings('{"\\u0061":1,"a":2}')).toHaveLength(1)
    expect(warnings('[{"a":1},{"a":2}]')).toEqual([])
    expect(warnings('{"a":"a","b":"a"}')).toEqual([])
  })

  it("counts what it does not list", () => {
    const source = `[${Array(30).fill("9007199254740993").join(",")}]`
    expect(inspectJson(source, root(source))).toMatchObject({ hidden: 22 })
  })
})

describe("the summary", () => {
  const say = (source: string) => {
    const node = root(source)
    return describeJson(node, inspectJson(source, node).stats)
  }

  it("counts keys, values and depth", () => {
    expect(say('{"a":1}')).toBe("An object with 1 key.")
    expect(say('{"a":[1,2,{"b":null}]}')).toBe(
      "An object with 1 key, 6 values in all, 3 levels deep."
    )
    expect(say("[]")).toBe("An array with 0 items.")
    expect(say('"x"')).toBe("Text.")
  })
})

describe("speed", () => {
  it("parses, checks and writes 5 MB in well under a second or two", () => {
    const row = { id: 1, name: "row", tags: ["a", "b"], nested: { ok: true, ratio: 0.25 } }
    const source = JSON.stringify(Array.from({ length: 70_000 }, (_, i) => ({ ...row, id: i })))
    expect(source.length).toBeGreaterThan(5_000_000)
    const started = performance.now()
    const node = root(source)
    inspectJson(source, node)
    expect(writeJson(node)).toBe(source)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
