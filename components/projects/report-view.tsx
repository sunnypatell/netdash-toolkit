"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { reportTable, type ReportTable, type SavedReport } from "@/lib/projects/saved-report"
import { cn } from "@/lib/utils"

const LINES = 40
const ROWS = 25
const COLUMNS = 6
const LONG_WORD = 24

const WORDS = "text-sm wrap-anywhere whitespace-pre-wrap"

// a saved result as it was. everything in it is untrusted, so it only ever renders as text
export function ReportView({ id, report }: { id: string; report: SavedReport }) {
  const [all, setAll] = useState(false)
  const lines = report.text ? report.text.split("\n") : []
  const table = report.table ? reportTable(report.table) : null
  const rows = table?.rows ?? []
  const long = lines.length > LINES || rows.length > ROWS

  return (
    <div id={id} className="mt-3 space-y-4 border-l-2 pl-4">
      {lines.length > 0 && (
        <p className={cn("max-w-prose", WORDS)}>
          {(all ? lines : lines.slice(0, LINES)).join("\n")}
        </p>
      )}
      {table && rows.length === 1 && <Record head={table.head} row={rows[0]} />}
      {table && rows.length > 1 && (
        <Rows head={table.head} rows={all ? rows : rows.slice(0, ROWS)} />
      )}
      {long && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Show less" : `Show all ${size(lines.length, rows.length)}`}
        </Button>
      )}
      {report.kept && (
        <p className="text-muted-foreground text-xs break-words">Only {report.kept} were kept.</p>
      )}
    </div>
  )
}

const size = (lines: number, rows: number) =>
  rows > ROWS ? `${rows.toLocaleString("en-US")} rows` : `${lines.toLocaleString("en-US")} lines`

function Record({ head, row }: { head: string[]; row: string[] }) {
  return (
    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {head.map((label, column) => (
        <div key={column} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className={WORDS}>{row[column]}</dd>
        </div>
      ))}
    </dl>
  )
}

// a digest may break anywhere, but "address" must not to make room for it
const wrapping = (cell: string) =>
  cell.split(/\s/).some((word) => word.length > LONG_WORD) ? "wrap-anywhere" : "break-words"

// the other columns go under the first when there is no room beside it, so none hides off the edge
function Rows({ head, rows }: ReportTable) {
  const wide = head.length <= COLUMNS
  const beside = wide ? "@max-2xl:hidden" : "hidden"
  return (
    <div className="@container">
      <Table>
        <TableHeader className={wide ? "@max-2xl:sr-only" : "sr-only"}>
          <TableRow>
            {head.map((label, column) => (
              <TableHead key={column} className={cn(column > 0 && beside)}>
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index}>
              {row.map((cell, column) => (
                <TableCell
                  key={column}
                  className={cn(
                    "align-top whitespace-pre-wrap",
                    wide ? "@max-2xl:px-0" : "px-0",
                    wrapping(cell),
                    column > 0 && beside
                  )}
                >
                  {column === 0 && /^\d+$/.test(cell) && (
                    <span
                      aria-hidden="true"
                      className={cn("text-muted-foreground", wide && "@2xl:hidden")}
                    >
                      {head[0]}{" "}
                    </span>
                  )}
                  {cell}
                  {column === 0 && (
                    <dl className={cn("mt-1 space-y-1", wide && "@2xl:hidden")}>
                      {row.slice(1).map(
                        (value, other) =>
                          value && (
                            <div
                              key={other}
                              className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3"
                            >
                              <dt className="text-muted-foreground">{head[other + 1]}</dt>
                              <dd className="wrap-anywhere">{value}</dd>
                            </div>
                          )
                      )}
                    </dl>
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
