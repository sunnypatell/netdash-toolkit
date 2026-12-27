import { plural, type JsonNode } from "@/lib/json-format"

// reads what people paste instead of json (js objects, python dicts, logs) and says what it changed

export interface JsonRepair {
  root: JsonNode
  // what was changed, in words
  changes: string[]
}

type Fix =
  | "comma"
  | "missing-comma"
  | "single"
  | "curly"
  | "key"
  | "word"
  | "bare"
  | "comment"
  | "closed"
  | "text"
  | "escape"
  | "number"
  | "colon"
  | "wrapper"
  | "around"
  | "prefix"
  | "bracket"
  | "call"
  | "joined"
  | "pieces"
  | "escaped"
  | "undone"
  | "space"

const SAID: Record<Fix, (count: number) => string> = {
  comma: (n) => `${plural(n, "extra comma")} removed`,
  "missing-comma": (n) => `${plural(n, "missing comma")} added`,
  single: (n) => `${plural(n, "pair")} of single quotes made double`,
  curly: (n) => `${plural(n, "pair")} of curly quotes made straight`,
  key: (n) => `${plural(n, "key")} put in quotes`,
  word: (n) => `${plural(n, "word")} rewritten, such as True, None or NaN`,
  bare: (n) => `${plural(n, "bare value")} put in quotes`,
  comment: (n) => `${plural(n, "comment")} removed`,
  closed: (n) => `${plural(n, "open bracket")} closed at the end`,
  text: (n) => `${plural(n, "unfinished text")} closed`,
  escape: (n) => `${plural(n, "character")} escaped inside text`,
  number: (n) => `${plural(n, "number")} rewritten that JSON does not allow`,
  colon: (n) => `${plural(n, "missing colon")} added`,
  wrapper: () => "the code around it removed",
  around: () => "the text around it removed",
  prefix: (n) => `${plural(n, "letter")} in front of a quote removed, such as b or u`,
  call: (n) => `${plural(n, "call")} such as ObjectId() replaced with the value in it`,
  bracket: (n) => `${plural(n, "bracket")} of the wrong kind changed or removed`,
  joined: (n) => `${plural(n, "document")} put into one array`,
  pieces: (n) => `${plural(n, "piece")} of text joined`,
  escaped: () => 'escapes such as \\" and \\n undone',
  undone: (n) => `${plural(n, "backslash", "backslashes")} removed that JSON does not allow`,
  space: (n) => `${plural(n, "space")} removed of a kind JSON does not allow`,
}

const MAX_DEPTH = 1500
const QUOTES: Record<string, string> = {
  '"': '"',
  "'": "'",
  "`": "`",
  "“": '””"',
  "”": '”"',
  "‘": "’'",
  "’": "’'",
}

