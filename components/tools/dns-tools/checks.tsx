import type { ReactNode } from "react"
import { CircleHelp, OctagonAlert, ShieldCheck, ShieldOff, TriangleAlert } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { compareResolvers, comparisonSentence, type Comparison } from "@/lib/net/dns-compare"
import {
  ALL,
  COMMON_TYPES,
  dnssecLabel,
  dnssecSentence,
  outcomeOf,
  resultOf,
  type DnssecState,
  type Lookup,
} from "@/lib/net/dns-lookup"
import { askServer } from "@/lib/net/dns-query"
import { joinList, readRecord, stripDot, ttlText } from "@/lib/net/dns-records"
import {
  asGlobalpingType,
  checkDelegation,
  delegationSentence,
  traceFromDesktop,
  traceFromProbe,
  traceSentence,
  type DelegationCheck,
  type Trace,
  type TraceStep,
} from "@/lib/net/dns-trace"
import { RESOLVERS } from "@/lib/net/doh"
import { formatMs } from "@/lib/net/globalping/results"
import { cn } from "@/lib/utils"

const STATE: Record<DnssecState, [typeof ShieldCheck, string]> = {
  validated: [ShieldCheck, "text-success"],
  unsigned: [ShieldOff, "text-muted-foreground"],
  unlinked: [TriangleAlert, "text-warning"],
  unconfirmed: [CircleHelp, "text-muted-foreground"],
  broken: [OctagonAlert, "text-destructive"],
  unknown: [CircleHelp, "text-muted-foreground"],
}

export function DnssecSection({ lookup, busy }: { lookup: Lookup; busy: boolean }) {
  const { dnssec } = lookup
  if (!dnssec) {
    if (!busy && (lookup.zone !== null || outcomeOf(lookup) === "failed")) return null
    return (
      <Section title="DNSSEC">
        {busy ? (
          <LoadingRows rows={1} label="Checking signatures" />
        ) : (
          <p className="text-muted-foreground text-sm">
            Could not check: the zone behind this name did not answer.
          </p>
        )}
      </Section>
    )
  }
  const [Icon, tone] = STATE[dnssec.behindAlias ? "broken" : dnssec.state]
  const fieldOf = (type: string, data: string, label: string) =>
    readRecord(type, data).fields.find((field) => field.label === label)
  const facts: Fact[] = [
    ...dnssec.ds.map(({ data }) => ({
      label: "DS record at the parent",
      value: `Key ${fieldOf("DS", data, "Key tag")?.value}, ${fieldOf("DS", data, "Algorithm")?.note ?? "unknown algorithm"}`,
    })),
    ...dnssec.keys.map(({ data }) => ({
      label: Number(data.split(" ")[0]) & 1 ? "Key signing key" : "Zone signing key",
      value: `Key ${fieldOf("DNSKEY", data, "Key tag")?.value ?? "unknown"}, ${fieldOf("DNSKEY", data, "Algorithm")?.note ?? "unknown algorithm"}`,
    })),
  ]
  return (
    <Section title="DNSSEC">
      <p className="flex items-center gap-2 font-medium">
        <Icon className={cn("size-4 shrink-0", tone)} aria-hidden="true" />
        {dnssecLabel(dnssec)}
      </p>
      <p className="max-w-prose text-sm text-pretty">{dnssecSentence(dnssec, lookup)}</p>
      <Facts items={facts.map((fact, index) => ({ ...fact, label: numbered(facts, index) }))} />
    </Section>
  )
}

// several keys of one kind need telling apart
function numbered(facts: readonly Fact[], index: number): string {
  const { label } = facts[index]
  const same = facts.filter((fact) => fact.label === label)
  return same.length > 1 ? `${label} ${same.indexOf(facts[index]) + 1}` : label
}

