"use client"

import { useState } from "react"
import { Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatDay, plural } from "@/lib/x509/dates"
import { findServed, type IssuedList, type ServedCertificate } from "@/lib/x509/live"
import { listNames } from "@/lib/x509/names"

const SHOWN = 8

// what cas have issued, kept apart from what the server sends
export function IssuedSection({
  host,
  list,
  served,
}: {
  host: string
  list: IssuedList
  served: ServedCertificate | null
}) {
  const [all, setAll] = useState(false)
  const { certificates, complete } = list
  const live = findServed(list, served)
  const rows = all ? certificates : certificates.slice(0, SHOWN)

  return (
    <Section
      title="Issued for this name"
      aside={certificates.length > 0 ? `${certificates.length} not yet expired` : undefined}
      description="From the public certificate logs. A CA issued these; the server may be sending only one of them."
    >
      {certificates.length === 0 ? (
        <p className="text-sm">
          The log search returned no current certificate for {host}. A private CA does not publish
          what it issues, and a new one can take an hour to appear.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="hidden sm:table-cell">Issued</TableHead>
              <TableHead>Ends</TableHead>
              <TableHead>Issuer</TableHead>
              <TableHead className="hidden sm:table-cell">Names</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="tabular hidden sm:table-cell">
                  {formatDay(row.validFrom)}
                </TableCell>
                <TableCell className="tabular align-top sm:align-middle">
                  {formatDay(row.validTo)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {row.issuer}
                    {row === live && <Badge variant="outline">In use now</Badge>}
                    {row.revoked && <Badge variant="destructive">Revoked</Badge>}
                  </span>
                  <span className="text-muted-foreground font-mono text-xs break-all sm:hidden">
                    {listNames(row.names)}
                  </span>
                </TableCell>
                <TableCell className="hidden min-w-52 font-mono text-xs break-all whitespace-normal sm:table-cell">
                  {listNames(row.names)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {certificates.length > SHOWN && (
        <Button type="button" variant="outline" size="sm" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${certificates.length}`}
        </Button>
      )}
      <SourceNote source="Cert Spotter" href="https://sslmate.com/certspotter/">
        {complete
          ? null
          : `Only the first ${plural(certificates.length, "certificate")} were read, so newer ones may be missing.`}{" "}
        <a
          href={`https://crt.sh/?q=${encodeURIComponent(host)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link underline-offset-4 hover:underline"
        >
          See expired ones on crt.sh
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </SourceNote>
    </Section>
  )
}
