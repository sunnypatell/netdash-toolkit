import { sortKeys, textOf, writeJson, type JsonNode } from "@/lib/json-format"

// rfc 9535 jsonpath: names, indexes, slices, unions, wildcards, descent and filters

export interface JsonMatch {
  path: string
  node: JsonNode
}

export type JsonQuery = { ok: true; matches: JsonMatch[] } | { ok: false; error: string }

type Selector =
  | { kind: "name"; name: string }
  | { kind: "all" }
  | { kind: "index"; index: number }
  | { kind: "slice"; start: number | null; end: number | null; step: number }
  | { kind: "filter"; test: (node: JsonNode, root: JsonNode) => boolean }

interface Segment {
  descend: boolean
  selectors: Selector[]
}

type Value = string | number | bigint | boolean | null | undefined | JsonNode
type Operand = (node: JsonNode, root: JsonNode) => { nodes: JsonNode[] | null; value: Value }

// only what every jsonpath reader takes after a dot, so a copied path works elsewhere
const PLAIN = /^[A-Za-z_]\w*$/

export function childPath(parent: string, key: string | number): string {
  if (typeof key === "number") return `${parent}[${key}]`
  return PLAIN.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`
}

// a double rounds long ids, and this page keeps their digits
function numberOf(raw: string): number | bigint {
  const value = Number(raw)
  const whole = /^-?\d+(?=(?:\.0+)?$)/.exec(raw)
  return whole && !Number.isSafeInteger(value) ? BigInt(whole[0]) : value
}

function valueOf(node: JsonNode | undefined): Value {
  if (!node) return undefined
  if (node.kind === "string") return textOf(node.raw)
  if (node.kind === "number") return numberOf(node.raw)
  if (node.kind === "boolean") return node.raw === "true"
  return node.kind === "null" ? null : node
}

const ESCAPES: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" }

class PathReader {
  private i = 0

  constructor(private readonly s: string) {}

  private fail(message: string): never {
    throw new Error(`${message} (character ${this.i + 1})`)
  }

  private space(): void {
    while (/\s/.test(this.s[this.i] ?? "")) this.i++
  }

  private take(token: string): boolean {
    this.space()
    if (!this.s.startsWith(token, this.i)) return false
    this.i += token.length
    return true
  }

  private match(pattern: RegExp): string | null {
    this.space()
    const found = new RegExp(pattern.source, "y")
    found.lastIndex = this.i
    const text = found.exec(this.s)?.[0]
    if (text === undefined || text === "") return null
    this.i += text.length
    return text
  }

  read(): Segment[] {
    const out: Segment[] = []
    this.space()
    // a path copied from jq or from code starts without the dollar
    if (!this.take("$") && !".[".includes(this.s[this.i])) {
      const name = this.match(/[A-Za-z_][\w$-]*/)
      if (!name) this.fail("A path starts with $, for example $.items[0].name")
      out.push({ descend: false, selectors: [{ kind: "name", name }] })
    }
    out.push(...this.segments())
    this.space()
    if (this.i < this.s.length) this.fail(`Did not expect "${this.s[this.i]}"`)
    return out
  }

  private segments(): Segment[] {
    const out: Segment[] = []
    for (;;) {
      if (/^\s+[.[]/.test(this.s.slice(this.i))) this.space()
      const descend = this.s.startsWith("..", this.i)
      if (descend) this.i += 2
      else if (this.s[this.i] === ".") {
        this.i++
        // jq writes .[0]
        if (this.s[this.i] === "[") continue
        if (this.i >= this.s.length && out.length === 0) return out
      } else if (this.s[this.i] !== "[") return out

      if (this.s[this.i] === "[") {
        this.i++
        out.push({ descend, selectors: this.bracket() })
        continue
      }
      if (this.take("*")) {
        out.push({ descend, selectors: [{ kind: "all" }] })
        continue
      }
      const name = this.match(/[^\s.[\](),'"=<>!&|*?@]+/)
      if (!name) this.fail("Expected a key after the dot")
      out.push({ descend, selectors: [{ kind: "name", name }] })
    }
  }

  private bracket(): Selector[] {
    const selectors: Selector[] = []
    // jq writes .items[]
    if (this.take("]")) return [{ kind: "all" }]
    do selectors.push(this.selector())
    while (this.take(","))
    if (!this.take("]")) this.fail("Expected ] here")
    return selectors
  }

  private selector(): Selector {
    this.space()
    const char = this.s[this.i]
    if (char === "'" || char === '"') return { kind: "name", name: this.quoted() }
    if (this.take("*")) return { kind: "all" }
    if (this.take("?")) {
      const test = this.either()
      return { kind: "filter", test }
    }
    const start = this.integer()
    if (this.take(":")) {
      const end = this.integer()
      const step = this.take(":") ? (this.integer() ?? 1) : 1
      return { kind: "slice", start, end, step }
    }
    if (start === null) this.fail("Expected a number, a quoted key, * or ?( inside the brackets")
    return { kind: "index", index: start }
  }

  private integer(): number | null {
    const text = this.match(/-?\d+/)
    return text === null ? null : Number(text)
  }

  private quoted(): string {
    const text = this.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/)
    if (!text) this.fail("This quote is never closed")
    return text
      .slice(1, -1)
      .replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, hex: string | undefined, char: string) =>
        hex ? String.fromCharCode(parseInt(hex, 16)) : (ESCAPES[char] ?? char)
      )
  }

  private either(): (node: JsonNode, root: JsonNode) => boolean {
    const parts = [this.both()]
    while (this.take("||")) parts.push(this.both())
    return (node, root) => parts.some((part) => part(node, root))
  }

  private both(): (node: JsonNode, root: JsonNode) => boolean {
    const parts = [this.condition()]
    while (this.take("&&")) parts.push(this.condition())
    return (node, root) => parts.every((part) => part(node, root))
  }

  private condition(): (node: JsonNode, root: JsonNode) => boolean {
    if (this.take("!")) {
      const inner = this.condition()
      return (node, root) => !inner(node, root)
    }
    if (this.take("(")) {
      const inner = this.either()
      if (!this.take(")")) this.fail("Expected ) here")
      return inner
    }
    const left = this.operand()
    const operator = this.match(/==|!=|<=|>=|=~|<|>/)
    if (!operator) {
      return (node, root) => {
        const { nodes, value } = left(node, root)
        return nodes ? nodes.length > 0 : Boolean(value)
      }
    }
    if (operator === "=~") {
      const source = this.match(/\/(?:[^/\\]|\\.)+\/[a-z]*/)
      if (!source) this.fail("Expected a pattern such as /^web/i")
      const end = source.lastIndexOf("/")
      let pattern: RegExp
      try {
        pattern = new RegExp(source.slice(1, end), source.slice(end + 1).replace(/[gy]/g, ""))
      } catch {
        this.fail("That pattern is not a valid regular expression")
      }
      return (node, root) => {
        const { value } = left(node, root)
        return typeof value === "string" && pattern.test(value)
      }
    }
    const right = this.operand()
    return (node, root) => compare(left(node, root).value, operator, right(node, root).value)
  }

  private operand(): Operand {
    this.space()
    const char = this.s[this.i]
    if (char === "@" || char === "$") {
      this.i++
      const segments = this.segments()
      return (node, root) => {
        const nodes = walk(char === "@" ? node : root, segments).map((match) => match.node)
        return { nodes, value: valueOf(nodes[0]) }
      }
    }
    if (char === "'" || char === '"') {
      const value = this.quoted()
      return () => ({ nodes: null, value })
    }
    if (this.match(/(?:match|search)\(/)) {
      this.fail("match() and search() are not read here. Write @.name =~ /^web/i")
    }
    const call = this.match(/(?:length|count|value)\(/)
    if (call) {
      const inner = this.operand()
      if (!this.take(")")) this.fail("Expected ) here")
      return (node, root) => {
        const { nodes, value } = inner(node, root)
        // several nodes have no one value
        if (call === "value(")
          return { nodes: null, value: nodes?.length === 1 ? value : undefined }
        if (call === "count(") return { nodes: null, value: nodes?.length }
        const size =
          typeof value === "string"
            ? [...value].length
            : isNode(value)
              ? value.children?.length
              : undefined
        return { nodes: null, value: size }
      }
    }
    const number = this.match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)
    if (number) return () => ({ nodes: null, value: numberOf(number) })
    const word = this.match(/true|false|null/)
    if (word) return () => ({ nodes: null, value: JSON.parse(word) as Value })
    return this.fail("Expected @.key, a number or quoted text")
  }
}

const isNode = (value: Value): value is JsonNode => typeof value === "object" && value !== null

const isNumber = (value: Value): value is number | bigint =>
  typeof value === "number" || typeof value === "bigint"

// one spelling for what is equal: 1.0 and 1, "\u0061" and "a", keys in any order
function canonical(root: JsonNode): string {
  const top = sortKeys(root)
  const stack = [top]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.kind === "number") node.raw = String(numberOf(node.raw))
    else if (node.kind === "string") node.raw = JSON.stringify(textOf(node.raw))
    node.keys = node.keys?.map((key) => JSON.stringify(textOf(key)))
    for (const child of node.children ?? []) stack.push(child)
  }
  return writeJson(top)
}

const same = (left: Value, right: Value): boolean => {
  if (isNode(left) && isNode(right)) return canonical(left) === canonical(right)
  // < and > compare a number with a bigint exactly, === never matches the two
  return isNumber(left) && isNumber(right) ? !(left < right || left > right) : left === right
}

// rfc 9535 orders text by code point, < by utf-16 unit
const orderOf = (value: number | bigint | string) =>
  typeof value === "string"
    ? Array.from(value, (char) => char.codePointAt(0)!.toString(16).padStart(6, "0")).join("")
    : value

function less(left: Value, right: Value): boolean {
  const comparable =
    (isNumber(left) && isNumber(right)) || (typeof left === "string" && typeof right === "string")
  return comparable && orderOf(left as string) < orderOf(right as string)
}

function compare(left: Value, operator: string, right: Value): boolean {
  if (operator === "==") return same(left, right)
  if (operator === "!=") return !same(left, right)
  const strict = operator[0] === "<" ? less(left, right) : less(right, left)
  return strict || (operator.length === 2 && same(left, right))
}

function* children({ path, node }: JsonMatch): Generator<JsonMatch> {
  const { keys, children: items = [] } = node
  for (let i = 0; i < items.length; i++) {
    yield { path: childPath(path, keys ? textOf(keys[i]) : i), node: items[i] }
  }
}

function select(match: JsonMatch, selector: Selector, root: JsonNode, out: JsonMatch[]): void {
  const { node, path } = match
  const items = node.children
  if (!items) return
  if (selector.kind === "name") {
    if (!node.keys) return
    // the last of a repeated key, as every parser does
    for (let i = node.keys.length - 1; i >= 0; i--) {
      if (textOf(node.keys[i]) !== selector.name) continue
      out.push({ path: childPath(path, selector.name), node: items[i] })
      return
    }
    return
  }
  if (selector.kind === "all") {
    for (const child of children(match)) out.push(child)
    return
  }
  if (selector.kind === "filter") {
    for (const child of children(match)) if (selector.test(child.node, root)) out.push(child)
    return
  }
  if (node.keys) return
  if (selector.kind === "index") {
    const index = selector.index < 0 ? items.length + selector.index : selector.index
    if (items[index]) out.push({ path: childPath(path, index), node: items[index] })
    return
  }
  const { step } = selector
  if (step === 0) return
  const clamp = (value: number, low: number, high: number) =>
    Math.min(Math.max(value < 0 ? items.length + value : value, low), high)
  const last = items.length - 1
  const from = clamp(selector.start ?? (step > 0 ? 0 : last), step > 0 ? 0 : -1, items.length)
  const to =
    selector.end === null
      ? step > 0
        ? items.length
        : -1
      : clamp(selector.end, step > 0 ? 0 : -1, items.length)
  for (let i = Math.min(from, step > 0 ? from : last); step > 0 ? i < to : i > to; i += step) {
    out.push({ path: childPath(path, i), node: items[i] })
  }
}

function walk(root: JsonNode, segments: Segment[], base = root): JsonMatch[] {
  let current: JsonMatch[] = [{ path: "$", node: root }]
  for (const { descend, selectors } of segments) {
    const next: JsonMatch[] = []
    const visit = (match: JsonMatch) => {
      for (const selector of selectors) select(match, selector, base, next)
    }
    for (const start of current) {
      if (!descend) {
        visit(start)
        continue
      }
      const stack = [start]
      while (stack.length > 0) {
        const match = stack.pop()!
        visit(match)
        const below = [...children(match)].filter((child) => child.node.children)
        for (let i = below.length - 1; i >= 0; i--) stack.push(below[i])
      }
    }
    current = next
  }
  return current
}

export function queryJson(root: JsonNode, path: string): JsonQuery {
  try {
    return { ok: true, matches: walk(root, new PathReader(path).read()) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Not a valid path" }
  }
}
