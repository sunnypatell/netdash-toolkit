import { Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { isAnswered, lookupSentence, recordGroups, type Lookup } from "@/lib/net/dns-lookup"
import { formatDateTime } from "@/lib/projects/format"
import { isRecord } from "@/lib/projects/model"

interface SavedRecord {
  name: string
  type: string
  ttl: string
  value: string
}

export interface SavedLookup {
  name: string
  type: string
  resolver: string
  answer: string
  records: SavedRecord[]
  at: number
}

const target = (lookup: Lookup) => lookup.query.address ?? lookup.query.name

export function toSaved(lookup: Lookup): Record<string, unknown> {
  const silent = lookup.results.filter((result) => !isAnswered(result)).map(({ type }) => type)
  return {
    input: { name: target(lookup), type: lookup.type, resolver: lookup.server.id },
    result: {
      answer: `${target(lookup)} ${lookupSentence(lookup)}`,
      dnssec: lookup.dnssec?.state,
      dnssecBrokenAt: lookup.dnssec?.behindAlias?.target,
      ...(silent.length > 0 && { noReplyFor: silent }),
      records: recordGroups(lookup).flatMap(({ records }) =>
        records.map(({ name, type, ttl, data }) => ({ name, type, ttl, value: data }))
      ),
    },
  }
}

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : ""

// the item may have been shared or imported, so nothing in it is taken as given
export function fromSaved(data: Record<string, unknown>, at: number): SavedLookup | null {
  const input = isRecord(data.input) ? data.input : {}
  const result = isRecord(data.result) ? data.result : {}
  if (!text(input.name)) return null
  return {
    name: text(input.name),
    type: text(input.type),
    resolver: text(input.resolver),
    answer: text(result.answer),
    records: (Array.isArray(result.records) ? result.records : []).filter(isRecord).map((row) => ({
      name: text(row.name),
      type: text(row.type),
      ttl: text(row.ttl),
      value: text(row.value),
    })),
    at,
  }
}

export function SavedAnswer({ saved, renewed }: { saved: SavedLookup; renewed: boolean }) {
  return (
    <Section
      title="Saved answer"
      description={`From ${formatDateTime(saved.at)}. ${renewed ? "The current answer is above." : "Press Look up to see what the name answers now."}`}
    >
      {saved.answer && <p className="text-sm break-words">{saved.answer}</p>}
      {saved.records.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>TTL</TableHead>
              <TableHead>Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {saved.records.map((record, i) => (
              <TableRow key={i}>
                <TableCell className="font-mono text-xs">{record.name}</TableCell>
                <TableCell>{record.type}</TableCell>
                <TableCell className="tabular">{record.ttl}</TableCell>
                <TableCell className="min-w-48 font-mono text-xs break-all whitespace-normal">
                  {record.value}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  )
}
