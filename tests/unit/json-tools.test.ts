import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { csvToJson, jsonToCsv, toYaml } from "@/lib/json-convert"
import { JsonDocument, type JsonRequest } from "@/lib/json-document"
import { parseJson, writeJson, type JsonNode } from "@/lib/json-format"
import { queryJson } from "@/lib/json-path"
import { repairJson } from "@/lib/json-repair"

function root(source: string): JsonNode {
  const parsed = parseJson(source)
  if (!parsed.ok) throw new Error(parsed.problem.message)
  return parsed.root
}

describe("repair", () => {
  const fixed = (source: string) => {
    const repaired = repairJson(source)
    if (!repaired) throw new Error("not repaired")
    const text = writeJson(repaired.root)
    expect(parseJson(text).ok, text).toBe(true)
    return { text, said: repaired.changes.join("; ") }
  }

  it.each([
    ['{"a": 1, "b": [1, 2,],}', '{"a":1,"b":[1,2]}', /2 extra commas/],
    ["{'a': 'it\\'s'}", '{"a":"it\'s"}', /single quotes/],
    ["{a: 1, b-c: 2}", '{"a":1,"b-c":2}', /2 keys put in quotes/],
    ['{"a": 1 "b": 2}', '{"a":1,"b":2}', /1 missing comma/],
    ["[1 2\n3]", "[1,2,3]", /2 missing commas/],
    ['{"at": "C:\\Users\\new"}', '{"at":"C:\\\\Users\\\\new"}', /2 characters escaped/],
    ['{"at": "C:\\Users\\", "b": 1}', '{"at":"C:\\\\Users\\\\","b":1}', /escaped/],
    ['{"a": [1, 2}, "b": 3}', '{"a":[1,2],"b":3}', /1 bracket of the wrong kind/],
    ['{"a": 1}}', '{"a":1}', /1 bracket of the wrong kind/],
    ["{u'a': b'x'}", '{"a":"x"}', /2 letters in front of a quote/],
    [
      '{_id: ObjectId("507f"), n: NumberLong(5)}',
      '{"_id":"507f","n":5}',
      /2 calls such as ObjectId/,
    ],
    ["{'at': datetime.date(2020, 1, 1)}", '{"at":"datetime.date(2020, 1, 1)"}', /1 bare value/],
    ['[2026-01-02] INFO {"a":1}\nlater {"a":2} end', '[{"a":1},{"a":2}]', /text around it/],
    ["{“a”: “b”}", '{"a":"b"}', /curly/],
    ["{'a': True, 'b': None, 'c': NaN}", '{"a":true,"b":null,"c":null}', /3 words/],
    ["[1, // one\n2 /* two */]", "[1,2]", /2 comments/],
    ['{"a": [1, {"b": 2', '{"a":[1,{"b":2}]}', /3 open brackets closed/],
    ['{"a": "never closed', '{"a":"never closed"}', /1 unfinished text closed/],
    ['{"path": "C:\\dir"}', '{"path":"C:\\\\dir"}', /escaped/],
    ['{"say": "a "big" day"}', '{"say":"a \\"big\\" day"}', /2 characters escaped/],
    ["[.5, 5., +1, 0x1F, 007]", '[0.5,5,1,31,"007"]', /4 numbers rewritten/],
    ["{host: example.com, at: 2024-01-15}", '{"host":"example.com","at":"2024-01-15"}', /bare/],
    ['const config = {"a": 1};', '{"a":1}', /code around it/],
    ['callback({"a": 1});', '{"a":1}', /code around it/],
    ['Here you go:\n```json\n{"a": 1,}\n```\nDone.', '{"a":1}', /code around it/],
    ['{"a":1}\n{"a":2}\n', '[{"a":1},{"a":2}]', /2 documents put into one array/],
    ["{'a' => 1}", '{"a":1}', /colon/],
    ['{"port": 8080// main, backup\n}', '{"port":8080}', /^1 comment removed$/],
    ['{"on": true/* yes */, "x": 1}', '{"on":true,"x":1}', /^1 comment removed$/],
    ["{port/* a */: 0// b\n}", '{"port":0}', /2 comments removed/],
    ["{u: http://a.b, v: 10.0.0.0/8}", '{"u":"http://a.b","v":"10.0.0.0/8"}', /2 bare values/],
    ['{"a": "it\\\'s"}', '{"a":"it\'s"}', /^1 backslash removed/],
    ['{"a": 1},', '{"a":1}', /^1 extra comma removed$/],
    ['{"a":\u00a01}', '{"a":1}', /^1 space removed/],
  ])("%j", (source, expected, said) => {
    const result = fixed(source)
    expect(result.text).toBe(expected)
    expect(result.said).toMatch(said)
  })

  it.each([
    [String.raw`{\"user\":\"bob\",\"id\":7}`, '{"user":"bob","id":7}'],
    // inside two texts, in a line of log, and with escaped line breaks between the keys
    [String.raw`{\\\"a\\\":1}`, '{"a":1}'],
    [String.raw`INFO body={\"a\":\"C:\\\\new\"} 5ms`, String.raw`{"a":"C:\\new"}`],
    [String.raw`{\n  "a": "x\\ny"\n}`, String.raw`{"a":"x\ny"}`],
  ])("undoes the escapes of json copied out of a text: %s", (source, expected) => {
    const result = fixed(source)
    expect(result.text).toBe(expected)
    expect(result.said).toMatch(/escapes such as/)
  })

  it.each([String.raw`{\"a\":1}"`, String.raw`[\"a\", "b"]`, String.raw`{\"a\": \"C:\Users\"}`])(
    "makes no key or value out of a stray backslash: %s",
    (source) => {
      expect(repairJson(source)).toBeNull()
    }
  )

  it("keeps the digits of a big number", () => {
    expect(fixed("{id: 12345678901234567890}").text).toBe('{"id":12345678901234567890}')
  })

  it("does not pretend prose is json", () => {
    for (const text of [
      "see [1] and {x}",
      "hello there",
      "192.168.1.1",
      "",
      "key: value\nother: thing",
      "<a>1</a>",
    ]) {
      expect(repairJson(text), text).toBeNull()
    }
  })

  it("always gives valid json or nothing, whatever it is fed", () => {
    const soup = fc.array(
      fc.constantFrom("{", "}", "[", "]", ",", ":", '"', "'", "a", "1", " ", "\n", "\\", "//", "“"),
      { maxLength: 25 }
    )
    fc.assert(
      fc.property(soup, (parts) => {
        const repaired = repairJson(parts.join(""))
        if (repaired) expect(parseJson(writeJson(repaired.root)).ok).toBe(true)
      }),
      { numRuns: 5000 }
    )
  })

  it("leaves valid json as it was", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.array(fc.jsonValue()), fc.dictionary(fc.string(), fc.jsonValue())),
        (value) => {
          const repaired = repairJson(JSON.stringify(value))
          expect(repaired?.changes).toEqual([])
          expect(JSON.parse(writeJson(repaired!.root))).toEqual(JSON.parse(JSON.stringify(value)))
        }
      )
    )
  })
})

