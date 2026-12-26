"use client"

import { useMemo, useState } from "react"
import { MailSearch } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { TextSource, type SourceText } from "@/components/tools/shared/text-source"
import { Answer } from "@/components/ui/answer"
import { Checkbox } from "@/components/ui/checkbox"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Label } from "@/components/ui/label"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { readMessage, type Mailbox, type MailReport } from "@/lib/email-headers"
import { readFilters, readSignals, readVerdict, type FilterNote } from "@/lib/email-verdict"
import { findingsToMarkdown, findingsToText, type Finding } from "@/lib/findings"
import { formatDelay } from "@/lib/mail-delay"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { CheckList } from "./check-list"
import { EXAMPLES } from "./examples"
import { RouteList } from "./route-list"

// headers never run this long; the rest of a dropped .eml is its body and attachments
const HEADER_LIMIT = 1024 * 1024

const WHERE: ReadonlyArray<[string, string]> = [
  ["Gmail", "Open the message, More, Show original, Copy to clipboard"],
  ["Outlook on the web", "Open the message, More actions, View, View message details"],
  ["Outlook for Windows", "Open the message, File, Properties, Internet headers"],
  ["Apple Mail", "Select the message, View, Message, All Headers"],
  ["Yahoo Mail", "Open the message, More, View raw message"],
]

export function EmailHeaderAnalyzer() {
  const [source, setSource] = useState<SourceText>({ text: "" })
  const [ownFilter, setOwnFilter] = useState<string | null>(null)
  const text = source.text.trim() ? source.text.slice(0, HEADER_LIMIT) : ""

  const result = useMemo(() => {
    const report = text ? readMessage(text, { ownFilter }) : null
    return (
      report && {
        report,
        verdict: readVerdict(report),
        findings: readSignals(report),
        filters: readFilters(report),
      }
    )
  }, [text, ownFilter])

  return (
    <div className="tool-container">
      <ToolHeader
        icon={MailSearch}
        title="Email Header Analyzer"
        description="See who really sent a message, the route it took, where it waited and which checks it passed"
        actions={
          <>
            <ExportMenu
              name="email-headers"
              disabled={!result}
              formats={[
                {
                  label: "Findings (Markdown)",
                  extension: "md",
                  mime: "text/plain",
                  build: () => findingsToMarkdown(result!.verdict.sentence, result!.findings),
                },
                csvFormat(() => hopsToCsv(result!.report)),
                jsonFormat(() => ({ verdict: result!.verdict, ...result!.report })),
              ]}
            />
            {result && (
              <SaveReport
                name={result.report.subject ?? result.report.from[0]?.address ?? "Message headers"}
                summary={`${result.verdict.sentence} ${result.verdict.note}`}
                text={() =>
                  paragraphs(
                    factText([
                      ["From", result.report.from.map(({ address }) => address).join(", ")],
                      ["Reply to", result.report.replyTo.map(({ address }) => address).join(", ")],
                      ["Return path", result.report.returnPath?.address],
                      ["Date", result.report.dateText],
                      ["Message id", result.report.messageId],
                    ]),
                    findingsToText(result.findings)
                  )
                }
                table={() => hopsToCsv(result.report)}
              />
            )}
          </>
        }
      />

      <TextSource
        label="Message headers"
        value={source}
        onChange={setSource}
        placeholder={"Received: from mail.example.org ...\nFrom: Someone <someone@example.org>"}
        accept=".eml,.txt,.msg,message/rfc822,text/plain"
        error={
          text && !result ? "No email headers here. They look like From: name@example.com" : null
        }
        binaryHelp="An Outlook .msg file is binary: open it in Outlook, then copy File, Properties, Internet headers."
        examples={EXAMPLES}
      />

      {result ? (
        <Report {...result} ownFilter={ownFilter} setOwnFilter={setOwnFilter} />
      ) : (
        <>
          <EmptyResult>
            Paste the raw headers or drop a saved .eml file to see whether the sender checks out.
          </EmptyResult>
          <Section title="Where to find the headers">
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {WHERE.map(([program, steps]) => (
                <div key={program}>
                  <dt className="text-sm font-medium">{program}</dt>
                  <dd className="text-muted-foreground text-sm">{steps}</dd>
                </div>
              ))}
            </dl>
          </Section>
        </>
      )}
    </div>
  )
}

interface ReportProps {
  report: MailReport
  verdict: ReturnType<typeof readVerdict>
  findings: Finding[]
  filters: FilterNote[]
  ownFilter: string | null
  setOwnFilter: (operator: string | null) => void
}

