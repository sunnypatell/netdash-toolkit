"use client"

import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  BANDS,
  REAL_WORLD_FACTOR,
  STANDARDS,
  STANDARD_NAMES,
  availableWidths,
  bestRate,
  maxStreams,
  parseSnr,
  rateTable,
  type ChannelWidth,
  type RateInput,
  type WirelessBand,
  type WirelessStandard,
} from "@/lib/wireless"
import { Pick } from "./pick"

export interface RateText {
  std: WirelessStandard
  band: WirelessBand
  width: ChannelWidth
  streams: number
  clients: string
  snr: string
}

const SNR_EXAMPLES = ["15", "28", "-62 / -95"]

export const mbit = (value: number) =>
  `${(value < 100 ? Math.round(value * 10) / 10 : Math.round(value)).toLocaleString("en-US")} Mbit/s`

const isCount = (text: string) => /^\d{1,5}$/.test(text.trim()) && Number(text) >= 1

// the closest thing this generation can do on this band
export function fitRate(text: RateText, snr: number | null): RateInput | null {
  const widths = availableWidths(text.std, text.band)
  if (widths.length === 0) return null
  return {
    standard: text.std,
    band: text.band,
    width: widths.includes(text.width)
      ? text.width
      : (widths.findLast((width) => width <= text.width) ?? widths[0]),
    streams: Math.min(Math.max(1, text.streams), maxStreams(text.std)),
    snr,
  }
}

export function readRates(text: RateText) {
  const parsed = parseSnr(text.snr)
  const snr = parsed.ok ? parsed.snr : null
  const input = fitRate(text, snr)
  const rows = input ? rateTable(input) : []
  const best = bestRate(rows)
  const name = STANDARD_NAMES[text.std]
  const sentence = !input
    ? `${name} does not run in the ${text.band} GHz band.`
    : !best
      ? `${snr} dB is too little for ${name}. Even its slowest rate needs about ${rows[0].snr} dB.`
      : snr === null
        ? `${name} tops out at ${mbit(best.mbps)} here, about ${mbit(best.mbps * REAL_WORLD_FACTOR)} of real traffic.`
        : `${snr} dB of SNR carries up to ${mbit(best.mbps)} (MCS ${best.index}), about ${mbit(best.mbps * REAL_WORLD_FACTOR)} of real traffic.`
  return { snr, input, rows, best, sentence }
}

export function RatesTab({
  text,
  onText,
}: {
  text: RateText
  onText: (next: Partial<RateText>) => void
}) {
  const parsed = parseSnr(text.snr)
  const { snr, input, rows, best, sentence } = readRates(text)
  const clients = isCount(text.clients) ? Number(text.clients) : null

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Pick
            label="Generation"
            value={text.std}
            options={STANDARDS.map((id) => [id, `${STANDARD_NAMES[id]} (${id})`] as const)}
            onPick={(std) => onText({ std })}
          />
          <Pick
            label="Band"
            value={text.band}
            options={BANDS.map((id) => [id, `${id} GHz`] as const)}
            onPick={(band) => onText({ band })}
          />
          <Pick
            label="Channel width"
            value={String(input?.width ?? text.width)}
            options={(input ? availableWidths(text.std, text.band) : [text.width]).map(
              (id) => [String(id), `${id} MHz`] as const
            )}
            onPick={(width) => onText({ width: Number(width) as ChannelWidth })}
          />
          <Pick
            label="Spatial streams"
            value={String(input?.streams ?? 1)}
            options={Array.from(
              { length: maxStreams(text.std) },
              (_, i) =>
                [String(i + 1), i === 1 ? "2 (most phones and laptops)" : `${i + 1}`] as const
            )}
            onPick={(streams) => onText({ streams: Number(streams) })}
          />
          <Field
            label="SNR (dB)"
            hint="Or signal and noise, -62 / -95. Blank means a perfect signal."
            error={parsed.ok ? null : parsed.error}
          >
            {(control) => (
              <Input
                {...control}
                value={text.snr}
                onChange={(event) => onText({ snr: event.target.value })}
                placeholder="28"
                autoComplete="off"
                className="tabular h-10 md:text-sm"
              />
            )}
          </Field>
          <Field
            label="Clients sharing it"
            hint="All busy at the same time"
            error={clients === null ? "Enter a whole number from 1 to 99999." : null}
          >
            {(control) => (
              <Input
                {...control}
                value={text.clients}
                onChange={(event) => onText({ clients: event.target.value })}
                inputMode="numeric"
                autoComplete="off"
                className="tabular h-10 md:text-sm"
              />
            )}
          </Field>
        </div>
        <Examples values={SNR_EXAMPLES} onPick={(next) => onText({ snr: next })} />
      </div>

      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {best && clients !== null && clients > 1 && (
          <p className="text-muted-foreground text-sm">
            Shared by {clients.toLocaleString("en-US")} busy clients, that is about{" "}
            {mbit((best.mbps * REAL_WORLD_FACTOR) / clients)} each.
          </p>
        )}
      </div>

      {input && <RateRows rows={rows} best={best?.index ?? null} knowsSnr={snr !== null} />}

      <Section
        title="The same signal on each generation"
        description={`${text.band} GHz, up to ${text.width} MHz wide and ${text.streams} ${text.streams === 1 ? "stream" : "streams"}, or as close as each one gets.`}
      >
        <Generations text={text} snr={snr} />
      </Section>
    </div>
  )
}

