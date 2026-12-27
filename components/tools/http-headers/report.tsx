"use client"

import { useState, type ReactNode } from "react"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { RawOutput } from "@/components/net/raw-output"
import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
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
import { toCsv } from "@/lib/csv"
import { findingsToText, type Finding } from "@/lib/findings"
import { GROUP_LABEL, groupFields } from "@/lib/http-header-info"
import { firstFieldValue, type ResponseBlock } from "@/lib/http-header-parse"
import {
  answerText,
  compressionOf,
  cookieFindings,
  cookiesOf,
  detectServers,
  explainCache,
  isRefused,
  responseFindings,
  spanWords,
  type Compression,
  type Cookie,
} from "@/lib/http-response"
import { formatMs } from "@/lib/net/globalping/results"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { linkable, safeHeaderValue, withoutSecrets } from "@/lib/projects/without-secrets"
import {
  certificateFindings,
  chainFindings,
  pastWarning,
  type HttpTrace,
} from "@/lib/redirect-chain"
import { hstsReach } from "@/lib/security-header-grade"
import { cn } from "@/lib/utils"
import { AnswerPicker } from "./answer-picker"
import { SourceLine } from "./source-line"
import { hasTimings, Timing } from "./timing"

// what a header view needs to say about the way here; the rest is the redirect checker's job
const CHAIN_IDS = new Set(["listed", "loop", "limit", "location"])

export function exchangeFindings(trace: HttpTrace): Finding[] {
  const findings = chainFindings(trace).filter(({ id }) => CHAIN_IDS.has(id))
  if (trace.end === "failed" || trace.end === "private") {
    findings.push({
      id: "stopped",
      severity: "unknown",
      title: `The chain goes on to ${trace.next}, which could not be checked`,
      why: trace.error,
    })
  }
  return [...certificateFindings(trace.hops), ...findings]
}

const COMPRESSED: Record<Compression["state"], string> = {
  on: "",
  off: "None",
  pointless: "Not needed for this file",
  unknown: "Not known",
}

const CACHE = { hit: "Yes", miss: "No", bypass: "No, caching is off", unknown: "Not said" }

const bytes = new Intl.NumberFormat("en-US")

export default function HeadersReport({ trace, at }: { trace: HttpTrace; at: number | null }) {
  const [picked, setPicked] = useState<number | null>(null)
  const index = Math.min(picked ?? trace.hops.length - 1, trace.hops.length - 1)
  const hop = trace.hops[index]
  const { block } = hop
  const host = hop.url ? new URL(hop.url).host : null
  const connection = {
    https: !hop.url?.startsWith("http:"),
    certificateOk: hop.tls?.trusted,
    host: hop.url && new URL(hop.url).hostname,
  }
  const sentence = pastWarning(trace.hops.slice(0, index + 1), answerText(host, block))
  const servers = detectServers(block)
  const cache = explainCache(block)
  const compression = compressionOf(block)
  const cookies = cookiesOf(block)
  const length = firstFieldValue(block, "content-length")
  const findings = [
    ...exchangeFindings(trace),
    // curl and the relays do not offer compression, so its absence proves nothing there
    ...responseFindings(block, { askedCompressed: hop.via === "probe" }),
    ...cookieFindings(cookies, hstsReach(block, connection), connection.host),
  ]

  const savedText = () =>
    withoutSecrets(
      paragraphs(
        factText([
          ["Address", hop.url],
          ["Version", block.httpVersion && `HTTP/${block.httpVersion}`],
          ["From a cache", CACHE[cache.hit]],
          ["Answered by", hop.ip],
          ["Time", typeof hop.timings?.total === "number" ? formatMs(hop.timings.total) : null],
        ]),
        findingsToText(findings)
      )
    )

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Answer spoken={sentence} className="min-w-0 flex-1 basis-80">
            {sentence}
          </Answer>
          <div className="flex flex-wrap gap-2">
            <ExportMenu
              name="http-headers"
              formats={[
                jsonFormat(() => trace),
                {
                  label: "Text",
                  extension: "txt",
                  mime: "text/plain",
                  build: () => trace.hops.map((each) => each.raw).join("\n\n"),
                },
              ]}
            />
            <SaveReport
              name={host ?? "Pasted headers"}
              summary={sentence}
              text={savedText}
              table={() =>
                toCsv(
                  ["Header", "Value"],
                  block.fields.map(({ name, value }) => [
                    name.toLowerCase(),
                    safeHeaderValue(name, value),
                  ])
                )
              }
              query={{ url: linkable(trace.start) }}
            />
          </div>
        </div>
        <AnswerPicker hops={trace.hops} value={index} onChange={setPicked} />
        <Facts
          className="max-sm:grid-cols-2"
          items={[
            ...(block.httpVersion
              ? [{ label: "Version", value: `HTTP/${block.httpVersion}` }]
              : []),
            { label: "From a cache", value: CACHE[cache.hit] },
            {
              label: "Compression",
              value:
                compression.state === "on"
                  ? compression.name
                  : compression.state === "off" && hop.via !== "probe"
                    ? "None, or not asked for"
                    : COMPRESSED[compression.state],
            },
            ...(firstFieldValue(block, "content-type")
              ? [{ label: "Type", value: firstFieldValue(block, "content-type") }]
              : []),
            ...(length && /^\d+$/.test(length)
              ? [{ label: "Size as sent", value: `${bytes.format(Number(length))} bytes` }]
              : []),
            ...(hop.ip ? [{ label: "Address", value: <Entity value={hop.ip} /> }] : []),
            ...(typeof hop.timings?.total === "number"
              ? [{ label: "Time", value: formatMs(hop.timings.total) }]
              : []),
          ]}
        />
        <SourceLine trace={trace} hop={hop} at={at} />
      </div>

      {findings.length > 0 && (
        <Section title="Worth a look">
          <FindingList findings={findings} />
        </Section>
      )}

      {servers.length > 0 && (
        <Section title="Who answered">
          <Rows
            head={["Name", "What it is", "The header that says so"]}
            rows={servers.map(({ name, role, evidence, note }) => [
              name,
              note ? `${role}, ${note}` : role,
              <code key="evidence" className="font-mono text-xs break-all">
                {evidence}
              </code>,
            ])}
          />
        </Section>
      )}

      <Section title="Caching">
        <ul className="max-w-prose space-y-1.5 text-sm text-pretty">
          <li>{cache.served}</li>
          <li>{cache.browser}</li>
          <li>{cache.shared}</li>
        </ul>
        {cache.rows.length > 0 && (
          <Rows
            head={["Header", "Value", "What it says"]}
            rows={cache.rows.map(({ header, value, meaning }) => [
              <code key="header" className="font-mono text-xs whitespace-nowrap">
                {header}
              </code>,
              <code key="value" className="font-mono text-xs break-all">
                {value}
              </code>,
              meaning,
            ])}
          />
        )}
      </Section>

      {hasTimings(hop.timings) && (
        <Section title="Timing">
          <Timing timings={hop.timings} />
        </Section>
      )}

      {cookies.length > 0 && <Cookies cookies={cookies} host={connection.host} />}

      <AllHeaders block={block} connection={connection} />

      <RawOutput text={hop.raw} label="Raw headers" />
    </div>
  )
}

