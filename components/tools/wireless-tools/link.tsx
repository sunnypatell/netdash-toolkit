"use client"

import { FindingList } from "@/components/net/findings"
import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Finding } from "@/lib/findings"
import {
  GOOD_MARGIN,
  REGIONS,
  REGION_NAMES,
  eirpLimit,
  formatMetres,
  formatWatts,
  linkBudget,
  parseDistance,
  parseFrequency,
  parsePower,
  regionPhrase,
  type LinkInput,
  type LinkResult,
  type Region,
} from "@/lib/wireless"
import { Pick } from "./pick"

export const LINK_DEFAULTS = {
  dist: "1 km",
  freq: "5.8 GHz",
  txp: "20 dBm",
  txg: "16",
  txl: "1",
  rxg: "16",
  rxl: "1",
  rxs: "-70",
  loss: "0",
}
type LinkKey = keyof typeof LINK_DEFAULTS
export type LinkText = Record<LinkKey, string>

const db = (value: number) => `${Math.round(value * 10) / 10}`

type Checked = { errors: Partial<Record<LinkKey, string>>; input: LinkInput | null }

export function readLink(text: LinkText): Checked {
  const errors: Checked["errors"] = {}
  const metres = parseDistance(text.dist)
  if (metres === null) errors.dist = "Enter a distance such as 850 m, 1.2 km or 0.5 mi."
  const mhz = parseFrequency(text.freq)
  if (mhz === null) errors.freq = "Enter a frequency such as 5.8 GHz or 5500 MHz."
  const power = parsePower(text.txp)
  if (!power.ok) errors.txp = power.error
  const needs = parsePower(text.rxs)
  if (!needs.ok) errors.rxs = "Enter a signal level such as -70."
  else if (needs.dbm > 0) errors.rxs = "A receiver needs a level below zero, such as -70."

  const number = (key: LinkKey, low: number, high: number) => {
    const value = Number(text[key].trim().replace(/\s*(?:dbi?|db)$/i, ""))
    if (text[key].trim() === "" || !Number.isFinite(value) || value < low || value > high) {
      errors[key] = `Enter a number of dB from ${low} to ${high}.`
    }
    return value
  }
  const txGain = number("txg", -20, 60)
  const txLoss = number("txl", 0, 60)
  const rxGain = number("rxg", -20, 60)
  const rxLoss = number("rxl", 0, 60)
  const extraLoss = number("loss", 0, 200)

  if (Object.keys(errors).length > 0 || !power.ok || !needs.ok || metres === null || mhz === null) {
    return { errors, input: null }
  }
  return {
    errors,
    input: {
      txDbm: power.dbm,
      txGain,
      txLoss,
      rxGain,
      rxLoss,
      extraLoss,
      sensitivity: needs.dbm,
      metres,
      mhz,
    },
  }
}

export function linkSentence(input: LinkInput, result: LinkResult): string {
  const spare = db(Math.abs(result.margin))
  if (result.margin < 0) {
    return `This link does not work: ${formatMetres(input.metres)} leaves it ${spare} dB short.`
  }
  if (result.margin < GOOD_MARGIN) {
    return `This link works with only ${spare} dB to spare, so rain or a small shift can drop it.`
  }
  return `This link works with ${spare} dB to spare.`
}

function linkFindings(input: LinkInput, result: LinkResult, region: Region): Finding[] {
  const findings: Finding[] = []
  const limit = eirpLimit(region, input.mhz, 20)
  if (result.margin < GOOD_MARGIN) {
    const missing = Math.ceil(GOOD_MARGIN - result.margin)
    findings.push({
      id: "margin",
      severity: result.margin < 0 ? "broken" : "risk",
      title: `Find ${missing} dB more to reach a ${GOOD_MARGIN} dB margin.`,
      why: `Add antenna gain at either end, or shorten the path. These radios hold ${GOOD_MARGIN} dB in hand up to about ${formatMetres(result.reach)}.`,
    })
  }
  if (limit !== null && result.eirp > limit + 0.05) {
    findings.push({
      id: "eirp",
      severity: "risk",
      title: `${db(result.eirp)} dBm is over the usual ${limit} dBm limit in ${regionPhrase(region)}.`,
      why: "Turn transmit power down by the difference. Some countries allow more for fixed point-to-point links, so check the rule for this band.",
    })
  }
  if (input.metres < 2) {
    findings.push({
      id: "near",
      severity: "info",
      title: "Free space loss does not hold this close to the antenna.",
    })
  }
  return findings
}

