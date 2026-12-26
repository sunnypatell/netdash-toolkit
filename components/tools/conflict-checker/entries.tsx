"use client"

import { useState } from "react"
import { Entity } from "@/components/net/entity"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { ConflictReport } from "@/lib/conflict-utils"
import { toCsv } from "@/lib/csv"
import { writeMac } from "@/lib/mac-format"
import { nonPublicReason } from "@/lib/net/target"
import type { Listing, ListingEntry } from "@/lib/oui/listing"

const PAGE = 50

const SOURCE: Record<ListingEntry["source"], string> = {
  table: "ARP",
  lease: "DHCP lease",
  port: "Switch port",
}

export const entryRecord = (entry: ListingEntry) => ({
  ip: entry.ip ?? "",
  mac: writeMac(entry.hex, "colon"),
  source: SOURCE[entry.source],
  interface: entry.where ?? "",
  vlan: entry.vlan ?? "",
  name: entry.host ?? "",
  from: entry.from ?? "",
  line: entry.line,
})

export const entriesToCsv = (entries: readonly ListingEntry[]) =>
  toCsv(
    ["IP", "MAC", "Source", "Interface", "VLAN", "Name", "From", "Line"],
    entries.map((entry) => Object.values(entryRecord(entry)))
  )

const value = (ip: string) =>
  ip.includes(":")
    ? [1, ip]
    : [0, ip.split(".").reduce((sum, octet) => sum * 256 + Number(octet), 0)]

// addresses in order, so repeats land next to each other; ports without one go last
function byAddress(a: ListingEntry, b: ListingEntry): number {
  if (!a.ip || !b.ip) return Number(!a.ip) - Number(!b.ip) || a.line - b.line
  const [left, right] = [value(a.ip), value(b.ip)]
  if (left[0] !== right[0]) return Number(left[0]) - Number(right[0])
  return left[1] < right[1] ? -1 : left[1] > right[1] ? 1 : a.line - b.line
}

export function Entries({ report, unread }: { report: ConflictReport; unread: Listing["unread"] }) {
  const [all, setAll] = useState(false)
  const entries = [...report.entries].sort(byAddress)
  const shown = all ? entries : entries.slice(0, PAGE)
  const clashing = new Set(
    report.conflicts.flatMap((conflict) =>
      conflict.kind === "address" || conflict.kind === "lease" || conflict.kind === "leases"
        ? [conflict.ip]
        : []
    )
  )
  const withFrom = entries.some(({ from }) => from)

  return (
    <Section
      title="What was read"
      aside={`${report.addresses} IP, ${report.devices} hardware ${report.devices === 1 ? "address" : "addresses"}`}
    >
      {shown.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>IP</TableHead>
              <TableHead>MAC</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Interface</TableHead>
              {withFrom && <TableHead>From</TableHead>}
              <TableHead>Line</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((entry) => (
              <TableRow key={`${entry.line}-${entry.hex}`}>
                <TableCell className="font-mono">
                  {entry.ip && nonPublicReason(entry.ip) === null ? (
                    <Entity value={entry.ip} />
                  ) : (
                    entry.ip
                  )}
                  {entry.ip && clashing.has(entry.ip) && (
                    <span className="text-warning ml-2 font-sans text-xs font-medium">differs</span>
                  )}
                </TableCell>
                <TableCell className="font-mono">{writeMac(entry.hex, "colon")}</TableCell>
                <TableCell>
                  {SOURCE[entry.source]}
                  {entry.host && <span className="text-muted-foreground">, {entry.host}</span>}
                </TableCell>
                <TableCell className="font-mono">
                  {[entry.where, entry.vlan && !entry.ip && `VLAN ${entry.vlan}`]
                    .filter(Boolean)
                    .join(", ")}
                </TableCell>
                {withFrom && <TableCell>{entry.from}</TableCell>}
                <TableCell className="tabular font-mono">{entry.line}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {entries.length > shown.length && (
        <Button type="button" variant="outline" onClick={() => setAll(true)}>
          Show all {entries.length.toLocaleString("en-US")}
        </Button>
      )}
      {unread.length > 0 && (
        <details className="text-sm">
          <summary className="focus-visible:ring-ring min-h-6 cursor-pointer rounded-sm outline-none focus-visible:ring-2">
            Lines with an IP but no MAC address ({unread.length})
          </summary>
          <ul className="text-muted-foreground mt-2 space-y-1 font-mono text-xs break-all">
            {unread.slice(0, PAGE).map(({ line, text }) => (
              <li key={line}>
                {line}: {text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  )
}
