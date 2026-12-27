"use client"

import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatMs } from "@/lib/net/globalping/results"
import {
  STATE_LABEL,
  isUdpOnly,
  nextSteps,
  udpOnly,
  type Exposure,
  type PortCheck,
  type PortView,
} from "@/lib/port-probe"
import { PortName, usePortNames } from "./port-name"
import { ShodanSection } from "./shodan-record"
import { StateMark } from "./state-mark"
import { WorthClosing } from "./worth-closing"

interface OutsideResultProps {
  exposure: Exposure
  busy: boolean
  // the visitor asked about their own address
  own: boolean
  onTest: (ports: number[]) => void
  onRetry: () => void
}

export default function OutsideResult({
  exposure,
  busy,
  own,
  onTest,
  onRetry,
}: OutsideResultProps) {
  const { host, addresses, checks, checksError, seen } = exposure
  const steps = busy ? [] : nextSteps(exposure, own)
  const notes = udpOnly(checks.map((check) => check.port))
  const open = new Set([
    ...checks
      .filter((check) => check.state === "open" && !isUdpOnly(check.port))
      .map((check) => check.port),
    ...(seen.state === "done" ? (seen.record?.ports ?? []) : []),
  ])

  return (
    <div className="space-y-8">
      {checksError !== undefined && <RunError error={checksError} onRetry={onRetry} />}

      {notes.map((note) => (
        <p key={note} className="max-w-prose text-sm text-pretty">
          {note}
        </p>
      ))}

      {checks.some((check) => check.pending || check.views.length > 0) && (
        <Section
          title="Tested now"
          aside={!busy && <CopyButton value={toText(host, checks)} label="results" />}
        >
          <Checks checks={checks} busy={busy} />
          {addresses.length > 0 && (
            <p className="text-muted-foreground text-sm">
              {addresses.length === 1 ? "Address" : "Addresses"}:{" "}
              {addresses.slice(0, 4).map((ip, index) => (
                <span key={ip}>
                  {index > 0 && ", "}
                  <Entity value={ip} />
                </span>
              ))}
              {addresses.length > 4 && ` and ${addresses.length - 4} more`}
            </p>
          )}
        </Section>
      )}

      {steps.length > 0 && (
        <Section title="If it should be open">
          <ul className="max-w-prose list-disc space-y-1.5 pl-5 text-sm text-pretty">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        </Section>
      )}

      <ShodanSection exposure={exposure} onTest={onTest} busy={busy} />

      {!busy && (
        <WorthClosing
          ports={[...open].sort((a, b) => a - b)}
          description="Open ports that are often left reachable by mistake."
        />
      )}

      {!busy && checks.length > 0 && (
        <div className="space-y-3">
          <RawOutput
            text={checks
              .filter((check) => check.raw)
              .map((check) => check.raw)
              .join("\n\n")}
          />
          <ProbeNote measurementId={checks.find((check) => check.measurementId)?.measurementId} />
        </div>
      )}
    </div>
  )
}

function Checks({ checks, busy }: { checks: readonly PortCheck[]; busy: boolean }) {
  const names = usePortNames(checks.map((check) => check.port))
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Port</TableHead>
          <TableHead>State</TableHead>
          <TableHead>From</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {checks.map((check) => (
          <TableRow key={check.port}>
            <TableCell className="align-top whitespace-normal">
              <PortName port={check.port} names={names} />
            </TableCell>
            <TableCell className="align-top">
              {check.pending ? (
                <span className="text-muted-foreground">{busy ? "Testing" : "Not tested"}</span>
              ) : (
                <StateMark state={check.state} />
              )}
            </TableCell>
            <TableCell className="whitespace-normal">
              <ul className="space-y-1">
                {check.views.map((view) => (
                  <li key={view.id}>
                    {view.from}
                    <span className="text-muted-foreground tabular">, {viewText(view)}</span>
                  </li>
                ))}
              </ul>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function viewText(view: PortView): string {
  if (view.problem) return view.problem.charAt(0).toLowerCase() + view.problem.slice(1)
  if (view.state === "open") return `connected in ${formatMs(view.ms)}`
  if (view.state === "closed") return "turned away at once"
  return STATE_LABEL[view.state].toLowerCase()
}

function toText(host: string, checks: readonly PortCheck[]): string {
  return [
    `tcp ports on ${host}, tested from the internet`,
    ...checks.map((check) =>
      [
        check.port,
        STATE_LABEL[check.state].toLowerCase(),
        check.views.map((view) => `${view.from} ${viewText(view)}`).join("; "),
      ].join("\t")
    ),
  ].join("\n")
}