// each of these came back with another value in it, checked against python's own reader
describe("repair keeps what was written", () => {
  it.each([
    ["{'at': (1, 2), 'b': (3,)}", '{"at":[1,2],"b":[3]}'],
    ["{'ids': {1, 2}}", '{"ids":[1,2]}'],
    ["{color: #fff, size: 12}", '{"color":"#fff","size":12}'],
    ["{'a': '''x\ny'''}", '{"a":"x\\ny"}'],
    // pprint wraps a long text as several side by side
    ["{'a': 'one two '\n      'three', 'b': 1}", '{"a":"one two three","b":1}'],
    ["{'a': ['one '\n       \"isn't \"\n       'two', 'b']}", '{"a":["one isn\'t two","b"]}'],
    ["{'a': (b'ab'\n       b'cd')}", '{"a":"abcd"}'],
    ["{'a': {'one '\n       'two', None, True}}", '{"a":["one two",null,true]}'],
    ["{'a': ('x' 'y'), 'b': (1)}", '{"a":"xy","b":1}'],
    // node puts a + between the lines
    [
      `{ a: 'one\\n' +\n    "isn't\\n" +\n    'two', b: 1 }`,
      String.raw`{"a":"one\nisn't\ntwo","b":1}`,
    ],
    ['["a" + "b", "c"]', '["ab","c"]'],
    ['{"a": "say "x" + "y" now"}', String.raw`{"a":"say \"x\" + \"y\" now"}`],
    // an escape json does not have made the \n behind it count for nothing
    [String.raw`{'a': '\U0001f3f4\U000e0067 goal\n1-0'}`, '{"a":"\u{1f3f4}\u{e0067} goal\\n1-0"}'],
    [String.raw`{a: '\u{1F600}\n'}`, '{"a":"\u{1f600}\\n"}'],
    [String.raw`{'a': r'\bfoo\n'}`, String.raw`{"a":"\\bfoo\\n"}`],
    // and here it is a comma that is missing
    ['{"a": "x " "b": "y"}', '{"a":"x ","b":"y"}'],
    ['["one\\n" "two\\n"]', '["one\\n","two\\n"]'],
    ['{"p": [#fff, #000], "n": 1}', '{"p":["#fff","#000"],"n":1}'],
    ["{color: #fff; back: #000; width: 5}", '{"color":"#fff","back":"#000","width":5}'],
    ["{\n  color: #fff\n  back: #000\n}", '{"color":"#fff","back":"#000"}'],
    ["[1, #abc\n 2, #def\n]", "[1,2]"],
    ['{""a"": """", ""b"": """"}', '{"\\"a\\"":"\\"\\"","\\"b\\"":"\\"\\""}'],
  ])("%j", (source, text) => {
    expect(writeJson(repairJson(source)!.root)).toBe(text)
  })

  it("says that it joined pieces of text", () => {
    expect(repairJson("{'a': 'x ' 'y ' 'z'}")!.changes).toContain("3 pieces of text joined")
  })

  it("repairs nothing where it would invent keys", () => {
    expect(repairJson("{'a': {date(2020, 1, 1), date(2021, 1, 1)}}")).toBeNull()
  })
})

