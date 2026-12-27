import { withoutKeys } from "@/lib/net/config-keys"
import { canonical } from "@/lib/site"
import type { ToolDefinition } from "@/lib/tool-registry"
import { fieldLabel, foldFlags } from "./field-label"
import { count, formatDateTime } from "./format"
import { itemKind } from "./item-kind"
import { itemLink, type ItemLink } from "./item-link"
import { isRecord, type Project, type ProjectItem } from "./model"
import { readReport, reportTable } from "./saved-report"

const INPUTS = /^(inputs?|query|request|settings|options)$/i
const RESULTS = /^(results?|output|answer|summary|plan|generatedConfig)$/i
const SECRET = /pass(word|phrase|wd)?$|secret|^psk$|preshared|private_?key|auth_?key$|token$/i
const HIDDEN = "left out of this report"

const TABLE_COLUMNS = 10
const TABLE_ROWS = 200

type Scalar = string | number | boolean | null
const isScalar = (value: unknown): value is Scalar =>
  value === null || ["string", "number", "boolean"].includes(typeof value)
// a field the tool left unset says nothing, and "none" would read as an answer
const isBlank = (value: unknown) => value === undefined || value === null || value === ""

// a text id is a react key from the tool; a number is the id of a vlan or a process
const isRowKey = (key: string, value: unknown) =>
  key === "rowId" || (key === "id" && typeof value === "string")

function fieldsOf(record: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(record).filter(([key, value]) => !isBlank(value) && !isRowKey(key, value))
}

function numberText(value: number): string {
  if (Number.isInteger(value)) return String(value)
  return String(Number(Math.abs(value) < 1 ? value.toPrecision(3) : value.toFixed(3)))
}

// a wifi qr string carries the passphrase in its P field
const withoutWifiKey = (text: string) =>
  text.replace(/^(WIFI:.*?;?P:)(?:\\.|[^;\\])*(;)/i, `$1${HIDDEN}$2`)

function scalarText(key: string, value: Scalar): string {
  if (typeof value === "boolean") return value ? "yes" : "no"
  if (SECRET.test(key)) return HIDDEN
  return typeof value === "number" ? numberText(value) : withoutWifiKey(String(value ?? ""))
}

// they keep lines of a device config; in the others "password reset" is only somebody's comment
const KEEPS_CONFIG = new Set(["routing", "route", "vlan", "conflict"])

function hideKeys(value: unknown): unknown {
  if (typeof value === "string") return withoutKeys(value, HIDDEN)
  if (Array.isArray(value)) return value.map(hideKeys)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, hideKeys(entry)]))
}

