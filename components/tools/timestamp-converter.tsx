"use client"

import { useEffect, useMemo, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Clock, Pause, Play } from "lucide-react"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  CLOCKS,
  READINGS,
  formatRelativeToNow,
  httpDate,
  instantIn,
  isoIn,
  ldapTime,
  msToNs,
  nsToMs,
  ntpHex,
  parseTimestampInput,
  smallestId,
  spanBetween,
  type ReadingId,
} from "@/lib/timestamp"
import {
  formatOffset,
  isTimeZone,
  listTimeZones,
  localTimeZone,
  sayInZone,
  zoneOffsetMs,
} from "@/lib/timezones"

const EXAMPLES = ["1700000000", "133500000000000000", "175928847299117063", "next friday 5pm"]
const UNITS = ["auto", ...READINGS.map((reading) => reading.id)] as Array<ReadingId | "auto">
const WORLD = [
  "America/Los_Angeles",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
]

interface Row {
  label: string
  value: string
  hint?: string
}

function writtenRows(ns: bigint, timeZone: string): Row[] {
  return [
    { label: "ISO 8601, UTC", value: isoIn(ns, "UTC") },
    ...(timeZone === "UTC" ? [] : [{ label: "ISO 8601, your zone", value: isoIn(ns, timeZone) }]),
    { label: "HTTP date", value: httpDate(ns), hint: "Expires and Last-Modified headers, email" },
    { label: "LDAP time", value: ldapTime(ns), hint: "whenCreated and other directory attributes" },
  ]
}

function numberRows(ns: bigint): Row[] {
  const ids = [
    { label: "Discord ID from here", value: smallestId(ns, "discord") },
    { label: "X (Twitter) ID from here", value: smallestId(ns, "x") },
  ]
  return [
    ...CLOCKS.map((clock) => ({
      label: clock.label,
      value: instantIn(ns, clock.id),
      hint: clock.seen,
    })),
    { label: "NTP timestamp", value: ntpHex(ns), hint: "64 bits, as ntpq prints it" },
    ...ids.flatMap(({ label, value }) =>
      value ? [{ label, value, hint: "the lowest ID given out from this moment" }] : []
    ),
  ]
}

