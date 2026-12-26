"use client"

import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ListBox } from "@/components/tools/vlan-manager/list-box"
import { Answer } from "@/components/ui/answer"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatRate, type EigrpMetric, type EigrpMode, type EigrpPath } from "@/lib/routing/metrics"
import { planEigrp, SAMPLE_PATHS, type EigrpTab } from "@/lib/routing/plan"
import { Choice, ConfigResult, Entry, Flags, type PanelProps } from "./controls"

const MODES = [
  { id: "classic", label: "Classic, router eigrp 100" },
  { id: "named", label: "Named, router eigrp NAME" },
]
const SENDS = [
  { id: "static", label: "Static routes" },
  { id: "connected", label: "Connected networks" },
]
const VARIANCE_MAX = 128

const count = (value: bigint | number) => value.toLocaleString("en-US")
const shown = (metric: EigrpMetric, mode: EigrpMode): bigint =>
  mode === "named" ? metric.wide : metric.classic

export function EigrpPanel({ values, onChange, unlinked }: PanelProps) {
  const plan = planEigrp(values)
  return (
    <div className="space-y-8">
      <Choice
        label="Mode"
        value={plan.mode}
        options={MODES}
        onChange={(mode) => onChange({ mode })}
        className="max-w-xs"
      />
      <Metric plan={plan} onChange={onChange} />
      <Section title="Configuration">
        <div className="space-y-2">
          <ListBox
            label="Networks and interfaces"
            hint={
              <>
                <span className="font-mono">10.0.0.0/8</span> turns EIGRP on for the interfaces in
                it. <span className="font-mono">Gi0/2 passive</span> stops it on one, and{" "}
                <span className="font-mono">default passive</span> on all you do not list.
              </>
            }
            value={plan.linesText}
            placeholder="10.0.0.0/8"
            problems={plan.unread}
            onChange={(eigrp) => onChange({ eigrp })}
          />
          {unlinked}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:max-w-4xl lg:grid-cols-4">
          <Entry
            label="AS number"
            value={plan.asText}
            onChange={(as) => onChange({ as })}
            error={plan.asError}
            numeric
          />
          <Entry
            label="Router ID (optional)"
            value={plan.routerId}
            onChange={(erid) => onChange({ erid })}
            error={plan.routerIdError}
            placeholder="192.0.2.1"
          />
          <Entry
            label="Variance"
            value={plan.varianceText}
            onChange={(next) => onChange({ var: next })}
            error={plan.varianceError}
            numeric
          />
          <Entry
            label="Maximum paths"
            value={plan.maximumText}
            onChange={(max) => onChange({ max })}
            error={plan.maximumError}
            numeric
          />
          {plan.mode === "named" && (
            <Entry label="Name" value={plan.name} onChange={(name) => onChange({ name })} />
          )}
        </div>
        <Flags
          label="Also send into EIGRP"
          options={SENDS}
          value={plan.sends}
          onChange={(esend) => onChange({ esend })}
        />
        <ConfigResult
          text={plan.config}
          label="Cisco IOS and IOS-XE"
          blocked={plan.blocked}
          problems={[]}
          notes={[]}
        />
      </Section>
    </div>
  )
}