const ON_WIDE = "hidden sm:table-cell"

// a phone shows each row as a short list, so no column hides off the edge
function Rows({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <Table>
      <TableHeader className="max-sm:sr-only">
        <TableRow>
          {head.map((label, column) => (
            <TableHead key={label} className={cn(column > 0 && ON_WIDE)}>
              {label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((cells, row) => (
          <TableRow key={row}>
            {cells.map((cell, column) => (
              <TableCell
                key={column}
                className={cn("align-top whitespace-normal max-sm:px-0", column > 0 && ON_WIDE)}
              >
                {cell}
                {column === 0 && (
                  <dl className="mt-1 space-y-1 sm:hidden">
                    {cells.slice(1).map((value, index) => (
                      <div key={index} className="grid grid-cols-[8rem_1fr] gap-x-3">
                        <dt className="text-muted-foreground">{head[index + 1]}</dt>
                        <dd className="min-w-0">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

// rfc 6265bis 5.5 asks browsers for this limit
const LONGEST = 400 * 86400

function lasts({ lifetime }: Cookie): string {
  if (lifetime === null) return "Until the browser closes"
  if (lifetime <= 0) return "Deletes it"
  return `${spanWords(lifetime)}${lifetime > LONGEST ? ", but Chrome and Firefox stop at 400 days" : ""}`
}

function Cookies({ cookies, host }: { cookies: Cookie[]; host: string | null }) {
  return (
    <Section title="Cookies" aside={`${cookies.length} set`}>
      <Rows
        head={["Name", "https only", "Hidden from scripts", "SameSite", "Lasts", "Sent to"]}
        rows={cookies.map((cookie) => [
          <code key="name" className="font-mono text-xs break-all">
            {cookie.name}
          </code>,
          cookie.secure ? "Yes" : "No",
          cookie.httpOnly ? "Yes" : "No",
          cookie.sameSite ?? "Not set",
          ...(isRefused(cookie, host)
            ? ["Browsers refuse it", "Nowhere"]
            : [lasts(cookie), cookie.domain ? `${cookie.domain} and below` : "This name only"]),
        ])}
      />
    </Section>
  )
}

function AllHeaders({
  block,
  connection,
}: {
  block: ResponseBlock
  connection: Parameters<typeof groupFields>[1]
}) {
  return (
    <Section title="All headers" aside={`${block.fields.length} sent`}>
      <div className="space-y-6">
        {groupFields(block, connection).map(({ group, fields }) => (
          <div key={group}>
            <h3 className="text-sm font-medium">{GROUP_LABEL[group]}</h3>
            <dl className="divide-y">
              {fields.map((field, index) => (
                <div
                  key={index}
                  className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[minmax(10rem,16rem)_1fr]"
                >
                  <dt className="font-mono text-xs leading-6 break-all">
                    {field.name.toLowerCase()}
                  </dt>
                  <dd className="flex min-w-0 items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-mono text-xs leading-6 break-all">
                        {field.value || "(empty)"}
                      </span>
                      {field.meaning && (
                        <span className="text-muted-foreground block text-xs text-pretty">
                          {field.meaning}
                        </span>
                      )}
                    </span>
                    <CopyButton
                      value={`${field.name}: ${field.value}`}
                      label={field.name}
                      size="icon-sm"
                    />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </Section>
  )
}
