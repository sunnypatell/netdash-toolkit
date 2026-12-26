"use client"

import { Suspense, lazy, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Mail } from "lucide-react"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { VERDICT_WORD, findingsOf, verdictOf, zoneText } from "@/lib/email/findings"
import { diagnoseEmail, type EmailReport } from "@/lib/email/report"
import { readEmailTarget, readSelectors } from "@/lib/email/target"
import { SEVERITY_LABEL, findingsToMarkdown, findingsToText } from "@/lib/findings"
import { paragraphs } from "@/lib/projects/saved-report"

const Report = lazy(() => import("./report"))

const EXAMPLES = ["github.com", "protonmail.com", "example.com"]

export function EmailDiagnostics() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString.withDefault(""),
      domain: parseAsString.withDefault(""),
      selector: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const text = query.q || query.domain
  const [invalid, setInvalid] = useState<string | null>(null)
  const asIs = readEmailTarget(text)
  const check = useRun<[string, string[]], EmailReport>(
    ({ signal, update }, domain, selectors) =>
      diagnoseEmail(domain, { signal, selectors, onUpdate: update }),
    {
      name: "email-diagnostics/check",
      input: asIs && [
        asIs.domain,
        [...readSelectors(query.selector).selectors, ...(asIs.selector ? [asIs.selector] : [])],
      ],
      by: (domain, selectors) => [domain, [...new Set(selectors)]],
      worth: (report) => report.outage === null,
    }
  )

  const start = (value: string) => {
    const target = readEmailTarget(value)
    if (!target) {
      return setInvalid(
        value.trim()
          ? `${value.trim()} is not a valid domain. Enter one such as example.com, or a mail address.`
          : "Enter a domain such as example.com, or a mail address."
      )
    }
    const { selectors, invalid: rejected } = readSelectors(query.selector)
    if (rejected.length > 0) {
      return setInvalid(`${rejected[0]} is not a DKIM selector. It looks like google or s1.`)
    }
    setInvalid(null)
    // a pasted mailbox or url leaves only its domain in the link
    void setQuery({
      q: target.domain,
      domain: null,
      selector: target.selector || query.selector || null,
    })
    check.run(target.domain, [...selectors, ...(target.selector ? [target.selector] : [])])
  }

  const data = check.busy ? check.data : settled(check.data)
  const verdict = data && verdictOf(data)
  const answer = verdict && `${VERDICT_WORD[verdict.answer]} ${verdict.reason}`

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Mail}
        title="Email Diagnostics"
        description="See whether a domain can be spoofed, and get the exact records that stop it"
        actions={
          <>
            <ExportMenu
              name={`email-${data?.domain ?? "report"}`}
              disabled={!data || check.busy}
              formats={[
                {
                  label: "Markdown report",
                  extension: "md",
                  mime: "text/plain",
                  build: () => toMarkdown(data!),
                },
                csvFormat(() =>
                  toCsv(
                    ["Severity", "Finding", "Evidence", "Record name", "Record value"],
                    findingsOf(data!).map((finding) => [
                      SEVERITY_LABEL[finding.severity],
                      finding.title,
                      finding.evidence,
                      finding.record?.name,
                      finding.record?.value,
                    ])
                  )
                ),
                jsonFormat(() => ({
                  ...data,
                  verdict: verdictOf(data!),
                  findings: findingsOf(data!),
                })),
              ]}
            />
            {data && !check.busy && (
              <SaveReport
                name={data.domain}
                summary={`Can someone send fake mail as ${data.domain}? ${answer}`}
                text={() => paragraphs(findingsToText(withRecords(data)), zoneText(data))}
                query={{ q: data.domain, domain: "" }}
              />
            )}
          </>
        }
      />

      <TargetForm
        label="Domain"
        value={text}
        onChange={(value) => {
          void setQuery({ q: value || null, domain: null })
          setInvalid(null)
        }}
        onRun={start}
        onStop={check.stop}
        busy={check.busy}
        runLabel="Check"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
      >
        <Input
          value={query.selector}
          onChange={(event) => {
            void setQuery({ selector: event.target.value || null })
            setInvalid(null)
          }}
          aria-label="DKIM selector, optional"
          placeholder="DKIM selector, optional"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          className="h-10 w-full font-mono sm:w-60 md:text-sm"
        />
      </TargetForm>

      {/* always mounted, because a live region that arrives with its text is often not read */}
      <p role="status" className="sr-only">
        {answer || (check.busy && "Reading the records")}
      </p>

      {check.error !== null && <RunError error={check.error} onRetry={() => start(text)} />}

      {!data && !check.busy && check.error === null && (
        <EmptyResult>
          One run reads MX, SPF, DKIM, DMARC, MTA-STS, TLS reports, DANE and BIMI, and says what to
          publish and whether the records are why your own mail lands in spam.
        </EmptyResult>
      )}

      {!data && check.busy && <LoadingRows rows={6} label="Reading the records" />}

      {data && (
        <Suspense fallback={<LoadingRows rows={6} />}>
          <Report report={data} />
        </Suspense>
      )}
    </div>
  )
}

// stopped halfway, the policy file is unread rather than still on its way
function settled(report: EmailReport | null): EmailReport | null {
  if (report?.mtaSts.policy?.state !== "pending") return report
  const error = new Error("The check was stopped before it arrived")
  return { ...report, mtaSts: { ...report.mtaSts, policy: { state: "failed", error } } }
}

// the record to publish is the fix
const withRecords = (report: EmailReport) =>
  findingsOf(report).map(({ record, ...finding }) => ({
    ...finding,
    fix: record ? `${record.name} ${record.type} ${record.value}` : finding.fix,
  }))

function toMarkdown(report: EmailReport): string {
  const { answer, reason } = verdictOf(report)
  const list = findingsToMarkdown(`Email report for ${report.domain}`, withRecords(report))
  return list.replace("\n\n", `\n\nCan it be spoofed? ${VERDICT_WORD[answer]} ${reason}\n\n`)
}
