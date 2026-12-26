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

// an object or list that starts part way through a line of log
const INSIDE = /\{(?=\s*["'“])|\[(?=\s*[{["'])/g
const STRING_PREFIX = /^[bBuUrRfF]{1,2}(?=["'])/

class Reader {
  private i = 0
  private depth = 0
  private inCall = false
  readonly fixes = new Map<Fix, number>()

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
    this.space()
    while (this.i < this.s.length) {
      if (this.around && !this.seek()) break
      const before = this.i
      roots.push(this.value())
      this.space()
      while (this.s[this.i] === "," || this.s[this.i] === ";") {
        this.i++
        this.space()
      }
      const extra = /^[)}\]]+(?=\s*;?\s*$)/.exec(this.s.slice(this.i))?.[0].length ?? 0
      if (extra > (this.inCall ? 1 : 0)) this.fix("bracket", extra - (this.inCall ? 1 : 0))
      if (this.i === before || extra > 0) break
    }
    if (roots.length === 0) throw new Error("nothing to repair")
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
      while (this.i < s.length && /[\s\u00a0\ufeff]/.test(s[this.i])) this.i++
      if (s.startsWith("//", this.i) || s[this.i] === "#") {
        const end = s.indexOf("\n", this.i)
        this.i = end === -1 ? s.length : end
        this.fix("comment")
      } else if (s.startsWith("/*", this.i)) {
        const end = s.indexOf("*/", this.i + 2)
        this.i = end === -1 ? s.length : end + 2
        this.fix("comment")
      } else if (s.startsWith("```", this.i)) this.i = s.length
      else return
    }
  }

  private value(inList = false): JsonNode {
    this.stringPrefix()
    const at = this.i
    const char = this.s[at]
    if (char === "{") return this.object(at)
    if (char === "[" || char === "(") return this.array(at)
    if (char in QUOTES) return { kind: "string", raw: this.text(), at }
    return this.call(at) ?? this.bare(at, inList)
  }

  // python's b'..' and u'..'
  private stringPrefix(): void {
    const prefix = STRING_PREFIX.exec(this.s.slice(this.i, this.i + 3))?.[0]
    if (!prefix) return
    this.i += prefix.length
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
  private separator(first: boolean): void {
    let commas = 0
    this.space()
    while (this.s[this.i] === "," || this.s[this.i] === ";") {
      this.i++
      commas++
      this.space()
    }
    const ends = this.i >= this.s.length || "}])".includes(this.s[this.i])
    const needed = first || ends ? 0 : 1
    if (commas > needed) this.fix("comma", commas - needed)
    if (commas < needed) this.fix("missing-comma")
  }

  private close(bracket: string): void {
    if (this.i >= this.s.length) this.fix("closed")
    else if (this.s[this.i++] !== bracket) this.fix("bracket")
    this.depth--
  }

  private array(at: number): JsonNode {
    this.enter()
    const children: JsonNode[] = []
    for (;;) {
      this.separator(children.length === 0)
      if (this.i >= this.s.length || "}])".includes(this.s[this.i])) break
      children.push(this.value(true))
    }
    if (this.s[at] === "(") this.fix("bracket")
    this.close(this.s[at] === "(" ? ")" : "]")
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
    const word = /^[^\s:=,{}[\]"']+/.exec(this.s.slice(this.i, this.i + 256))?.[0]
    if (!word) throw new Error("no key here")
    this.i += word.length
    this.fix("key")
    return JSON.stringify(word)
  }

  private text(): string {
    const { s } = this
    const open = s[this.i++]
    if (open === "'" || open === "`") this.fix("single")
    else if (open !== '"') this.fix("curly")
    const closers = QUOTES[open]
    const from = this.i
    let out = ""
    let escaped = 0
    // one \U shows that nobody escaped the backslashes, so the \n in C:\Users\new is not a line break
    let plain = false
    for (;;) {
      const char = s[this.i]
      if (char === undefined) {
        this.fix("text")
        break
      }
      if (closers.includes(char) && this.closesHere()) {
        this.i++
        break
      }
      this.i++
      if (char === "\\") {
        const next = s[this.i] ?? ""
        const code = /^(?:u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2})/.exec(s.slice(this.i, this.i + 5))?.[0]
        if (plain) {
          if (next === "\\" || (next === open && !this.closesHere())) out += s[this.i++]
          else {
            out += "\\"
            escaped++
          }
        } else if (code) {
          out += String.fromCharCode(parseInt(code.slice(1), 16))
          if (code[0] === "x") escaped++
          this.i += code.length
        } else if (next !== "" && '"\\/bfnrt'.includes(next)) {
          out += JSON.parse(`"\\${next}"`) as string
          this.i++
        } else if (next === "'" || next === "`" || next === "\n") {
          out += next === "\n" ? "" : next
          this.i++
        } else {
          plain = true
          this.i = from
          out = ""
          escaped = 0
        }
        continue
      }
      if (char < " " || (char === '"' && open === '"')) escaped++
      out += char
    }
    if (escaped > 0) this.fix("escape", escaped)
    return JSON.stringify(out)
  }

  // a quote in the middle of a sentence is followed by more of the sentence
  private closesHere(): boolean {
    let next = this.i + 1
    while (next < this.s.length && (this.s[next] === " " || this.s[next] === "\t")) next++
    const after = this.s[next]
    if (after === undefined || ",:}])\r\n=;/#".includes(after)) return true
    return next > this.i + 1 && after in QUOTES
  }

  private bare(at: number, inList: boolean): JsonNode {
    const end = this.s.slice(at).search(/[,}\]\n\r]|:\s|\s["'“‘]|\s\/[/*]/)
    let raw = (end === -1 ? this.s.slice(at) : this.s.slice(at, at + end)).trim()
    if (!raw) throw new Error("no value here")
    // [1 2 3], as numpy prints it
    const words = inList ? raw.split(/\s+/, 50) : []
    if (words.length > 1 && words.every((word) => /^-?\d[\d.eE+-]*$/.test(word))) raw = words[0]
    this.i = at + raw.length
    if (raw === "true" || raw === "false") return { kind: "boolean", raw, at }
    if (raw === "null") return { kind: "null", raw, at }
    if (/^(?:True|TRUE|False|FALSE)$/.test(raw)) {
      this.fix("word")
      return { kind: "boolean", raw: raw.toLowerCase(), at }
    }
    if (/^(?:None|NULL|Null|nil|undefined|NaN|nan|[+-]?Infinity)$/.test(raw)) {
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

export function repairJson(source: string): JsonRepair | null {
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
