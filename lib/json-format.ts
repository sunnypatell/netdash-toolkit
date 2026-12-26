// JSON.parse rounds big numbers, drops repeated keys and reorders the rest, so the source is kept

export type JsonKind = "object" | "array" | "string" | "number" | "boolean" | "null"

export interface JsonNode {
  kind: JsonKind
  // the literal as it was written; empty for objects and arrays
  raw: string
  // quoted keys as written, in step with children
  keys?: string[]
  children?: JsonNode[]
  // offset in the source
  at: number
}

export interface JsonProblem {
  message: string
  offset: number
  line: number
  column: number
  // the offending line, cut to fit, and where in it the caret goes
  excerpt: string
  caret: number
}

export type JsonParse = { ok: true; root: JsonNode } | { ok: false; problem: JsonProblem }

function lineAndColumn(source: string, offset: number): { line: number; column: number } {
  let line = 1
  let start = 0
  for (let i = source.indexOf("\n"); i !== -1 && i < offset; i = source.indexOf("\n", i + 1)) {
    line++
    start = i + 1
  }
  return { line, column: offset - start + 1 }
}

const EXCERPT_BEFORE = 40
const EXCERPT_AFTER = 30

function problemAt(source: string, offset: number, message: string): JsonProblem {
  const at = Math.min(offset, source.length)
  const { line, column } = lineAndColumn(source, at)
  const lineStart = at - (column - 1)
  const next = source.indexOf("\n", at)
  const from = Math.max(lineStart, at - EXCERPT_BEFORE)
  const to = Math.min(next === -1 ? source.length : next, at + EXCERPT_AFTER)
  // a tab is one column but many cells, and the caret has to sit under its character
  const excerpt = source.slice(from, to).replace(/[\t\r]/g, " ")
  return { message, offset: at, line, column, excerpt, caret: at - from }
}

