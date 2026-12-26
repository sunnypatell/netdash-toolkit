"use client"

import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Clock } from "lucide-react"
import { Section } from "@/components/net/section"
import { Sentence, plain, type Piece } from "@/components/net/sentence"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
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
import { toCsv } from "@/lib/csv"
import {
  SLA_LEVELS,
  UPTIME_PERIODS,
  downtimeSeconds,
  formatAvailability,
  formatDowntime,
  parseAvailability,
  periodOf,
  type UptimePeriod,
} from "@/lib/uptime"
import { cn } from "@/lib/utils"
import { BudgetSection } from "./budget"
import { ChainSection } from "./chain"

const PERIOD_IDS = UPTIME_PERIODS.map((period) => period.id) as [UptimePeriod, ...UptimePeriod[]]
const EXAMPLES = ["99.9%", "99.95%", "four nines", "5 minutes a month", "8 hours a year"]

export function UptimeCalculator() {
  const [query, setQuery] = useQueryStates(
    {
      uptime: parseAsString.withDefault("99.9%"),
      period: parseAsStringLiteral(PERIOD_IDS).withDefault("month"),
      used: parseAsString.withDefault(""),
      day: parseAsString.withDefault(""),
      chain: parseAsString,
    },
    { history: "replace" }
  )
  const { uptime, period } = query

  const parsed = uptime.trim() ? parseAvailability(uptime, period) : null
  const target = parsed?.ok ? parsed : null
  const allowed = (id: UptimePeriod) =>
    formatDowntime(downtimeSeconds(target!.percent, periodOf(id).seconds))
  const toTable = () =>
    toCsv(
      ["Period", "Allowed downtime (seconds)", "Allowed downtime"],
      UPTIME_PERIODS.map(({ id, label, seconds }) => [
        label,
        String(Number(downtimeSeconds(target!.percent, seconds).toFixed(3))),
        allowed(id),
      ])
    )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Clock}
        title="Uptime/SLA Calculator"
        description="Availability to downtime and back, error budgets, and the SLA of a whole chain"
        actions={
          <>
            <ExportMenu
              name="uptime"
              disabled={!target}
              formats={[
                csvFormat(toTable),
                jsonFormat(() => ({
                  availability: target!.percent,
                  downtimeSeconds: Object.fromEntries(
                    UPTIME_PERIODS.map(({ id, seconds }) => [
                      id,
                      Number(downtimeSeconds(target!.percent, seconds).toFixed(3)),
                    ])
                  ),
                })),
              ]}
            />
            {target && (
              <SaveReport
                name={`${formatAvailability(target.percent)} availability`}
                summary={plain(headlineOf(target, period, allowed))}
                table={toTable}
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <div className="grid max-w-2xl gap-4 sm:grid-cols-[2fr_1fr]">
          <Field
            label="Availability or allowed downtime"
            error={parsed && !parsed.ok ? parsed.error : null}
          >
            {(control) => (
              <Input
                {...control}
                value={uptime}
                onChange={(event) => void setQuery({ uptime: event.target.value })}
                placeholder="99.9%"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <Field label="Counted over a">
            {(control) => (
              <Select
                value={period}
                onValueChange={(next) => void setQuery({ period: next as UptimePeriod })}
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UPTIME_PERIODS.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <Examples values={EXAMPLES} onPick={(value) => void setQuery({ uptime: value })} />
      </div>

      <div className="space-y-8">
        {target && (
          <Answer spoken={plain(headlineOf(target, period, allowed))}>
            <Sentence pieces={headlineOf(target, period, allowed)} />
          </Answer>
        )}
        {target && (
          <LevelTable
            percent={target.percent}
            period={query.period}
            onPick={(percent) => void setQuery({ uptime: `${percent}%` })}
          />
        )}
        {target && (
          <BudgetSection
            percent={target.percent}
            period={periodOf(target.from === "downtime" ? target.period : period)}
            used={query.used}
            day={query.day}
            onChange={(next) => void setQuery(next)}
          />
        )}
        <ChainSection
          text={query.chain}
          onChange={(chain) => void setQuery({ chain })}
          onUse={(percent) => void setQuery({ uptime: formatAvailability(percent) })}
        />
      </div>
    </div>
  )
}

function headlineOf(
  target: Extract<ReturnType<typeof parseAvailability>, { ok: true }>,
  period: UptimePeriod,
  allowed: (period: UptimePeriod) => string
): Piece[] {
  const availability = formatAvailability(target.percent)
  const other = period === "year" ? "month" : "year"
  if (target.from === "downtime") {
    return [
      `${formatDowntime(target.downtime)} of downtime a ${target.period} is `,
      { strong: availability },
      " availability.",
    ]
  }
  if (target.percent === 100) return ["100% allows no downtime."]
  return [
    `${availability} allows `,
    { strong: allowed(period) },
    ` of downtime a ${period}, or ${allowed(other)} a ${other}.`,
  ]
}

function LevelTable({
  percent,
  period,
  onPick,
}: {
  percent: number
  period: UptimePeriod
  onPick: (percent: number) => void
}) {
  // a phone has room for two periods, so it gets the chosen one and the year
  const onPhone = [period === "year" ? "month" : period, "year"]
  const columnClass = (id: string) => (onPhone.includes(id) ? "" : "hidden sm:table-cell")
  const rows = SLA_LEVELS.map(({ percentage, label }) => ({ percentage, label }))
  if (!rows.some((row) => row.percentage === percent)) {
    rows.push({ percentage: percent, label: "Yours" })
    rows.sort((a, b) => a.percentage - b.percentage)
  }

  return (
    <Section
      title="Allowed downtime"
      description="A month is 30 days here, a quarter 90 and a year 365. A contract may count a calendar month, so check its wording."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Availability</TableHead>
            {UPTIME_PERIODS.map(({ id, label }) => (
              <TableHead key={id} className={cn("text-right", columnClass(id))}>
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ percentage, label }) => {
            const current = percentage === percent
            return (
              <TableRow key={percentage} className={cn(current && "bg-muted font-medium")}>
                <TableCell className="py-1 whitespace-normal">
                  <button
                    type="button"
                    aria-current={current || undefined}
                    onClick={() => onPick(percentage)}
                    className="focus-visible:ring-ring flex min-h-8 flex-col items-start justify-center rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2 sm:flex-row sm:items-center sm:justify-start sm:gap-2"
                  >
                    <span className="font-mono">{formatAvailability(percentage)}</span>
                    <span className="text-muted-foreground">
                      {current && label !== "Yours"
                        ? `${sentenceCase(label)}, yours`
                        : sentenceCase(label)}
                    </span>
                  </button>
                </TableCell>
                {UPTIME_PERIODS.map(({ id, seconds }) => (
                  <TableCell
                    key={id}
                    className={cn("tabular text-right font-mono", columnClass(id))}
                  >
                    {formatDowntime(downtimeSeconds(percentage, seconds))}
                  </TableCell>
                ))}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}

const sentenceCase = (text: string) => text.charAt(0) + text.slice(1).toLowerCase()