// what someone typed must not become markup in the ticket it is pasted into
function inline(text: string): string {
  return text.replace(/\s+/g, " ").replace(/[\\`*_[\]<>|#]/g, "\\$&")
}

// notes keep their markdown but no html; a slash typed before the bracket would undo ours, so it doubles
const prose = (text: string) =>
  text.replace(/\\+[<>]?|[<>]/g, (found) =>
    /[<>]$/.test(found) ? `${found.slice(0, -1).repeat(2)}\\${found.at(-1)}` : found
  )

const row = (cells: string[]) => `| ${cells.join(" | ")} |`

function table(head: string[], rows: string[][]): string {
  return [row(head), row(head.map(() => "---")), ...rows.map((cells) => row(cells))].join("\n")
}

function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const marks = "`".repeat(longest + 1)
  return `${marks}\n${text.trimEnd()}\n${marks}`
}

function recordsTable(records: Array<Record<string, unknown>>): string | null {
  const rows = records.map((record) => new Map(fieldsOf(record)))
  const keys = [...new Set(rows.flatMap((r) => [...r.keys()]))]
  if (keys.length === 0 || keys.length > TABLE_COLUMNS) return null
  const fits = (value: unknown) =>
    isBlank(value) || isScalar(value) || (Array.isArray(value) && value.every(isScalar))
  if (!rows.every((r) => [...r.values()].every(fits))) return null
  return longTable(
    keys.map((k) => inline(fieldLabel(k))),
    rows,
    (r) => keys.map((k) => inline(valueLine(r.get(k), k)))
  )
}

function longTable<T>(head: string[], rows: readonly T[], cells: (row: T) => string[]): string {
  const body = table(head, rows.slice(0, TABLE_ROWS).map(cells))
  const rest = rows.length - TABLE_ROWS
  return rest > 0 ? `${body}\n\n${rest} more rows in the saved item.` : body
}

function valueLine(value: unknown, key = ""): string {
  if (Array.isArray(value)) return value.map((entry) => valueLine(entry, key)).join(", ")
  if (isRecord(value)) {
    return fieldsOf(value)
      .map(([k, v]) => `${fieldLabel(k)}: ${valueLine(v, k)}`)
      .join(", ")
  }
  return isScalar(value) ? scalarText(key, value) : ""
}

// one value or record as markdown: single lines share a table, the rest follow it
function block(value: unknown, title?: string): string[] {
  if (!isRecord(value)) return block({ [title ?? "value"]: value })
  const lines: string[][] = []
  const after: string[] = []
  const visit = (key: string, entry: unknown, path: string[]) => {
    if (isBlank(entry)) return
    const label = [...path, fieldLabel(key)].join(", ")
    if (isScalar(entry)) {
      const text = scalarText(key, entry)
      if (text.includes("\n")) after.push(`${inline(label)}:\n\n${fence(text)}`)
      else lines.push([inline(label), inline(text)])
    } else if (Array.isArray(entry)) {
      const records = entry.filter(isRecord)
      const asTable =
        entry.length > 0 && records.length === entry.length ? recordsTable(records) : null
      if (asTable) after.push(`${inline(label)}:\n\n${asTable}`)
      else if (records.length > 0) {
        after.push(
          `${inline(label)}:\n\n${entry.map((e) => `- ${inline(valueLine(e, key))}`).join("\n")}`
        )
      } else lines.push([inline(label), entry.length > 0 ? inline(valueLine(entry, key)) : "none"])
    } else if (isRecord(entry)) {
      for (const [k, v] of Object.entries(foldFlags(entry))) visit(k, v, [...path, fieldLabel(key)])
    }
  }
  for (const [key, entry] of Object.entries(foldFlags(value))) visit(key, entry, [])
  return [...(lines.length > 0 ? [table(["Field", "Value"], lines)] : []), ...after]
}

function reportBlocks(data: ProjectItem["data"]): string[] {
  const { summary, text, table: csv, kept } = readReport(data)
  const found = csv ? reportTable(csv) : null
  return [
    ...(summary ? [inline(summary)] : []),
    ...(text ? [fence(text)] : []),
    ...(found && found.rows.length > 0
      ? [longTable(found.head.map(inline), found.rows, (cells) => cells.map(inline))]
      : []),
    ...(kept ? [inline(`Only ${kept} were kept.`)] : []),
  ]
}

function itemBlocks(item: ProjectItem): string[] {
  if (item.type === "report") return reportBlocks(item.data)
  const inputs: Record<string, unknown> = {}
  const results: Record<string, unknown> = {}
  const rest: Record<string, unknown> = {}
  for (const [key, saved] of Object.entries(item.data)) {
    const value = KEEPS_CONFIG.has(item.type) ? hideKeys(saved) : saved
    const bucket = INPUTS.test(key) ? inputs : RESULTS.test(key) ? results : rest
    // "input: { address }" reads better as "Address" than as "Input, address"
    if (bucket !== rest && isRecord(value)) Object.assign(bucket, value)
    else bucket[key] = value
  }
  const section = (heading: string, part: Record<string, unknown>) => {
    const body = block(part)
    return body.length > 0 ? [`**${heading}**`, ...body] : []
  }
  const known = Object.keys(inputs).length + Object.keys(results).length > 0
  // when a tool names only its results, everything else is what it was given
  const given = known && Object.keys(inputs).length === 0 ? { ...rest } : inputs
  const other = given === inputs ? rest : {}
  return [
    ...section("Inputs", given),
    ...section("Results", results),
    ...(known ? section("Other", other) : block(other)),
  ]
}

// what a tool can hold back from its link, by the name it has there
const LINKED: Record<string, (data: ProjectItem["data"]) => Record<string, unknown>> = {
  routing: ({ inputs }) => (isRecord(inputs) ? inputs : {}),
  acl: ({ rules }) => ({ rules }),
  vlan: ({ vlanList, portList }) => ({ vlans: vlanList, ports: portList }),
  vlsm: ({ list }) => ({ need: list }),
  "ip-range": ({ input }) => ({ q: isRecord(input) ? input.cidr : null }),
}

const HTTP_TOOLS = new Set(["http-headers", "security-headers", "redirect-checker"])

// a report does not hold what went in, so only its link can say that something was held back
function reportFallsShort({ slug, notInLink }: ToolDefinition, query: URLSearchParams): boolean {
  if (slug === "cidr-workbench") {
    const two = ["exclude", "compare"].includes(query.get("op") ?? "")
    return query.get("a") === "" || (two && query.get("b") === "")
  }
  return notInLink !== undefined || (HTTP_TOOLS.has(slug) && !query.get("url"))
}

// without its query it would open the tool empty, or on an example that is not this result
export function linkFallsShort({ type, data }: ProjectItem, { href, tool }: ItemLink): boolean {
  if (!href.includes("?")) return true
  const query = new URLSearchParams(href.split("?")[1])
  if (type === "report") return reportFallsShort(tool, query)
  return Object.entries(LINKED[type]?.(data) ?? {}).some(([param, value]) => {
    const given = query.get(param)
    // 4.0.0 left such a routing field out instead of empty
    return !isBlank(value) && (given === "" || (given === null && type === "routing"))
  })
}

function toolLink(item: ProjectItem): string[] {
  const link = itemLink(item)
  if (!link || linkFallsShort(item, link)) return []
  // a bracket in the query would end the markdown link early
  const url = canonical("/") + link.href.slice(1).replace(/\(/g, "%28").replace(/\)/g, "%29")
  return [`[open in ${inline(link.tool.label)}](${url})`]
}

export function itemReport(item: ProjectItem): string {
  const facts = [`Saved ${formatDateTime(item.createdAt, true)}`, ...toolLink(item)]
  return [
    `### ${inline(item.name)}`,
    facts.join(" · "),
    ...(item.notes ? [prose(item.notes)] : []),
    ...itemBlocks(item),
  ].join("\n\n")
}

// a project as something to paste into a ticket: grouped by tool, inputs before results
export function projectReport(project: Project, now: Date = new Date()): string {
  const groups = new Map<string, ProjectItem[]>()
  for (const item of project.items) {
    const { label } = itemKind(item)
    groups.set(label, [...(groups.get(label) ?? []), item])
  }
  const facts = [
    count(project.items.length, "item"),
    ...(project.tags.length > 0 ? [`tags: ${project.tags.map(inline).join(", ")}`] : []),
    `exported from NetDash on ${formatDateTime(now.getTime(), true)}`,
  ]
  return (
    [
      `# ${inline(project.name)}`,
      ...(project.description ? [prose(project.description)] : []),
      facts.join(" · "),
      ...[...groups].flatMap(([label, items]) => [
        `## ${label === "Other" ? "Notes" : inline(label)}`,
        ...items.map(itemReport),
      ]),
    ].join("\n\n") + "\n"
  )
}
