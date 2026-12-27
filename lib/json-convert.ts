import { isFormula, toCsv } from "@/lib/csv"
import { textOf, writeJson, type JsonNode } from "@/lib/json-format"

export type Converted = { ok: true; text: string; note?: string } | { ok: false; error: string }

const AMBIGUOUS = /^(?:true|false|null|yes|no|on|off|y|n|~|nan|\.nan|[-+]?\.?inf)$/i
const PLAIN = /^[A-Za-z_/][\w ./@()+-]*$/

// json lets these through as they are, and yaml reads them as line breaks or refuses them
const UNSAFE = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g
const escapeChar = (char: string) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`

// quoted unless every yaml reader agrees the bare word is text
function yamlText(text: string): string {
  if (PLAIN.test(text) && !AMBIGUOUS.test(text) && !/\s$| {2}|\s#/.test(text)) return text
  return JSON.stringify(text).replace(UNSAFE, escapeChar)
}

// yaml 1.1 readers take 1e5 for text: they want a point and a sign
const yamlNumber = (raw: string) =>
  raw.replace(
    /^(-?\d+)(\.\d+)?[eE]([+-]?)(\d+)$/,
    (_, whole: string, part = ".0", sign: string, power: string) =>
      `${whole}${part}e${sign || "+"}${power}`
  )

function yamlScalar(node: JsonNode, indent: string): string {
  if (node.kind === "number") return yamlNumber(node.raw)
  if (node.kind !== "string") return node.raw
  const text = textOf(node.raw)
  const block =
    text.includes("\n") &&
    !/^\s|^$|[^\S\n]\n|[\u0000-\u0009\u000b-\u001f]|\s$/.test(text.replace(/\n$/, "")) &&
    text.search(UNSAFE) === -1
  if (!block) return yamlText(text)
  const ends = text.endsWith("\n")
  const lines = text.replace(/\n$/, "").split("\n")
  return `|${ends ? "" : "-"}\n${lines.map((line) => (line ? indent + line : "")).join("\n")}`
}

function yamlLines(node: JsonNode, indent: string, out: string[], lead = ""): void {
  const { keys, children } = node
  children!.forEach((child, i) => {
    const start = `${i === 0 && lead ? lead : indent}${keys ? `${yamlText(textOf(keys[i]))}:` : "-"}`
    if (!child.children) out.push(`${start} ${yamlScalar(child, `${indent}  `)}`)
    else if (child.children.length === 0) out.push(`${start} ${child.keys ? "{}" : "[]"}`)
    else if (keys) {
      out.push(start)
      yamlLines(child, child.keys ? `${indent}  ` : indent, out)
    } else yamlLines(child, `${indent}  `, out, `${start} `)
  })
}

export function toYaml(root: JsonNode): Converted {
  if (!root.children) return { ok: true, text: `${yamlScalar(root, "  ")}\n` }
  if (root.children.length === 0) return { ok: true, text: root.keys ? "{}\n" : "[]\n" }
  const out: string[] = []
  try {
    yamlLines(root, "", out)
    return { ok: true, text: `${out.join("\n")}\n` }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return { ok: false, error: "This is nested too deeply to write as YAML." }
  }
}

const cellOf = (node: JsonNode): string =>
  node.kind === "string"
    ? textOf(node.raw)
    : node.kind === "null"
      ? ""
      : node.children
        ? writeJson(node)
        : node.raw

const MAX_FLATTEN = 6

function flatten(node: JsonNode, prefix: string, row: Map<string, string>, depth = 0): void {
  node.children!.forEach((child, i) => {
    const name = prefix ? `${prefix}.${textOf(node.keys![i])}` : textOf(node.keys![i])
    if (child.keys && child.keys.length > 0 && depth < MAX_FLATTEN) {
      flatten(child, name, row, depth + 1)
    } else row.set(name, cellOf(child))
  })
}

function table(head: string[], rows: string[][], note?: string): Converted {
  const guarded = [head, ...rows].flat().filter(isFormula).length
  const added =
    guarded > 0 &&
    `${guarded === 1 ? "1 cell starts" : `${guarded} cells start`} with =, +, - or @ and got a ' in front, so a spreadsheet does not run ${guarded === 1 ? "it as a formula" : "them as formulas"}.`
  return {
    ok: true,
    note: [note, added].filter(Boolean).join(" ") || undefined,
    text: toCsv(head, rows),
  }
}