function Report({ report, verdict, findings, filters, ownFilter, setOwnFilter }: ReportProps) {
  const { route, headers, auth } = report
  // the check list says these already
  const signals = findings.filter((item) => !item.id.startsWith("check-"))
  const warnings = findings.filter((item) => item.severity === "risk").length
  const extra =
    verdict.state === "confirmed" && warnings > 0
      ? ` ${warnings === 1 ? "One warning" : `${warnings} warnings`} below still ${warnings === 1 ? "needs" : "need"} a look.`
      : ""
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Answer spoken={`${verdict.sentence} ${verdict.note}${extra}`}>
          <strong className="font-semibold">{verdict.sentence}</strong>
        </Answer>
        <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
          {verdict.note}
          {extra}
        </p>
        {route.filter && (
          <div className="flex min-h-6 items-start gap-2 pt-1">
            <Checkbox
              id="own-filter"
              className="mt-0.5"
              checked={ownFilter === route.filter.operator}
              onCheckedChange={(on) => setOwnFilter(on === true ? route.filter!.operator : null)}
            />
            <Label htmlFor="own-filter" className="leading-snug font-normal">
              <span>
                {route.filter.operator} is our own mail filter, so trust what it recorded (
                <span className="font-mono wrap-anywhere">
                  {[route.filter.host, route.filter.ip].filter(Boolean).join(", ")}
                </span>
                )
              </span>
            </Label>
          </div>
        )}
      </div>

      <Section title="Sender checks">
        <CheckList auth={auth} />
      </Section>

      <Section title="What stands out">
        <FindingList findings={signals} empty="Nothing beyond the checks above." />
      </Section>

      <Section title="Message">
        <Facts items={messageFacts(report)} className="grid-cols-1 sm:grid-cols-2 xl:grid-cols-3" />
      </Section>

      {route.hops.length > 0 && (
        <Section title="Route" aside={routeSummary(report)}>
          <Origin report={report} />
          <RouteList route={route} />
        </Section>
      )}

      {filters.length > 0 && (
        <Section title="Spam filters on the way">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Filter</TableHead>
                <TableHead>Value</TableHead>
                <TableHead>Meaning</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filters.map((note) => (
                <TableRow key={note.label}>
                  <TableCell className="whitespace-normal">{note.label}</TableCell>
                  <TableCell className="font-mono">{note.value}</TableCell>
                  <TableCell className="whitespace-normal">{note.meaning}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      <details className="rounded-lg border">
        <summary className="focus-visible:ring-ring flex min-h-10 cursor-pointer items-center rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-2">
          All {headers.fields.length} headers, unfolded and decoded
        </summary>
        <dl className="divide-y border-t px-3">
          {headers.fields.map((field, index) => (
            <div key={index} className="grid gap-x-4 py-2 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground text-xs wrap-anywhere">{field.name}</dt>
              <dd className="font-mono text-xs wrap-anywhere">{field.text}</dd>
            </div>
          ))}
        </dl>
      </details>

      {headers.hasBody && (
        <p className="text-muted-foreground text-sm">
          The message body was not read. For the links and files in it, use the{" "}
          <AppLink
            href="/tools/ioc-extractor/"
            className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
          >
            Indicator Extractor
          </AppLink>
          .
        </p>
      )}
    </div>
  )
}

function Origin({ report }: { report: MailReport }) {
  const { origin, hops, handoff } = report.route
  if (!origin) {
    return (
      <p className="text-sm text-pretty">
        No public address appears on this route, so where it was written stays unknown. Webmail
        services such as Gmail leave the sender&apos;s address out on purpose.
      </p>
    )
  }
  const taken = hops[handoff]?.from
  const separate = taken?.ip && taken.ip !== origin.ip
  const server = taken?.ip && !taken.scope ? taken.ip : origin.ip
  return (
    <div className="space-y-1 pb-2 text-sm text-pretty">
      <p>
        <span className="font-medium">Likely origin:</span> <Entity value={origin.ip} />
        <Name host={origin.host} helo={origin.helo} />.{" "}
        <span className="text-muted-foreground">{origin.why}</span>
      </p>
      {separate && (
        <p>
          <span className="font-medium">Handed over by:</span> <Entity value={taken.ip!} />
          <Name host={taken.reverse} helo={taken.reverse ? null : taken.helo} />.{" "}
          <span className="text-muted-foreground">
            The last address outside your mail system, and the one it saw for itself.
          </span>
        </p>
      )}
      <p>
        <AppLink
          href={`/tools/blocklist-check/?q=${encodeURIComponent(server)}`}
          className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          Check <span className="font-mono break-all">{server}</span> on the blocklists
        </AppLink>
      </p>
    </div>
  )
}

function Name({ host, helo }: { host: string | null; helo: string | null }) {
  const name = host ?? helo
  return (
    name && (
      <span className="text-muted-foreground">
        {host ? " " : ", which called itself "}
        <span className="font-mono wrap-anywhere">{name}</span>
      </span>
    )
  )
}

function routeSummary({ route }: MailReport): string {
  const count = `${route.hops.length} ${route.hops.length === 1 ? "hop" : "hops"}`
  if (route.total === null) return count
  return route.total < 0 ? `${count}, clocks disagree` : `${count} in ${formatDelay(route.total)}`
}

const mailbox = (box: Mailbox) =>
  box.name ? `${box.name} <${box.address}>` : box.address || "empty, as in a bounce"

function messageFacts(report: MailReport): Fact[] {
  const people = (boxes: readonly Mailbox[]) => boxes.map(mailbox).join(", ")
  const facts: Array<[string, string | null]> = [
    ["From", people(report.from)],
    ["Reply-To", people(report.replyTo)],
    ["Return-Path", report.returnPath && mailbox(report.returnPath)],
    ["To", people(report.to)],
    ["Subject", report.subject],
    ["Date", report.dateText],
    ["Message-ID", report.messageId],
  ]
  return facts.flatMap(([label, value]) =>
    value ? [{ label, value: <span className="wrap-anywhere">{value}</span> }] : []
  )
}

function hopsToCsv({ route }: MailReport): string {
  return toCsv(
    ["hop", "time_utc", "delay_s", "from", "from_ip", "by", "protocol", "tls", "trust"],
    route.hops.map((hop, index) => [
      index + 1,
      hop.date ? new Date(hop.date.time).toISOString() : "",
      hop.delay === null ? "" : hop.delay / 1000,
      hop.from?.reverse ?? hop.from?.helo,
      hop.from?.ip,
      hop.by?.host,
      hop.protocol,
      hop.tls ? (hop.tls.version ?? "TLS") : "",
      hop.trust,
    ])
  )
}