export function TimestampConverter() {
  const [query, setQuery] = useQueryStates(
    {
      ts: parseAsString.withDefault(""),
      unit: parseAsStringLiteral(UNITS).withDefault("auto"),
      tz: parseAsString.withDefault(""),
      to: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  // the visitor's zone and clock are unknown while the page is prerendered
  const [browserZone, setBrowserZone] = useState("UTC")
  const [now, setNow] = useState<number | null>(null)
  // "3 hours ago" counts from when it was typed, or its answer would drift while being read
  const [typedAt, setTypedAt] = useState<number | null>(null)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    setBrowserZone(localTimeZone())
    setNow(Date.now())
    setTypedAt(Date.now())
  }, [])

  useEffect(() => {
    if (paused) return
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [paused])

  const zoneKnown = !query.tz || isTimeZone(query.tz)
  const timeZone = query.tz && zoneKnown ? query.tz : browserZone
  const zones = useMemo(() => {
    const listed = listTimeZones()
    return listed.includes(timeZone) ? listed : [timeZone, ...listed]
  }, [timeZone])

  const live = !query.ts.trim()
  const base = typedAt ?? 0
  const parsed = useMemo(
    () => (live ? null : parseTimestampInput(query.ts, { unit: query.unit, timeZone, now: base })),
    [live, query.ts, query.unit, timeZone, base]
  )
  const ns = live ? (now === null ? null : msToNs(now)) : parsed?.ok ? parsed.ns : null
  const isNumber = parsed?.ok && parsed.unit !== null

  const setText = (ts: string) => {
    setTypedAt(Date.now())
    void setQuery({ ts, unit: "auto" })
  }

  const zoneName = timeZone.replace(/_/g, " ")
  const said = ns === null ? "" : sayInZone(nsToMs(ns), timeZone)
  const seconds = ns === null ? "" : instantIn(ns, "s")
  const rows = ns === null ? [] : [...writtenRows(ns, timeZone), ...numberRows(ns)]

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Clock}
        title="Unix Timestamp Converter"
        description="Turn any timestamp, date or time-based ID into a readable time, and back"
        actions={
          <ExportMenu
            name="timestamp"
            disabled={ns === null}
            formats={[
              csvFormat(() =>
                toCsv(
                  ["Format", "Value"],
                  rows.map((row) => [row.label, row.value])
                )
              ),
              jsonFormat(() => Object.fromEntries(rows.map((row) => [row.label, row.value]))),
            ]}
          />
        }
      />

      <div className="space-y-4">
        <div className="space-y-2">
          <Field
            label="Time, date or ID"
            hint={live ? "Empty shows the time now." : undefined}
            error={parsed && !parsed.ok && !parsed.meaning ? parsed.error : null}
            className="max-w-2xl"
          >
            {(control) => (
              <div className="flex gap-2">
                <Input
                  {...control}
                  value={query.ts}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="1700000000, 2026-01-05 09:00, 3 hours ago"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 font-mono md:text-sm"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 shrink-0"
                  disabled={live}
                  onClick={() => setText("")}
                >
                  Now
                </Button>
              </div>
            )}
          </Field>
          <Examples values={EXAMPLES} onPick={setText} />
        </div>

        <div className="flex max-w-2xl flex-wrap items-end gap-4">
          <Field
            label="Time zone"
            error={zoneKnown ? null : `"${query.tz}" is not a time zone. Showing ${timeZone}.`}
            className="min-w-56 flex-1"
          >
            {(control) => (
              <Select value={timeZone} onValueChange={(tz) => void setQuery({ tz })}>
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {zones.map((zone) => (
                    <SelectItem key={zone} value={zone}>
                      {zone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          {(isNumber || query.unit !== "auto") && (
            <Field label="Read the number as" className="min-w-56 flex-1">
              {(control) => (
                <Select
                  value={query.unit}
                  onValueChange={(unit) => void setQuery({ unit: unit as ReadingId | "auto" })}
                >
                  <SelectTrigger {...control}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value="auto">Work it out</SelectItem>
                    {READINGS.map((reading) => (
                      <SelectItem key={reading.id} value={reading.id}>
                        {reading.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          )}
          <Button
            type="button"
            variant="outline"
            className="h-9"
            aria-pressed={paused}
            onClick={() => setPaused((value) => !value)}
          >
            {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {paused ? "Resume clock" : "Pause clock"}
          </Button>
        </div>
      </div>

      {parsed && !parsed.ok && parsed.meaning && (
        <Answer spoken={parsed.error}>{parsed.error}</Answer>
      )}

      {ns !== null && (
        <div className="space-y-8">
          <div className="space-y-2">
            <Answer
              spoken={
                live
                  ? "Showing the time now"
                  : `${said} in ${zoneName}. ${parsed?.ok ? parsed.label : ""}`
              }
            >
              {live && "It is now "}
              <strong className="tabular font-mono">{seconds}</strong>
              {live ? ", " : " is "}
              <strong className="tabular">{said}</strong> in {zoneName}
              {!live && now !== null && (
                <span className="tabular">, {formatRelativeToNow(nsToMs(ns), now)}</span>
              )}
              .
            </Answer>
            {parsed?.ok && (
              <p className="text-muted-foreground text-sm">
                Read as {parsed.label}.{parsed.note && ` ${parsed.note}`}
              </p>
            )}
            {parsed?.ok && parsed.others.length > 0 && (
              <div className="text-sm">
                <p className="text-muted-foreground">The same digits could also be</p>
                <ul className="flex flex-wrap gap-x-6">
                  {parsed.others.map((other) => (
                    <li key={other.id}>
                      <button
                        type="button"
                        className="text-link focus-visible:ring-ring min-h-8 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                        onClick={() => void setQuery({ unit: other.id })}
                      >
                        {other.label}: {isoIn(other.ns, "UTC").slice(0, 16).replace("T", " ")} UTC
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <Rows title="As a date" rows={writtenRows(ns, timeZone)} />
          <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
            <Rows title="As a number" rows={numberRows(ns)} />
            <div className="min-w-0 space-y-8">
              <OtherZones ms={nsToMs(ns)} zones={[timeZone, browserZone, "UTC", ...WORLD]} />
              <Between
                from={ns}
                live={live}
                text={query.to}
                now={live ? now : typedAt}
                timeZone={timeZone}
                onText={(to) => void setQuery({ to })}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// no live region: with the clock running these change every second
function Rows({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <Section title={title}>
      <dl className="divide-border -mt-3 divide-y">
        {rows.map((row) => (
          <div
            key={row.label}
            className="grid gap-x-3 py-1 sm:grid-cols-[minmax(10rem,14rem)_1fr] sm:items-center"
          >
            <dt className="text-sm">
              {row.label}
              {row.hint && <span className="text-muted-foreground block text-xs">{row.hint}</span>}
            </dt>
            <dd className="flex min-w-0 items-center justify-between gap-3">
              <span className="tabular min-w-0 font-mono text-[0.8125rem] break-all">
                {row.value}
              </span>
              <CopyButton value={row.value} label={row.label} className="shrink-0" />
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

function OtherZones({ ms, zones }: { ms: number; zones: string[] }) {
  const rows = [...new Set(zones)].map((zone) => ({
    zone,
    time: sayInZone(ms, zone),
    offset: formatOffset(zoneOffsetMs(ms, zone)),
  }))
  return (
    <Section
      title="In other zones"
      aside={
        <CopyButton
          value={rows.map((row) => `${row.zone}\t${row.time}\t${row.offset}`).join("\n")}
          label="times in every zone"
          className="-my-2"
        />
      }
    >
      <Table aria-label="Times in every zone">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Zone</TableHead>
            <TableHead scope="col">Local time</TableHead>
            <TableHead scope="col">Offset</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.zone}>
              <TableCell>{row.zone.replace(/_/g, " ")}</TableCell>
              <TableCell className="tabular">{row.time}</TableCell>
              <TableCell className="tabular font-mono text-xs">{row.offset}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Between({
  from,
  live,
  text,
  now,
  timeZone,
  onText,
}: {
  from: bigint
  live: boolean
  text: string
  now: number | null
  timeZone: string
  onText: (text: string) => void
}) {
  const other = text.trim() ? parseTimestampInput(text, { timeZone, now: now ?? 0 }) : null
  const failed = other && !other.ok ? other.error : null
  const to = other ? (other.ok ? other.ns : null) : live || now === null ? null : msToNs(now)
  const span = to === null ? null : spanBetween(from, to, timeZone)
  return (
    <Section title="Time between">
      <Field
        label="And this time"
        hint={live ? "Any form the field at the top accepts." : "Empty compares with now."}
        error={failed}
      >
        {(control) => (
          <Input
            {...control}
            value={text}
            onChange={(event) => onText(event.target.value)}
            placeholder="2026-12-31 or tomorrow noon"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono md:text-sm"
          />
        )}
      </Field>
      {span && to !== null && (
        <div className="flex items-start justify-between gap-3">
          <div className="tabular min-w-0">
            <p className="font-medium">
              {span.elapsed} {to >= from ? "later" : "earlier"}
            </p>
            <p className="text-muted-foreground text-sm">
              {span.calendar && `${span.calendar} on the calendar, `}
              {span.seconds} seconds
            </p>
          </div>
          <CopyButton value={span.elapsed} label="time between" className="shrink-0" />
        </div>
      )}
    </Section>
  )
}