// a table is an array of objects, on its own or as the one list inside an object
export function jsonToCsv(root: JsonNode): Converted {
  let list = root
  let note: string | undefined
  if (root.keys) {
    const lists = root.children!.flatMap((child, i) =>
      child.kind === "array" && child.children!.some((item) => item.keys) ? [i] : []
    )
    if (lists.length === 1) {
      list = root.children![lists[0]]
      note = `The rows are the list under "${textOf(root.keys[lists[0]])}".`
    } else if (lists.length > 1) {
      const names = lists.map((i) => textOf(root.keys![i])).join(", ")
      return { ok: false, error: `This holds several lists (${names}). Pick one with a path.` }
    } else list = { kind: "array", raw: "", children: [root], at: root.at }
  }
  if (list.kind !== "array" || list.children!.length === 0) {
    return { ok: false, error: "CSV needs a list of objects, and this is not one." }
  }
  if (list.children!.every((item) => item.children?.length === 0)) {
    return { ok: false, error: "There is nothing in it to write as rows." }
  }
  const items = list.children!
  if (items.every((item) => item.keys)) {
    const headers = new Set<string>()
    const rows = items.map((item) => {
      const row = new Map<string, string>()
      flatten(item, "", row)
      for (const name of row.keys()) headers.add(name)
      return row
    })
    const names = [...headers]
    return table(
      names,
      rows.map((row) => names.map((name) => row.get(name) ?? "")),
      note
    )
  }
  if (items.every((item) => item.kind === "array")) {
    const [head, ...rest] = items.map((item) => item.children!.map(cellOf))
    return table(head, rest, note)
  }
  if (items.some((item) => item.children)) {
    return {
      ok: false,
      error: "The items in this list have different shapes, so they are not rows.",
    }
  }
  return table(
    ["value"],
    items.map((item) => [cellOf(item)]),
    note
  )
}

function csvRows(source: string, separator: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  let wasQuoted = false
  const endField = () => {
    // a space after the comma is layout, a space inside quotes is data
    row.push(wasQuoted ? field : field.trim())
    field = ""
    wasQuoted = false
  }
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (source[i + 1] === '"') field += source[++i]
      else quoted = false
    } else if (char === '"' && field.trim() === "") {
      field = ""
      quoted = true
      wasQuoted = true
    } else if (char === separator) endField()
    else if (char === "\n") {
      endField()
      rows.push(row)
      row = []
    } else if (!wasQuoted || char !== "\r") field += char
  }
  if (field || row.length > 0) {
    endField()
    rows.push(row)
  }
  return rows.filter((cells) => cells.length > 1 || cells[0] !== "")
}

// only spellings json shares, so 007 and 1.10 stay text
function cellJson(cell: string): string {
  if (cell === "") return "null"
  if (cell === "true" || cell === "false" || cell === "null") return cell
  const number = Number(cell)
  return Number.isFinite(number) && String(number) === cell ? cell : JSON.stringify(cell)
}

// null when the text is not a table: at least two columns, and every row the same width
export function csvToJson(source: string): { text: string; rows: number } | null {
  const first = source.trimStart().split("\n", 1)[0]
  if (/^[[{]/.test(first)) return null
  for (const separator of [",", "\t", ";", "|"]) {
    if (!first.includes(separator)) continue
    const rows = csvRows(source.replace(/^\ufeff/, "").trim(), separator)
    const [header, ...body] = rows
    if (body.length === 0 || header.length < 2) continue
    if (body.some((row) => row.length !== header.length)) continue
    if (new Set(header).size !== header.length || header.some((name) => !name.trim())) continue
    const lines = body.map(
      (row) =>
        `  {${row.map((cell, i) => `${JSON.stringify(header[i].trim())}: ${cellJson(cell)}`).join(", ")}}`
    )
    return { text: `[\n${lines.join(",\n")}\n]`, rows: body.length }
  }
  return null
}