describe("json path", () => {
  // the document from rfc 9535
  const store = root(
    '{"store":{"book":[{"category":"reference","title":"Sayings","price":8.95},{"category":"fiction","title":"Sword","price":12.99},{"category":"fiction","title":"Moby Dick","isbn":"0-553","price":8.99},{"category":"fiction","title":"Rings","isbn":"0-395","price":22.99}],"bicycle":{"color":"red","price":399}},"odd key":1}'
  )
  const find = (path: string) => {
    const found = queryJson(store, path)
    if (!found.ok) throw new Error(found.error)
    return found.matches
  }
  const values = (path: string) => find(path).map((match) => writeJson(match.node))

  it.each([
    ["$.store.book[*].title", ['"Sayings"', '"Sword"', '"Moby Dick"', '"Rings"']],
    ["$..title", ['"Sayings"', '"Sword"', '"Moby Dick"', '"Rings"']],
    ["$.store..price", ["8.95", "12.99", "8.99", "22.99", "399"]],
    ["$..book[2].title", ['"Moby Dick"']],
    ["$..book[-1].title", ['"Rings"']],
    ["$..book[0,1].price", ["8.95", "12.99"]],
    ["$..book[:2].price", ["8.95", "12.99"]],
    ["$..book[1:].price", ["12.99", "8.99", "22.99"]],
    ["$..book[::-1].price", ["22.99", "8.99", "12.99", "8.95"]],
    ["$..book[?(@.isbn)].title", ['"Moby Dick"', '"Rings"']],
    ["$..book[?@.price < 10].title", ['"Sayings"', '"Moby Dick"']],
    ["$..book[?(@.price < 10 && @.category == 'fiction')].title", ['"Moby Dick"']],
    ["$..book[?(!@.isbn || @.price > 20)].price", ["8.95", "12.99", "22.99"]],
    ["$..book[?(@.title =~ /^s/i)].title", ['"Sayings"', '"Sword"']],
    ["$..book[?length(@.title) == 5].title", ['"Sword"', '"Rings"']],
    ["$['odd key']", ["1"]],
    ['$["store"]["bicycle"].color', ['"red"']],
    [".store.book[0].price", ["8.95"]],
    ["store.book[].price", ["8.95", "12.99", "8.99", "22.99"]],
    ["$.store.nothing", []],
    ["$.store.book[99]", []],
  ])("%s", (path, expected) => {
    expect(values(path)).toEqual(expected)
  })

  it("gives each match a path that finds it again", () => {
    for (const match of [...find("$..*"), ...find("$['odd key']")]) {
      const again = find(match.path)
      expect(again).toHaveLength(1)
      expect(again[0].node).toBe(match.node)
    }
  })

  it("reads the escapes in a quoted key, and compares lists by what is in them", () => {
    const odd = root('{"a\\nb":{"c-d":1},"x":[1,2],"y":[1,3],"z":[1,2]}')
    const paths = (path: string) => {
      const found = queryJson(odd, path)
      return found.ok ? found.matches.map((match) => match.path) : found.error
    }
    expect(paths("$['a\\nb']['c-d']")).toEqual(['$["a\\nb"]["c-d"]'])
    expect(paths('$["a\\nb"]["c-d"]')).toEqual(['$["a\\nb"]["c-d"]'])
    expect(paths("$[?$.x == $.y]")).toEqual([])
    expect(paths("$[?@ == $.x]")).toEqual(["$.x", "$.z"])
  })

  it.each(["$.a[", "$[?(@.a ==)]", "$.a]", "$.", "%", "$['a"])("explains %s", (path) => {
    const found = queryJson(store, path)
    if (path === "$.") return expect(found.ok).toBe(true)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.error).toMatch(/character \d+/)
  })
})

