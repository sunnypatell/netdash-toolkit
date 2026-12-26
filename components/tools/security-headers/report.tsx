"use client"

import { useState } from "react"
import { Check, CircleHelp, X } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { RawOutput } from "@/components/net/raw-output"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { DIRECTIVES, type CspPolicy } from "@/lib/csp-policy"
import { countBySeverity, findingsToMarkdown, findingsToText, sortFindings } from "@/lib/findings"
import { statusName } from "@/lib/http-response"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { hiddenReason } from "@/lib/net/special-use"
import { linkable, withoutSecrets } from "@/lib/projects/without-secrets"
import { pastWarning } from "@/lib/redirect-chain"
import {
  EXTRA_CREDIT_FROM,
  type HeaderAssessment,
  type HeaderGrade,
  type HeaderVerdict,
  type Preload,
  type PreloadCheck,
} from "@/lib/security-header-grade"
import { cn } from "@/lib/utils"
import { SourceLine } from "../http-headers/source-line"
import { Observatory } from "./observatory"
import type { SecurityReview } from "./review"
import { ServerConfig } from "./server-config"

function headline({ host, trace, hop, grade, findings }: SecurityReview): string {
  const mark = `${/^[AF]/.test(grade.grade) ? "an" : "a"} ${grade.grade}, ${grade.score} points`
  if (hop.block.status >= 300) {
    return pastWarning(
      trace.hops,
      `${host ?? "The server"} answered ${statusName(hop.block)}, not a normal page. That answer alone gets ${mark}.`
    )
  }
  const { broken, risk, improve } = countBySeverity(findings)
  const worst = sortFindings(findings)[0]
  const score = host ? `${host} gets ${mark}.` : `These headers get ${mark}.`
  const warned = pastWarning(trace.hops, score)
  // no header matters before the page opens
  if (warned !== score) return warned
  if (broken + risk > 0) return `${score} Fix first: ${lowerFirst(worst.title)}.`
  if (improve === 0) return `${score} Nothing to fix.`
  return `${score} Nothing urgent, ${improve} smaller ${improve === 1 ? "thing" : "things"} to improve.`
}

const lowerFirst = (text: string) =>
  /^[A-Z][a-z]+(?:\s|$)/.test(text) && !/^(?:Cloudflare|Globalping)/.test(text)
    ? text.charAt(0).toLowerCase() + text.slice(1)
    : text

export default function SecurityReport({
  review,
  at,
}: {
  review: SecurityReview
  at: number | null
}) {
  const { host, trace, hop, grade, findings, policies, preload, missing, server } = review
  const sentence = headline(review)
  // what already works is in the points table
  const open = findings.filter(({ severity }) => severity !== "ok")
  const hostname = hop.url ? new URL(hop.url).hostname : null
  const hidden = hostname !== null && hiddenReason(hostname) !== null
  const via = trace.start && hop.url && trace.start !== hop.url ? trace.start : null

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Answer spoken={sentence} className="min-w-0 flex-1 basis-80">
            {sentence}
          </Answer>
          <div className="flex flex-wrap gap-2">
            <ExportMenu
              name="security-headers"
              formats={[
                jsonFormat(() => review),
                {
                  label: "Markdown",
                  extension: "md",
                  mime: "text/plain",
                  build: () =>
                    findingsToMarkdown(
                      `${host ?? "Pasted headers"}: ${grade.grade}, ${grade.score} points`,
                      findings
                    ),
                },
              ]}
            />
            <SaveReport
              name={host ?? "Pasted headers"}
              summary={sentence}
              text={() => withoutSecrets(findingsToText(findings))}
              query={{ url: linkable(trace.start) }}
            />
          </div>
        </div>
        {hop.url && (
          <p className="text-muted-foreground text-sm">
            Graded: <span className="text-foreground font-mono break-all">{hop.url}</span>
            {via && (
              <>
                , where <span className="font-mono break-all">{via}</span> leads
              </>
            )}
            {hop.ip && (
              <>
                , answered by <Entity value={hop.ip} className="break-normal" />
              </>
            )}
          </p>
        )}
        <SourceLine trace={trace} hop={hop} at={at} />
      </div>

      {open.length > 0 && (
        <Section title="What to know">
          <FindingList findings={open} />
        </Section>
      )}

      {missing.length > 0 && <ServerConfig headers={missing} likely={server} />}

      <ScoreTable grade={grade} />

      {policies.length > 0 && <Policies policies={policies} />}

      {!hidden && <PreloadList preload={preload} />}

      {hostname && !hidden && hop.via !== "paste" && (
        <Observatory host={hostname} ours={grade} at={at} />
      )}

      <RawOutput text={hop.raw} label="Raw headers" />
    </div>
  )
}

const VERDICT: Record<HeaderVerdict, string> = {
  effective: "Works",
  ineffective: "Sent, but does not protect",
  missing: "Missing",
  "not-scored": "Not used",
}

const verdictOf = ({ verdict, points }: HeaderAssessment) =>
  verdict === "effective" && points < 0 ? "Works in part" : VERDICT[verdict]

const points = ({ points, best }: HeaderAssessment, extras: boolean) =>
  points > 0 && !extras
    ? `0 of ${best}`
    : points > 0
      ? `+${points}`
      : points < 0
        ? `\u2212${-points}`
        : "0"

