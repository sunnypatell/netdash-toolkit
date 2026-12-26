"use client"

import { useState } from "react"
import { Latency, LatencyLegend } from "@/components/net/latency"
import { Entity } from "@/components/net/entity"
import { PlacePicker } from "@/components/net/place-picker"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TargetForm } from "@/components/net/target-form"
import { usePlaces } from "@/components/net/use-places"
import { useRun } from "@/components/net/use-run"
import { WorldMap } from "@/components/net/world-map"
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
import { formatMs } from "@/lib/net/globalping/results"
import { missingPlaces, placeName } from "@/lib/net/globalping/locations"
import {
  pingFromHere,
  pingFromPlaces,
  summarizePing,
  type PingProtocol,
  type PingRow,
} from "@/lib/net/ping"
import { nonPublicReason, parseHost, targetText } from "@/lib/net/target"

interface PingResult {
  host: string
  rows: PingRow[]
  asked: readonly string[]
  measurementId?: string
}

const EXAMPLES = ["example.com", "1.1.1.1", "wikipedia.org"]

export default function PingPanel({
  host,
  onHostChange,
}: {
  host: string
  onHostChange: (host: string) => void
}) {
  const desktop = useIsElectron()
  const { codes, setCodes } = usePlaces("quick")
  const [protocol, setProtocol] = useState<PingProtocol>("icmp")
  const [invalid, setInvalid] = useState<string | null>(null)

  const ping = useRun<[string, number], PingResult>(async ({ signal, update }, target, port) => {
    // a private address only means something from inside the network it is on
    const world = nonPublicReason(target) === null
    let here: PingRow[] = []
    let there: PingRow[] = []
    const asked = world ? codes : []
    const publish = () => update({ host: target, rows: [...here, ...there], asked })

    const [local, remote] = await Promise.allSettled([
      desktop
        ? pingFromHere(target, signal, (row) => {
            here = [row]
            publish()
          })
        : Promise.resolve(null),
      world
        ? pingFromPlaces({ host: target, places: codes, protocol, port }, signal, (rows) => {
            there = rows
            publish()
          })
        : Promise.resolve(null),
    ])
    const failure = [local, remote].find((result) => result.status === "rejected")
    here = local.status === "fulfilled" && local.value ? [local.value] : []
    there = remote.status === "fulfilled" && remote.value ? remote.value.rows : []
    if (failure && here.length + there.length === 0) throw failure.reason
    return {
      host: target,
      rows: [...here, ...there],
      asked,
      measurementId: remote.status === "fulfilled" ? remote.value?.id : undefined,
    }
  })

  const start = (value: string) => {
    const target = parseHost(value)
    if (!target) return setInvalid("Enter a host name or an IP address, such as example.com.")
    const text = targetText(target)
    const reason = nonPublicReason(text)
    if (reason && !desktop) {
      return setInvalid(
        `${text} is a ${reason} address, so probes on the internet cannot reach it. The desktop app can.`
      )
    }
    setInvalid(null)
    ping.run(text, target.port ?? 443)
  }

  const { data } = ping
  const rows = data ? [...data.rows].sort((a, b) => (a.avg ?? Infinity) - (b.avg ?? Infinity)) : []
  const summary = summarizePing(rows)
  const slowest = summary.slowest?.avg ?? undefined
  const missing = data && !ping.busy ? missingPlaces(data.asked, countriesOf(rows)) : []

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
        onStop={ping.stop}
        busy={ping.busy}
        runLabel="Ping"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
      >
        <PlacePicker codes={codes} onChange={setCodes} disabled={ping.busy} />
        <Select value={protocol} onValueChange={(value) => setProtocol(value as PingProtocol)}>
          <SelectTrigger className="h-10 w-auto" aria-label="Protocol">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="icmp">ICMP</SelectItem>
            <SelectItem value="tcp">TCP 443</SelectItem>
          </SelectContent>
        </Select>
      </TargetForm>

      {/* always mounted, because a live region that arrives with its text is often not read */}
      <p role="status" className="sr-only">
        {data && !ping.busy ? spokenSummary(data.host, summary) : ""}
      </p>

      {ping.error !== null && <RunError error={ping.error} onRetry={() => start(host)} />}

      {!data && !ping.busy && ping.error === null && (
        <EmptyResult>
          Round-trip time and packet loss from every place you pick, on a map and in a table.
        </EmptyResult>
      )}

      {(data || ping.busy) && (
        <div className="space-y-6">
          <p className="text-lg text-pretty">
            {ping.busy || summary.total === 0 ? (
              <>Pinging {data?.host ?? host}</>
            ) : summary.answered === 0 ? (
              <>
                <strong>No reply</strong> from {data?.host}. It may be down, or it may simply ignore
                ping: try TCP 443.
              </>
            ) : (
              <>
                <strong>{data?.host}</strong> answers{" "}
                {summary.answered === summary.total
                  ? `from ${summary.total === 1 ? "the one place" : `all ${summary.total} places`}`
                  : `from ${summary.answered} of ${summary.total} places`}
                , median <strong className="tabular font-mono">{formatMs(summary.median)}</strong>.
              </>
            )}
          </p>

          <div className="grid gap-8 xl:grid-cols-2">
            <div className="space-y-3">
              <WorldMap
                label={`Map of ${rows.length} probes pinging ${data?.host ?? host}, coloured by latency. The table lists every value.`}
                points={rows.flatMap((row) =>
                  row.latitude === undefined || row.longitude === undefined || row.pending
                    ? []
                    : [
                        {
                          id: row.id,
                          label: row.from,
                          latitude: row.latitude,
                          longitude: row.longitude,
                          ms: row.avg,
                        },
                      ]
                )}
              />
              <LatencyLegend />
            </div>

            <Section
              title="By place"
              aside={
                !ping.busy && rows.length > 0 ? (
                  <CopyButton value={toText(data?.host ?? "", rows)} label="results" />
                ) : undefined
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>From</TableHead>
                    <TableHead className="text-right">Loss</TableHead>
                    <TableHead className="text-right">Average</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-normal">
                        <span className="font-medium">{row.from}</span>
                        <span className="text-muted-foreground block text-xs">{row.network}</span>
                      </TableCell>
                      <TableCell className="tabular text-right font-mono">
                        {row.loss === null ? "" : `${Math.round(row.loss)}%`}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.pending ? (
                          <span className="text-muted-foreground text-sm">Waiting</span>
                        ) : row.failure ? (
                          <span className="text-destructive text-sm">{row.failure}</span>
                        ) : (
                          <Latency ms={row.avg} max={slowest} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
          </div>

          {!ping.busy && summary.anycast && (
            <p className="text-muted-foreground max-w-prose text-sm text-pretty">
              Every place gets an answer in under 30 ms, so this address is anycast: each probe
              reaches a nearby copy, and no single number tells you where the server is.
            </p>
          )}
          {missing.length > 0 && (
            <p className="text-muted-foreground text-sm">
              No probe was free in {missing.map(placeName).join(", ")}.
            </p>
          )}
          {!ping.busy && data && (
            <div className="space-y-3">
              {rows[0]?.ip && (
                <p className="text-sm">
                  Answering address: <Entity value={rows[0].ip} />
                </p>
              )}
              <RawOutput
                text={rows
                  .filter((row) => row.raw)
                  .map((row) => `# ${row.from}, ${row.network}\n${row.raw}`)
                  .join("\n\n")}
              />
              {data.asked.length > 0 && <ProbeNote measurementId={data.measurementId} />}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const spokenSummary = (host: string, summary: ReturnType<typeof summarizePing>) =>
  summary.answered === 0
    ? `No reply from ${host}.`
    : `${host} answers from ${summary.answered} of ${summary.total} places, median ${formatMs(summary.median)}.`

function countriesOf(rows: readonly PingRow[]) {
  return rows.flatMap((row) =>
    row.latitude === undefined ? [] : [{ probe: { country: row.id.split("-")[0] } }]
  )
}

function toText(host: string, rows: readonly PingRow[]): string {
  const lines = rows.map((row) =>
    [
      row.from,
      row.network,
      row.failure ?? (row.avg === null ? "no reply" : `${row.avg.toFixed(1)} ms`),
      row.loss === null ? "" : `${Math.round(row.loss)}% loss`,
    ].join("\t")
  )
  return [`ping ${host}`, ...lines].join("\n")
}
