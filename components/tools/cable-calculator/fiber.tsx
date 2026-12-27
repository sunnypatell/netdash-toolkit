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
import {
  FIBER_SPECS,
  LOSS_PORTS,
  LOW_CONNECTOR_PAIR_LOSS_DB,
  MAX_CONNECTOR_PAIR_LOSS_DB,
  SPLICE_LOSS_DB,
  TOO_STRONG,
  computeFiberLink,
  formatRun,
  tooStrong,
  type FiberField,
  type FiberLinkResult,
  type SpliceType,
} from "@/lib/cable-specs"
import type { Finding } from "@/lib/findings"
import { cn } from "@/lib/utils"
import { Pick } from "../wireless-tools/pick"
import { CUSTOM_PORT, useCable, type CableState } from "./state"

type Fiber = CableState["fiber"]

const db = (value: number) => `${Number(value.toFixed(2))} dB`

const PORT_OPTIONS: ReadonlyArray<readonly [string, string]> = [
  ...LOSS_PORTS.map((item) => [item.port, `${item.port} (${item.speed} Gbit/s)`] as const),
  [CUSTOM_PORT, "My own power budget"],
]

export function fiberSentence(fiber: Fiber, result: FiberLinkResult): string {
  const { port } = fiber
  const length = formatRun(result.metres, fiber.imperial)
  if (port && result.reachM !== null && result.metres > result.reachM) {
    return `This run is too long: ${port.port} stops at ${formatRun(result.reachM, fiber.imperial)} on ${fiber.grade.toUpperCase()}, and this is ${length}.`
  }
  const allowed = port ? `the ${db(result.powerBudget)} ${port.port} allows` : "your budget"
  return result.withinBudget
    ? `This link works: it loses ${db(result.totalLoss)}, which leaves ${db(result.margin)} to spare in ${allowed}.`
    : `This link loses too much: ${db(result.totalLoss)}, which is ${db(-result.margin)} over ${allowed}.`
}

// every port judged on this exact run, slowest first
const portsOnThisRun = (fiber: Fiber) =>
  LOSS_PORTS.flatMap((item) => {
    if (item.reach[fiber.grade] === undefined) return []
    const { result } = computeFiberLink({ ...fiber, port: item })
    return result ? [{ item, result }] : []
  })

function fiberFindings(fiber: Fiber, result: FiberLinkResult): Finding[] {
  const { port } = fiber
  const findings: Finding[] = []
  const lowLoss = computeFiberLink({ ...fiber, pairLossDb: LOW_CONNECTOR_PAIR_LOSS_DB }).result
  if (port && !result.works && lowLoss?.works) {
    findings.push({
      id: "connectors",
      severity: "broken",
      title: `Fit low loss connectors: at ${LOW_CONNECTOR_PAIR_LOSS_DB} dB a pair this link has ${db(lowLoss.margin)} to spare.`,
    })
  } else if (port && !result.works) {
    const other = portsOnThisRun(fiber).find(
      (row) => row.item.speed === port.speed && row.result.works
    )
    findings.push({
      id: "instead",
      severity: "broken",
      title: other
        ? `Use ${other.item.port} on the same fibre: it has ${db(other.result.margin)} to spare here.`
        : `No ${port.speed} Gbit/s port in the standard list works on this run.`,
      why: other
        ? tooStrong(other.item, result.metres)
          ? TOO_STRONG
          : undefined
        : "Shorten the run, remove a patch point, or change the fibre. Single-mode reaches furthest.",
    })
  }
  if (port && tooStrong(port, result.metres)) {
    findings.push({ id: "strong", severity: "risk", title: TOO_STRONG })
  }
  if (!port) {
    result.warnings.forEach((title, index) =>
      findings.push({
        id: `warning-${index}`,
        severity: result.withinBudget ? "risk" : "broken",
        title,
      })
    )
    result.reachWarnings.forEach((title) => findings.push({ id: title, severity: "info", title }))
  } else {
    result.warnings
      .filter((title) => title.startsWith("TIA"))
      .forEach((title) => findings.push({ id: title, severity: "info", title }))
  }
  return findings
}

