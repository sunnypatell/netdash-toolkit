"use client"

import { useSyncExternalStore } from "react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { AlertCircle, Gauge, Share2 } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Progress } from "@/components/ui/progress"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  PLANS,
  PLAN_IDS,
  SAMPLE_COLUMNS,
  describeSpeedError,
  formatData,
  formatMbps,
  median,
  planBytes,
  recordOf,
  resultText,
  sampleRows,
  summarize,
  type PlanId,
  type SpeedRecord,
  type SpeedRun,
} from "@/lib/net/speed"
import { formatMs } from "@/lib/net/globalping/results"
import { History } from "./history"
import { Results } from "./results"
import { measureSpeed } from "./run"
import { addToHistory, useHistory } from "./use-history"

const never = () => () => {}

// a phone on mobile data, or a browser told to save data, starts on the small test
function savesData(): boolean {
  const link = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } })
    .connection
  return link?.saveData === true || link?.type === "cellular"
}

const canShare = () => typeof navigator.share === "function"

export function SpeedTest() {
  const [size, setSize] = useQueryState(
    "size",
    parseAsStringLiteral(PLAN_IDS).withOptions({ history: "replace" })
  )
  const thrifty = useSyncExternalStore(never, savesData, () => false)
  const shareable = useSyncExternalStore(never, canShare, () => false)
  const planId = size ?? (thrifty ? "quick" : "full")
  const history = useHistory()

  const test = useRun<[PlanId], SpeedRun>(async ({ signal, update }, id) => {
    const run = await measureSpeed(PLANS[id], signal, update)
    const record = recordOf(run)
    if (record) addToHistory(record)
    return run
  })
  const { data, busy, error } = test
  const measured = !busy && data !== null && (data.idle.length > 0 || data.download !== null)
  const report = measured ? resultText(data) : ""

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Gauge}
        title="Internet Speed Test"
        description="Download, upload, latency and how your connection behaves when it is busy"
        actions={
          measured && (
            <>
              <CopyButton value={report} label="result" variant="outline" />
              {shareable && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void navigator.share({ text: report }).catch(() => undefined)}
                >
                  <Share2 aria-hidden="true" />
                  Share
                </Button>
              )}
              <ExportMenu
                name="speed-test"
                formats={[
                  csvFormat(() => toCsv(SAMPLE_COLUMNS, sampleRows(data))),
                  jsonFormat(() => ({ summary: summarize(data), ...data })),
                ]}
              />
              <SaveReport
                name="Speed test"
                // its second and third lines are the download and the upload
                summary={report.split("\n").slice(1, 3).join(", ")}
                text={() => report}
              />
            </>
          )
        }
      />

      <div className="flex flex-col gap-x-10 gap-y-5 md:min-h-32 md:flex-row md:items-center">
        <Button
          type="button"
          variant={busy ? "outline" : "default"}
          className="h-16 w-full text-lg md:w-52"
          onClick={() => (busy ? test.stop() : test.run(planId))}
        >
          {busy ? "Stop" : data || error ? "Run again" : "Start test"}
        </Button>
        {busy ? (
          <Live run={data} />
        ) : (
          <PlanChoice value={planId} onChange={(id) => void setSize(id)} history={history} />
        )}
      </div>
      <p role="status" className="sr-only">
        {busy ? PHASE_TEXT[data?.phase ?? "latency"] : ""}
      </p>

      <div className="space-y-8">
        {error !== null && <Failure error={error} run={data} />}
        {data && (busy || measured) ? (
          <Results run={data} busy={busy} />
        ) : (
          !busy &&
          error === null &&
          history.length === 0 && (
            <EmptyResult>
              What your connection can do, what that is good for, and whether calls and games hold
              up while something else is using it.
            </EmptyResult>
          )
        )}
        <History runs={history} />
      </div>
    </div>
  )
}

const PHASE_TEXT: Record<SpeedRun["phase"], string> = {
  latency: "Measuring latency",
  download: "Measuring download",
  upload: "Measuring upload",
  done: "Finished",
}

function Live({ run }: { run: SpeedRun | null }) {
  const phase = run?.phase ?? "latency"
  const load = phase === "upload" ? run?.upload : phase === "download" ? run?.download : null
  const value =
    phase === "latency" ? formatMs(median(run?.idle ?? [])) : formatMbps(load?.live ?? null)
  const [figure, unit = ""] = value.split(" ")
  return (
    <div className="min-w-0 flex-1 space-y-3">
      <p className="text-muted-foreground text-sm">{PHASE_TEXT[phase]}</p>
      <p className="tabular font-mono text-6xl leading-none font-medium tracking-tight">
        {figure}
        <span className="text-muted-foreground ml-2 text-xl tracking-normal">{unit}</span>
      </p>
      <Progress
        value={Math.round((run?.progress ?? 0) * 100)}
        aria-label={PHASE_TEXT[phase]}
        className="h-1 max-w-md"
      />
    </div>
  )
}

const PLAN_TEXT: Record<PlanId, { label: string; detail: string }> = {
  quick: { label: "Quick", detail: "under 10 seconds" },
  full: { label: "Full", detail: "under 20 seconds. Slower links use less" },
}

function PlanChoice({
  value,
  onChange,
  history,
}: {
  value: PlanId
  onChange: (id: PlanId) => void
  history: readonly SpeedRecord[]
}) {
  return (
    <fieldset className="min-w-0 space-y-1">
      <legend className="mb-1 text-sm font-medium">Data to use</legend>
      {PLAN_IDS.map((id) => {
        const last = history.find((run) => run.plan === id)
        const { label, detail } = PLAN_TEXT[id]
        return (
          <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3 md:min-h-8">
            <input
              type="radio"
              name="speed-test-size"
              value={id}
              checked={value === id}
              onChange={() => onChange(id)}
              className="accent-primary focus-visible:ring-ring size-4 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
            />
            <span className="text-sm text-pretty">
              <span className="font-medium">{label}</span>
              <span className="text-muted-foreground ml-2">
                Up to {formatData(planBytes(PLANS[id]))}, {detail}.
                {last && last.bytes > 0 && ` Your last one used ${formatData(last.bytes)}.`}
              </span>
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}

function Failure({ error, run }: { error: unknown; run: SpeedRun | null }) {
  const { title, detail } = describeSpeedError(error, run)
  return (
    <div
      role="alert"
      className="border-destructive bg-destructive-surface flex items-start gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground mt-0.5 text-pretty">{detail}</p>
      </div>
    </div>
  )
}
