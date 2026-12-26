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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  AWGS,
  COPPER_CATEGORIES,
  COPPER_SPECS,
  MAX_CHANNEL_DELAY_NS,
  MAX_PERMANENT_LINK_DELAY_NS,
  POE_CELSIUS,
  POE_SPECS,
  POE_TYPES,
  baseT,
  formatRun,
  type CopperField,
  type CopperLinkResult,
  type PoeType,
} from "@/lib/cable-specs"
import type { Finding } from "@/lib/findings"
import { Pick, Tick } from "../wireless-tools/pick"
import { useCable, type CableState } from "./state"

type Copper = CableState["copper"]

const tenth = (value: number) => Number(value.toFixed(1))

export function copperSentence(copper: Copper, result: CopperLinkResult): string {
  const show = (metres: number) => formatRun(metres, result.imperial)
  const { name } = COPPER_SPECS[copper.category]
  if (result.tooLong || !result.best) {
    return `This channel is too long: ${show(result.channelM)}, and Ethernet over copper stops at ${show(100)}.`
  }
  const data = result.withinSpec
    ? `This ${show(result.channelM)} channel carries ${result.best} Gbit/s on ${name}.`
    : `This ${show(result.channelM)} channel is outside the standard, so test it before you count on ${result.best} Gbit/s.`
  if (!copper.poe || !copper.power) return data
  const spec = POE_SPECS[copper.poe]
  const { volts, works } = copper.power
  if (volts === null) return `${data} It cannot carry ${spec.name} that far.`
  return works
    ? `${data} A ${spec.device} W device still gets ${tenth(volts)} V, above the ${spec.minimum} V it needs.`
    : `${data} A ${spec.device} W device gets only ${tenth(volts)} V, below the ${spec.minimum} V it needs.`
}

function copperFindings(copper: Copper, result: CopperLinkResult): Finding[] {
  const power: Finding[] =
    copper.power && !copper.power.works
      ? [
          {
            id: "power",
            severity: "broken",
            title: "The cable is too thin for this much power at this length.",
            why: "Use thicker solid copper, shorten the run, or feed the device from a nearer switch.",
          },
        ]
      : []
  const aluminium: Finding[] =
    copper.poe && copper.cca
      ? [
          {
            id: "cca",
            severity: "risk",
            title: "Copper-clad aluminium does not meet any network cable standard.",
            why: "It heats up more under power and breaks at the terminals. Replace it with solid copper.",
          },
        ]
      : []
  return [
    ...power,
    ...aluminium,
    ...result.warnings.map((title): Finding => ({
      id: title,
      severity: result.tooLong ? "broken" : "risk",
      title,
    })),
    ...result.notes.map((title): Finding => ({ id: title, severity: "info", title })),
  ]
}

export default function CopperPanel() {
  const { copper, setQuery } = useCable()
  const { outcome, category, poe, power } = copper
  const { result } = outcome
  const spec = COPPER_SPECS[category]

  const textField = (field: CopperField, label: string, hint: string) => (
    <Field label={label} hint={hint} error={outcome.field === field ? outcome.error : null}>
      {(control) => (
        <Input
          {...control}
          value={copper[field]}
          onChange={(event) => void setQuery({ [field]: event.target.value })}
          autoComplete="off"
          spellCheck={false}
          className="tabular h-10 md:text-sm"
        />
      )}
    </Field>
  )

  const sentence = result ? copperSentence(copper, result) : ""
  const findings = result ? copperFindings(copper, result) : []

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Pick
            label="Cable"
            value={category}
            options={COPPER_CATEGORIES.map((id) => [id, COPPER_SPECS[id].name] as const)}
            hint={`${spec.class}, ${spec.bandwidthMhz} MHz`}
            onPick={(next) => void setQuery({ category: next, awg: null })}
          />
          {textField("permanentLink", "Cable in the wall", "Panel to outlet, in m or ft")}
          {textField("patchCord", "Patch cords", "Both ends added up")}
          {textField("nvp", "Signal speed (NVP)", "On the cable or its data sheet")}
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Pick<PoeType | "none">
            label="Power over Ethernet"
            value={poe ?? "none"}
            options={[
              ["none", "Not used"],
              ...POE_TYPES.map(
                (type) =>
                  [type, `${POE_SPECS[type].name} (${POE_SPECS[type].device} W device)`] as const
              ),
            ]}
            onPick={(next) => void setQuery({ poe: next === "none" ? null : next })}
          />
          {poe && (
            <>
              <Pick
                label="Wire size"
                value={copper.awg}
                options={AWGS.map((awg) => [awg, `${awg} AWG`] as const)}
                onPick={(awg) => void setQuery({ awg })}
              />
              <div className="flex min-h-10 items-center">
                <Tick
                  label="Copper-clad aluminium (CCA)"
                  checked={copper.cca}
                  onChange={(cca) => void setQuery({ cca })}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {result && (
        <>
          <Answer spoken={sentence}>{sentence}</Answer>
          {findings.length > 0 && <FindingList findings={findings} />}

          <Section title="The channel">
            <Facts
              items={[
                {
                  label: "Fastest rate at this length",
                  value: result.best ? baseT(result.best) : "None",
                },
                { label: "Whole channel", value: formatRun(result.channelM, result.imperial) },
                {
                  label: `Channel delay, limit ${MAX_CHANNEL_DELAY_NS} ns`,
                  value: `${result.channelDelayNs} ns`,
                },
                {
                  label: `Delay in the wall, limit ${MAX_PERMANENT_LINK_DELAY_NS} ns`,
                  value: `${result.permanentLinkDelayNs} ns`,
                },
              ]}
            />
            <ul className="text-muted-foreground max-w-prose list-disc space-y-1 pl-5 text-sm">
              {spec.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Section>

          {poe && power?.volts != null && (
            <Section title="Power at the far end">
              <Facts
                items={[
                  { label: "Voltage at the device", value: `${tenth(power.volts)} V` },
                  { label: "Lost as heat in the cable", value: `${tenth(power.lostWatts)} W` },
                  { label: "Current", value: `${power.amps.toFixed(2)} A` },
                  { label: "Loop resistance", value: `${tenth(power.ohms)} Ω` },
                ]}
              />
              <p className="text-muted-foreground max-w-prose text-xs text-pretty">
                An estimate for the worst case: the switch sends the lowest voltage the standard
                allows ({POE_SPECS[poe].volts} V), the device draws its full {POE_SPECS[poe].device}{" "}
                W, and the cable is at {POE_CELSIUS} °C. Joints and thin patch cords add to the
                loss.
              </p>
            </Section>
          )}
        </>
      )}

      <Section title="Power over Ethernet types">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead>Standard</TableHead>
              <TableHead className="text-right">From the switch</TableHead>
              <TableHead className="text-right">At the device</TableHead>
              <TableHead className="text-right">Pairs used</TableHead>
              <TableHead className="text-right">Device needs</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {POE_TYPES.map((type) => {
              const row = POE_SPECS[type]
              return (
                <TableRow key={type} data-state={type === poe ? "selected" : undefined}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell>{row.standard}</TableCell>
                  <TableCell className="tabular text-right font-mono">{row.source} W</TableCell>
                  <TableCell className="tabular text-right font-mono">{row.device} W</TableCell>
                  <TableCell className="tabular text-right font-mono">{row.pairs}</TableCell>
                  <TableCell className="tabular text-right font-mono">{row.minimum} V</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Section>
    </div>
  )
}