// rfc 9535 section 2.3.5, and the compliance suite that goes with it
describe("json path filters", () => {
  const values = (source: string, path: string) => {
    const found = queryJson(root(source), path)
    return found.ok ? found.matches.map((match) => writeJson(match.node)) : found.error
  }

  it("compares long whole numbers exactly", () => {
    const ids = '[{"id":9007199254740993},{"id":9007199254740992}]'
    expect(values(ids, "$[?@.id == 9007199254740993]")).toEqual(['{"id":9007199254740993}'])
    expect(values(ids, "$[?@.id > 9007199254740992]")).toEqual(['{"id":9007199254740993}'])
  })

  it("takes the length of what value() gives, and of nothing else", () => {
    const rows =
      '[{"id":1,"t":["a","b"]},{"id":2,"o":{"t":{"x":1,"y":2}}},{"id":3,"t":"ab"},{"id":4}]'
    const ids = (path: string) => values(rows, path).length
    expect(ids("$[?length(value(@.t)) == 2]")).toBe(2)
    expect(ids("$[?length(value(@..t)) == 2]")).toBe(3)
    expect(ids("$[?length(@.t) == 2]")).toBe(2)
    expect(ids("$[?length(value(@.id)) == 1]")).toBe(0)
  })

  it("compares objects and lists by value, not by spelling", () => {
    const rows = '[{"a":{"x":1,"y":[2.0]},"b":{"y":[2],"x":1.0}},{"a":{"x":1},"b":{"x":2}}]'
    expect(values(rows, "$[?@.a == @.b]")).toHaveLength(1)
    expect(values(rows, "$[?@.a <= @.b]")).toHaveLength(1)
  })

  it("says which part of the standard it does not read", () => {
    expect(values("[1]", "$[?match(@.a, 'x')]")).toMatch(/match\(\) and search\(\)/)
  })
})

