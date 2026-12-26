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
import {
  SUBDOMAIN_SOURCES,
  describeSourceError,
  sourceById,
  type SubdomainSource,
  type SubdomainSourceId,
} from "@/lib/net/providers/subdomains"

export interface SourceReport {
  id: SubdomainSourceId
  state: "waiting" | "ok" | "failed" | "stopped"
  names: number
  note?: string
  error?: unknown
}

function Outcome({ state, note, error }: SourceReport) {
  switch (state) {
    case "waiting":
      return <span className="text-muted-foreground">Waiting</span>
    case "stopped":
      return "Stopped before it answered"
    case "failed":
      return <span className="text-destructive">Failed: {describeSourceError(error)}</span>
    case "ok":
      return note ? `Partial: ${note}` : "Answered"
  }
}

export function Sources({
  reports,
  onAsk,
  busy,
}: {
  reports: readonly SourceReport[]
  onAsk: (sources: readonly SubdomainSource[]) => void
  busy: boolean
}) {
  const unasked = SUBDOMAIN_SOURCES.filter(
    (source) => !reports.some((report) => report.id === source.id)
  )
  return (
    <Section
      title="Sources"
      description="Each one only knows the names it has come across. A name missing here can still exist."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Source</TableHead>
            <TableHead className="text-right">Names</TableHead>
            <TableHead>Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reports.map((report) => {
            const { id, state, names } = report
            const source = sourceById(id)
            return (
              <TableRow key={id}>
                <TableCell className="align-top">
                  <a
                    href={source.home}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {source.label}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  <span className="text-muted-foreground block text-xs whitespace-normal">
                    {source.basis}
                  </span>
                </TableCell>
                <TableCell className="tabular text-right align-top font-mono">
                  {state === "ok" ? names.toLocaleString("en") : ""}
                </TableCell>
                <TableCell className="min-w-44 align-top whitespace-normal">
                  <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <Outcome {...report} />
                    {(state === "failed" || state === "stopped") && !busy && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onAsk([source])}
                        aria-label={`Try again with ${source.label}`}
                      >
                        Try again
                      </Button>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {unasked.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={() => onAsk(unasked)}
            disabled={busy}
          >
            Ask {unasked.length} slower {unasked.length === 1 ? "source" : "sources"}
          </Button>
          <p className="text-muted-foreground text-sm">
            {unasked.map((source) => source.label).join(", ")}. This can take up to 45 seconds.
          </p>
        </div>
      )}
    </Section>
  )
}
