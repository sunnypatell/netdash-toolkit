"use client"

import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { RawOutput } from "@/components/net/raw-output"
import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import { csvFormat, ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { toCsv } from "@/lib/csv"
import { findingsToText } from "@/lib/findings"
import { describeStatus, fieldValues, hasField } from "@/lib/http-header-parse"
import { statusName, statusWords } from "@/lib/http-response"
import { formatMs, roundMs } from "@/lib/net/globalping/results"
import { factText, paragraphs } from "@/lib/projects/saved-report"
import { linkable, withoutSecrets } from "@/lib/projects/without-secrets"
import {
  certificateStop,
  chainFindings,
  finalUrl,
  hopMark,
  isOwnStep,
  pastWarning,
  REDIRECT_WORDS,
  siteOf,
  staysOnHttps,
  totalTime,
  type HopMark,
  type HttpExchange,
  type HttpTrace,
} from "@/lib/redirect-chain"
import { stripTracking } from "@/lib/url-links"
import { SourceLine } from "../http-headers/source-line"

const times = (count: number) => (count === 1 ? "one redirect" : `${count} redirects`)

function headline(trace: HttpTrace): string {
  const { hops, end, next } = trace
  const last = hops[hops.length - 1]
  const moves = hops.length - 1
  switch (end) {
    case "loop":
      if (hops.some(({ block }) => hasField(block, "set-cookie"))) {
        return `This link comes back to ${next} after ${times(hops.length)}, so the check stops. A browser that keeps cookies may get through.`
      }
      return `This link goes in a circle after ${times(hops.length)} and never arrives.`
    case "limit":
      return `Still redirecting after ${times(hops.length)}. The next address is ${next}.`
    case "failed":
      return `The link leads to ${next}, which could not be checked: ${trace.error}.`
    case "private":
      return `The link leads to ${next}. ${trace.error}, so it could not be followed.`
    case "app":
      return `The link opens an app: ${next}.`
    case "unreadable":
      return "The last redirect has an address that cannot be read."
    case "unfinished":
      if (last.via === "paste") return `The headers stop at a redirect to ${next}.`
      return next
        ? `Stopped after ${times(hops.length)}, on the way to ${next}.`
        : "Stopped before the check was done."
    case "arrived": {
      if (last.block.status === 0) {
        return "The paste has no status line, so it does not show whether this is a redirect."
      }
      const status = statusName(last.block)
      const where = last.url ? new URL(last.url).host : "an address the paste does not name"
      return moves === 0
        ? `No redirect: ${where} answers ${status}.`
        : `This link ends at ${where} after ${times(moves)}, with ${status}.`
    }
  }
}

const MARK: Record<HopMark, { label: string; variant: "outline" | "success" | "warning" } | null> =
  {
    upgrade: { label: "Moves to https", variant: "success" },
    downgrade: { label: "Drops to plain http", variant: "warning" },
    "other-site": { label: "Another site", variant: "outline" },
    "same-site": null,
  }

const STAYS = { label: "Browsers stay on https", variant: "outline" } as const

export default function Chain({
  trace,
  busy,
  at,
}: {
  trace: HttpTrace
  busy: boolean
  at: number | null
}) {
  const { hops, end } = trace
  const final = end === "arrived" ? finalUrl(trace) : null
  const clean = final ? stripTracking(final) : null
  const sentence = busy ? "" : pastWarning(hops, headline(trace))
  const findings = busy ? [] : chainFindings(trace)
  const sites = new Set(hops.flatMap(({ url }) => (url ? [siteOf(url)] : [])))
  const time = totalTime(hops)

  return (
    <div className="space-y-8">
      {!busy && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <Answer spoken={sentence} className="min-w-0 flex-1 basis-80 break-words">
              {sentence}
            </Answer>
            <div className="flex flex-wrap gap-2">
              <ExportMenu
                name="redirects"
                formats={[
                  csvFormat(() =>
                    toCsv(
                      ["step", "url", "status", "location", "ms", "ip"],
                      hops.map((hop, index) => [
                        index + 1,
                        hop.url ?? "",
                        describeStatus(hop.block),
                        fieldValues(hop.block, "location")[0] ?? "",
                        typeof hop.timings?.total === "number" ? roundMs(hop.timings.total) : "",
                        hop.ip ?? "",
                      ])
                    )
                  ),
                  jsonFormat(() => trace),
                ]}
              />
              <SaveReport
                name={withoutSecrets(trace.start ?? hops[0].url ?? "Pasted headers")}
                summary={withoutSecrets(sentence)}
                text={() =>
                  withoutSecrets(
                    paragraphs(
                      factText([
                        ["Ends at", final],
                        ["Without tracking tags", clean?.removed.length ? clean.url : null],
                        ["Sites visited", [...sites].join(", ")],
                      ]),
                      findingsToText(findings)
                    )
                  )
                }
                table={() =>
                  toCsv(
                    ["Step", "Address", "Answer", "Time", "Answered by"],
                    hops.map((hop, index) => [
                      index + 1,
                      withoutSecrets(hop.url ?? "Not in the paste"),
                      describeStatus(hop.block),
                      typeof hop.timings?.total === "number" ? formatMs(hop.timings.total) : "",
                      hop.ip ?? "",
                    ])
                  )
                }
                query={{ url: linkable(trace.start) }}
              />
            </div>
          </div>
          {final && (
            <dl className="space-y-3">
              <Address label="Ends at" url={final}>
                <Entity
                  value={new URL(final).hostname.replace(/^\[|\]$/g, "")}
                  className="font-sans"
                >
                  Look up {new URL(final).hostname}
                </Entity>
              </Address>
              {clean && clean.removed.length > 0 && (
                <Address label="Without tracking tags" url={clean.url}>
                  <span className="text-muted-foreground">Removed {clean.removed.join(", ")}</span>
                </Address>
              )}
            </dl>
          )}
          <Facts
            items={[
              { label: "Redirects", value: Math.max(0, hops.length - (end === "arrived" ? 1 : 0)) },
              { label: "Sites visited", value: [...sites].join(", ") || "Not named" },
              ...(time !== null ? [{ label: "Time on the way", value: formatMs(time) }] : []),
            ]}
          />
        </div>
      )}

      <Section title="Step by step">
        <ol className="ml-1.5">
          {hops.map((_, index) => (
            <Step
              key={index}
              way={hops.slice(0, index + 1)}
              next={hops[index + 1]?.url ?? trace.next ?? null}
            />
          ))}
        </ol>
      </Section>

      {findings.length > 0 && (
        <Section title="Worth knowing">
          <FindingList findings={findings} />
        </Section>
      )}

      {!busy && (
        <div className="space-y-3">
          <SourceLine trace={trace} hop={hops[hops.length - 1]} at={at} />
          {end === "arrived" && hops[0].via !== "paste" && (
            <p className="text-muted-foreground text-xs text-pretty">
              A script inside a page can still move visitors on, which headers do not show. Some
              links also send phones, countries or first-time visitors elsewhere.
            </p>
          )}
          <RawOutput
            text={hops
              .map((hop) => [hop.url && `# ${hop.url}`, hop.raw].filter(Boolean).join("\n"))
              .join("\n\n")}
            label="Raw headers"
          />
        </div>
      )}
    </div>
  )
}