export default function FiberPanel() {
  const { fiber, setFiber } = useCable()
  const { port, outcome } = fiber
  const { result } = outcome
  const spec = FIBER_SPECS[fiber.grade]
  const errorFor = (field: FiberField) => (outcome.field === field ? outcome.error : null)

  const textField = (
    field: FiberField,
    label: string,
    value: string,
    onChange: (text: string) => void,
    hint?: string
  ) => (
    <Field label={label} hint={hint} error={errorFor(field)}>
      {(control) => (
        <Input
          {...control}
          value={value}
          onChange={(event) => onChange(event.target.value)}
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
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Pick
            label="Optic"
            value={fiber.portName}
            options={PORT_OPTIONS}
            onPick={(next) =>
              setFiber({
                port: next,
                grade: fiber.grade,
                // start a budget of your own from the limit that was on screen
                ...(next === CUSTOM_PORT && result ? { budget: String(result.powerBudget) } : {}),
              })
            }
          />
          <Pick
            label="Fibre"
            value={fiber.grade}
            options={fiber.grades.map((grade) => [grade, FIBER_SPECS[grade].name] as const)}
            hint={spec.core.replace(" um", " µm")}
            onPick={(grade) => setFiber({ grade })}
          />
          {textField(
            "length",
            "Cable length",
            fiber.lengthText,
            (length) => setFiber({ length, lengthUnit: null }),
            "m, ft, km or mi"
          )}
          {!port && (
            <>
              <Pick
                label="Wavelength"
                value={String(fiber.wavelengthNm)}
                options={fiber.wavelengths.map((nm) => [String(nm), `${nm} nm`] as const)}
                onPick={(wavelength) => setFiber({ wavelength })}
              />
              {textField(
                "budget",
                "Power budget (dB)",
                fiber.powerBudget,
                (budget) => setFiber({ budget }),
                "Lowest transmit power minus receiver sensitivity"
              )}
            </>
          )}
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {textField(
            "connectors",
            "Connector pairs",
            fiber.connectorPairs,
            (connectors) => setFiber({ connectors }),
            "One for each patch panel port"
          )}
          <Pick
            label="Connector quality"
            value={fiber.pairLossDb === LOW_CONNECTOR_PAIR_LOSS_DB ? "low" : "standard"}
            options={[
              ["standard", `Standard, ${MAX_CONNECTOR_PAIR_LOSS_DB} dB each`],
              ["low", `Low loss, ${LOW_CONNECTOR_PAIR_LOSS_DB} dB each`],
            ]}
            onPick={(pair) => setFiber({ pair })}
          />
          {textField("splices", "Splices", fiber.spliceCount, (splices) => setFiber({ splices }))}
          <Pick<SpliceType>
            label="Splice type"
            value={fiber.spliceType}
            options={[
              ["fusion", `Fusion, ${SPLICE_LOSS_DB.fusion} dB each`],
              ["mechanical", `Mechanical, ${SPLICE_LOSS_DB.mechanical} dB each`],
            ]}
            onPick={(spliceType) => setFiber({ spliceType })}
          />
        </div>
      </div>

      {result && <Budget fiber={fiber} result={result} />}
    </div>
  )
}

function Budget({ fiber, result }: { fiber: Fiber; result: FiberLinkResult }) {
  const { port } = fiber
  const sentence = fiberSentence(fiber, result)
  const findings = fiberFindings(fiber, result)
  const pairs = Number(fiber.connectorPairs || "0")
  const splices = Number(fiber.spliceCount || "0")
  const rows: Array<[string, number]> = [
    [
      `${formatRun(result.metres, fiber.imperial)} of cable at ${result.lossPerKm} dB/km`,
      result.cableLoss,
    ],
    [`Connector pairs, ${pairs} at ${fiber.pairLossDb} dB`, result.connectorLoss],
    [`Splices, ${splices} at ${SPLICE_LOSS_DB[fiber.spliceType]} dB`, result.spliceLoss],
  ]

  return (
    <>
      <Answer spoken={sentence}>{sentence}</Answer>
      {findings.length > 0 && <FindingList findings={findings} />}

      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        <Section title="Where the light goes">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Part</TableHead>
                <TableHead className="text-right">Loss</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([label, loss]) => (
                <TableRow key={label}>
                  <TableCell className="whitespace-normal">{label}</TableCell>
                  <TableCell className="tabular text-right font-mono">{db(loss)}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-medium">Total</TableCell>
                <TableCell className="tabular text-right font-mono font-medium">
                  {db(result.totalLoss)}
                </TableCell>
              </TableRow>
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>{port ? `${port.port} allows` : "Your budget"}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {db(result.powerBudget)}
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>{result.withinBudget ? "To spare" : "Too much by"}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {db(Math.abs(result.margin))}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          <p className="text-muted-foreground max-w-prose text-xs text-pretty">
            Uses the highest loss {FIBER_SPECS[fiber.grade].attenuationSource.split(" (")[0]}{" "}
            allows, so a clean install measures lower. Test the finished link with a light meter.
          </p>
        </Section>

        <Section title="The link">
          <Facts
            items={[
              ...(port && result.reachM !== null
                ? [
                    {
                      label: `${port.port} reach on this fibre`,
                      value: formatRun(result.reachM, fiber.imperial),
                    },
                    { label: "Connector", value: port.connector },
                    { label: "Wavelength", value: `${port.wavelengthNm} nm` },
                  ]
                : []),
              { label: "One-way delay", value: `${result.propagationDelayUs} µs` },
            ]}
          />
        </Section>
      </div>

      <Section
        title="Every optic on this run"
        description="The same length, connectors and splices, judged against each port."
      >
        <PortTable fiber={fiber} />
      </Section>
    </>
  )
}

function PortTable({ fiber }: { fiber: Fiber }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Optic</TableHead>
          <TableHead className="text-right">Gbit/s</TableHead>
          <TableHead className="text-right">Reach</TableHead>
          <TableHead className="text-right">Loss allowed</TableHead>
          <TableHead>On this run</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {portsOnThisRun(fiber).map(({ item, result }) => (
          <TableRow
            key={item.port}
            data-state={item.port === fiber.portName ? "selected" : undefined}
          >
            <TableCell className="font-mono">{item.port}</TableCell>
            <TableCell className="tabular text-right font-mono">{item.speed}</TableCell>
            <TableCell className="tabular text-right font-mono">
              {formatRun(result.reachM ?? 0, fiber.imperial)}
            </TableCell>
            <TableCell className="tabular text-right font-mono">{db(result.powerBudget)}</TableCell>
            <TableCell className={cn(result.works ? "text-success" : "text-muted-foreground")}>
              {result.works
                ? tooStrong(item, result.metres)
                  ? "Works with an attenuator"
                  : `Works, ${db(result.margin)} spare`
                : result.reachM !== null && result.metres > result.reachM
                  ? "Too long"
                  : `Loses ${db(-result.margin)} too much`}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
