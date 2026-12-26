// one shape for every "is this ok?" answer, so a report and a single tool read the same way

export type Severity = "broken" | "risk" | "improve" | "info" | "ok" | "unknown"

export interface Finding {
  id: string
  severity: Severity
  // the claim, as a sentence someone could repeat
  title: string
  // the value it rests on
  evidence?: string
  why?: string
  // what to paste or change
  fix?: string
  // who said so, when, and from where
  source?: string
  href?: string
}

export const SEVERITY_ORDER: Severity[] = ["broken", "risk", "improve", "unknown", "info", "ok"]

export const SEVERITY_LABEL: Record<Severity, string> = {
  broken: "Broken",
  risk: "Risk",
  improve: "Improve",
  unknown: "Could not check",
  info: "Note",
  ok: "Good",
}

export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  )
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = {
    broken: 0,
    risk: 0,
    improve: 0,
    unknown: 0,
    info: 0,
    ok: 0,
  }
  for (const finding of findings) counts[finding.severity]++
  return counts
}

export const findingsToText = (findings: readonly Finding[]) =>
  sortFindings(findings)
    .map(({ severity, title, evidence, why, fix }) =>
      [
        `${SEVERITY_LABEL[severity]}: ${title}`,
        evidence && `Observed: ${evidence}`,
        why && `Why: ${why}`,
        fix && `Fix: ${fix}`,
      ]
        .filter(Boolean)
        .join("\n")
    )
    .join("\n\n")

export function findingsToMarkdown(title: string, findings: readonly Finding[]): string {
  const lines = [`# ${title}`, ""]
  for (const finding of sortFindings(findings)) {
    lines.push(`- **${SEVERITY_LABEL[finding.severity]}:** ${finding.title}`)
    if (finding.evidence) lines.push(`  - observed: \`${finding.evidence.replaceAll("`", "'")}\``)
    if (finding.why) lines.push(`  - why: ${finding.why}`)
    if (finding.fix) lines.push(`  - fix: \`${finding.fix.replaceAll("`", "'")}\``)
    if (finding.source) lines.push(`  - source: ${finding.source}`)
  }
  return `${lines.join("\n")}\n`
}
