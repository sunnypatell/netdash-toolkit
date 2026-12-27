import { Entity } from "@/components/net/entity"
import { ChevronRight } from "lucide-react"
import { explainSpfTerm, isMinimum, type SpfNode, type SpfStep } from "@/lib/email/spf"
import { cn } from "@/lib/utils"
import { Mark } from "./mark"

const isRange = ({ term, error }: SpfStep) =>
  (term.name === "ip4" || term.name === "ip6") && !term.modifier && !error

const lookups = (step: SpfStep) =>
  isMinimum(step)
    ? `${step.lookups} or more`
    : `${step.lookups} lookup${step.lookups === 1 ? "" : "s"}`

// a branch opens by itself when it explains the count or holds the problem
const worthOpening = (node: SpfNode): boolean =>
  node.lookups > 0 || node.steps.some((step) => step.error !== null)

// a record reached through an include only adds to the list of the one above it
type Included = { included?: boolean }

function Term({ step, included }: { step: SpfStep } & Included) {
  const { term, used, error, note } = step
  return (
    <span className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <code
        className={cn(
          "font-mono text-[0.8125rem] wrap-anywhere",
          !used && "text-muted-foreground line-through"
        )}
      >
        {term.raw}
      </code>
      <span className="text-muted-foreground text-sm text-pretty">
        {used ? explainSpfTerm(term, included) : "Never read."}
        {error && (
          <span className="text-foreground flex items-start gap-1.5">
            <Mark severity="broken" className="mt-0.5" />
            <span>{error}.</span>
          </span>
        )}
        {note && <span className="block">{note}.</span>}
      </span>
    </span>
  )
}

function Cost({ step }: { step: SpfStep }) {
  return (
    <span className="tabular text-muted-foreground w-20 shrink-0 text-right text-sm">
      {step.lookups > 0 && lookups(step)}
    </span>
  )
}

function Step({ step, included }: { step: SpfStep } & Included) {
  const { term, child, addresses } = step
  if (child && child.steps.length > 0) {
    return (
      <li>
        <details className="group/step" open={worthOpening(child)}>
          <summary className="focus-visible:ring-ring flex min-h-9 cursor-pointer list-none items-start gap-2 rounded-sm py-2 outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="text-muted-foreground mt-0.5 size-4 shrink-0 group-open/step:rotate-90"
              aria-hidden="true"
            />
            <Term step={step} included={included} />
            <Cost step={step} />
          </summary>
          <div className="mb-2 ml-2 border-l pl-3 sm:pl-5">
            <p className="text-muted-foreground pt-1 text-xs">
              Record of <Entity value={child.domain} />
            </p>
            <SpfTree node={child} included={included || term.name === "include"} />
          </div>
        </details>
      </li>
    )
  }
  return (
    <li className="flex items-start gap-2 py-2">
      <span className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 space-y-1">
        <Term step={step} included={included} />
        {addresses.length > 0 && (
          <span className="flex flex-wrap gap-x-3 text-xs">
            {addresses.slice(0, 8).map((address) => (
              <Entity key={address} value={address} />
            ))}
            {addresses.length > 8 && (
              <span className="text-muted-foreground">and {addresses.length - 8} more</span>
            )}
          </span>
        )}
      </span>
      <Cost step={step} />
    </li>
  )
}

export function SpfTree({ node, included }: { node: SpfNode } & Included) {
  const ranges = node.steps.filter(isRange)
  const folded = ranges.length > 3
  const listed = folded ? node.steps.filter((step) => !isRange(step)) : node.steps
  return (
    <ul className="divide-y">
      {listed.map((step, index) => (
        <Step key={`${index}-${step.term.raw}`} step={step} included={included} />
      ))}
      {folded && (
        <li>
          <details className="group/ranges">
            <summary className="focus-visible:ring-ring flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-sm py-2 text-sm outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="text-muted-foreground size-4 shrink-0 group-open/ranges:rotate-90"
                aria-hidden="true"
              />
              {ranges.length} address ranges, which cost no lookups
            </summary>
            <ul className="mb-2 ml-6 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {ranges.map(({ term }) => (
                <li key={term.raw}>
                  <Entity value={term.value ?? term.raw} />
                </li>
              ))}
            </ul>
          </details>
        </li>
      )}
    </ul>
  )
}
