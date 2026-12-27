"use client"

import { useDeferredValue, useMemo, type ReactNode } from "react"
import { Search } from "lucide-react"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { SourceNote } from "@/components/net/source-note"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { SaveReport } from "@/components/ui/save-report"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { registryDate } from "@/lib/oui/describe"
import { readQuery, type Query } from "@/lib/oui/query"
import { REGISTRY } from "@/lib/oui/registry"
import { useAddressText } from "@/lib/oui/use-address-text"
import { useVendors } from "@/lib/oui/use-vendors"
import { AddressList, countVendors } from "./list"
import { OneAddress } from "./one"
import { toRow, type Row } from "./row"
import { VendorSearch } from "./vendors"

const EXAMPLES = ["b8:27:eb:1a:2b:3c", "0000.0c07.ac0a", "8C-1F-64-AF-A", "TP-Link"]

export function OUILookup() {
  const { text, setText, unlinked } = useAddressText()
  const settled = useDeferredValue(text)
  const query = useMemo(() => readQuery(settled), [settled])
  const entries = query.kind === "addresses" ? query.entries : []
  const vendors = useVendors(entries.map(({ hex }) => hex))
  const rows = entries.map((entry) => toRow(entry, vendors.found.get(entry.hex), vendors.busy))

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Search}
        title="MAC Vendor Lookup"
        description="Who made the device behind a MAC address, and which prefixes a vendor owns"
        actions={
          query.kind !== "vendor" && (
            <>
              <ExportMenu
                name="mac-vendors"
                disabled={rows.length === 0 || vendors.busy}
                formats={[csvFormat(() => rowsToCsv(rows)), jsonFormat(() => rows.map(toRecord))]}
              />
              {!vendors.busy && rows.some((row) => row.reading) && (
                <SaveReport
                  name={rows.length === 1 ? rows[0].address : `${rows.length} MAC addresses`}
                  summary={
                    rows.length === 1
                      ? `${rows[0].address} ${rows[0].reading?.verdict}`
                      : countVendors(rows).sentence
                  }
                  table={() => rowsToCsv(rows)}
                />
              )}
            </>
          )
        }
      />

      <div className="space-y-2" data-not-in-link={unlinked || undefined}>
        <Field
          label="MAC addresses or a vendor name"
          hint={hintFor(query)}
          error={
            query.kind === "nothing"
              ? "No MAC address in this text. One has 12 hex digits, such as 00:1a:2b:3c:4d:5e or 001a.2b3c.4d5e."
              : null
          }
          className="max-w-3xl"
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              wrap="off"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="b8:27:eb:1a:2b:3c"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="max-h-80 font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
      </div>

      {vendors.error !== null && <RunError error={vendors.error} onRetry={vendors.retry} />}

      {query.kind === "empty" && (
        <EmptyResult>
          Paste one address, a whole ARP or switch table, or type a company such as TP-Link to list
          its prefixes.
        </EmptyResult>
      )}
      {rows.length === 1 && <OneAddress row={rows[0]} onVendor={setText} />}
      {rows.length > 1 && (
        <AddressList
          rows={rows}
          busy={vendors.busy}
          other={query.kind === "addresses" ? query.other : 0}
        />
      )}
      {query.kind === "vendor" && <VendorSearch name={query.name} />}

      <SourceNote source="IEEE registration authority" href="https://regauth.standards.ieee.org/">
        Copied on {registryDate}, {REGISTRY.prefixes.toLocaleString("en-US")} prefixes. The copy is
        on this site.{" "}
        {query.kind === "vendor"
          ? "Your browser fetches the whole list and searches it here, so the name is not sent."
          : "Your browser fetches the part that covers the prefix, so the lookup does not send the address itself."}
      </SourceNote>
    </div>
  )
}

function hintFor(query: Query): ReactNode {
  if (query.kind === "partial") {
    return `${query.digits} hex digits so far. A vendor prefix needs at least 6.`
  }
  return "Any format, one or hundreds. Text around the addresses is fine."
}

const COLUMNS = [
  ["Pasted", (row: Row) => row.entry.text],
  ["MAC", (row: Row) => row.address],
  ["Vendor", (row: Row) => (row.reading?.named ? row.reading.vendor : "")],
  ["Country", (row: Row) => row.country],
  ["Prefix", (row: Row) => row.prefix],
  ["Meaning", (row: Row) => (row.reading ? row.reading.verdict : "not checked")],
  ["Tags", (row: Row) => (row.reading?.tags ?? []).join(" ")],
  ["IP", (row: Row) => row.entry.ip ?? ""],
  ["Name", (row: Row) => row.entry.host ?? ""],
  ["Interface", (row: Row) => row.entry.where ?? ""],
  ["VLAN", (row: Row) => row.entry.vlan ?? ""],
] as const

const rowsToCsv = (rows: readonly Row[]) =>
  toCsv(
    COLUMNS.map(([label]) => label),
    rows.map((row) => COLUMNS.map(([, read]) => read(row)))
  )

const toRecord = (row: Row) =>
  Object.fromEntries(COLUMNS.map(([label, read]) => [label.toLowerCase(), read(row)]))
