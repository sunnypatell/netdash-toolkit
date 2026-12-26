import { csvToJson, jsonToCsv, toYaml } from "@/lib/json-convert"
import {
  describeJson,
  INDENT_TEXT,
  inspectJson,
  parseJson,
  sortKeys,
  textOf,
  writeJson,
  type JsonIndent,
  type JsonKind,
  type JsonNode,
  type JsonParse,
  type JsonProblem,
  type JsonWarning,
} from "@/lib/json-format"
import { childPath, queryJson } from "@/lib/json-path"
import { repairJson } from "@/lib/json-repair"

export type JsonOutput = "pretty" | "minify" | "tree" | "yaml" | "csv"

export interface JsonRequest {
  output: JsonOutput
  indent: JsonIndent
  sort: boolean
  path: string
}

export interface JsonReply {
  problem: JsonProblem | null
  repair: { text: string; changes: string[] } | null
  table: { text: string; rows: number } | null
  summary: string
  warnings: JsonWarning[]
  hidden: number
  // what the chosen output says, and why it could not be written
  text: string
  outputError: string | null
  note: string | null
  pathError: string | null
  matches: number | null
}

export interface TreeRow {
  // child positions from the root down, which is how the next level is asked for
  at: number[]
  path: string
  key: string | null
  kind: JsonKind
  size: number
  text: string
}

export interface TreePage {
  rows: TreeRow[]
  total: number
}

const MAX_CELL = 200

const EMPTY: JsonReply = {
  problem: null,
  repair: null,
  table: null,
  summary: "",
  warnings: [],
  hidden: 0,
  text: "",
  outputError: null,
  note: null,
  pathError: null,
  matches: null,
}

function write(node: JsonNode, output: JsonOutput, indent: JsonIndent): Partial<JsonReply> {
  if (output === "tree") return {}
  if (output === "minify") return { text: writeJson(node) }
  if (output === "pretty") {
    const text = writeJson(node, INDENT_TEXT[indent])
    const flat = Boolean(node.children?.length) && !text.includes("\n")
    return {
      text,
      note: flat ? "Indenting this would make it too large, so it is on one line." : null,
    }
  }
  const converted = output === "yaml" ? toYaml(node) : jsonToCsv(node)
  return converted.ok
    ? { text: converted.text, note: converted.note ?? null }
    : { outputError: converted.error }
}

// one parsed document and the questions the page asks of it, on this thread or in a worker
export class JsonDocument {
  private readonly parsed: JsonParse | null
  private shown: { node: JsonNode; paths: string[] | null } | null = null
  private readonly facts: Pick<JsonReply, "summary" | "warnings" | "hidden">

  constructor(private readonly source: string) {
    this.parsed = source.trim() ? parseJson(source) : null
    if (!this.parsed?.ok) {
      this.facts = EMPTY
      return
    }
    const { root } = this.parsed
    const { stats, warnings, hidden } = inspectJson(source, root)
    this.facts = { summary: describeJson(root, stats), warnings, hidden }
  }

  reply({ output, indent, sort, path }: JsonRequest): JsonReply {
    this.shown = null
    if (!this.parsed) return EMPTY
    if (!this.parsed.ok) {
      const repaired = repairJson(this.source)
      return {
        ...EMPTY,
        problem: this.parsed.problem,
        repair: repaired && {
          text: writeJson(repaired.root, INDENT_TEXT[indent]),
          changes: repaired.changes,
        },
        table: csvToJson(this.source),
      }
    }

    const reply: JsonReply = { ...EMPTY, ...this.facts }
    let node = this.parsed.root
    let paths: string[] | null = null
    if (path.trim()) {
      const found = queryJson(node, path)
      if (!found.ok) return { ...reply, pathError: found.error }
      reply.matches = found.matches.length
      paths = found.matches.map((match) => match.path)
      // one match reads better on its own than as a list of one
      node =
        found.matches.length === 1
          ? found.matches[0].node
          : { kind: "array", raw: "", children: found.matches.map((match) => match.node), at: 0 }
    }
    if (sort) node = sortKeys(node)
    this.shown = { node, paths }

    try {
      return { ...reply, ...write(node, output, indent) }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return { ...reply, outputError: "This would come out too large to show. Pick a part of it." }
    }
  }

  // the children of one node, a page at a time; an empty position is the root itself
  rows(at: number[], offset: number, limit: number): TreePage {
    if (!this.shown) return { rows: [], total: 0 }
    let { node } = this.shown
    const { paths } = this.shown
    const many = paths !== null && paths.length !== 1
    let path = paths?.length === 1 ? paths[0] : "$"
    at.forEach((index, depth) => {
      path =
        many && depth === 0
          ? paths[index]
          : childPath(path, node.keys ? textOf(node.keys[index]) : index)
      node = node.children![index]
    })
    const children = node.children ?? [node]
    const isLeaf = !node.children
    const rows = children.slice(offset, offset + limit).map((child, i): TreeRow => {
      const index = offset + i
      const key = isLeaf ? null : node.keys ? textOf(node.keys[index]) : String(index)
      return {
        at: isLeaf ? at : [...at, index],
        path: isLeaf
          ? path
          : many && at.length === 0
            ? paths[index]
            : childPath(path, node.keys ? key! : index),
        key,
        kind: child.kind,
        size: child.children?.length ?? 0,
        text: child.raw.length > MAX_CELL ? `${child.raw.slice(0, MAX_CELL)}...` : child.raw,
      }
    })
    return { rows, total: children.length }
  }
}
