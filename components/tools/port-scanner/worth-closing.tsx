import { FindingList } from "@/components/net/findings"
import { Section } from "@/components/net/section"
import { portLabel } from "@/lib/port-probe"
import { riskOf } from "@/lib/reference/service-ports"

export function WorthClosing({
  ports,
  description,
}: {
  ports: readonly number[]
  description: string
}) {
  const findings = ports.flatMap((port) => {
    const why = riskOf(port)
    return why ? [{ id: String(port), severity: "risk" as const, title: portLabel(port), why }] : []
  })
  if (findings.length === 0) return null
  return (
    <Section title="Worth closing or limiting" description={description}>
      <FindingList findings={findings} />
    </Section>
  )
}
