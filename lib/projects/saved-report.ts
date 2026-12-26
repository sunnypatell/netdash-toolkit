import { parseCsv, toCsv } from "@/lib/csv"
import { fieldLabel } from "./field-label"

// what a tool answered when it was saved. it is only ever shown, never loaded back
export interface SavedReport {
  summary: string
  text?: string
  // csv, as the tool exports it
  table?: string
  // which part of a long result this is
  kept?: string
}

// bytes for the text and again for the table: an account holds about 1 MB for a whole project
const PART_MAX = 40_000
// characters, so one endless line or cell cannot push out everything after it
const VALUE_MAX = 5000

const sizeOf = (text: string) => new TextEncoder().encode(text).length

function fitting<T>(parts: readonly T[], size: (part: T) => number): readonly T[] {
  let used = 0
  const end = parts.findIndex((part) => (used += size(part)) > PART_MAX)
  return end === -1 ? parts : parts.slice(0, Math.max(1, end))
}

// never ends on half an emoji
const shortened = (value: string) =>
  value.length > VALUE_MAX
    ? `${value.slice(0, VALUE_MAX).replace(/[\uD800-\uDBFF]$/, "")} (cut here, ${value.length.toLocaleString("en-US")} characters in all)`
    : value

const portion = (kept: number, total: number, noun: string) =>
  kept < total
    ? [`the first ${kept.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${noun}`]
    : []

type FactLine = readonly [label: string, value: string | null | undefined]

export const factText = (facts: readonly FactLine[]) =>
  facts.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])).join("\n")

export const paragraphs = (...parts: readonly string[]) =>
  parts.filter((part) => part.trim()).join("\n\n")

export function buildReport({ summary, text, table }: SavedReport): SavedReport {
  const lines = text?.trim() ? text.trim().split("\n").map(shortened) : []
  const [head = [], ...rows] = table ? parseCsv(table).map((cells) => cells.map(shortened)) : []
  const keptLines = fitting(lines, (line) => sizeOf(line) + 1)
  const keptRows = fitting(rows, (row) => sizeOf(toCsv(row, [])))
  const kept = [
    ...portion(keptLines.length, lines.length, "lines"),
    ...portion(keptRows.length, rows.length, "rows"),
  ].join(" and ")
  return {
    summary: shortened(summary),
    ...(keptLines.length > 0 && { text: keptLines.join("\n") }),
    ...(keptRows.length > 0 && { table: toCsv(head, keptRows) }),
    ...(kept && { kept }),
  }
}

// more than buildReport ever writes; past it a page takes a minute to lay out
const READ_MAX = 2 * PART_MAX

// a shared or imported report can hold anything under these names
export function readReport(data: Record<string, unknown>): SavedReport {
  const words = (key: keyof SavedReport) => {
    const value = data[key]
    return typeof value === "string" ? value.slice(0, READ_MAX) : ""
  }
  return {
    summary: words("summary"),
    text: words("text"),
    table: words("table"),
    kept: words("kept"),
  }
}

export interface ReportTable {
  head: string[]
  rows: string[][]
}

// a column no row fills in says nothing
export function reportTable(csv: string): ReportTable {
  const [head = [], ...rows] = parseCsv(csv)
  const used = head.flatMap((_, column) => (rows.some((row) => row[column]) ? [column] : []))
  return {
    // exports name some columns for scripts, such as last_seen
    head: used.map((column) =>
      /^[A-Z]|\s/.test(head[column]) ? head[column] : fieldLabel(head[column])
    ),
    rows: rows.map((row) => used.map((column) => row[column] ?? "")),
  }
}
