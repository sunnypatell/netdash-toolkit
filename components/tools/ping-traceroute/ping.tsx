"use client"

import { useState } from "react"
import { AppLink } from "@/components/app-link"
import { Latency, LatencyLegend } from "@/components/net/latency"
import { Entity } from "@/components/net/entity"
import { PlacePicker } from "@/components/net/place-picker"
import { ProbeNote } from "@/components/net/probe-note"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { TargetForm } from "@/components/net/target-form"
import { usePlaces } from "@/components/net/use-places"
import { useRun } from "@/components/net/use-run"
import { WorldMap } from "@/components/net/world-map"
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
import { formatMs } from "@/lib/net/globalping/results"
import { missingPlaces, placeName } from "@/lib/net/globalping/locations"
import {
  pingFromHere,
  pingFromPlaces,
  pingOutcome,
  pingText,
  readPingTarget,
  summarizePing,
  type PingAsk,
  type PingProtocol,
  type PingRow,
} from "@/lib/net/ping"
import { nonPublicReason } from "@/lib/net/target"
import { factText } from "@/lib/projects/saved-report"
import { cn } from "@/lib/utils"

interface PingResult extends PingAsk {
  rows: PingRow[]
  asked: readonly string[]
  measurementId?: string
  // why the probes gave nothing, when this device still has an answer
  probesFailed?: unknown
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
  const [chosen, setChosen] = useState<PingProtocol | null>(null)
  const [invalid, setInvalid] = useState<string | null>(null)

  const asIs = readPingTarget(host)
  const ping = useRun<[PingAsk, number], PingResult>(
    async ({ signal, update }, ask, port) => {
      const { host: target, protocol, world } = ask
      let here: PingRow[] = []
      let there: PingRow[] = []
      const asked = world ? codes : []
      const publish = () => update({ ...ask, rows: [...here, ...there], asked })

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
      // the world answered and this device did not, which is the finding
      if (local.status === "rejected") here = [failedHere(local.reason)]
      return {
        ...ask,
        rows: [...here, ...there],
        asked,
        ...(remote.status === "fulfilled"
          ? { measurementId: remote.value?.id }
          : { probesFailed: remote.reason }),
      }
    },
    {
      name: "ping-traceroute/ping",
      input: asIs && [
        { host: asIs.host, protocol: "icmp", world: asIs.hidden === null },
        asIs.port ?? 443,
      ],
      // the protocol is not in the address, so the picker takes it from the answer
      by: (ask, port) => [ask.host, port, ask.world && codes],
      worth: ({ rows, probesFailed }) =>
        probesFailed === undefined && rows.some((row) => !row.failure),
    }
  )
  const protocol = chosen ?? ping.asked?.[0].protocol ?? "icmp"

  const start = (value: string) => {
    const target = readPingTarget(value)
    if (!target) return setInvalid("Enter a host name or an IP address, such as example.com.")
    if (target.hidden && !desktop) {
      return setInvalid(
        `${target.hidden}, so probes on the internet cannot reach it. The desktop app can.`
      )
    }
    setInvalid(null)
    ping.run({ host: target.host, protocol, world: target.hidden === null }, target.port ?? 443)
  }

  const { data } = ping
  const failure = ping.error ?? data?.probesFailed ?? null
  const rows = data ? [...data.rows].sort((a, b) => (a.avg ?? Infinity) - (b.avg ?? Infinity)) : []
  const summary = summarizePing(rows)
  const outcome = data && !ping.busy ? pingOutcome(data, rows, ping.at !== null) : null
  const slowest = summary.slowest?.avg ?? undefined
  const addresses = [...new Set(rows.flatMap((row) => row.ip ?? []))]
  const world = data?.world ?? !asIs?.hidden
  const points = rows.flatMap((row) =>
    row.latitude === undefined || row.longitude === undefined || row.pending || row.failure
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
  )
  const missing =
    data && !ping.busy && data.probesFailed === undefined
      ? missingPlaces(data.asked, countriesOf(rows))
      : []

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
        <Select value={protocol} onValueChange={(value) => setChosen(value as PingProtocol)}>
          <SelectTrigger className="h-10 w-auto" aria-label="Protocol">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="icmp">ICMP</SelectItem>
            <SelectItem value="tcp">TCP {asIs?.port ?? 443}</SelectItem>
          </SelectContent>
        </Select>
      </TargetForm>

