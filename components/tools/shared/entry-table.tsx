"use client"

import type { ReactNode } from "react"
import { filterEntries } from "@/lib/reference/find"
import {
  sourceOf,
  subjectOf,
  tableInfo,
  type ReferenceEntry,
  type TableId,
} from "@/lib/reference/entry"
import { SourceLink } from "./reference-links"
import { ReferenceTable, type ReferenceColumn } from "./reference-table"

const KEY_HEADERS: Partial<Record<TableId, string>> = {
  ports: "Port",
  protocols: "Number",
  icmp: "Type",
  icmpv6: "Type",
  http: "Code",
  "dns-types": "Number",
  "dns-codes": "Code",
  ipv4: "Range",
  ipv6: "Prefix",
  masks: "Prefix",
  dhcp: "Option",
  "tcp-flags": "Flags",
  headers: "Header",
  ethertypes: "Value",
  vlans: "VLAN",
  dscp: "DSCP",
  distance: "Value",
  communities: "Community",
  cabling: "Type",
  osi: "Layer",
}

const columnsFor = (table: TableId): ReferenceColumn<ReferenceEntry>[] => [
  {
    key: "key",
    header: KEY_HEADERS[table] ?? "Value",
    headClassName: "w-px",
    cellClassName: "font-mono tabular font-medium md:whitespace-nowrap",
    text: (entry) => entry.key,
    copyLabel: subjectOf,
  },
  {
    key: "name",
    header: "Name",
    headClassName: "md:w-1/4",
    text: (entry) => entry.name,
    cell: (entry) => (
      <>
        <span className="font-medium">{entry.name}</span>
        {entry.note && <span className="text-muted-foreground block text-xs">{entry.note}</span>}
      </>
    ),
  },
  {
    key: "text",
    header: "What it means",
    cellClassName: "text-pretty",
    text: (entry) => `${entry.text} ${entry.check ?? ""}`.trim(),
    cell: (entry) => (
      <>
        {entry.text}
        {entry.check && <span className="text-muted-foreground mt-0.5 block">{entry.check}</span>}
      </>
    ),
  },
  {
    key: "source",
    header: "Source",
    headClassName: "w-px",
    cellClassName: "md:whitespace-nowrap",
    text: (entry) => sourceOf(entry).label,
    cell: (entry) => <SourceLink link={sourceOf(entry)} className="text-xs" />,
  },
]

interface EntryTableProps {
  table: TableId
  entries: readonly ReferenceEntry[]
  term: string
  aside?: ReactNode
  emptyMessage?: ReactNode
}

// one bundled table, whole or narrowed by the same search the hub uses
export function EntryTable({ table, entries, term, aside, emptyMessage }: EntryTableProps) {
  const info = tableInfo(table)
  const shown = filterEntries(entries, term)
  // the description already names the source when every row shares it
  const columns = columnsFor(table).filter(
    ({ key }) => key !== "source" || entries.some(({ source }) => source)
  )
  return (
    <ReferenceTable
      title={info.label}
      description={
        <>
          {info.about}. Checked against <SourceLink link={info.source} />
        </>
      }
      rows={shown}
      columns={columns}
      rowKey={(entry) => `${entry.key} ${entry.name} ${entry.note ?? ""}`}
      groupOf={(entry) => (table === "ports" ? undefined : entry.group)}
      aside={
        aside ??
        (shown.length === entries.length ? entries.length : `${shown.length} of ${entries.length}`)
      }
      emptyMessage={emptyMessage}
    />
  )
}