// a backslash where json has none: the whole of it was copied out of a text
const ESCAPED = /^[^"'`“”‘’]*(?:(\\")|[{[]\s*\\+[nrt])/
// an object or list that starts part way through a line of log
const INSIDE = /\{(?=\s*["'“])|\[(?=\s*[{["'])/g
// a finished value with a comment behind it. "item #4" and http://a.b are text
const NOTED =
  /^(?:[+-]?\.?\d[\w.+-]*|true|false|null|None|True|TRUE|False|FALSE|NULL|Null|nil|NaN|nan|undefined|[+-]?(?:Infinity|inf))(?=[^\S\n]+#|\/[/*])/
const TEXT = String.raw`(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")`
// python wraps a long text after a space, and bytes anywhere
const WRAPPED = String.raw`[bBuUrR]{0,2}${TEXT}(?:\s+[bB]${TEXT}|(?<=(?:\s|\\\w{1,5})["'])\s+${TEXT})*`
const LITERAL = String.raw`(?:${WRAPPED}|[+-]?(?:\.?\d[\w.+-]*|inf|nan)|True|False|None)`
// python's {1, 2} and {'a', 'b'}: values in braces with no colon
const SET = new RegExp(String.raw`\{\s*${LITERAL}(?:\s*,\s*${LITERAL})*\s*,?\s*\}`, "y")
// {color: #fff} and [#fff, #000] hold colors, not comments
const COLOR = /\s*(#[0-9a-f]{3,8})(?=\s*(?:[,;}]|\/[/*])|[^\S\n]*\n)/iy
const COLOR_IN_LIST = /\s*(#[0-9a-f]{3,8})(?=\s*[,;\])])/iy
// after another kind of item, "#123" at the end of a line is a comment
const COLOR_AMONG_OTHERS = /\s*(#[0-9a-f]{3,8})(?=[^\S\n]*[,;\])])/iy
const NEXT_TEXT = /\s*(\+\s*)?([bBuUrRfF]{1,2})?(?=["'`“”‘’])/y
// + and a whole text, or one that was cut off
const PLUS_TEXT = /\+\s*(["'`])(?:(?!\1)[^\\\n]|\\.)*(?:\1\s*(?:[+,;}\])/]|$)|$)/y
const KEY_ENDS = /\s*(?:[:=]|$)/y
// python's \U0001f600 and javascript's \u{1f600} go up to 10ffff
const CHARACTER =
  /^(?:u[\da-fA-F]{4}|x[\da-fA-F]{2}|U(?:0010|000[\da-fA-F])[\da-fA-F]{4}|u\{(?:10|[\da-fA-F])?[\da-fA-F]{1,4}\})/
const STRING_PREFIX = /^[bBuUrRfF]{1,2}(?=["'])/

class Reader {
  private i = 0
  private depth = 0
  private inCall = false
  // python's r'..', where a backslash is only a backslash
  private raw = false
  fixes = new Map<Fix, number>()

  constructor(
    private readonly s: string,
    // look for json among other text
    private readonly around: boolean
  ) {}

  private fix(kind: Fix, count = 1): void {
    this.fixes.set(kind, (this.fixes.get(kind) ?? 0) + count)
  }

  document(): JsonNode {
    if (this.around) this.fix("around")
    else this.unwrap()
    const roots: JsonNode[] = []
    let commas = 0
    this.space()
    while (this.i < this.s.length) {
      if (this.around && !this.seek()) break
      const before = this.i
      roots.push(this.value())
      this.space()
      if (commas > 1) this.fix("comma", commas - 1)
      commas = 0
      while (this.s[this.i] === "," || this.s[this.i] === ";") {
        if (this.s[this.i++] === ",") commas++
        else this.fix("wrapper")
        this.space()
      }
      const extra = /^[)}\]]+(?=\s*;?\s*$)/.exec(this.s.slice(this.i))?.[0].length ?? 0
      if (extra > (this.inCall ? 1 : 0)) this.fix("bracket", extra - (this.inCall ? 1 : 0))
      if (this.i === before || extra > 0) break
    }
    if (roots.length === 0) throw new Error("nothing to repair")
    if (commas > 0 && !this.around) this.fix("comma", commas)
    if (roots.length === 1) return roots[0]
    // prose turns into a pile of bare words, and that is not a repair
    if (!roots.every((root) => root.children)) throw new Error("not close to json")
    this.fix("joined", roots.length)
    return { kind: "array", raw: "", children: roots, at: 0 }
  }

  private seek(): boolean {
    INSIDE.lastIndex = this.i
    const found = INSIDE.exec(this.s)
    this.i = found?.index ?? this.s.length
    return found !== null
  }

  // a markdown fence, a variable assignment, or a jsonp callback
  private unwrap(): void {
    const fence = /```(?:json|js|javascript)?\s*\n/i.exec(this.s)
    if (fence) {
      this.i = fence.index + fence[0].length
      this.fix("wrapper")
      return
    }
    const wrapper =
      /^\s*(?:(?:(?:export\s+default|return)\s+)|(?:(?:export\s+)?(?:const|let|var)\s+)?[\w$.]+\s*=\s*|[\w$.]+\s*\()(?=[[{])/.exec(
        this.s
      )
    if (wrapper) {
      this.i = wrapper[0].length
      this.inCall = wrapper[0].endsWith("(")
      this.fix("wrapper")
    }
  }

  private space(): void {
    const { s } = this
    for (;;) {
      for (; this.i < s.length && /\s/.test(s[this.i]); this.i++) {
        if (!/[ \t\r\n]/.test(s[this.i])) this.fix("space")
      }
      if (s.startsWith("//", this.i) || s[this.i] === "#") {
        const end = s.indexOf("\n", this.i)
        this.i = end === -1 ? s.length : end
        this.fix("comment")
      } else if (s.startsWith("/*", this.i)) {
        const end = s.indexOf("*/", this.i + 2)
        this.i = end === -1 ? s.length : end + 2
        this.fix("comment")
      } else if (s.startsWith("```", this.i)) {
        this.i = s.length
        this.fix("wrapper")
      } else return
    }
  }

  private value(inside = ""): JsonNode {
    this.stringPrefix()
    const at = this.i
    const char = this.s[at]
    if (char === "{") return this.isSet(at) ? this.array(at) : this.object(at)
    if (char === "[" || char === "(") return this.array(at)
    if (char in QUOTES) return { kind: "string", raw: this.texts(inside), at }
    return this.call(at) ?? this.bare(at, inside)
  }

  private isSet(at: number): boolean {
    SET.lastIndex = at
    return SET.test(this.s)
  }

  private color(pattern: RegExp): JsonNode | null {
    pattern.lastIndex = this.i
    const found = pattern.exec(this.s)
    if (!found) return null
    this.i += found[0].length
    this.fix("bare")
    return { kind: "string", raw: JSON.stringify(found[1]), at: this.i - found[1].length }
  }

  // python's b'..' and u'..'
  private stringPrefix(): void {
    const prefix = STRING_PREFIX.exec(this.s.slice(this.i, this.i + 3))?.[0]
    if (!prefix) return
    this.i += prefix.length
    this.raw = /r/i.test(prefix)
    this.fix("prefix")
  }

  // ObjectId("..") and NumberLong(5) hold one value; datetime.date(2020, 1, 1) is kept as text
  private call(at: number): JsonNode | null {
    const head = /^(?:new\s+)?[A-Za-z_$][\w$.]*\(/.exec(this.s.slice(at, at + 80))?.[0]
    if (!head) return null
    let depth = 0
    let quote = ""
    let end = at + head.length - 1
    for (; end < this.s.length; end++) {
      const char = this.s[end]
      if (quote) {
        if (char === "\\") end++
        else if (char === quote) quote = ""
      } else if (char === '"' || char === "'") quote = char
      else if (char === "(") depth++
      else if (char === ")" && --depth === 0) break
    }
    if (end >= this.s.length) return null
    this.i = end + 1
    const inner = this.s.slice(at + head.length, end).trim()
    const held = /^(["'])([^"'\\]*)\1$/.exec(inner)?.[2]
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(inner)
    this.fix(number || held !== undefined ? "call" : "bare")
    if (number) return { kind: "number", raw: inner, at }
    const text = held ?? this.s.slice(at, end + 1)
    return { kind: "string", raw: JSON.stringify(text), at }
  }

  private enter(): void {
    if (++this.depth > MAX_DEPTH) throw new Error("too deep to repair")
    this.i++
  }

  // skips commas between items and counts the ones that hold nothing apart
  private separator(first: boolean, color?: RegExp): number {
    let commas = 0
    const atColor = () => {
      if (!color) return false
      color.lastIndex = this.i
      return color.test(this.s)
    }
    if (!first || !atColor()) this.space()
    while (this.s[this.i] === "," || this.s[this.i] === ";") {
      this.i++
      commas++
      if (!atColor()) this.space()
    }
    const ends = this.i >= this.s.length || "}])".includes(this.s[this.i])
    const needed = first || ends ? 0 : 1
    if (commas > needed) this.fix("comma", commas - needed)
    if (commas < needed) this.fix("missing-comma")
    return commas
  }

  private close(bracket: string): void {
    if (this.i >= this.s.length) this.fix("closed")
    else if (this.s[this.i++] !== bracket) this.fix("bracket")
    this.depth--
  }

  private array(at: number): JsonNode {
    this.enter()
    const children: JsonNode[] = []
    let commas = 0
    for (;;) {
      const last = children.at(-1)
      const color =
        !last || /^"#[0-9a-f]{3,8}"$/i.test(last.raw) ? COLOR_IN_LIST : COLOR_AMONG_OTHERS
      commas += this.separator(!last, color)
      if (this.i >= this.s.length || "}])".includes(this.s[this.i])) break
      children.push(this.color(color) ?? this.value(this.s[at]))
    }
    if (this.s[at] !== "[") this.fix("bracket")
    this.close({ "(": ")", "{": "}" }[this.s[at]] ?? "]")
    // python's (1) is one value, and (1,) a tuple
    if (this.s[at] === "(" && children.length === 1 && commas === 0) return children[0]
    return { kind: "array", raw: "", children, at }
  }

  private object(at: number): JsonNode {
    this.enter()
    const keys: string[] = []
    const children: JsonNode[] = []
    for (;;) {
      this.separator(keys.length === 0)
      if (this.i >= this.s.length || "}])".includes(this.s[this.i])) break
      keys.push(this.key())
      this.space()
      const colon = /^(?::|=>|=)/.exec(this.s.slice(this.i, this.i + 2))?.[0]
      if (colon) this.i += colon.length
      if (colon !== ":") this.fix("colon")
      const color = this.color(COLOR)
      if (color) {
        children.push(color)
        continue
      }
      this.space()
      if (this.i >= this.s.length || ",}])".includes(this.s[this.i])) {
        children.push({ kind: "null", raw: "null", at: this.i })
        this.fix("word")
      } else children.push(this.value())
    }
    this.close("}")
    return { kind: "object", raw: "", keys, children, at }
  }

  private key(): string {
    this.stringPrefix()
    if (this.s[this.i] in QUOTES) return this.text()
    // a tuple as a key has no form in json
    const word = /^(?!\()(?:(?!\/[/*])[^\s:=,{}[\]"'])+/.exec(
      this.s.slice(this.i, this.i + 256)
    )?.[0]
    // nor has a call, as in {date(2020, 1, 1)}
    if (!word || /\([^)]*$|\\$/.test(word)) throw new Error("no key here")
    this.i += word.length
    this.fix("key")
    return JSON.stringify(word)
  }

  // python prints a long text as several side by side, and node puts a + between them
  private texts(inside: string): string {
    let quote = this.s[this.i]
    const first = this.text()
    const pieces: string[] = [JSON.parse(first)]
    for (;;) {
      NEXT_TEXT.lastIndex = this.i
      const next = NEXT_TEXT.exec(this.s)
      if (!next) break
      // in a list a comma is more likely missing, unless python wrapped the text after a space
      const last = pieces.at(-1)!
      const end = last.at(-1)
      const spaced = end !== undefined && (end <= " " || /[\s\u0085]/.test(end))
      const wrapped = next[1] || next[2] || (spaced && (quote === "'" || last.includes("'")))
      if (inside === "[" && !wrapped) break
      const from = this.i
      const fixes = new Map(this.fixes)
      this.i += next[0].length
      this.raw = /r/i.test(next[2] ?? "")
      quote = this.s[this.i]
      const piece = this.text()
      KEY_ENDS.lastIndex = this.i
      if (!next[1] && KEY_ENDS.test(this.s)) {
        // a key, so only the comma in front of it is missing
        this.i = from
        this.fixes = fixes
        break
      }
      pieces.push(JSON.parse(piece))
      this.fix("pieces", pieces.length === 2 ? 2 : 1)
    }
    return pieces.length === 1 ? first : JSON.stringify(pieces.join(""))
  }

  private text(): string {
    const { s } = this
    const open = s[this.i++]
    if (open === "'" || open === "`") this.fix("single")
    else if (open !== '"') this.fix("curly")
    const closers = QUOTES[open]
    // four in a row are an empty text in the doubled quotes of a csv cell
    const triple =
      s.startsWith(open.repeat(2), this.i) &&
      (s[this.i + 2] !== open || s.startsWith(open.repeat(5), this.i)) &&
      s.includes(open.repeat(3), this.i + 2)
    if (triple) this.i += 2
    const from = this.i
    let out = ""
    let escaped = 0
    let undone = 0
    // one \U shows that nobody escaped the backslashes, so the \n in C:\Users\new is not a line break
    let plain = false
    const raw = this.raw
    this.raw = false
    for (;;) {
      const char = s[this.i]
      if (char === undefined) {
        this.fix("text")
        break
      }
      if (
        triple ? s.startsWith(open.repeat(3), this.i) : closers.includes(char) && this.closesHere()
      ) {
        this.i += triple ? 3 : 1
        break
      }
      this.i++
      if (char === "\\") {
        const next = s[this.i] ?? ""
        const code = CHARACTER.exec(s.slice(this.i, this.i + 10))?.[0]
        if (raw) {
          out += char + next
          escaped += next === "\\" ? 2 : 1
          this.i += next.length
        } else if (plain) {
          if (next === "\\" || (next === open && !this.closesHere())) out += s[this.i++]
          else {
            out += "\\"
            escaped++
          }
        } else if (code) {
          out += String.fromCodePoint(parseInt(code.replace(/^.\{?/, ""), 16))
          if (!/^u[^{]/.test(code)) escaped++
          this.i += code.length
        } else if (next !== "" && '"\\/bfnrt'.includes(next)) {
          out += JSON.parse(`"\\${next}"`) as string
          this.i++
        } else if (next === "'" || next === "`" || next === "\n") {
          out += next === "\n" ? "" : next
          undone++
          this.i++
        } else {
          plain = true
          this.i = from
          out = ""
          escaped = 0
          undone = 0
        }
        continue
      }
      if (char < " " || (char === '"' && open === '"')) escaped++
      out += char
    }
    if (escaped > 0) this.fix("escape", escaped)
    if (undone > 0) this.fix("undone", undone)
    return JSON.stringify(out)
  }

  // a quote in the middle of a sentence is followed by more of the sentence
  private closesHere(): boolean {
    let next = this.i + 1
    while (next < this.s.length && (this.s[next] === " " || this.s[next] === "\t")) next++
    const after = this.s[next]
    if (after === undefined || ",:}])\r\n=;/#".includes(after)) return true
    PLUS_TEXT.lastIndex = next
    if (PLUS_TEXT.test(this.s)) return true
    return next > this.i + 1 && after in QUOTES
  }

  // up to the bracket that closes the tuple, past any pair inside the value
  private beforeTupleEnd(text: string): string {
    let depth = 0
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "(") depth++
      else if (text[i] === ")" && --depth < 0) return text.slice(0, i)
    }
    return text
  }

  private bare(at: number, inside: string): JsonNode {
    const end = this.s
      .slice(at)
      .search(/[,}\]\n\r]|:\s|\s["'“‘]|\s\/[/*]|;(?=\s*(?:[}\]]|[\w$-]+\s*:\s))/)
    let raw = end === -1 ? this.s.slice(at) : this.s.slice(at, at + end)
    const noted = NOTED.exec(raw)?.[0]
    // on a single line the comment would take the rest of the document with it
    if (noted && (raw.startsWith("/*", noted.length) || this.s.includes("\n", at))) raw = noted
    if (inside === "(") raw = this.beforeTupleEnd(raw)
    raw = raw.trim()
    if (!raw || raw.startsWith('\\"')) throw new Error("no value here")
    // [1 2 3], as numpy prints it
    const words = inside ? raw.split(/\s+/, 50) : []
    if (words.length > 1 && words.every((word) => /^-?\d[\d.eE+-]*$/.test(word))) raw = words[0]
    this.i = at + raw.length
    if (raw === "true" || raw === "false") return { kind: "boolean", raw, at }
    if (raw === "null") return { kind: "null", raw, at }
    if (/^(?:True|TRUE|False|FALSE)$/.test(raw)) {
      this.fix("word")
      return { kind: "boolean", raw: raw.toLowerCase(), at }
    }
    if (/^(?:None|NULL|Null|nil|undefined|NaN|nan|[+-]?(?:Infinity|inf))$/.test(raw)) {
      this.fix("word")
      return { kind: "null", raw: "null", at }
    }
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw))
      return { kind: "number", raw, at }
    const fixed = this.number(raw)
    if (fixed) {
      this.fix("number")
      return { kind: "number", raw: fixed, at }
    }
    this.fix("bare")
    return { kind: "string", raw: JSON.stringify(raw), at }
  }

  // .5, 5., +5 and 0x1f. a leading zero stays text: 007 is an id, not seven
  private number(raw: string): string | null {
    if (/^0x[0-9a-f]+$/i.test(raw)) return BigInt(raw).toString()
    const parts = /^([+-]?)(\d*)\.?(\d*)((?:[eE][+-]?\d+)?)$/.exec(raw)
    if (!parts || !(parts[2] || parts[3]) || /^0\d/.test(parts[2])) return null
    const fraction = parts[3] ? `.${parts[3]}` : ""
    return `${parts[1] === "-" ? "-" : ""}${parts[2] || "0"}${fraction}${parts[4]}`
  }
}

// null when it is not the inside of one text
function insideOfText(source: string): string | null {
  const found = ESCAPED.exec(source)
  if (!found) return null
  const inside = source.replace(/\\?[^]/gu, (part) => {
    if (part === "\\'") return "'"
    // a bare " ends a text that escapes the others
    return part[0] === "\\" || (part === '"' && found[1]) ? part : JSON.stringify(part).slice(1, -1)
  })
  try {
    return JSON.parse(`"${inside}"`) as string
  } catch {
    return null
  }
}

export function repairJson(source: string): JsonRepair | null {
  const inner = insideOfText(source)
  if (inner !== null) {
    const { root, changes } = repairJson(inner) ?? {}
    return root && changes ? { root, changes: [...new Set([SAID.escaped(1), ...changes])] } : null
  }
  const found = attempt(new Reader(source, false))
  if (found || /^\s*(?:\{|\[\s*[{["'])/.test(source)) return found
  return attempt(new Reader(source, true))
}

function attempt(reader: Reader): JsonRepair | null {
  try {
    const root = reader.document()
    // a lone word or sentence is not json with a mistake in it
    if (!root.children) return null
    return { root, changes: [...reader.fixes].map(([kind, count]) => SAID[kind](count)) }
  } catch {
    return null
  }
}
