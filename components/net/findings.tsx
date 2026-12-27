import type { ReactNode } from "react"
import {
  CheckCircle2,
  CircleHelp,
  Info,
  Lightbulb,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react"
import { CopyButton } from "@/components/ui/copy-button"
import { SEVERITY_LABEL, sortFindings, type Finding, type Severity } from "@/lib/findings"
import { cn } from "@/lib/utils"

const ICON: Record<Severity, typeof Info> = {
  broken: OctagonAlert,
  risk: TriangleAlert,
  improve: Lightbulb,
  unknown: CircleHelp,
  info: Info,
  ok: CheckCircle2,
}

const TONE: Record<Severity, string> = {
  broken: "text-destructive",
  risk: "text-warning",
  improve: "text-info",
  unknown: "text-muted-foreground",
  info: "text-muted-foreground",
  ok: "text-success",
}

// worst first, evidence in view, and the fix ready to copy
export function FindingList({
  findings,
  empty = "Nothing to report.",
  action,
}: {
  findings: readonly Finding[]
  empty?: string
  // a button that carries out the advice
  action?: (finding: Finding) => ReactNode
}) {
  if (findings.length === 0) return <p className="text-muted-foreground text-sm">{empty}</p>
  return (
    <ul className="divide-y">
      {sortFindings(findings).map((finding) => {
        const Icon = ICON[finding.severity]
        return (
          <li key={finding.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <Icon
              className={cn("mt-0.5 size-4 shrink-0", TONE[finding.severity])}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1 text-sm">
              <p className="font-medium text-pretty">
                <span className={cn("mr-1.5", TONE[finding.severity])}>
                  {SEVERITY_LABEL[finding.severity]}
                </span>
                {finding.title}
              </p>
              {finding.evidence && (
                <p className="text-muted-foreground font-mono text-xs wrap-anywhere whitespace-pre-line">
                  {finding.evidence}
                </p>
              )}
              {finding.why && (
                <p className="text-muted-foreground max-w-prose text-pretty">{finding.why}</p>
              )}
              {finding.fix && (
                <div className="bg-muted flex items-center gap-2 rounded-md pl-3">
                  <code className="min-w-0 flex-1 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                    {finding.fix}
                  </code>
                  <CopyButton value={finding.fix} label="fix" />
                </div>
              )}
              {action?.(finding)}
              {finding.source && (
                <p className="text-muted-foreground text-xs">Source: {finding.source}</p>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
