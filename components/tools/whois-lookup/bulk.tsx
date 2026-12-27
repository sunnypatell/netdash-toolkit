"use client"

import { useMemo, useState } from "react"
import { Entity } from "@/components/net/entity"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { toCsv } from "@/lib/csv"
import {
  EXPIRY_WARNING_DAYS,
  STATE_LABEL,
  byExpiry,
  daysLeft,
  describeBulk,
  formatDay,
  isoDay,
  statusFlag,
} from "@/lib/net/rdap/describe"
import { BULK_LIMIT, parseDomainList } from "@/lib/net/rdap/query"
import { lookupRegistrations, type BulkRow } from "@/lib/net/rdap/registration"
import { describeNetError } from "@/lib/net/request"

const COLUMNS = [
  "domain",
  "state",
  "attention",
  "expires",
  "days_left",
  "registrar",
  "registered",
  "status",
  "name_servers",
  "source",
]

function toRow({ domain, record }: BulkRow) {
  return [
    domain,
    record ? STATE_LABEL[record.state] : "Could not check",
    record && statusFlag(record)?.label,
    record?.expires && isoDay(record.expires),
    record?.expires && daysLeft(record.expires),
    record?.registrar?.name,
    record?.created && isoDay(record.created),
    record?.status.join("; "),
    record?.nameservers.join("; "),
    record?.source?.host ?? record?.via,
  ]
}

function State({ record, error }: BulkRow) {
  if (!record) return describeNetError(error).title
  const flag = statusFlag(record)
  return flag ? (
    <Badge variant={flag.tone === "bad" ? "destructive" : "warning"}>{flag.label}</Badge>
  ) : (
    STATE_LABEL[record.state]
  )
}

export default function BulkPanel({
  list,
  onListChange,
}: {
  list: string
  onListChange: (list: string) => void
}) {
  // typed text belongs to the list it was typed over, so a new link still replaces it
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null)
  const text = typed?.over === list ? typed.text : list.split(",").join("\n")
  const [invalid, setInvalid] = useState<string | null>(null)
  const parsed = useMemo(() => parseDomainList(text), [text])
  const linked = useMemo(() => parseDomainList(list).domains.join(), [list])
  // the link takes the names that were checked, and typed ones may not have been
  const unlinked =
    text !== "" &&
    typed?.over === list &&
    (parsed.domains.join() !== linked || parsed.over + parsed.skipped.length > 0)

  const check = useRun<[string[]], BulkRow[]>(
    async ({ signal, update }, domains) => {
      const rows = new Map<string, BulkRow>()
      await lookupRegistrations(domains, signal, (row) => {
        rows.set(row.domain, row)
        update([...rows.values()])
      })
      return [...rows.values()]
    },
    {
      name: "whois-lookup/bulk",
      input: [parsed.domains],
      worth: (rows) => rows.some(({ record }) => record),
    }
  )
  const asked = check.asked?.[0] ?? []

  const start = () => {
    if (parsed.domains.length === 0) {
      return setInvalid("Enter at least one domain, such as example.com.")
    }
    setInvalid(null)
    const next = parsed.domains.join(",")
    setTyped({ text, over: next })
    onListChange(next)
    check.run(parsed.domains)
  }

  const rows = check.data ? [...check.data].sort(byExpiry) : []
  const waiting = check.busy
    ? asked.filter((domain) => !rows.some((row) => row.domain === domain))
    : []
  const toTable = () => toCsv(COLUMNS, rows.map(toRow))
  const hint = [
    `Up to ${BULK_LIMIT} names, one per line or separated by commas. Links work too.`,
    parsed.over > 0 && `${parsed.over} more than that will be left out.`,
    parsed.skipped.length > 0 && `Not a domain: ${parsed.skipped.slice(0, 5).join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <div className="space-y-6">
      <form
        className="space-y-3"
        data-not-in-link={unlinked || undefined}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!check.busy) start()
        }}
      >
        <Field label="Domains" hint={hint} error={invalid}>
          {(control) => (
            <Textarea
              {...control}
              value={text}
              onChange={(event) => {
                setTyped({ text: event.target.value, over: list })
                setInvalid(null)
              }}
              rows={6}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={"example.com\nexample.org"}
              className="max-w-2xl font-mono md:text-sm"
            />
          )}
        </Field>
        {check.busy ? (
          <Button type="button" variant="outline" className="h-10" onClick={check.stop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" className="h-10">
            Check expiry dates
          </Button>
        )}
      </form>

      {check.error !== null && <RunError error={check.error} onRetry={start} />}

      {!check.data && !check.busy && check.error === null && (
        <EmptyResult>
          Expiry date, days left and registrar for each name, the most urgent first.
        </EmptyResult>
      )}

      {(check.busy || rows.length > 0) && (
        <div className="space-y-6">
          <p aria-live="polite" className="text-lg text-pretty">
            {check.busy
              ? `Checked ${rows.length} of ${asked.length}.`
              : describeBulk(rows, asked.length)}
          </p>
          <Section
            title="Expiry dates"
            aside={
              <div className="flex flex-wrap gap-2">
                <ExportMenu
                  name="domain-expiry"
                  disabled={rows.length === 0}
                  formats={[
                    csvFormat(toTable),
                    jsonFormat(() =>
                      rows.map((row) =>
                        Object.fromEntries(COLUMNS.map((key, i) => [key, toRow(row)[i] ?? null]))
                      )
                    ),
                  ]}
                />
                <SaveReport
                  name={rows.length === 1 ? rows[0].domain : `${rows.length} domains`}
                  summary={describeBulk(rows, asked.length)}
                  table={toTable}
                  query={{ list: asked.join(",") }}
                  disabled={check.busy}
                />
              </div>
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Domain</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead className="text-right">Days left</TableHead>
                  <TableHead>Registrar</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const { domain, record } = row
                  const days = record?.expires ? daysLeft(record.expires) : null
                  return (
                    <TableRow key={domain}>
                      <TableCell>
                        <Entity value={domain} />
                      </TableCell>
                      <TableCell>
                        <State {...row} />
                      </TableCell>
                      <TableCell>
                        {record?.expires ? (
                          formatDay(record.expires)
                        ) : (
                          <span className="text-muted-foreground">
                            {record?.state !== "registered"
                              ? ""
                              : record.unread?.includes("expires")
                                ? "Could not be read"
                                : "No date given"}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="tabular text-right font-mono">
                        {days === null ? (
                          ""
                        ) : days <= EXPIRY_WARNING_DAYS ? (
                          <Badge variant={days < 0 ? "destructive" : "warning"}>
                            {days < 0 ? `${-days} overdue` : days}
                          </Badge>
                        ) : (
                          days.toLocaleString("en")
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {record?.registrar?.name ?? ""}
                      </TableCell>
                    </TableRow>
                  )
                })}
                {waiting.map((domain) => (
                  <TableRow key={domain}>
                    <TableCell className="font-mono">{domain}</TableCell>
                    <TableCell colSpan={4} className="text-muted-foreground">
                      Waiting
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
          <p className="text-muted-foreground text-xs text-pretty">
            Each name goes to the registry behind its ending, one at a time per registry. Some
            registries, such as .de and .eu, publish no expiry date.
          </p>
        </div>
      )}
    </div>
  )
}
