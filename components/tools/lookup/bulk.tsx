"use client"

import { useEffect } from "react"
import { Entity } from "@/components/net/entity"
import { RunError } from "@/components/net/run-status"
import { SourceNote } from "@/components/net/source-note"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { csvFormat, jsonFormat } from "@/components/ui/export-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toCsv } from "@/lib/csv"
import { targetText, type Target } from "@/lib/net/target"
import { bulkVerdict, lookUpAll, type BulkRow } from "./bulk-rows"
import { ReportActions, Verdict } from "./parts"
import { MAX_TARGETS } from "./request"

function noteOf(row: BulkRow, busy: boolean): string | null {
  if (row.state === "waiting") return busy ? "Waiting" : "Not checked"
  return row.state === "failed" ? `Could not check. ${row.note}.` : row.note
}

export default function BulkReport({
  targets,
  dropped,
}: {
  targets: readonly Target[]
  dropped: number
}) {
  const lookup = useRun<[], BulkRow[]>(({ signal, update }) => lookUpAll(targets, signal, update), {
    name: "lookup/bulk",
    input: [],
    by: () => targets.map(targetText).join(" "),
    worth: (rows) => rows.every((row) => row.state === "done"),
  })
  const { run, open, stop, busy, data, error } = lookup

  // the report is keyed by what was asked, so mounting is the request
  useEffect(() => open(), [open])

  const rows = data ?? []
  const unanswered = rows.some((row) => row.state !== "done")
  const pieces = [rows.length > 0 ? bulkVerdict(rows, busy) : "Looking up the list."]
  return (
    <div className="space-y-6">
      <Verdict pieces={pieces}>
        {busy ? (
          <Button type="button" variant="outline" size="sm" onClick={stop}>
            Stop
          </Button>
        ) : (
          <>
            {unanswered && (
              <Button type="button" variant="outline" size="sm" onClick={run}>
                Try again
              </Button>
            )}
            <ReportActions
              name="lookup-list"
              subject={`${rows.length} lookups`}
              pieces={pieces}
              summary={rows.map((row) => [
                row.text,
                [
                  row.address,
                  row.asns.map((asn) => `AS${asn}`).join(" "),
                  row.holder,
                  row.country,
                  row.prefix,
                  noteOf(row, busy),
                ]
                  .filter(Boolean)
                  .join(", "),
              ])}
              formats={[
                csvFormat(() =>
                  toCsv(
                    ["Entry", "Address", "ASN", "Network", "Registry country", "Prefix", "Note"],
                    rows.map((row) => [
                      row.text,
                      row.address,
                      row.asns.map((asn) => `AS${asn}`).join(" "),
                      row.holder,
                      row.country,
                      row.prefix,
                      noteOf(row, busy),
                    ])
                  )
                ),
                jsonFormat(() => rows),
              ]}
            />
          </>
        )}
      </Verdict>
      {error !== null && <RunError error={error} onRetry={run} />}
      {dropped > 0 && (
        <p className="text-sm">
          Showing the first {MAX_TARGETS}. {dropped.toLocaleString("en")} more{" "}
          {dropped === 1 ? "was" : "were"} left out.
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Entry</TableHead>
            <TableHead>Network</TableHead>
            <TableHead>Registered in</TableHead>
            <TableHead>Prefix</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.text}>
              <TableCell>
                <Entity value={row.text} />
                {row.address && (
                  <span className="block text-xs">
                    <Entity value={row.address} />
                  </span>
                )}
              </TableCell>
              <TableCell className="min-w-48 whitespace-normal">
                {row.asns.map((asn) => (
                  <Entity key={asn} value={`AS${asn}`} className="mr-2" />
                ))}
                {row.holder}
                <span className="text-muted-foreground">{noteOf(row, busy)}</span>
              </TableCell>
              <TableCell>{row.country}</TableCell>
              <TableCell>{row.prefix && <Entity value={row.prefix} />}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <SourceNote source="Team Cymru IP to ASN" href="https://www.team-cymru.com/ip-asn-mapping">
        AS numbers you list, and prefixes it cannot answer for, come from RIPEstat and the
        registries. A block can be registered in one country and used in another.
      </SourceNote>
    </div>
  )
}
