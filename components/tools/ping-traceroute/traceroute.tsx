"use client"

import { useState } from "react"
import { Latency } from "@/components/net/latency"
import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { CopyButton } from "@/components/ui/copy-button"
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
import { useIsElectron } from "@/components/use-is-electron"
import { toCsv } from "@/lib/csv"
import { PLACES } from "@/lib/net/globalping/locations"
import {
  lossMatters,
  readPingTarget,
  traceFromHere,
  traceFromPlace,
  traceText,
  type PathHop,
  type PathReport,
  type PingProtocol,
} from "@/lib/net/ping"
import { formatMs } from "@/lib/net/globalping/results"
import { nonPublicReason } from "@/lib/net/target"
import { cn } from "@/lib/utils"

interface Trace extends PathReport {
  host: string
}

const HERE = "here"
const EXAMPLES = ["example.com", "github.com", "9.9.9.9"]

export default function TraceroutePanel({
  host,
  onHostChange,
}: {
  host: string
  onHostChange: (host: string) => void
}) {
  const desktop = useIsElectron()
  const [picked, setPicked] = useState<string | null>(null)
  const [chosen, setChosen] = useState<PingProtocol | null>(null)
  const [invalid, setInvalid] = useState<string | null>(null)

  const asIs = readPingTarget(host)
  const trace = useRun<[target: string, from: string, protocol: PingProtocol], Trace>(
    async ({ signal, update }, target, from, protocol) => {
      const named = (report: PathReport) => ({ ...report, host: target })
      return named(
        from === HERE
          ? await traceFromHere(target, signal, (report) => update(named(report)))
          : await traceFromPlace(target, from, protocol, signal)
      )
    },
    {
      name: "ping-traceroute/traceroute",
      input: asIs && [asIs.host, HERE, "icmp"],
      // the rest is not in the address, so the pickers take it from the answer
      by: (target) => target,
      worth: ({ hops }) => hops.length > 0,
    }
  )
  const from = picked ?? trace.asked?.[1] ?? (desktop ? HERE : "US")
  const protocol = chosen ?? trace.asked?.[2] ?? "icmp"

  const start = (value: string) => {
    const target = readPingTarget(value)
    if (!target) return setInvalid("Enter a host name or an IP address, such as example.com.")
    if (target.hidden && from !== HERE) {
      return setInvalid(
        `${target.hidden}, so probes on the internet cannot reach it. ${
          desktop ? "Trace it from this device instead." : "The desktop app can."
        }`
      )
    }
    setInvalid(null)
    trace.run(target.host, from, protocol)
  }

  const { data } = trace
  const headline = data && !trace.busy ? traceText(data, data.host, trace.at !== null) : ""
  const slowest = Math.max(0, ...(data?.hops ?? []).map((hop) => hop.avg ?? 0))

  return (
    <div className="space-y-6">
      <TargetForm
        label="Host name or IP address"
        value={host}
        onChange={(value) => {
          onHostChange(value)
          setInvalid(null)
        }}
        onRun={start}
        onStop={trace.stop}
        busy={trace.busy}
        runLabel="Trace"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
      >
        <Select value={from} onValueChange={setPicked}>
          <SelectTrigger className="h-10 w-auto" aria-label="Trace from">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {desktop && <SelectItem value={HERE}>From this device</SelectItem>}
            {PLACES.map((place) => (
              <SelectItem key={place.code} value={place.code}>
                From {place.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {from !== HERE && (
          <Select value={protocol} onValueChange={(value) => setChosen(value as PingProtocol)}>
            <SelectTrigger className="h-10 w-auto" aria-label="Protocol">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="icmp">ICMP</SelectItem>
              <SelectItem value="tcp">TCP 443</SelectItem>
            </SelectContent>
          </Select>
        )}
      </TargetForm>

      <p role="status" className="sr-only">
        {headline}
      </p>

      {trace.error !== null && <RunError error={trace.error} onRetry={() => start(host)} />}

      {!data && !trace.busy && trace.error === null && (
        <EmptyResult>
          Every router between the probe and the host, with its network, loss and round-trip time.
        </EmptyResult>
      )}

      {trace.busy && !data && <LoadingRows rows={8} label={`Tracing the path to ${host}`} />}

      {data && (
        <div className="space-y-4">
          <Section
            title={headline || `Tracing ${data.host}`}
            description={`From ${data.from}`}
            aside={
              !trace.busy ? (
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton value={toText(data)} label="path" />
                  <SaveReport
                    name={`Traceroute ${data.host}`}
                    summary={headline}
                    text={() => `From ${data.from}`}
                    table={() =>
                      toCsv(
                        ["Hop", "Address", "Name", "Network", "Average", "Packets"],
                        data.hops.map(cellsOf)
                      )
                    }
                    query={{ host: data.host }}
                  />
                </div>
              ) : undefined
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 text-right">Hop</TableHead>
                  <TableHead>Router</TableHead>
                  <TableHead className="hidden sm:table-cell">Network</TableHead>
                  <TableHead className="text-right">Loss</TableHead>
                  <TableHead className="text-right">Average</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.hops.map((hop, index) => (
                  <TableRow key={hop.hop}>
                    <TableCell className="tabular text-muted-foreground text-right font-mono">
                      {hop.hop}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <HopAddress hop={hop} />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {hop.asn && <Entity value={`AS${hop.asn}`} />}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "tabular text-right font-mono",
                        lossMatters(data.hops, index) ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {hop.ip ? `${Math.round(hop.loss)}%` : ""}
                    </TableCell>
                    <TableCell className="text-right">
                      {hop.ip && hop.avg !== null && <Latency ms={hop.avg} max={slowest} />}
                      {hop.ip && hop.avg === null && (
                        <span className="text-muted-foreground text-sm">Not timed</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
          {!trace.busy && (
            <>
              <p className="text-muted-foreground max-w-prose text-sm text-pretty">
                A router that skips replies is not a fault: many ignore probes or answer them last.
                Loss only counts when it carries on to the end of the path, and only that is shown
                in red.
              </p>
              {data.raw && <RawOutput text={data.raw} />}
              {data.id && <ProbeNote measurementId={data.id} />}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function HopAddress({ hop }: { hop: PathHop }) {
  if (!hop.ip) return <span className="text-muted-foreground">No reply</span>
  const isPublic = nonPublicReason(hop.ip) === null
  return (
    <>
      {isPublic ? <Entity value={hop.ip} /> : <span className="font-mono">{hop.ip}</span>}
      {hop.name && (
        <span className="text-muted-foreground block text-xs break-all">{hop.name}</span>
      )}
      {/* the network column has no room on a phone */}
      {hop.asn && (
        <span className="block text-xs sm:hidden">
          <Entity value={`AS${hop.asn}`} />
        </span>
      )}
    </>
  )
}

const cellsOf = (hop: PathHop) => [
  hop.hop,
  hop.ip ?? "*",
  hop.name ?? "",
  hop.asn ? `AS${hop.asn}` : "",
  hop.avg !== null ? formatMs(hop.avg) : hop.ip ? "not timed" : "no reply",
  hop.ip ? `${Math.round(hop.loss)}% loss` : "",
]

const toText = ({ host, from, hops }: Trace) =>
  [`traceroute ${host} from ${from}`, ...hops.map((hop) => cellsOf(hop).join("\t"))].join("\n")
