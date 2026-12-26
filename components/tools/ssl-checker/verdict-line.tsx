import { CheckCircle2, CircleHelp, OctagonAlert, TriangleAlert } from "lucide-react"
import type { Verdict } from "@/lib/x509/live"
import { cn } from "@/lib/utils"

const MARK: Record<Verdict["tone"], { icon: typeof CircleHelp; tone: string }> = {
  ok: { icon: CheckCircle2, tone: "text-success" },
  warning: { icon: TriangleAlert, tone: "text-warning" },
  bad: { icon: OctagonAlert, tone: "text-destructive" },
  unknown: { icon: CircleHelp, tone: "text-muted-foreground" },
}

export function VerdictLine({ verdict, className }: { verdict: Verdict; className?: string }) {
  const { icon: Icon, tone } = MARK[verdict.tone]
  return (
    <p className={cn("flex gap-2.5 text-lg text-pretty", className)}>
      <Icon className={cn("mt-1 size-5 shrink-0", tone)} aria-hidden="true" />
      <span className="min-w-0 break-words">{verdict.sentence}</span>
    </p>
  )
}