function ScoreTable({ grade }: { grade: HeaderGrade }) {
  const { assessments, extrasCounted } = grade
  return (
    <Section
      title="How the points add up"
      aside={`${grade.score} points, ${grade.grade}`}
      description={`Everyone starts at 100 and loses points for each weakness. Extra points count only once ${EXTRA_CREDIT_FROM} or more are left${extrasCounted ? "" : ", which is not the case here"}.`}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="max-sm:pl-0">Check</TableHead>
            <TableHead className="hidden sm:table-cell">Result</TableHead>
            <TableHead className="hidden sm:table-cell">Why</TableHead>
            <TableHead className="text-right max-sm:pr-0">Points</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {assessments.map((assessment) => (
            <TableRow key={assessment.key}>
              <TableCell className="align-top whitespace-normal max-sm:pl-0 sm:whitespace-nowrap">
                <a
                  href={assessment.learnMore}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-link underline-offset-4 hover:underline"
                >
                  {assessment.name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                <span className="mt-0.5 block sm:hidden">
                  {verdictOf(assessment)}.{" "}
                  <span className="text-muted-foreground">{assessment.detail}</span>
                </span>
              </TableCell>
              <TableCell className="hidden align-top sm:table-cell">
                {verdictOf(assessment)}
              </TableCell>
              <TableCell className="text-muted-foreground hidden min-w-56 align-top whitespace-normal sm:table-cell">
                {assessment.detail}
              </TableCell>
              <TableCell className="tabular text-right align-top font-mono max-sm:pr-0">
                {points(assessment, extrasCounted)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
        The rules follow MDN HTTP Observatory, version 6, except where browsers disagree with it. A
        max-age of 0, ALLOW-FROM and frame-ancestors with a wildcard protect nobody, so they score
        as missing, and a cookie that is only being deleted does not count. Observatory also tests
        script hashes and cross-origin reads, which one answer does not show.
      </p>
    </Section>
  )
}

function Policies({ policies }: { policies: CspPolicy[] }) {
  return (
    <Section
      title="Content policy, rule by rule"
      description={
        policies.length > 1
          ? "Every policy has to allow a file, so the strictest one decides."
          : undefined
      }
    >
      {policies.map((policy, index) => (
        <div key={index} className="space-y-1">
          {(policies.length > 1 || policy.from === "page") && (
            <h3 className="text-sm font-medium">
              Policy {index + 1},{" "}
              {policy.from === "page" ? "set inside the page" : "sent as a header"}
            </h3>
          )}
          <dl className="divide-y">
            {policy.directives.map(({ name, sources }) => (
              <div
                key={name}
                className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(10rem,16rem)_1fr]"
              >
                <dt>
                  <span className="block font-mono text-xs leading-5 break-all">{name}</span>
                  <span className="text-muted-foreground block text-xs text-pretty">
                    {DIRECTIVES[name] ?? "not a rule browsers know"}
                  </span>
                </dt>
                <dd className="min-w-0">
                  <Sources name={name} sources={sources} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </Section>
  )
}

const SHOWN = 12

function Sources({ name, sources }: { name: string; sources: string[] }) {
  const [all, setAll] = useState(false)
  // a button that uncovers one or two names is not worth its place
  const long = sources.length > SHOWN + 3
  return (
    <>
      <p className="font-mono text-xs leading-5 wrap-anywhere">
        {(long && !all ? sources.slice(0, SHOWN) : sources).join(" ") || "no value"}
      </p>
      {long && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${sources.length}`}
          <span className="sr-only"> for {name}</span>
        </Button>
      )}
    </>
  )
}

const STATE = {
  ok: { icon: Check, tone: "text-success", label: "Met" },
  fail: { icon: X, tone: "text-destructive", label: "Not met" },
  unknown: { icon: CircleHelp, tone: "text-muted-foreground", label: "Not checked" },
}

function PreloadList({ preload: { host, checks } }: { preload: Preload }) {
  const count = (wanted: PreloadCheck["state"]) =>
    checks.filter(({ state }) => state === wanted).length
  const [unmet, unknown] = [count("fail"), count("unknown")]
  const base = host && registrableDomain(host)
  const ready = unmet + unknown === 0 && base === host
  // an ip address cannot join, whatever it sends
  if (host && /^\[|^[\d.]+$/.test(host)) return null
  return (
    <Section
      title="Ready for the HSTS preload list"
      aside={
        <Badge variant={ready ? "success" : "outline"}>
          {unmet > 0
            ? `${unmet} of ${checks.length} not met`
            : unknown > 0
              ? `${unknown} of ${checks.length} not checked`
              : ready
                ? "Requirements met"
                : "Met on this subdomain"}
        </Badge>
      }
      description="Browsers ship with a list of sites that are https from the very first visit. Leaving the list takes months, so every subdomain has to work over https before you join."
    >
      <ul className="space-y-2 text-sm">
        {checks.map(({ label, state, detail }) => {
          const { icon: Icon, tone, label: word } = STATE[state]
          return (
            <li key={label} className="flex items-start gap-2">
              <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden="true" />
              <span>
                <span className="sr-only">{word}: </span>
                {label}
                <span className="text-muted-foreground">. {detail}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {base && (
        <p className="text-muted-foreground text-sm">
          {base === host
            ? `Checked on ${host}. `
            : `Checked on ${host}. Only ${base} itself can be added, so grade that name too. `}
          <a
            href={`https://hstspreload.org/?domain=${encodeURIComponent(base)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-link underline-offset-4 hover:underline"
          >
            See whether {base} is on the list
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      )}
    </Section>
  )
}