      {/* always mounted, because a live region that arrives with its text is often not read */}
      <p role="status" className="sr-only">
        {outcome ? pingText(outcome) : ""}
      </p>

      {failure !== null && <RunError error={failure} onRetry={() => start(host)} />}

      {!data && !ping.busy && ping.error === null && (
        <EmptyResult>
          Round-trip time and packet loss from every place you pick, on a map and in a table.
        </EmptyResult>
      )}

      {(data || ping.busy) && (
        <div className="space-y-6">
          <p className="text-lg text-pretty break-words">
            {outcome ? (
              <>
                <strong>{outcome.strong}</strong>
                {outcome.rest}
                {outcome.ms !== null && (
                  <>
                    <strong className="tabular font-mono">{formatMs(outcome.ms)}</strong>.
                  </>
                )}{" "}
                {outcome.after}{" "}
                {outcome.scan && data && (
                  <AppLink
                    href={`/tools/port-scanner/?host=${encodeURIComponent(data.host)}`}
                    className="text-link underline-offset-4 hover:underline"
                  >
                    Scan its ports
                  </AppLink>
                )}
              </>
            ) : (
              <>Pinging {data?.host ?? host}</>
            )}
          </p>

          <div className={cn("grid gap-8", world && "xl:grid-cols-2")}>
            {world && (
              <div className="space-y-3">
                <WorldMap
                  label={`Map of ${points.length} probes pinging ${data?.host ?? host}, coloured by latency. The table lists every value.`}
                  points={points}
                />
                <LatencyLegend />
              </div>
            )}

            <Section
              title={world ? "By place" : "From this device"}
              aside={
                data && outcome && rows.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyButton value={toText(data.host, rows)} label="results" />
                    <SaveReport
                      name={`Ping ${data.host}`}
                      summary={pingText(outcome)}
                      text={() => factText([["Resolved to", addresses.join(", ")]])}
                      table={() =>
                        toCsv(["From", "Network", "Average", "Packets"], rows.map(cellsOf))
                      }
                      query={{ host: data.host }}
                    />
                  </div>
                ) : undefined
              }
            >
              {!world && rows.length === 1 && !rows[0].failure ? (
                <Facts items={factsOf(rows[0])} />
              ) : (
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
                          {row.pending && row.avg === null ? (
                            <span className="text-muted-foreground text-sm">
                              {ping.busy ? "Waiting" : "Not finished"}
                            </span>
                          ) : row.failure ? (
                            <span className="text-destructive text-sm whitespace-normal">
                              {row.failure}
                            </span>
                          ) : (
                            <Latency ms={row.avg} max={slowest} />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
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
              {addresses.some((ip) => ip !== data.host) && (
                <p className="flex flex-wrap gap-x-3 text-sm">
                  Resolved to
                  {addresses.map((ip) =>
                    nonPublicReason(ip) === null ? (
                      <Entity key={ip} value={ip} />
                    ) : (
                      <span key={ip} className="font-mono">
                        {ip}
                      </span>
                    )
                  )}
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

const failedHere = (reason: unknown): PingRow => ({
  id: "device",
  from: "This device",
  network: "ICMP from the desktop app",
  avg: null,
  min: null,
  max: null,
  loss: null,
  failure: reason instanceof Error ? reason.message : "The ping did not run.",
})

// one place has nothing to compare with, so its own spread is what is left to show
const factsOf = ({ loss, sent, min, avg, max }: PingRow): Fact[] => [
  ...(loss === null
    ? []
    : [{ label: "Loss", value: `${Math.round(loss)}% of ${sent} pings`, mono: true }]),
  ...(avg === null
    ? []
    : [
        { label: "Fastest", value: formatMs(min), mono: true },
        { label: "Average", value: formatMs(avg), mono: true },
        { label: "Slowest", value: formatMs(max), mono: true },
      ]),
]

function countriesOf(rows: readonly PingRow[]) {
  return rows.flatMap((row) =>
    row.latitude === undefined ? [] : [{ probe: { country: row.id.split("-")[0] } }]
  )
}

const cellsOf = (row: PingRow) => [
  row.from,
  row.network,
  row.failure ??
    (row.avg !== null ? `${row.avg.toFixed(1)} ms` : row.pending ? "not finished" : "no reply"),
  row.loss === null ? "" : `${Math.round(row.loss)}% loss`,
]

const toText = (host: string, rows: readonly PingRow[]) =>
  [`ping ${host}`, ...rows.map((row) => cellsOf(row).join("\t"))].join("\n")