// a check that costs another round of requests, so it waits to be asked
function OnDemand({
  title,
  action,
  cost,
  onRun,
  onStop,
  busy,
  answer,
  children,
}: {
  title: string
  action: string
  cost: ReactNode
  onRun: () => void
  onStop: () => void
  busy: boolean
  // announced on its own, so a screen reader is not read the whole table
  answer: string | null
  children: ReactNode
}) {
  return (
    <Section title={title}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" variant="outline" className="h-10" onClick={busy ? onStop : onRun}>
          {busy ? "Stop" : action}
        </Button>
        <p className="text-muted-foreground min-w-0 flex-1 basis-60 text-sm text-pretty">{cost}</p>
      </div>
      <p role="status" className="font-medium text-pretty empty:hidden">
        {answer}
      </p>
      {children}
    </Section>
  )
}

// at: when the lookup ended, so what is kept here never sits under a newer one
export function CompareSection({ lookup, at }: { lookup: Lookup; at: number | null }) {
  const { type, query } = lookup
  const compare = useRun<[], Comparison[]>(
    ({ signal }) => {
      const found = COMMON_TYPES.filter(
        (each) => each !== "SOA" && (resultOf(lookup, each)?.reply?.records.length ?? 0) > 0
      )
      return compareResolvers(
        query.name,
        type === ALL ? (found.length > 0 ? found : ["A"]) : [type],
        signal
      )
    },
    {
      name: "dns-tools/compare",
      input: [],
      by: () => at && [query.name, at],
      worth: (rows) => rows.some((row) => row.groups.length > 0),
    }
  )
  const verdict = compare.data && comparisonSentence(compare.data)
  return (
    <OnDemand
      title="Do other resolvers agree?"
      action={`Compare ${RESOLVERS.length} resolvers`}
      cost={`Sends the name to ${joinList(RESOLVERS.map((resolver) => resolver.label))}.`}
      onRun={compare.run}
      onStop={compare.stop}
      busy={compare.busy}
      answer={verdict?.text ?? null}
    >
      {compare.busy && <LoadingRows rows={3} label="Asking every resolver" />}
      {compare.error !== null && <RunError error={compare.error} onRetry={compare.run} />}
      {verdict?.note && (
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">{verdict.note}</p>
      )}
      {compare.data && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead>Answer</TableHead>
              <TableHead>Given by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {compare.data.flatMap((row) => [
              ...row.groups.map((group, index) => (
                <TableRow key={`${row.type}-${index}`}>
                  <TableCell className="align-top font-mono font-semibold">{row.type}</TableCell>
                  <TableCell className="min-w-28 align-top font-mono text-xs leading-5 break-all whitespace-normal sm:min-w-44">
                    {group.values.length === 0 ? (
                      <span className="text-muted-foreground font-sans text-sm">No record</span>
                    ) : (
                      <Values values={group.values} />
                    )}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal sm:min-w-44">
                    {row.groups.length === 1 && row.failed.length === 0
                      ? `All ${group.from.length}`
                      : group.from
                          .map(({ label, ttl }) =>
                            ttl === null ? label : `${label} (${ttlText(ttl)} left)`
                          )
                          .join(", ")}
                  </TableCell>
                </TableRow>
              )),
              ...row.failed.map((entry) => (
                <TableRow key={`${row.type}-${entry.label}`}>
                  <TableCell className="font-mono font-semibold">{row.type}</TableCell>
                  <TableCell className="text-destructive whitespace-normal">
                    {entry.reason}
                  </TableCell>
                  <TableCell>{entry.label}</TableCell>
                </TableRow>
              )),
            ])}
          </TableBody>
        </Table>
      )}
    </OnDemand>
  )
}

function Values({ values }: { values: readonly string[] }) {
  const shown = values.slice(0, 4)
  return (
    <>
      {shown.map((value) => (
        <span key={value} className="block">
          {value.length > 120 ? `${value.slice(0, 120)}...` : value}
        </span>
      ))}
      {values.length > shown.length && (
        <span className="text-muted-foreground block font-sans">
          and {values.length - shown.length} more
        </span>
      )}
    </>
  )
}

interface TraceResult {
  trace: Trace
  delegation: DelegationCheck | null
}

