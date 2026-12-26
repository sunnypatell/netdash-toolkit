"use client"

import { toast } from "sonner"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useStoredHere } from "@/components/use-is-electron"
import { formatMs } from "@/lib/net/globalping/results"
import { formatMbps, trendSentence, type SpeedRecord } from "@/lib/net/speed"
import { LineChart } from "./charts"
import { saveHistory } from "./use-history"

const when = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
})

export function History({ runs }: { runs: readonly SpeedRecord[] }) {
  const storedHere = useStoredHere()
  if (runs.length === 0) return null

  const clear = () => {
    const removed = [...runs]
    saveHistory([])
    toast("Past runs cleared", { action: { label: "Undo", onClick: () => saveHistory(removed) } })
  }

  const oldestFirst = [...runs].reverse()
  const trend = trendSentence(runs)
  return (
    <Section
      title="Past runs"
      description={`Kept ${storedHere} only, the last 20.`}
      aside={
        <Button type="button" variant="ghost" size="sm" onClick={clear}>
          Clear past runs
        </Button>
      }
    >
      <div className="grid gap-x-10 gap-y-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead className="text-right">Download</TableHead>
              <TableHead className="text-right">Upload</TableHead>
              <TableHead className="text-right">Latency</TableHead>
              <TableHead>Grade</TableHead>
              <TableHead>Provider</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.at}>
                <TableCell>{when.format(run.at)}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {formatMbps(run.download)}
                </TableCell>
                <TableCell className="tabular text-right font-mono">
                  {formatMbps(run.upload)}
                </TableCell>
                <TableCell className="tabular text-right font-mono">{formatMs(run.idle)}</TableCell>
                <TableCell className="font-mono">{run.grade ?? "-"}</TableCell>
                <TableCell className="text-muted-foreground">
                  {run.network ?? run.server ?? "-"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {runs.length > 2 && (
          <div className="space-y-3">
            <LineChart
              title="Download, run by run"
              points={oldestFirst.map((run, x) => ({ x, y: run.download }))}
              width={runs.length - 1}
              label={`Download speed over the last ${runs.length} runs. The table lists every value.`}
              valueText={formatMbps}
              pointText={({ x, y }) => `${when.format(oldestFirst[x].at)}, ${formatMbps(y)}`}
              start={when.format(oldestFirst[0].at)}
              end="latest"
            />
            {trend && <p className="text-sm text-pretty">{trend}</p>}
          </div>
        )}
      </div>
    </Section>
  )
}
