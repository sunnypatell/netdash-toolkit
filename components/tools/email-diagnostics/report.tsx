import { CircleDashed } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { RawOutput } from "@/components/net/raw-output"
import { Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import {
  VERDICT_WORD,
  checksOf,
  findingsOf,
  verdictOf,
  zoneText,
  type Verdict,
} from "@/lib/email/findings"
import type { EmailReport } from "@/lib/email/report"
import type { Severity } from "@/lib/findings"
import { Fixes } from "./fixes"
import { Mark } from "./mark"
import {
  BimiSection,
  DkimSection,
  DmarcSection,
  MxSection,
  SpfSection,
  TransportSection,
} from "./sections"

const MARK: Record<Verdict["answer"], Severity> = {
  yes: "broken",
  partly: "risk",
  no: "ok",
  unknown: "unknown",
}

export default function Report({ report }: { report: EmailReport }) {
  const { domain } = report
  const verdict = verdictOf(report)
  const findings = findingsOf(report)
  const checks = checksOf(report, findings)
  const readable = report.mx.state !== "no-domain" && !report.outage

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <p className="text-muted-foreground text-sm">
          Can someone send fake mail as <Entity value={domain} />?
        </p>
        <div className="flex max-w-3xl items-start gap-2.5 text-lg text-pretty">
          <Mark severity={MARK[verdict.answer]} className="mt-1 size-5" />
          <span>
            <strong>{VERDICT_WORD[verdict.answer]}</strong> {verdict.reason}
          </span>
        </div>
      </div>

      {readable && (
        <ul className="grid grid-cols-2 gap-x-6 gap-y-4 border-y py-4 lg:grid-cols-4">
          {checks.map((check) => (
            <li key={check.id} className="min-w-0">
              <a
                href={`#${check.id}`}
                className="focus-visible:ring-ring group flex min-h-6 items-center gap-1.5 rounded-sm text-sm font-medium outline-none focus-visible:ring-2"
              >
                <Mark
                  severity={check.severity}
                  icon={check.severity === "info" ? CircleDashed : undefined}
                />
                <span className="underline-offset-4 group-hover:underline">{check.label}</span>
              </a>
              <p className="text-muted-foreground mt-0.5 text-sm break-words">{check.text}</p>
            </li>
          ))}
        </ul>
      )}

      <Section
        title="What to do"
        aside={
          findings.length > 0
            ? `${findings.length} found${findings.length > 1 ? ", worst first" : ""}`
            : undefined
        }
      >
        {findings.length > 0 ? (
          <Fixes findings={findings} />
        ) : (
          <p className="text-muted-foreground text-sm">Nothing to fix.</p>
        )}
      </Section>

      {readable && (
        <>
          <DmarcSection report={report} />
          <SpfSection report={report} />
          <DkimSection report={report} />
          <MxSection report={report} />
          <TransportSection report={report} />
          <BimiSection report={report} />
          <RawOutput text={zoneText(report)} label="All records found" />
          <p className="text-muted-foreground text-sm">
            Next: see whether a message really came from this domain in the{" "}
            <ToolLink href="/tools/email-header-analyzer/">Email Header Analyzer</ToolLink>, or
            whether its mail servers are on a{" "}
            <ToolLink href={`/tools/blocklist-check/?q=${encodeURIComponent(domain)}`}>
              blocklist
            </ToolLink>
            .
          </p>
          <SourceNote source="Live DNS through Cloudflare, or Google when Cloudflare does not answer" />
        </>
      )}
    </div>
  )
}

function ToolLink({ href, children }: { href: string; children: string }) {
  return (
    <AppLink
      href={href}
      className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {children}
    </AppLink>
  )
}