describe("yaml", () => {
  const yaml = (source: string) => {
    const converted = toYaml(root(source))
    if (!converted.ok) throw new Error(converted.error)
    return converted.text
  }

  it("writes maps, lists and lists of maps the way kubectl does", () => {
    expect(yaml('{"kind":"Pod","spec":{"ports":[{"port":80,"tags":["a"]},[1,2]],"env":[]}}')).toBe(
      "kind: Pod\nspec:\n  ports:\n  - port: 80\n    tags:\n    - a\n  - - 1\n    - 2\n  env: []\n"
    )
  })

  it("quotes text a yaml reader would take for something else", () => {
    expect(yaml('["no","1.10","2024-01-15","","a: b","# x","null","10.0.0.1"," x"]')).toBe(
      '- "no"\n- "1.10"\n- "2024-01-15"\n- ""\n- "a: b"\n- "# x"\n- "null"\n- "10.0.0.1"\n- " x"\n'
    )
  })

  it("writes several lines of text as a block", () => {
    expect(yaml('{"run":"one\\ntwo\\n","last":"a\\nb"}')).toBe(
      "run: |\n  one\n  two\nlast: |-\n  a\n  b\n"
    )
  })

  // each of these came back changed from pyyaml
  it("does not lose line breaks, exponents or control characters", () => {
    expect(yaml('{"a":"\\n","b":1e5,"c":"x\\u007f","d":"x\\u2028"}')).toBe(
      'a: "\\n"\nb: 1.0e+5\nc: "x\\u007f"\nd: "x\\u2028"\n'
    )
  })

  it("quotes several lines that hold a control character", () => {
    expect(yaml('{"a":"one\\r\\ntwo","b":"x\\u0001\\ny","c":"p\\nq\\uffff"}')).toBe(
      'a: "one\\r\\ntwo"\nb: "x\\u0001\\ny"\nc: "p\\nq\\uffff"\n'
    )
  })

  it("keeps a number as it was written", () => {
    expect(yaml('{"id":12345678901234567890,"v":1.10}')).toBe("id: 12345678901234567890\nv: 1.10\n")
  })
})

describe("csv", () => {
  it("writes one row per object, nested keys joined with a dot", () => {
    expect(jsonToCsv(root('[{"a":1,"b":{"c":"x,y"}},{"a":2,"d":[1,2]}]'))).toEqual({
      ok: true,
      note: undefined,
      text: 'a,b.c,d\r\n1,"x,y",\r\n2,,"[1,2]"\r\n',
    })
  })

  it("finds the one list inside an object and says so", () => {
    const converted = jsonToCsv(root('{"total":2,"items":[{"a":1},{"a":2}]}'))
    expect(converted).toMatchObject({ ok: true, note: expect.stringContaining('"items"') })
  })

  it("says when a cell got a character in front", () => {
    const converted = jsonToCsv(root('[{"tel":"+1 555 0100","n":-5.0e10},{"tel":"2","n":1}]'))
    expect(converted).toMatchObject({
      text: "tel,n\r\n'+1 555 0100,-5.0e10\r\n2,1\r\n",
      note: expect.stringMatching(/^1 cell starts with =, \+, - or @ and got a '/),
    })
  })

  it("explains what cannot be a table", () => {
    expect(jsonToCsv(root("42"))).toMatchObject({ ok: false })
    expect(jsonToCsv(root('[1,{"a":1}]'))).toMatchObject({ ok: false })
    expect(jsonToCsv(root('{"a":[{"x":1}],"b":[{"y":1}]}'))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/a, b/),
    })
  })

  it("reads a table back, and leaves leading zeros as text", () => {
    const table = csvToJson('name,zip,up\n"Ada, Ltd",00501,true\nBob,"9""0",\n')
    expect(table?.rows).toBe(2)
    expect(JSON.parse(table!.text)).toEqual([
      { name: "Ada, Ltd", zip: "00501", up: true },
      { name: "Bob", zip: '9"0', up: null },
    ])
  })

  it("drops the space after a comma but not one in quotes", () => {
    expect(JSON.parse(csvToJson('a, b\r\n1, " x"\r\n')!.text)).toEqual([{ a: 1, b: " x" }])
  })

  it("does not take prose or broken json for a table", () => {
    expect(csvToJson("hello, world")).toBeNull()
    expect(csvToJson('{"a": 1,\n"b": 2,}')).toBeNull()
    expect(csvToJson("a,b\n1,2,3")).toBeNull()
  })
})

