import { ExternalLink } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import type { Step } from "@/lib/net/checkup"

const LINK =
  "text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

export function NextSteps({ steps }: { steps: readonly Step[] }) {
  return (
    <Section title="What to do">
      <ol className="list-decimal space-y-2.5 pl-5 text-sm">
        {steps.map((step) => (
          <li key={step.text} className="pl-1 text-pretty">
            {step.href?.startsWith("/") ? (
              <AppLink href={step.href} className={LINK}>
                {step.text}
              </AppLink>
            ) : step.href ? (
              <a href={step.href} target="_blank" rel="noopener noreferrer" className={LINK}>
                {step.text}
                <ExternalLink className="ml-1 inline size-3" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              step.text
            )}
          </li>
        ))}
      </ol>
    </Section>
  )
}