export function LinkTab({
  text,
  region,
  onText,
  onRegion,
}: {
  text: LinkText
  region: Region
  onText: (next: Partial<LinkText>) => void
  onRegion: (region: Region) => void
}) {
  const { errors, input } = readLink(text)
  const result = input ? linkBudget(input) : null
  const sentence = input && result ? linkSentence(input, result) : ""

  const field = (key: LinkKey, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errors[key]}>
      {(control) => (
        <Input
          {...control}
          value={text[key]}
          onChange={(event) => onText({ [key]: event.target.value })}
          autoComplete="off"
          spellCheck={false}
          className="tabular h-10 md:text-sm"
        />
      )}
    </Field>
  )

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {field("dist", "Distance", "m, km, ft or mi")}
          {field("freq", "Frequency", "GHz or MHz")}
          {field("loss", "Walls and trees (dB)", "0 for a clear view")}
          <Pick
            label="Country"
            value={region}
            options={REGIONS.map((id) => [id, REGION_NAMES[id]] as const)}
            onPick={onRegion}
          />
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-3">
          {field("txp", "Transmit power", "dBm or mW")}
          {field("txg", "Transmit antenna (dBi)")}
          {field("txl", "Transmit cable loss (dB)")}
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-3">
          {field("rxs", "Receiver needs (dBm)", "From its data sheet, at the rate you want")}
          {field("rxg", "Receive antenna (dBi)")}
          {field("rxl", "Receive cable loss (dB)")}
        </div>
      </div>

      {input && result && (
        <>
          <Answer spoken={sentence}>{sentence}</Answer>
          <FindingListIfAny findings={linkFindings(input, result, region)} />

          <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
            <Section title="Where the signal goes">
              <Ledger input={input} result={result} />
            </Section>
            <Section title="Clearance over the path">
              <p className="max-w-prose text-sm text-pretty">
                Mount both antennas so the straight line between them passes{" "}
                <strong>{formatMetres(result.clearance)}</strong> above the ground and anything on
                it, half way along.
              </p>
              <Facts
                items={[
                  { label: "First Fresnel zone, radius", value: formatMetres(result.fresnel) },
                  { label: "Keep 60% of it clear", value: formatMetres(result.fresnel * 0.6) },
                  { label: "Curve of the earth", value: formatMetres(result.earthBulge) },
                ]}
              />
              <p className="text-muted-foreground max-w-prose text-xs text-pretty">
                The loss is for free space. Real links lose more to rain above 10 GHz, to
                reflections and to antennas that are a little off target.
              </p>
            </Section>
          </div>
        </>
      )}
    </div>
  )
}

const FindingListIfAny = ({ findings }: { findings: Finding[] }) =>
  findings.length > 0 ? <FindingList findings={findings} /> : null

const signed = (value: number) => (value < 0 ? db(value) : `+${db(value)}`)

function Ledger({ input, result }: { input: LinkInput; result: LinkResult }) {
  const afterTx = input.txDbm - input.txLoss
  const rows: Array<[string, number | null, number]> = [
    ["Transmit power", null, input.txDbm],
    ["Transmit cable", -input.txLoss, afterTx],
    ["Transmit antenna, leaves as EIRP", input.txGain, result.eirp],
    [
      `${formatMetres(input.metres)} of free space`,
      -result.pathLoss,
      result.eirp - result.pathLoss,
    ],
    ...(input.extraLoss > 0
      ? ([
          ["Walls and trees", -input.extraLoss, result.eirp - result.pathLoss - input.extraLoss],
        ] as Array<[string, number, number]>)
      : []),
    ["Receive antenna", input.rxGain, result.received + input.rxLoss],
    ["Receive cable", -input.rxLoss, result.received],
  ]
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Step</TableHead>
            <TableHead className="text-right">Change, dB</TableHead>
            <TableHead className="text-right">Level, dBm</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(([label, change, level]) => (
            <TableRow key={label}>
              <TableCell className="whitespace-normal">{label}</TableCell>
              <TableCell className="tabular text-right font-mono">
                {change === null ? "" : signed(change)}
              </TableCell>
              <TableCell className="tabular text-right font-mono">{db(level)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="whitespace-normal">
              Against the {db(input.sensitivity)} dBm it needs
            </TableCell>
            <TableCell className="tabular text-right font-mono">{signed(result.margin)}</TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
      <p className="text-muted-foreground text-sm">
        It radiates {db(result.eirp)} dBm EIRP, which is {formatWatts(result.eirp)}.
      </p>
    </>
  )
}