describe("the document behind the page", () => {
  const ask: JsonRequest = { output: "pretty", indent: "2", sort: false, path: "" }

  it("answers with the output, or the problem and a way out", () => {
    expect(new JsonDocument('{"a":1}').reply(ask)).toMatchObject({
      problem: null,
      text: '{\n  "a": 1\n}',
      summary: "An object with 1 key.",
    })
    const broken = new JsonDocument('{"a":1,}').reply(ask)
    expect(broken.problem).toMatchObject({ line: 1, column: 7 })
    expect(broken.repair).toEqual({ text: '{\n  "a": 1\n}', changes: ["1 extra comma removed"] })
    expect(new JsonDocument("a,b\n1,2").reply(ask).table?.rows).toBe(1)
    // indenting this many levels takes a longer string than an engine allows
    const deep = "[".repeat(40_000) + "]".repeat(40_000)
    const flat = new JsonDocument(deep).reply(ask)
    expect(flat.text).toBe(deep)
    expect(flat.note).toMatch(/on one line/)
    expect(new JsonDocument(deep).reply({ ...ask, output: "yaml" }).outputError).toMatch(/deeply/)
    expect(new JsonDocument("  ").reply(ask)).toMatchObject({ problem: null, summary: "" })
  })

  it("applies a path before it writes", () => {
    const document = new JsonDocument('{"a":[{"b":1},{"b":2}]}')
    expect(document.reply({ ...ask, output: "minify", path: "$.a[*].b" })).toMatchObject({
      matches: 2,
      text: "[1,2]",
    })
    expect(document.reply({ ...ask, output: "minify", path: "$.a[0]" }).text).toBe('{"b":1}')
    expect(document.reply({ ...ask, path: "$.a[" }).pathError).toBeTruthy()
  })

  it("pages through the tree with paths that work", () => {
    const document = new JsonDocument('{"list":[1,2,3],"odd key":{"x":"y"}}')
    document.reply({ ...ask, output: "tree" })
    expect(document.rows([], 0, 10).rows.map((row) => row.path)).toEqual(["$.list", '$["odd key"]'])
    const page = document.rows([0], 1, 1)
    expect(page).toEqual({
      total: 3,
      rows: [{ at: [0, 1], path: "$.list[1]", key: "1", kind: "number", size: 0, text: "2" }],
    })
    expect(document.rows([1], 0, 10).rows[0]).toMatchObject({ key: "x", path: '$["odd key"].x' })
  })

  it("keeps the real path of every match in the tree", () => {
    const document = new JsonDocument('{"a":[{"b":{"c":1}},{"b":{"c":2}}]}')
    document.reply({ ...ask, output: "tree", path: "$..b" })
    expect(document.rows([], 0, 10).rows.map((row) => row.path)).toEqual(["$.a[0].b", "$.a[1].b"])
    expect(document.rows([1], 0, 10).rows[0].path).toBe("$.a[1].b.c")
    document.reply({ ...ask, output: "tree", path: "$.a[1]" })
    expect(document.rows([0], 0, 10).rows[0].path).toBe("$.a[1].b.c")
  })
})
