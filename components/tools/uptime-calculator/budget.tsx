import { Section } from "@/components/net/section"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  errorBudget,
  formatAvailability,
  formatDowntime,
  parseOutages,
  type Budget,
  type PeriodMeta,
} from "@/lib/uptime"
import { cn } from "@/lib/utils"

interface BudgetSectionProps {
  percent: number
  period: PeriodMeta
  used: string
  day: string
  onChange: (next: { used?: string; day?: string }) => void
}

export function BudgetSection({ percent, period, used, day, onChange }: BudgetSectionProps) {
  const outages = parseOutages(used)
  const today = /^\d{1,3}$/.test(day.trim()) ? Number(day) : null
  const dayValid = today !== null && today >= 1 && today <= period.days
  const budget =
    outages === null || !used.trim()
      ? null
      : errorBudget(percent, period, outages, dayValid ? today : null)
  const name = period.label.toLowerCase()

  return (
    <Section
      title="Error budget"
      description={`What is left of the downtime you may have this ${name}.`}
    >
      <div className="grid max-w-2xl gap-4 sm:grid-cols-[2fr_1fr]">
        <Field
          label="Downtime so far"
          error={outages === null ? "Enter outages as times, such as 12m, 3m 20s." : null}
          hint="One outage or several with commas; a bare number is minutes"
        >
          {(control) => (
            <Input
              {...control}
              value={used}
              onChange={(event) => onChange({ used: event.target.value })}
              placeholder="12m, 3m 20s"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        {period.days > 1 && (
          <Field
            label={`Day of the ${name}`}
            error={day.trim() && !dayValid ? `Enter a day from 1 to ${period.days}.` : null}
            hint="Optional, for the pace"
          >
            {(control) => (
              <Input
                {...control}
                value={day}
                onChange={(event) => onChange({ day: event.target.value })}
                placeholder={String(Math.round(period.days / 3))}
                inputMode="numeric"
                autoComplete="off"
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
        )}
      </div>
      {budget && <Verdict budget={budget} period={name} />}
    </Section>
  )
}

function Verdict({ budget, period }: { budget: Budget; period: string }) {
  const { allowed, used, left, usedShare, reached, burnRate, runsOutOnDay } = budget
  const spent = usedShare >= 1
  const percent = Number.isFinite(usedShare) ? Math.round(usedShare * 100) : null

  return (
    <div className="max-w-2xl space-y-2 text-sm">
      <p className="text-base">
        {spent ? (
          <>
            <strong>The budget is spent.</strong> {formatDowntime(used)} of downtime against{" "}
            {formatDowntime(allowed)} allowed.
          </>
        ) : (
          <>
            <strong className="tabular">{formatDowntime(left)}</strong> left of{" "}
            {formatDowntime(allowed)}. {percent}% is used.
          </>
        )}
      </p>
      <div aria-hidden="true" className="bg-muted h-2 overflow-hidden rounded-full">
        <div
          className={cn("h-full rounded-full", spent ? "bg-destructive" : "bg-foreground")}
          style={{ width: `${Math.min(100, usedShare * 100)}%` }}
        />
      </div>
      <p className="text-muted-foreground text-pretty">
        With no further outage the {period} ends at {formatAvailability(reached)}.
        {burnRate !== null &&
          !spent &&
          (runsOutOnDay === null
            ? ` You are using the budget at ${burnRate.toFixed(1)} times the even pace, so it lasts.`
            : ` At ${burnRate.toFixed(1)} times the even pace it runs out on day ${runsOutOnDay}.`)}
      </p>
    </div>
  )
}
