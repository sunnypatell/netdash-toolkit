"use client"

import { useState } from "react"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { vendorText, type Row } from "./row"

const PAGE = 100
const TOP = 12

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

const textOf = (row: Row) =>
  [
    row.address,
    vendorText(row),
    row.reading?.tags.join(" "),
    row.entry.ip,
    row.entry.host,
    row.entry.where,
  ]
    .filter(Boolean)
    .join("\t")

export function countVendors(rows: readonly Row[]) {
  const devices = new Map(rows.map((row) => [row.entry.hex, row]))
  const byVendor = new Map<string, number>()
  for (const row of devices.values()) {
    if (row.reading?.named) {
      byVendor.set(row.reading.vendor, (byVendor.get(row.reading.vendor) ?? 0) + 1)
    }
  }
  const unnamed = [...devices.values()].filter((row) => row.reading && !row.reading.named)
  const local = unnamed.filter((row) => row.reading?.tags.includes("Local")).length
  const unchecked = [...devices.values()].filter((row) => !row.reading).length
  const sentence = [
    `${plural(devices.size, "address", "addresses")} from ${plural(byVendor.size, "vendor")}.`,
    local > 0 && `${local} set by software, with no vendor.`,
    unnamed.length > local && `${unnamed.length - local} without a registered vendor.`,
    unchecked > 0 && `${unchecked} not checked.`,
  ]
    .filter(Boolean)
    .join(" ")
  return { devices, byVendor, sentence }
}

export function AddressList({
  rows,
  busy,
  other,
}: {
  rows: readonly Row[]
  busy: boolean
  // pasted lines without an address
  other: number
}) {
  const [filter, setFilter] = useState("")
  const [all, setAll] = useState(false)

  const { devices, byVendor, sentence: found } = countVendors(rows)
  const sentence = busy
    ? `Finding vendors for ${plural(devices.size, "address", "addresses")}.`
    : found

  const needle = filter.trim().toLowerCase()
  const matching = needle ? rows.filter((row) => textOf(row).toLowerCase().includes(needle)) : rows
  const shown = all ? matching : matching.slice(0, PAGE)
  const ranked = [...byVendor].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const withIp = rows.some((row) => row.entry.ip)
  const withPlace = rows.some((row) => row.entry.host || row.entry.where)
  const repeats = rows.length - devices.size

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {(repeats > 0 || other > 0) && (
          <p className="text-muted-foreground text-sm">
            {[
              repeats > 0 && `${plural(repeats, "line")} repeat an address.`,
              other > 0 && `${plural(other, "line")} without an address left out.`,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
      </div>

      {ranked.length > 1 && (
        <Section title="By vendor" aside={plural(ranked.length, "vendor")}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-8">
            {ranked.slice(0, TOP).map(([vendor, amount]) => (
              <li key={vendor} className="flex items-center justify-between gap-3 text-sm">
                <button
                  type="button"
                  className="text-link focus-visible:ring-ring min-h-8 min-w-6 truncate rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  onClick={() => setFilter(vendor)}
                >
                  {vendor}
                </button>
                <span className="tabular text-muted-foreground font-mono">{amount}</span>
              </li>
            ))}
          </ul>
          {ranked.length > TOP && (
            <p className="text-muted-foreground text-sm">
              And {plural(ranked.length - TOP, "more vendor")}, all in the list below.
            </p>
          )}
        </Section>
      )}

      <Section
        title="Addresses"
        aside={
          <span className="inline-flex items-center gap-1">
            {needle ? `${matching.length} of ${rows.length}` : plural(rows.length, "line")}
            <CopyButton
              value={matching.map(textOf).join("\n")}
              label="the list as tab-separated text"
            />
          </span>
        }
      >
        <Input
          type="search"
          aria-label="Filter the list"
          placeholder="Filter by vendor, address or IP"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="h-10 max-w-sm md:text-sm"
        />
        {shown.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing matches that filter.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Address</TableHead>
                <TableHead>Vendor</TableHead>
                {withIp && <TableHead>IP</TableHead>}
                {withPlace && <TableHead>Name or interface</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={`${row.entry.line}-${row.entry.hex}`}>
                  <TableCell className="font-mono">{row.address}</TableCell>
                  <TableCell className="min-w-56 whitespace-normal">
                    <span className={row.reading?.named ? undefined : "text-muted-foreground"}>
                      {vendorText(row)}
                    </span>
                    {row.reading?.use && (
                      <span className="text-muted-foreground block text-xs">
                        {row.reading.use.what}
                      </span>
                    )}
                    {row.reading &&
                      !row.reading.use &&
                      row.reading.named &&
                      row.reading.tags[0] && (
                        <Badge variant="outline" className="ml-2">
                          {row.reading.tags[0]}
                        </Badge>
                      )}
                  </TableCell>
                  {withIp && <TableCell className="font-mono">{row.entry.ip}</TableCell>}
                  {withPlace && (
                    <TableCell className="font-mono">
                      {[row.entry.host, row.entry.where].filter(Boolean).join(", ")}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {matching.length > shown.length && (
          <Button type="button" variant="outline" onClick={() => setAll(true)}>
            Show all {matching.length.toLocaleString("en-US")}
          </Button>
        )}
      </Section>
    </div>
  )
}
