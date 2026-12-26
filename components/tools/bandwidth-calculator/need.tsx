"use client"

import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import {
  ACTIVITIES,
  MAX_COUNT,
  countsText,
  neededBandwidth,
  parseCounts,
  readSpeed,
  type Activity,
} from "@/lib/bandwidth"
import { formatSpeed } from "@/lib/data-units"

const DEFAULT_NEED = "video:5,voip:5,hd:2,web:20"
const DEFAULT_SPARE = 25
const MAX_SPARE = 60

interface NeedPanelProps {
  need: string | null
  extra: string
  spare: string | null
  onChange: (next: { need?: string; extra?: string; spare?: string }) => void
}

export default function NeedPanel({ need, extra, spare, onChange }: NeedPanelProps) {
  const counts = parseCounts(need ?? DEFAULT_NEED)
  const other = readSpeed(extra)
  const parsedSpare = Number(spare?.trim() || Number.NaN)
  const free = parsedSpare >= 0 && parsedSpare <= MAX_SPARE ? parsedSpare : DEFAULT_SPARE
  const total = neededBandwidth(counts, free, other.value ?? 0)
  const empty = total.down === 0 && total.up === 0

  const setCount = (activity: Activity, text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, String(MAX_COUNT).length)
    onChange({ need: countsText({ ...counts, [activity.id]: Number(digits) }) })
  }

  const sentence = `At the busiest moment this takes ${formatSpeed(total.down)} down and ${formatSpeed(total.up)} up. With ${free}% kept free, get a line of at least ${formatSpeed(total.lineDown)} down and ${formatSpeed(total.lineUp)} up.`

  return (
    <div className="space-y-6">
      <Section
        title="At the same time"
        description="Count what runs at the busiest moment, not everyone on the payroll."
        className="max-w-4xl"
      >
        <ul className="divide-y">
          {ACTIVITIES.map((activity) => (
            <li
              key={activity.id}
              className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-x-4 py-2 sm:grid-cols-[minmax(0,1fr)_14rem_6rem]"
            >
              <div className="min-w-0">
                <label htmlFor={`need-${activity.id}`} className="text-sm font-medium">
                  {activity.label}
                </label>
                <p className="text-muted-foreground text-xs text-pretty">{activity.source}</p>
              </div>
              <span className="text-muted-foreground tabular col-start-1 font-mono text-xs sm:col-start-auto">
                {eachText(activity)}
              </span>
              <Input
                id={`need-${activity.id}`}
                value={counts[activity.id] || ""}
                onChange={(event) => setCount(activity, event.target.value)}
                placeholder="0"
                inputMode="numeric"
                autoComplete="off"
                className="col-start-2 row-span-2 row-start-1 h-10 text-right font-mono sm:col-start-3 sm:row-span-1 md:text-sm"
              />
            </li>
          ))}
        </ul>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field
            label="Anything else, download"
            error={other.error}
            hint="Backups, updates or a kiosk, as one speed"
          >
            {(control) => (
              <Input
                {...control}
                value={extra}
                onChange={(event) => onChange({ extra: event.target.value })}
                placeholder="20 Mbps"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm leading-none font-medium">
              Keep free <span className="tabular font-mono">{free}%</span>
            </p>
            <div className="flex h-10 items-center">
              <Slider
                value={[free]}
                onValueChange={([value]) => onChange({ spare: String(value) })}
                max={MAX_SPARE}
                step={5}
                aria-label="Share of the line to keep free, percent"
              />
            </div>
            <p className="text-muted-foreground text-sm">
              Calls stutter on a full line, so leave room for bursts.
            </p>
          </div>
        </div>
      </Section>

      {empty ? (
        <EmptyResult>
          Enter how many of each run at once. The line you need appears here.
        </EmptyResult>
      ) : (
        <div className="flex max-w-4xl items-start gap-2">
          <Answer spoken={sentence} className="flex-1">
            At the busiest moment this takes {formatSpeed(total.down)} down and{" "}
            {formatSpeed(total.up)} up. With {free}% kept free, get a line of at least{" "}
            <strong className="tabular">{formatSpeed(total.lineDown)} down</strong> and{" "}
            <strong className="tabular">{formatSpeed(total.lineUp)} up</strong>.
          </Answer>
          <CopyButton value={sentence} label="bandwidth needed" />
        </div>
      )}
    </div>
  )
}

function eachText({ down, up }: Activity): string {
  if (down === up) return `${formatSpeed(down)} each way`
  return [down && `${formatSpeed(down)} down`, up && `${formatSpeed(up)} up`]
    .filter(Boolean)
    .join(", ")
}
