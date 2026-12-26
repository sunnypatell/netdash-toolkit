"use client"

import { CircleCheck, CircleMinus, CircleX } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { RawOutput } from "@/components/net/raw-output"
import { Facts, Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { Answer } from "@/components/ui/answer"
import { formatMs } from "@/lib/net/globalping/results"
import {
  PLANS,
  SPEED_HOST,
  formatData,
  formatMbps,
  loadSentence,
  needsQueueFix,
  sampleRows,
  serverName,
  summarize,
  usesFor,
  verdict,
  type SpeedRun,
  type Summary,
  type UseLevel,
} from "@/lib/net/speed"
import { cn } from "@/lib/utils"
import { LatencyChart, SpeedChart } from "./charts"

const LEVELS: Record<UseLevel, { icon: typeof CircleCheck; tone: string; label: string }> = {
  good: { icon: CircleCheck, tone: "text-success", label: "Good" },
  limited: { icon: CircleMinus, tone: "text-warning", label: "Limited" },
  poor: { icon: CircleX, tone: "text-destructive", label: "Not enough" },
}

export function Results({ run, busy }: { run: SpeedRun; busy: boolean }) {
  const summary = summarize(run)
  const uses = busy ? [] : usesFor(summary)
  const stopped = !busy && run.phase !== "done"

  return (
    <div className="space-y-8">
      {!busy && uses.length > 0 && (
        <div className="space-y-2">
          <Answer spoken={`${figures(summary)} ${verdict(uses)}`}>
            <strong>{figures(summary)}</strong> {verdict(uses)}
          </Answer>
          <Notes run={run} summary={summary} stopped={stopped} />
        </div>
      )}

      <Figures run={run} summary={summary} busy={busy} />

      {!busy && uses.length > 0 && (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
          <Section title="What it is good for">
            <ul className="divide-y">
              {uses.map((use) => {
                const { icon: Icon, tone, label } = LEVELS[use.level]
                return (
                  <li key={use.id} className="flex gap-3 py-2.5 text-sm first:pt-0">
                    <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="font-medium">
                        {use.label}: <span className={tone}>{label}</span>
                      </p>
                      <p className="text-muted-foreground text-pretty">{use.detail}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          </Section>
          <Section title="Under load">
            <UnderLoad run={run} summary={summary} stopped={stopped} />
          </Section>
        </div>
      )}

      {run.idle.length > 0 && <Samples run={run} busy={busy} />}

      {!busy && (
        <div className="space-y-3">
          <RawOutput
            label="Every sample"
            text={sampleRows(run)
              .map((row) => row.join("\t"))
              .join("\n")}
          />
          <SourceNote source={SPEED_HOST} href={`https://${SPEED_HOST}`} at={run.at}>
            Used about {formatData(summary.bytes)} in {Math.round(run.ms / 1000)} s. Cloudflare sees
            your IP address, as any site you visit does. The result stays on this device.
          </SourceNote>
        </div>
      )}
    </div>
  )
}

function figures(s: Summary): string {
  const side = (mbps: number | null, atLeast: boolean, way: string) =>
    mbps === null ? null : `${atLeast ? "at least " : ""}${formatMbps(mbps)} ${way}`
  const parts = [
    side(s.download, s.downloadAtLeast, "down"),
    side(s.upload, s.uploadAtLeast, "up"),
  ].filter((part) => part !== null)
  if (parts.length === 0) return `${formatMs(s.idle)} latency.`
  const text = parts.join(", ")
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}

function Notes({ run, summary, stopped }: { run: SpeedRun; summary: Summary; stopped: boolean }) {
  const notes = [
    stopped &&
      `The run ended during the ${run.phase} test, so this is incomplete and is not kept below.`,
    !stopped &&
      (summary.downloadAtLeast || summary.uploadAtLeast) &&
      (run.plan === "quick"
        ? "This link got through the quick test's data in under a second, so it may be faster than shown. The full test measures it properly."
        : "This link got through the test data in under a second, so it may be faster than shown."),
    run.hidden &&
      "This tab was in the background for part of the test. Browsers slow hidden tabs, so the numbers may read low.",
  ].filter((note) => typeof note === "string")
  return notes.map((note) => (
    <p key={note} className="text-muted-foreground max-w-prose text-sm text-pretty">
      {note}
    </p>
  ))
}

function Figures({ run, summary, busy }: { run: SpeedRun; summary: Summary; busy: boolean }) {
  const items = [
    {
      label: "Download",
      value: run.phase === "download" && busy ? null : summary.download,
      format: formatMbps,
    },
    {
      label: "Upload",
      value: run.phase === "upload" && busy ? null : summary.upload,
      format: formatMbps,
    },
    { label: "Latency", value: summary.idle, format: formatMs },
    { label: "Jitter", value: summary.jitter, format: formatMs },
  ]
  const { server } = run
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y py-4 sm:grid-cols-4">
        {items.map(({ label, value, format }) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="stat mt-0.5">{format(value)}</dd>
          </div>
        ))}
      </dl>
      {server && (
        <Facts
          items={[
            { label: "Test server", value: `Cloudflare, ${serverName(server)}` },
            ...(server.network
              ? [
                  {
                    label: "Your provider",
                    value: (
                      <>
                        {server.network}{" "}
                        {server.asn !== null && <Entity value={`AS${server.asn}`} />}
                      </>
                    ),
                  },
                ]
              : []),
            ...(server.ipVersion
              ? [{ label: "Connected over", value: `IPv${server.ipVersion}` }]
              : []),
          ]}
        />
      )}
    </div>
  )
}

function UnderLoad({
  run,
  summary,
  stopped,
}: {
  run: SpeedRun
  summary: Summary
  stopped: boolean
}) {
  const sentence = loadSentence(summary)
  if (!sentence) {
    return (
      <p className="text-muted-foreground text-sm text-pretty">
        {stopped
          ? "The run ended before latency under load could be measured."
          : `The transfers were too short to show how latency holds up on a busy link.${
              run.plan === "quick" ? " Run the full test for a bufferbloat grade." : ""
            }`}
      </p>
    )
  }
  return (
    <div className="flex items-start gap-4">
      <p className="text-center">
        <span className="stat block text-4xl">{summary.grade}</span>
        <span className="text-muted-foreground text-xs">bufferbloat</span>
      </p>
      <div className="min-w-0 space-y-2 text-sm">
        <p className="text-pretty">{sentence}</p>
        {needsQueueFix(summary.grade) && (
          <p className="text-muted-foreground text-pretty">
            Smart queue management on the router fixes most of this. Look for SQM, CAKE or FQ-CoDel
            in its settings and set it to about 90% of the speeds above.
          </p>
        )}
      </div>
    </div>
  )
}

function Samples({ run, busy }: { run: SpeedRun; busy: boolean }) {
  const maxMs = busy ? PLANS[run.plan].maxMs : 0
  const groups = [
    { label: "Idle", values: run.idle },
    { label: "Downloading", values: run.download?.latency ?? [] },
    { label: "Uploading", values: run.upload?.latency ?? [] },
  ]
  return (
    <Section
      title="Samples"
      description="Speeds are the 90th percentile of quarter-second samples, which leaves out the slow start and brief stalls. Latency is the median round trip without the time Cloudflare spent answering."
    >
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-3">
        <LatencyChart groups={groups} />
        {run.download && <SpeedChart title="Download" load={run.download} maxMs={maxMs} />}
        {run.upload && <SpeedChart title="Upload" load={run.upload} maxMs={maxMs} />}
      </div>
    </Section>
  )
}