class Fault extends Error {
  constructor(
    message: string,
    readonly offset: number
  ) {
    super(message)
  }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const WORD = /[A-Za-z_$][\w$]*/y

const isSpace = (code: number) => code === 32 || code === 10 || code === 13 || code === 9

function skipSpace(source: string, from: number): number {
  let i = from
  while (i < source.length && isSpace(source.charCodeAt(i))) i++
  return i
}

function stringEnd(source: string, start: number): number {
  for (let i = start + 1; i < source.length; i++) {
    const code = source.charCodeAt(i)
    if (code === 34) return i + 1
    if (code < 32) {
      if (code === 10 || code === 13) {
        throw new Fault("This text is not closed before the end of the line.", start)
      }
      throw new Fault("A raw tab or control character has to be escaped inside text.", i)
    }
    if (code !== 92) continue
    const next = source[i + 1]
    if (next === "u") {
      if (!/^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
        throw new Fault("\\u needs four hex digits after it.", i)
      }
      i += 5
    } else if (next !== undefined && '"\\/bfnrt'.includes(next)) i++
    else {
      throw new Fault(`\\${next ?? ""} is not an escape JSON knows. Write \\\\ for a backslash.`, i)
    }
  }
  throw new Fault("This text is never closed.", start)
}

function describeUnexpected(source: string, i: number, wanted: string): Fault {
  const char = source[i]
  if (char === "'") return new Fault("JSON uses double quotes, not single quotes.", i)
  if (char === "“" || char === "”") {
    return new Fault("That is a curly quote. JSON uses the straight one.", i)
  }
  if (source.startsWith("//", i) || source.startsWith("/*", i) || char === "#") {
    return new Fault("JSON has no comments.", i)
  }
  if (char === "." || char === "+") {
    return new Fault("A number starts with a digit or a minus sign.", i)
  }
  WORD.lastIndex = i
  const word = WORD.exec(source)?.[0]
  if (word && wanted === "a key") return new Fault(`The key ${clip(word)} needs double quotes.`, i)
  if (word && /^(?:True|False|None)$/.test(word)) {
    return new Fault(`${word} is Python. JSON writes ${pythonWord(word)}.`, i)
  }
  if (word && /^(?:NaN|Infinity|undefined)$/.test(word)) {
    return new Fault(`JSON has no ${word}. Use null.`, i)
  }
  if (word) return new Fault(`${clip(word)} needs double quotes to be text.`, i)
  return new Fault(`Expected ${wanted}, found ${clip(char)}.`, i)
}

const clip = (text: string) => (text.length > 24 ? `${text.slice(0, 24)}...` : text)
const pythonWord = (word: string) => (word === "None" ? "null" : word === "True" ? "true" : "false")

interface Frame {
  node: JsonNode
  open: number
}

// iterative: valid json nested tens of thousands deep must not overflow the stack
export function parseJson(source: string): JsonParse {
  try {
    return { ok: true, root: parse(source) }
  } catch (error) {
    if (!(error instanceof Fault)) throw error
    return { ok: false, problem: problemAt(source, error.offset, error.message) }
  }
}

function parse(source: string): JsonNode {
  const stack: Frame[] = []
  let root: JsonNode | null = null
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0

  const unfinished = () => {
    const frame = stack[stack.length - 1]
    const sign = frame.node.kind === "object" ? "{" : "["
    const { line } = lineAndColumn(source, frame.open)
    const rest = stack.length > 1 ? ` ${stack.length} brackets are still open.` : ""
    return new Fault(
      `The text ends before the ${sign} from line ${line} is closed.${rest}`,
      source.length
    )
  }

  for (;;) {
    i = skipSpace(source, i)
    const frame = stack[stack.length - 1]
    if (i >= source.length) {
      if (frame) throw unfinished()
      throw new Fault("Nothing here yet.", i)
    }

    const char = source[i]
    let node: JsonNode
    if (char === "{" || char === "[") {
      node =
        char === "{"
          ? { kind: "object", raw: "", keys: [], children: [], at: i }
          : { kind: "array", raw: "", children: [], at: i }
    } else if (char === '"') {
      const end = stringEnd(source, i)
      node = { kind: "string", raw: source.slice(i, end), at: i }
    } else if (char === "-" || (char >= "0" && char <= "9")) {
      NUMBER.lastIndex = i
      const raw = NUMBER.exec(source)?.[0]
      if (!raw) throw new Fault("A minus sign needs a digit after it.", i)
      const after = source[i + raw.length]
      if (/^-?0$/.test(raw) && after >= "0" && after <= "9") {
        throw new Fault("A number cannot start with a zero. Quote it if the zero matters.", i)
      }
      if (after !== undefined && /[\w.+-]/.test(after)) {
        throw new Fault("This number is not written the JSON way. Quote it if it is text.", i)
      }
      node = { kind: "number", raw, at: i }
    } else {
      WORD.lastIndex = i
      const word = WORD.exec(source)?.[0]
      if (word !== "true" && word !== "false" && word !== "null") {
        throw describeUnexpected(source, i, "a value")
      }
      node = { kind: word === "null" ? "null" : "boolean", raw: word, at: i }
    }

    if (frame) frame.node.children!.push(node)
    else root = node

    if (node.children) {
      stack.push({ node, open: i })
      i = skipSpace(source, i + 1)
      if (source[i] !== (node.keys ? "}" : "]")) {
        if (node.keys) i = readKey(source, i, node, unfinished)
        continue
      }
    } else i += node.raw.length

    // close every bracket that ends here, then expect a comma or the end
    for (;;) {
      if (stack.length === 0) {
        i = skipSpace(source, i)
        if (i < source.length) {
          const second = '{["'.includes(source[i])
            ? "A second value starts here. One JSON document holds one value."
            : `Nothing may follow the end of the JSON, but there is ${clip(source[i])}.`
          throw new Fault(second, i)
        }
        return root!
      }
      const { node: parent } = stack[stack.length - 1]
      i = skipSpace(source, i)
      const close = parent.keys ? "}" : "]"
      if (i >= source.length) throw unfinished()
      if (source[i] === close) {
        stack.pop()
        i++
        continue
      }
      if (source[i] === ",") {
        const comma = i
        i = skipSpace(source, i + 1)
        if (source[i] === close) throw new Fault("Remove this comma: nothing follows it.", comma)
        if (source[i] === ",") throw new Fault("Two commas with nothing between them.", i)
        if (parent.keys) i = readKey(source, i, parent, unfinished)
        break
      }
      if (source[i] === "}" || source[i] === "]") {
        throw new Fault(`Expected ${close} here, found ${source[i]}.`, i)
      }
      if (source.startsWith("//", i) || source.startsWith("/*", i)) {
        throw new Fault("JSON has no comments.", i)
      }
      throw new Fault("A comma is missing before this.", i)
    }
  }
}

function readKey(source: string, from: number, node: JsonNode, unfinished: () => Fault): number {
  if (from >= source.length) throw unfinished()
  if (source[from] !== '"') throw describeUnexpected(source, from, "a key")
  const end = stringEnd(source, from)
  node.keys!.push(source.slice(from, end))
  const colon = skipSpace(source, end)
  if (colon >= source.length) throw unfinished()
  if (source[colon] !== ":") throw new Fault("A colon has to follow the key.", colon)
  return colon + 1
}

// a quoted token as the text it stands for
export function textOf(raw: string): string {
  return raw.includes("\\") ? (JSON.parse(raw) as string) : raw.slice(1, -1)
}

export type JsonIndent = "2" | "4" | "tab"
export const INDENT_TEXT: Record<JsonIndent, string> = { "2": "  ", "4": "    ", tab: "\t" }

// margins grow with the square of the depth, and past half a gigabyte there is no string to hold them
const MAX_MARGINS = 2 ** 28

// one line when there is no indent, or when the margins would not fit
export function writeJson(root: JsonNode, indent = ""): string {
  const out: string[] = []
  let margins = 0
  const stack: Array<{ node: JsonNode; index: number }> = [{ node: root, index: 0 }]
  const newline = (depth: number) => {
    if (!indent) return
    out.push("\n", indent.repeat(depth))
    margins += indent.length * depth
  }
  while (stack.length > 0) {
    if (margins > MAX_MARGINS) return writeJson(root)
    const frame = stack[stack.length - 1]
    const { node, index } = frame
    if (!node.children) {
      out.push(node.raw)
      stack.pop()
      continue
    }
    const [open, close] = node.keys ? "{}" : "[]"
    if (index === 0) out.push(open)
    if (index === node.children.length) {
      stack.pop()
      if (index > 0) newline(stack.length)
      out.push(close)
      continue
    }
    if (index > 0) out.push(",")
    newline(stack.length)
    if (node.keys) out.push(node.keys[index], indent ? ": " : ":")
    frame.index++
    stack.push({ node: node.children[index], index: 0 })
  }
  return out.join("")
}

// objects by key at every level, arrays left alone
export function sortKeys(root: JsonNode): JsonNode {
  const top = { ...root }
  const stack = [top]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (!node.children) continue
    const { keys, children } = node
    if (keys) {
      const names = keys.map(textOf)
      const order = keys.map((_, i) => i)
      order.sort((a, b) => (names[a] < names[b] ? -1 : names[a] > names[b] ? 1 : a - b))
      node.keys = order.map((i) => keys[i])
      node.children = order.map((i) => ({ ...children[i] }))
    } else node.children = children.map((child) => ({ ...child }))
    for (const child of node.children) if (child.children) stack.push(child)
  }
  return top
}

