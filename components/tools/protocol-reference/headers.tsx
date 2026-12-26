"use client"

import { ChevronLeft, ChevronRight } from "lucide-react"
import { ChoiceRow } from "@/components/tools/shared/choice-row"
import { SourceLink, ToolLink } from "@/components/tools/shared/reference-links"
import { ReferenceTable, type ReferenceColumn } from "@/components/tools/shared/reference-table"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { cite, toolLink } from "@/lib/reference/entry"
import {
  HEADERS,
  headerById,
  placeFields,
  positionText,
  sizeText,
  type HeaderId,
  type PlacedField,
} from "@/lib/reference/headers"
import { HeaderDiagram } from "./diagram"

const HEADER_CHOICES = HEADERS.map(({ id, label }) => ({ value: id, label }))

const COLUMNS: readonly ReferenceColumn<PlacedField>[] = [
  {
    key: "name",
    header: "Field",
    headClassName: "md:w-1/5",
    cellClassName: "font-medium max-md:col-span-2",
    text: ({ field }) => field.name,
    cell: ({ field }) => (
      <>
        {field.name}
        {field.optional && (
          <span className="text-muted-foreground block text-xs font-normal">Not always there</span>
        )}
      </>
    ),
  },
  {
    key: "position",
    header: "Starts at",
    cellClassName: "tabular text-muted-foreground md:whitespace-nowrap",
    text: ({ start }) => positionText(start),
    labelled: true,
  },
  {
    key: "size",
    header: "Size",
    cellClassName: "tabular text-muted-foreground md:min-w-24",
    text: ({ field }) => sizeText(field),
    labelled: true,
  },
  {
    key: "text",
    header: "What it holds",
    cellClassName: "text-pretty",
    text: ({ field }) => `${field.text} ${field.check ?? ""}`,
    cell: ({ field }) => (
      <>
        {field.text}
        {field.check && <span className="text-muted-foreground mt-0.5 block">{field.check}</span>}
      </>
    ),
  },
  {
    key: "filter",
    header: "Wireshark filter",
    cellClassName: "font-mono text-xs md:whitespace-nowrap",
    text: ({ field }) => field.filter ?? "",
  },
]

interface HeadersPanelProps {
  header: HeaderId
  field: string | null
  onHeader: (header: HeaderId) => void
  onField: (field: string) => void
}

export function HeadersPanel({ header: id, field, onHeader, onField }: HeadersPanelProps) {
  const header = headerById(id)
  const placed = placeFields(header)
  const at = Math.max(
    0,
    placed.findIndex((item) => item.field.id === field)
  )
  const source = cite(header.source)

  return (
    <div className="space-y-6">
      <ChoiceRow label="Header" options={HEADER_CHOICES} value={id} onChange={onHeader} />

      <Section title={header.title} aside={header.size} description={header.about}>
        <HeaderDiagram header={header} selected={placed[at].field.id} onSelect={onField} />
        <FieldDetail placed={placed} at={at} onSelect={onField} />
      </Section>

      <ReferenceTable
        title="Every field"
        rows={placed}
        columns={COLUMNS}
        rowKey={({ field: { id: key } }) => key}
        isSelected={(item) => item === placed[at]}
        aside={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {source ? <SourceLink link={source} /> : <span>{header.source}</span>}
            <ToolLink link={toolLink("packet-decoder", "Decode a real packet")} />
          </span>
        }
      />
    </div>
  )
}

function FieldDetail({
  placed,
  at,
  onSelect,
}: {
  placed: readonly PlacedField[]
  at: number
  onSelect: (field: string) => void
}) {
  const { field, start } = placed[at]
  const step = (by: number) => onSelect(placed[at + by].field.id)
  const size = sizeText(field)
  return (
    <div className="flex items-start gap-2 border-t pt-3">
      <div className="min-h-28 min-w-0 flex-1 space-y-1 text-sm">
        <p>
          <span className="text-base font-semibold">{field.name}</span>{" "}
          <span className="text-muted-foreground tabular">
            {start === null ? size : `${size}, from ${positionText(start)}`}
          </span>
        </p>
        <p className="max-w-3xl text-pretty">{field.text}</p>
        {field.check && (
          <p className="text-muted-foreground max-w-3xl text-pretty">{field.check}</p>
        )}
        {field.filter && (
          <p className="flex flex-wrap items-center gap-x-1">
            <span className="text-muted-foreground">Wireshark filter</span>
            <code className="font-mono">{field.filter}</code>
            <CopyButton value={field.filter} label={`filter ${field.filter}`} size="icon-sm" />
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button
          variant="outline"
          size="icon"
          aria-label="Previous field"
          disabled={at === 0}
          onClick={() => step(-1)}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Next field"
          disabled={at === placed.length - 1}
          onClick={() => step(1)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
