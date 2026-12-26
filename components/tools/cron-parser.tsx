"use client"

import { useEffect, useId, useMemo, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Pause, Play, Timer } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { CommandBlock } from "@/components/tools/shared/command-block"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SaveReport } from "@/components/ui/save-report"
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
import {
  DIALECT_LABEL,
  analyzeCron,
  cronWarnings,
  dstNotes,
  fieldMeaning,
  formatRelativeMs,
  roleLabel,
  runsOf,
  type CronDialect,
  type CronReading,
} from "@/lib/cron"
import {
  HOUR_STEPS,
  MINUTE_STEPS,
  elsewhere,
  readSimple,
  writeSimple,
  type SimpleCron,
} from "@/lib/cron-convert"
import { toCsv } from "@/lib/csv"
import { findingsToText } from "@/lib/findings"
import { isTimeZone, listTimeZones, localTimeZone, pad, sayInZone } from "@/lib/timezones"

const DEFAULT = "0 9 * * 1-5"
const EXAMPLES = [
  "*/15 9-17 * * 1-5",
  "0 0 13 * 5",
  "0 0 L * *",
  "cron(0 9 ? * MON-FRI *)",
  "@daily",
]
const DIALECTS = ["auto", "unix", "seconds", "quartz", "aws"] as const
const SHOWN = 10
const EXPORTED = 100