export interface JsonStats {
  values: number
  keys: number
  depth: number
}

export interface JsonWarning {
  kind: "duplicate-key" | "number"
  message: string
}

const MAX_WARNINGS = 8

// digits that survive a double, compared as numbers so 1.10 and 1e2 are not called lossy
function doubleReads(raw: string): string | null {
  const value = Number(raw)
  if (!Number.isFinite(value)) return "Infinity"
  if (Number.isInteger(value) && !/[.eE]/.test(raw)) {
    return Number.isSafeInteger(value) || BigInt(raw) === BigInt(value)
      ? null
      : BigInt(value).toString()
  }
  const digits = raw
    .replace(/[eE].*$/, "")
    .replace(/[-.]/g, "")
    .replace(/^0+|0+$/g, "")
  if (digits.length <= 15) return null
  const kept = value.toExponential(16).replace(/e.*$/, "").replace(/[-.]/g, "").replace(/0+$/, "")
  if (digits.length <= 17 && kept.startsWith(digits)) return null
  return String(value) === raw ? null : String(value)
}

// one walk for the counts and for what other readers will not keep
export function inspectJson(
  source: string,
  root: JsonNode
): { stats: JsonStats; warnings: JsonWarning[]; hidden: number } {
  const stats: JsonStats = { values: 0, keys: 0, depth: 0 }
  const warnings: JsonWarning[] = []
  let found = 0
  const warn = (kind: JsonWarning["kind"], at: number, message: string) => {
    found++
    if (warnings.length < MAX_WARNINGS) {
      warnings.push({ kind, message: `Line ${lineAndColumn(source, at).line}: ${message}` })
    }
  }

  const stack: Array<{ node: JsonNode; depth: number }> = [{ node: root, depth: 0 }]
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!
    stats.values++
    if (node.kind === "number") {
      // cheap test first: short plain numbers are nearly all of them
      const reads = node.raw.length > 15 || /[eE]/.test(node.raw) ? doubleReads(node.raw) : null
      if (reads) {
        warn("number", node.at, `${node.raw} is kept here, but JavaScript reads it as ${reads}.`)
      }
    }
    if (!node.children) continue
    if (depth + 1 > stats.depth) stats.depth = depth + 1
    if (node.keys) {
      stats.keys += node.keys.length
      const seen = new Set<string>()
      const told = new Set<string>()
      node.keys.forEach((raw, i) => {
        const key = textOf(raw)
        if (seen.has(key) && !told.has(key)) {
          told.add(key)
          warn(
            "duplicate-key",
            node.children![i].at,
            `the key "${clip(key)}" appears more than once. Most readers keep only the last one.`
          )
        }
        seen.add(key)
      })
    }
    for (let i = node.children.length - 1; i >= 0; i--) {
      stack.push({ node: node.children[i], depth: depth + 1 })
    }
  }
  return { stats, warnings, hidden: found - warnings.length }
}

const KIND_NAMES: Record<JsonKind, string> = {
  object: "An object",
  array: "An array",
  string: "Text",
  number: "A number",
  boolean: "A true or false value",
  null: "null",
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

export function describeJson(root: JsonNode, stats: JsonStats): string {
  if (!root.children) return `${KIND_NAMES[root.kind]}.`
  const size = root.keys
    ? plural(root.children.length, "key")
    : plural(root.children.length, "item")
  const depth = stats.depth > 1 ? `, ${stats.depth.toLocaleString("en-US")} levels deep` : ""
  const inside =
    stats.values - 1 > root.children.length ? `, ${plural(stats.values, "value")} in all` : ""
  return `${KIND_NAMES[root.kind]} with ${size}${inside}${depth}.`
}
