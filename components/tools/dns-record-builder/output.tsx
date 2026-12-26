"use client"

import { useState } from "react"
import { Section } from "@/components/net/section"
import { Mark } from "@/components/tools/email-diagnostics/mark"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  FORMATS,
  formatRecords,
  shortName,
  splitTxt,
  type BuiltRecord,
  type FormatId,
} from "@/lib/dns-records-build/record"
import { registrableDomain } from "@/lib/net/rdap/registrable"

interface OutputProps {
  records: readonly BuiltRecord[]
  // other txt values at the same name, null when nobody has looked
  others: string[] | null
  broken: boolean
}

function Row({ label, value, copy }: { label: string; value: string; copy: string }) {
  return (
    <div className="flex items-start gap-3 py-1">
      <dt className="text-muted-foreground w-24 shrink-0 py-1.5 text-sm">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-start gap-1">
        <code className="min-w-0 flex-1 py-1.5 font-mono text-[0.8125rem] wrap-anywhere">
          {value}
        </code>
        <CopyButton value={value} label={copy} />
      </dd>
    </div>
  )
}

function RecordFields({ record, label }: { record: BuiltRecord; label: string }) {
  const { name, type, value } = record
  const chunks = type === "TXT" ? splitTxt(value).length : 1
  return (
    <div>
      <dl className="divide-y">
        <Row label="Type" value={type} copy={`type${label}`} />
        <Row label="Name" value={shortName(name, registrableDomain(name))} copy={`name${label}`} />
        <Row label="Full name" value={name} copy={`full name${label}`} />
        <Row label="Value" value={value} copy={`value${label}`} />
      </dl>
      {chunks > 1 && (
        <p className="text-muted-foreground pt-2 text-sm text-pretty">
          Longer than 255 bytes, so DNS stores it as {chunks} strings. Cloudflare and most panels
          split it for you. Route 53 and BIND do not, so pick their format above.
        </p>
      )}
    </div>
  )
}

// route 53 keeps every txt value of a name in one record set
const sharesRecord = (format: FormatId) => format === "route53" || format === "terraform-aws"

export function Output({ records, others, broken }: OutputProps) {
  const [format, setFormat] = useState<FormatId>("fields")
  const shared = sharesRecord(format) && records[0].type === "TXT"
  const all = shared
    ? [...records, ...(others ?? []).map((value) => ({ ...records[0], value }))]
    : records
  const text = formatRecords(all, format)

  return (
    <Section
      title={records.length > 1 ? `${records.length} records to publish` : "Record to publish"}
      aside={
        <Select
          value={format}
          onValueChange={(next) => {
            const option = FORMATS.find(({ id }) => id === next)
            if (option) setFormat(option.id)
          }}
        >
          <SelectTrigger size="sm" aria-label="Format" className="text-foreground w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FORMATS.map(({ id, label }) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {broken && (
        <p className="flex items-start gap-2 text-sm font-medium">
          <Mark severity="broken" className="mt-0.5" />
          Not ready yet. Fix what is marked first.
        </p>
      )}
      {format === "fields" ? (
        <div className="divide-y [&>*+*]:pt-3 [&>*:not(:last-child)]:pb-3">
          {records.map((record, index) => (
            <RecordFields
              key={`${index}-${record.value}`}
              record={record}
              label={records.length > 1 ? ` of record ${index + 1}` : ""}
            />
          ))}
        </div>
      ) : (
        <div className="bg-muted relative rounded-md">
          <CopyButton value={text} label="record" className="absolute top-1 right-1" />
          <pre
            tabIndex={0}
            aria-label="Record text"
            className="focus-visible:ring-ring scrollbar-slim max-h-96 overflow-auto rounded-md p-3 pr-12 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
          >
            {text}
          </pre>
        </div>
      )}
      {shared && (
        <p className="text-muted-foreground text-sm text-pretty">
          Route 53 keeps all TXT values of a name in one record.{" "}
          {others === null
            ? "Load the current record to include the others that are there."
            : others.length > 1
              ? `The ${others.length} others already there are included, so nothing gets lost.`
              : others.length === 1
                ? "The other one already there is included, so nothing gets lost."
                : "There are no others at this name."}
        </p>
      )}
    </Section>
  )
}
