import { CheckCircle2, CircleDashed, CircleHelp, Info, OctagonAlert } from "lucide-react"
import { Section } from "@/components/net/section"
import type { CheckRow, Mark } from "@/lib/net/checkup"
import { cn } from "@/lib/utils"

const MARKS: Record<Mark, { icon: typeof Info; tone: string; word: string }> = {
  ok: { icon: CheckCircle2, tone: "text-success", word: "Good" },
  problem: { icon: OctagonAlert, tone: "text-destructive", word: "Problem" },
  note: { icon: Info, tone: "text-info", word: "Note" },
  unknown: { icon: CircleHelp, tone: "text-muted-foreground", word: "Could not check" },
  waiting: { icon: CircleDashed, tone: "text-muted-foreground", word: "Testing" },
}

export function CheckList({ rows }: { rows: readonly CheckRow[] }) {
  return (
    <Section title="What was checked">
      <ul className="divide-y">
        {rows.map((row) => {
          const { icon: Icon, tone, word } = MARKS[row.mark]
          return (
            <li key={row.id} className="flex gap-3 py-2.5 text-sm first:pt-0">
              <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium break-words">
                  {row.title}
                  <span className="sr-only">: {word}</span>
                </p>
                <p className="text-muted-foreground text-pretty break-words">{row.text || word}</p>
              </div>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
