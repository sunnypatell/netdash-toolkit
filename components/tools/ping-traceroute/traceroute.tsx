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
import { PLACES } from "@/lib/net/globalping/locations"
import {
  lossMatters,
  traceFromHere,
  traceFromPlace,
  type PathHop,
  type PathReport,
  type PingProtocol,
} from "@/lib/net/ping"
import { nonPublicReason, parseHost, targetText } from "@/lib/net/target"
import { cn } from "@/lib/utils"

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
  const from = picked ?? (desktop ? HERE : "US")
  const [protocol, setProtocol] = useState<PingProtocol>("icmp")
  const [invalid, setInvalid] = useState<string | null>(null)

  const trace = useRun<[string], PathReport>(({ signal, update }, target) =>
    from === HERE
      ? traceFromHere(target, signal, update)
      : traceFromPlace(target, from, protocol, signal)
  )

  const start = (value: string) => {
    const target = parseHost(value)
    if (!target) return setInvalid("Enter a host name or an IP address, such as example.com.")
    const text = targetText(target)
    const reason = nonPublicReason(text)
    if (reason && from !== HERE) {
      return setInvalid(
        `${text} is a ${reason} address, so probes on the internet cannot reach it. ${
          desktop ? "Trace it from this device instead." : "The desktop app can."
        }`
      )
    }
    setInvalid(null)
    trace.run(text)
  }

  const { data } = trace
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
          <Select value={protocol} onValueChange={(value) => setProtocol(value as PingProtocol)}>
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
        {data && !trace.busy ? headline(data) : ""}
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
            title={trace.busy ? "Tracing" : headline(data)}
            description={`From ${data.from}`}
            aside={!trace.busy ? <CopyButton value={toText(data.hops)} label="path" /> : undefined}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 text-right">Hop</TableHead>
                  <TableHead>Router</TableHead>
                  <TableHead>Network</TableHead>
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
                    <TableCell>{hop.asn && <Entity value={`AS${hop.asn}`} />}</TableCell>
                    <TableCell
                      className={cn(
                        "tabular text-right font-mono",
                        lossMatters(data.hops, index) ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {hop.ip ? `${Math.round(hop.loss)}%` : ""}
                    </TableCell>
                    <TableCell className="text-right">
                      {hop.ip ? <Latency ms={hop.avg} max={slowest} /> : null}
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
    </>
  )
}

function headline(report: PathReport): string {
  const last = report.hops.findLast((hop) => hop.ip !== null)
  if (report.reached) return `Reached in ${report.hops.length} hops`
  return last ? `Replies stop after hop ${last.hop}` : "No router replied"
}

function toText(hops: readonly PathHop[]): string {
  return hops
    .map((hop) =>
      [
        hop.hop,
        hop.ip ?? "*",
        hop.name ?? "",
        hop.asn ? `AS${hop.asn}` : "",
        hop.avg === null ? "no reply" : `${hop.avg.toFixed(1)} ms`,
        `${Math.round(hop.loss)}% loss`,
      ].join("\t")
    )
    .join("\n")
}
