import { toCsv } from "@/lib/csv"
import { sourceOf, tableInfo, type ReferenceEntry } from "./entry"

const COLUMNS = ["table", "value", "name", "note", "meaning", "check", "source"] as const

export function toRecord(entry: ReferenceEntry): Record<(typeof COLUMNS)[number], string> {
  return {
    table: tableInfo(entry.table).label,
    value: entry.key,
    name: entry.name,
    note: entry.note ?? "",
    meaning: entry.text,
    check: entry.check ?? "",
    source: sourceOf(entry).label,
  }
}

export const toRows = (entries: readonly ReferenceEntry[]): string =>
  toCsv(
    COLUMNS,
    entries.map(toRecord).map((record) => COLUMNS.map((column) => record[column]))
  )
