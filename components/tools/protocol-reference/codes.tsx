"use client"

import { useDeferredValue } from "react"
import { EntryTable } from "@/components/tools/shared/entry-table"
import { ToolLink } from "@/components/tools/shared/reference-links"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { toolLink, type ReferenceEntry } from "@/lib/reference/entry"
import { toRecord, toRows } from "@/lib/reference/export"
import { filterEntries } from "@/lib/reference/find"
import { entries as dnsCodes } from "@/lib/reference/tables/dns-codes"
import { entries as ethertypes } from "@/lib/reference/tables/ethertypes"
import { icmpEntries, icmpv6Entries } from "@/lib/reference/tables/icmp"
import { entries as protocols } from "@/lib/reference/tables/protocols"
import { entries as tcpFlags } from "@/lib/reference/tables/tcp-flags"

const TABLES = {
  protocols,
  icmp: icmpEntries,
  icmpv6: icmpv6Entries,
  "tcp-flags": tcpFlags,
  ethertypes,
  "dns-codes": dnsCodes,
} as const satisfies Record<string, readonly ReferenceEntry[]>

export type CodeTable = keyof typeof TABLES

export function CodesPanel({ table, term }: { table: CodeTable; term: string }) {
  const settled = useDeferredValue(term)
  const entries = TABLES[table]
  const shown = filterEntries(entries, settled)
  return (
    <EntryTable
      table={table}
      entries={entries}
      term={settled}
      aside={
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span role="status">
            {shown.length === entries.length
              ? `${entries.length} rows`
              : `${shown.length} of ${entries.length} rows`}
          </span>
          <ExportMenu
            name={table}
            disabled={shown.length === 0}
            formats={[csvFormat(() => toRows(shown)), jsonFormat(() => shown.map(toRecord))]}
          />
        </span>
      }
      emptyMessage={
        <>
          Nothing in this table matches {settled}.{" "}
          <ToolLink link={toolLink("reference-hub", "Search every table", { q: settled })} />
        </>
      }
    />
  )
}