function Address({
  label,
  url,
  children,
}: {
  label: string
  url: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm">
        {/* text, not a link: the point is to know before opening it */}
        <span className="flex items-start gap-1">
          <span className="min-w-0 py-1.5 font-mono break-all">{url}</span>
          <CopyButton value={url} label={label === "Ends at" ? "final address" : "clean address"} />
        </span>
        {children}
      </dd>
    </div>
  )
}

function Step({ way, next }: { way: HttpExchange[]; next: string | null }) {
  const hop = way[way.length - 1]
  const { block, url, timings, ip } = hop
  const { meaning } = statusWords(block.status)
  const moved =
    fieldValues(block, "location").length > 0 &&
    (isOwnStep(block)
      ? "The browser made this step by itself, without asking the site"
      : REDIRECT_WORDS[block.status])
  const change = url && next && /^https?:/.test(next) ? hopMark(url, next) : null
  const mark =
    change === "downgrade" && next && staysOnHttps(way, next) ? STAYS : change && MARK[change]
  const stop = certificateStop(hop)
  const cookies = fieldValues(block, "set-cookie").length
  const facts = [
    typeof timings?.total === "number" ? formatMs(timings.total) : null,
    cookies > 0 ? `sets ${cookies} ${cookies === 1 ? "cookie" : "cookies"}` : null,
  ].filter(Boolean)
  return (
    <li className="relative border-l pb-6 pl-5 last:border-transparent last:pb-0">
      <span
        aria-hidden="true"
        className="bg-background border-foreground absolute top-1.5 -left-[5px] size-2.5 rounded-full border-2"
      />
      <p className="font-mono text-sm break-all">{url ?? "Address not in the paste"}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="tabular font-medium">
          {block.status === 0 ? "No status line" : statusName(block)}
        </span>
        {stop && <Badge variant="warning">Certificate warning</Badge>}
        {mark && <Badge variant={mark.variant}>{mark.label}</Badge>}
      </div>
      <p className="text-muted-foreground mt-1 text-sm text-pretty">
        {stop && `${stop.reason}. `}
        {moved ||
          (next
            ? "The page itself moves visitors on"
            : block.status === 0
              ? "Copy the line above the headers too, the one that starts with HTTP"
              : meaning.charAt(0).toUpperCase() + meaning.slice(1))}
        .
      </p>
      {(facts.length > 0 || ip) && (
        <p className="text-muted-foreground tabular mt-0.5 text-xs">
          {facts.join(", ")}
          {facts.length > 0 && ip && ", "}
          {ip && <Entity value={ip} />}
        </p>
      )}
    </li>
  )
}