export function CronParser() {
  const [query, setQuery] = useQueryStates(
    {
      cron: parseAsString.withDefault(DEFAULT),
      tz: parseAsString.withDefault(""),
      format: parseAsStringLiteral(DIALECTS).withDefault("auto"),
    },
    { history: "replace" }
  )
  // the visitor's zone and clock are unknown while the page is prerendered
  const [browserZone, setBrowserZone] = useState("UTC")
  const [from, setFrom] = useState<Date | null>(null)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    setBrowserZone(localTimeZone())
    setFrom(new Date())
  }, [])

  useEffect(() => {
    if (paused) return
    const interval = setInterval(() => setFrom(new Date()), 30_000)
    return () => clearInterval(interval)
  }, [paused])

  const zoneKnown = !query.tz || isTimeZone(query.tz)
  const timeZone = query.tz && zoneKnown ? query.tz : browserZone
  const zones = useMemo(() => {
    const listed = listTimeZones()
    return listed.includes(timeZone) ? listed : [timeZone, ...listed]
  }, [timeZone])

  const result = useMemo(
    () => analyzeCron(query.cron, { timeZone, count: SHOWN, from, dialect: query.format }),
    [query.cron, query.format, timeZone, from]
  )
  const { reading, runs } = result
  const notes = useMemo(
    () =>
      reading && from
        ? [...cronWarnings(reading), ...dstNotes(reading.fields, timeZone, from, runs.at(-1))]
        : [],
    [reading, runs, timeZone, from]
  )

  const setExpression = (cron: string) => void setQuery({ cron, format: "auto" })
  const longList = () =>
    reading && from
      ? runsOf(reading.fields, timeZone, EXPORTED, from).map((date) => [
          sayInZone(date.getTime(), timeZone),
          date.toISOString(),
        ])
      : []
  const toTable = () => toCsv([`Local time (${timeZone})`, "UTC"], longList())

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Timer}
        title="Cron Expression Parser"
        description="Read, build and convert a cron schedule, with its next runs in any time zone"
        actions={
          <>
            <ExportMenu
              name="cron-runs"
              disabled={runs.length === 0}
              formats={[
                csvFormat(toTable),
                jsonFormat(() => ({
                  expression: query.cron,
                  description: result.description,
                  timeZone,
                  runs: longList().map(([, utc]) => utc),
                })),
              ]}
            />
            {runs.length > 0 && result.description && (
              <SaveReport
                name={query.cron.trim()}
                summary={result.description}
                text={() => findingsToText(notes)}
                table={toTable}
              />
            )}
          </>
        }
      />

      <div className="space-y-4">
        <div className="space-y-2">
          <Field
            label="Cron expression"
            error={query.cron.trim() ? result.error : null}
            className="max-w-2xl"
          >
            {(control) => (
              <div className="flex gap-2">
                <Input
                  {...control}
                  value={query.cron}
                  onChange={(event) => void setQuery({ cron: event.target.value })}
                  placeholder="0 9 * * 1-5, @daily or a whole crontab line"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 font-mono md:text-base"
                />
                <CopyButton
                  value={query.cron}
                  label="cron expression"
                  variant="outline"
                  className="size-10"
                />
              </div>
            )}
          </Field>
          <Examples values={EXAMPLES} onPick={setExpression} />
        </div>

        <Builder
          value={readSimple(query.cron)}
          onChange={(next) => setExpression(writeSimple(next))}
        />

        <div className="flex max-w-3xl flex-wrap items-end gap-4">
          <Field
            label="Time zone"
            error={zoneKnown ? null : `"${query.tz}" is not a time zone. Showing ${timeZone}.`}
            className="min-w-52 flex-1"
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
          <Field label="Format" className="min-w-52 flex-1">
            {(control) => (
              <Select
                value={query.format}
                onValueChange={(format) =>
                  void setQuery({ format: format as (typeof DIALECTS)[number] })
                }
              >
                <SelectTrigger {...control}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Work it out</SelectItem>
                  {(Object.keys(DIALECT_LABEL) as CronDialect[]).map((dialect) => (
                    <SelectItem key={dialect} value={dialect}>
                      {DIALECT_LABEL[dialect]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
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

      {result.description ? (
        <div className="space-y-8">
          <div className="space-y-1">
            <Answer spoken={result.description}>
              <strong>{result.description}</strong>
            </Answer>
            {reading && (
              <p className="text-muted-foreground text-sm">
                Read as {DIALECT_LABEL[reading.dialect]}.
                {reading.command && (
                  <>
                    {" "}
                    It runs{" "}
                    <code className="text-foreground font-mono break-all">{reading.command}</code>
                  </>
                )}
              </p>
            )}
            {result.noRuns && <p className="text-sm">{result.noRuns}</p>}
          </div>

          {notes.length > 0 && (
            <Section title="Worth knowing">
              <FindingList findings={notes} />
            </Section>
          )}

          {reading && (
            <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
              {from && runs.length > 0 && <Runs runs={runs} from={from} timeZone={timeZone} />}
              <Fields reading={reading} />
            </div>
          )}

          {reading && (
            <Section
              title="The same schedule elsewhere"
              description="Converted from the expression above, in the time zone you chose."
            >
              <ul className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
                {elsewhere(reading, timeZone).map((row) => (
                  <li key={row.system} className="min-w-0 space-y-1.5">
                    <h3 className="text-sm font-medium">{row.system}</h3>
                    {row.text && <CommandBlock text={row.text} label={`${row.system} schedule`} />}
                    <p className="text-muted-foreground text-sm">{row.note}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      ) : (
        !query.cron.trim() && (
          <EmptyResult>Type an expression, or choose how often it should run.</EmptyResult>
        )
      )}
    </div>
  )
}

function Runs({ runs, from, timeZone }: { runs: Date[]; from: Date; timeZone: string }) {
  const utc = timeZone === "UTC"
  return (
    <Section
      title="Next runs"
      aside={
        <CopyButton
          value={runs.map((run) => run.toISOString()).join("\n")}
          label="next runs in UTC"
          className="-my-2"
        />
      }
    >
      <Table aria-label="Next runs">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{timeZone.replace(/_/g, " ")}</TableHead>
            {!utc && <TableHead scope="col">UTC</TableHead>}
            <TableHead scope="col">From now</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => (
            <TableRow key={run.getTime()}>
              <TableCell className="tabular">{sayInZone(run.getTime(), timeZone)}</TableCell>
              {!utc && (
                <TableCell className="tabular font-mono text-xs">
                  {run.toISOString().slice(0, 19).replace("T", " ")}
                </TableCell>
              )}
              <TableCell className="tabular text-muted-foreground">
                {formatRelativeMs(run.getTime() - from.getTime())}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Fields({ reading }: { reading: CronReading }) {
  return (
    <Section title="Field by field">
      <Table aria-label="Field by field">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Field</TableHead>
            <TableHead scope="col">Value</TableHead>
            <TableHead scope="col">Matches</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reading.typed.map(({ role, value }) => (
            <TableRow key={role}>
              <TableCell>{roleLabel(role)}</TableCell>
              <TableCell className="font-mono">{value}</TableCell>
              <TableCell className="min-w-40 whitespace-normal">
                {fieldMeaning(role, reading.fields[role])}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

const REPEATS: Record<SimpleCron["every"], string> = {
  minutes: "Every few minutes",
  hours: "Every few hours",
  day: "Every day",
  week: "On weekdays you pick",
  month: "Once a month",
}
const WEEK = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
] as const

// the choices and the expression are one value: either side can change it
function Builder({
  value,
  onChange,
}: {
  value: SimpleCron | null
  onChange: (value: SimpleCron) => void
}) {
  const id = useId()
  const hour = value && "hour" in value ? value.hour : 9
  const minute = value && "minute" in value ? value.minute : 0

  const start = (every: SimpleCron["every"]) => {
    const clock = { hour, minute }
    if (every === "minutes") onChange({ every, step: 15 })
    else if (every === "hours") onChange({ every, step: 1, minute })
    else if (every === "day") onChange({ every, ...clock })
    else if (every === "week") onChange({ every, days: [1, 2, 3, 4, 5], ...clock })
    else onChange({ every, day: 1, ...clock })
  }
  const steps = value?.every === "minutes" ? MINUTE_STEPS : HOUR_STEPS

  return (
    <div
      className="flex flex-wrap items-end gap-x-4 gap-y-3"
      role="group"
      aria-label="Schedule builder"
    >
      <Field label="Or choose" className="w-full sm:w-56">
        {(control) => (
          <Select
            value={value?.every ?? "custom"}
            onValueChange={(every) => start(every as SimpleCron["every"])}
          >
            <SelectTrigger {...control}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {value === null && (
                <SelectItem value="custom" disabled>
                  Written by hand
                </SelectItem>
              )}
              {(Object.keys(REPEATS) as Array<SimpleCron["every"]>).map((every) => (
                <SelectItem key={every} value={every}>
                  {REPEATS[every]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      {value && "step" in value && (
        <Field label={value.every === "minutes" ? "Minutes apart" : "Hours apart"} className="w-32">
          {(control) => (
            <Select
              value={String(value.step)}
              onValueChange={(step) => onChange({ ...value, step: Number(step) })}
            >
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {steps.map((step) => (
                  <SelectItem key={step} value={String(step)}>
                    {step}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      )}

      {value?.every === "hours" && (
        <Field label="Minute" className="w-24">
          {(control) => (
            <Input
              {...control}
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              value={value.minute}
              onChange={(event) => {
                const next = Math.trunc(Number(event.target.value))
                if (next >= 0 && next <= 59) onChange({ ...value, minute: next })
              }}
            />
          )}
        </Field>
      )}

      {value?.every === "month" && (
        <Field label="Day" className="w-32">
          {(control) => (
            <Select
              value={String(value.day)}
              onValueChange={(day) => onChange({ ...value, day: day === "L" ? "L" : Number(day) })}
            >
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {Array.from({ length: 31 }, (_, i) => (
                  <SelectItem key={i} value={String(i + 1)}>
                    {i + 1}
                  </SelectItem>
                ))}
                <SelectItem value="L">Last day</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
      )}

      {value && "hour" in value && (
        <Field label="Time" className="w-32">
          {(control) => (
            <Input
              {...control}
              type="time"
              value={`${pad(value.hour)}:${pad(value.minute)}`}
              onChange={(event) => {
                const [h, m] = event.target.value.split(":").map(Number)
                if (Number.isInteger(h) && Number.isInteger(m))
                  onChange({ ...value, hour: h, minute: m })
              }}
            />
          )}
        </Field>
      )}

      {value?.every === "week" && (
        <fieldset className="min-w-0">
          <legend className="sr-only">Days</legend>
          <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
            {WEEK.map(([day, name]) => {
              const checked = value.days.includes(day)
              return (
                <Label key={day} htmlFor={`${id}-${day}`} className="min-h-6 gap-1.5 font-normal">
                  <Checkbox
                    id={`${id}-${day}`}
                    checked={checked}
                    // a week with no days in it is not a schedule
                    disabled={checked && value.days.length === 1}
                    onCheckedChange={(on) =>
                      onChange({
                        ...value,
                        days: on
                          ? [...value.days, day]
                          : value.days.filter((other) => other !== day),
                      })
                    }
                  />
                  {name}
                </Label>
              )
            })}
          </div>
        </fieldset>
      )}
    </div>
  )
}