export function TraceSection({
  lookup,
  at,
  desktop,
}: {
  lookup: Lookup
  at: number | null
  desktop: boolean
}) {
  const { query, zone, server } = lookup
  const type = lookup.type === ALL ? "A" : desktop ? lookup.type : asGlobalpingType(lookup.type)
  const run = useRun<[], TraceResult>(
    async ({ signal, update }) => {
      const trace = await (desktop ? traceFromDesktop : traceFromProbe)(query, type, signal)
      update({ trace, delegation: null })
      if (!zone) return { trace, delegation: null }
      const listed =
        zone === query.name && resultOf(lookup, "NS")?.reply?.records.length
          ? resultOf(lookup, "NS")!.reply!.records
          : await askServer(server, zone, "NS", { signal }).then(
              (reply) => reply.records,
              () => []
            )
      return {
        trace,
        delegation: checkDelegation(trace.steps, {
          zone,
          servers: listed.map((record) => stripDot(record.data)),
        }),
      }
    },
    { name: "dns-tools/trace", input: [], by: () => at && [query.name, at] }
  )
  const trace = run.data?.trace
  return (
    <OnDemand
      title="Path from the root"
      action="Trace the delegation"
      cost={
        desktop
          ? "Asks the root, the registry and the domain's own name servers from this device."
          : "Asks the root, the registry and the domain's own name servers. Uses 1 of your 250 free tests an hour."
      }
      onRun={run.run}
      onStop={run.stop}
      busy={run.busy}
      answer={trace ? traceSentence(trace) : null}
    >
      {run.busy && !trace && <LoadingRows rows={3} label="Tracing" />}
      {run.error !== null && <RunError error={run.error} onRetry={run.run} />}
      {trace && (
        <>
          {run.data?.delegation && (
            <p className="text-muted-foreground max-w-prose text-sm text-pretty">
              {delegationSentence(run.data.delegation)}
            </p>
          )}
          <ol className="divide-y">
            {trace.steps.map((step, index) => (
              <li
                key={index}
                className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]"
              >
                <p className="font-mono font-semibold break-all">
                  {step.zone === "." ? "Root" : step.zone}
                </p>
                <Step step={step} type={trace.type} />
              </li>
            ))}
          </ol>
          <RawOutput text={trace.raw} label="dig +trace output" />
          {desktop ? (
            <p className="text-muted-foreground text-xs">Traced from this device.</p>
          ) : (
            <>
              <p className="text-muted-foreground text-xs">Traced from {trace.from}.</p>
              <ProbeNote measurementId={trace.measurementId} />
            </>
          )}
        </>
      )}
    </OnDemand>
  )
}

function Step({ step, type }: { step: TraceStep; type: string }) {
  const shown = step.servers.slice(0, 4)
  return (
    <div className="min-w-0 space-y-0.5">
      {step.kind === "referral" && (
        <p className="text-pretty">
          Sends <span className="font-mono break-all">{step.child}</span> to{" "}
          {shown.map((server, index) => (
            <span key={server}>
              {index > 0 && ", "}
              <Entity value={server} />
            </span>
          ))}
          {step.servers.length > shown.length && ` and ${step.servers.length - shown.length} more`}
          {step.signed && ", and vouches for its DNSSEC key"}.
        </p>
      )}
      {step.kind === "answer" &&
        step.records.map((record, index) => (
          <p key={index} className="font-mono break-all">
            {record.type} {readRecord(record.type, record.data).text}{" "}
            <span className="text-muted-foreground font-sans">TTL {ttlText(record.ttl)}</span>
          </p>
        ))}
      {["empty", "lame", "failed"].includes(step.kind) && (
        <p>
          {step.status !== "NOERROR"
            ? `Answers ${step.status}.`
            : step.kind === "lame"
              ? "Only points back up the tree, so it does not serve this zone."
              : `Answers, but has no ${type} record.`}
        </p>
      )}
      <p className="text-muted-foreground text-xs break-all">
        {step.server}
        {step.ms !== null && `, ${formatMs(step.ms)}`}
      </p>
    </div>
  )
}