function Metric({ plan, onChange }: { plan: EigrpTab; onChange: PanelProps["onChange"] }) {
  const { mode, result, conditions } = plan
  const best = result.paths.find((path) => path.verdict === "best")
  const sentence = best ? describe(best, result.paths.length, mode) : ""
  return (
    <Section title="Metric">
      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
        <ListBox
          label="Links along the path"
          hint="One per line from this router to the network: speed, then delay in microseconds. BW and DLY from show interfaces work too. An empty line starts another path."
          value={plan.pathText}
          placeholder={SAMPLE_PATHS}
          error={result.problem}
          onChange={(path) => onChange({ path })}
        />
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <Entry
            label="K values"
            value={plan.kText}
            onChange={(k) => onChange({ k })}
            error={plan.kError}
            hint="K1 to K5. Every neighbour needs the same ones."
            className="sm:col-span-2"
          />
          {plan.usesQuality && (
            <>
              <Entry
                label="Load, 1 to 255"
                value={plan.loadText}
                onChange={(load) => onChange({ load })}
                error={plan.loadError}
                numeric
              />
              <Entry
                label="Reliability, 1 to 255"
                value={plan.reliabilityText}
                onChange={(rel) => onChange({ rel })}
                error={plan.reliabilityError}
                numeric
              />
            </>
          )}
        </div>
      </div>
      {!best ? (
        <EmptyResult>Enter a link, such as 1G 10, to see its metric.</EmptyResult>
      ) : (
        <div className="space-y-4">
          <Answer spoken={sentence}>{sentence}</Answer>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Path</TableHead>
                <TableHead scope="col" className="text-right">
                  Metric
                </TableHead>
                {mode === "named" && (
                  <TableHead scope="col" className="text-right">
                    In show ip route
                  </TableHead>
                )}
                <TableHead scope="col" className="text-right">
                  Reported by the neighbour
                </TableHead>
                <TableHead scope="col">Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.paths.map((path) => (
                <TableRow key={path.line}>
                  <TableCell className="font-mono">
                    {path.links.map((link) => link.text).join(", ")}
                  </TableCell>
                  <TableCell className="tabular text-right font-medium">
                    {count(shown(path.metric, mode))}
                  </TableCell>
                  {mode === "named" && (
                    <TableCell className="tabular text-right">{count(path.metric.rib)}</TableCell>
                  )}
                  <TableCell className="tabular text-right">
                    {path.reported ? count(shown(path.reported, mode)) : "Directly connected"}
                  </TableCell>
                  <TableCell className="min-w-56 whitespace-normal">{verdictOf(path)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Formula metric={best.metric} mode={mode} plain={isPlain(conditions.k)} />
        </div>
      )}
    </Section>
  )
}

const isPlain = (k: EigrpTab["conditions"]["k"]) =>
  k.k1 === 1 && k.k2 === 0 && k.k3 === 1 && k.k4 === 0 && k.k5 === 0

function describe(best: EigrpPath, paths: number, mode: EigrpMode): string {
  const { metric } = best
  const value = count(shown(metric, mode))
  const seen = mode === "named" ? `, shown as ${count(metric.rib)} in show ip route` : ""
  return `${paths > 1 ? "The best path has" : "This path has"} metric ${value}${seen}: the slowest link is ${formatRate(metric.slowest)} and the delays add up to ${count(metric.delay)} microseconds.`
}

function verdictOf(path: EigrpPath): string {
  if (path.verdict === "best") return "Best path"
  if (path.verdict === "equal") return "Same metric, shares the traffic"
  if (path.verdict === "refused") {
    return "Not kept as a backup: its neighbour is not closer than the best path, so it could loop"
  }
  return path.variance > VARIANCE_MAX
    ? "Backup, ready to take over. Too far behind for variance to use it"
    : `Backup, ready to take over. Set variance to ${path.variance} to use it at the same time`
}

function Formula({
  metric,
  mode,
  plain,
}: {
  metric: EigrpMetric
  mode: EigrpMode
  plain: boolean
}) {
  const terms =
    mode === "classic"
      ? `256 × (K1 × BW + K2 × BW ÷ (256 − load) + K3 × delay), then × K5 ÷ (reliability + K4) if K5 is not 0`
      : `K1 × T + K2 × T ÷ (256 − load) + K3 × L, then × K5 ÷ (reliability + K4) if K5 is not 0`
  return (
    <div className="text-muted-foreground max-w-3xl space-y-1 text-sm text-pretty">
      {mode === "classic" && plain && (
        <p className="text-foreground tabular">
          256 × ({count(metric.bandwidthTerm)} + {count(metric.delayTerm)}) ={" "}
          {count(metric.classic)}
        </p>
      )}
      <p>Metric = {terms}.</p>
      <p>
        {mode === "classic"
          ? "BW is 10,000,000 ÷ the slowest link in Kbps, and delay is counted in tens of microseconds. Both drop their fraction, so links above 10 Gbps all look the same: use named mode there."
          : "T is 10,000,000 × 65,536 ÷ the slowest link in Kbps, and L is the delay in picoseconds × 65,536 ÷ 1,000,000. The routing table shows the result ÷ 128. Above 1 Gbps the router works the delay out from the speed."}
      </p>
    </div>
  )
}