function RateRows({
  rows,
  best,
  knowsSnr,
}: {
  rows: ReturnType<typeof rateTable>
  best: number | null
  knowsSnr: boolean
}) {
  return (
    <Section
      title="Rate by signal quality"
      description="SNR figures are rules of thumb. Good radios do a few dB better, and interference makes any of them worse."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-right">MCS</TableHead>
            <TableHead>Modulation</TableHead>
            <TableHead className="text-right">Needs, dB</TableHead>
            <TableHead className="text-right">Mbit/s</TableHead>
            {knowsSnr && <TableHead>At your SNR</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.index}
              data-state={row.index === best ? "selected" : undefined}
              className={row.reachable ? undefined : "text-muted-foreground"}
            >
              <TableCell className="text-right font-mono">{row.index}</TableCell>
              <TableCell>
                {row.modulation} {row.coding}
              </TableCell>
              <TableCell className="tabular text-right font-mono">{row.snr}</TableCell>
              <TableCell className="tabular text-right font-mono">
                {row.mbps.toLocaleString("en-US")}
              </TableCell>
              {knowsSnr && (
                <TableCell>
                  {row.index === best ? "Best you get" : row.reachable ? "Works" : "Out of reach"}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Generations({ text, snr }: { text: RateText; snr: number | null }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Generation</TableHead>
          <TableHead className="text-right">Width</TableHead>
          <TableHead className="text-right">Streams</TableHead>
          <TableHead className="text-right">MCS</TableHead>
          <TableHead className="text-right">Link rate</TableHead>
          <TableHead className="text-right">Real traffic, about</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {STANDARDS.map((std) => {
          const input = fitRate({ ...text, std }, snr)
          const best = input && bestRate(rateTable(input))
          return (
            <TableRow key={std}>
              <TableCell>{STANDARD_NAMES[std]}</TableCell>
              {input && best ? (
                <>
                  <TableCell className="tabular text-right">{input.width} MHz</TableCell>
                  <TableCell className="tabular text-right">{input.streams}</TableCell>
                  <TableCell className="tabular text-right">{best.index}</TableCell>
                  <TableCell className="tabular text-right font-medium">
                    {mbit(best.mbps)}
                  </TableCell>
                  <TableCell className="tabular text-right">
                    {mbit(best.mbps * REAL_WORLD_FACTOR)}
                  </TableCell>
                </>
              ) : (
                <TableCell colSpan={5} className="text-muted-foreground text-right">
                  {input ? "Signal too weak" : `Not in the ${text.band} GHz band`}
                </TableCell>
              )}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
