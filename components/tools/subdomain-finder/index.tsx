"use client"

import { useCallback, useId, useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Network } from "lucide-react"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { useRun, type RunContext } from "@/components/net/use-run"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  SUBDOMAIN_SOURCES,
  askSource,
  mergeNames,
  type FoundName,
  type Subdomain,
  type SubdomainSource,
  type SubdomainSourceId,
} from "@/lib/net/providers/subdomains"
import { parseTarget } from "@/lib/net/target"
import { NamesTable } from "./names-table"
import { Sources, type SourceReport } from "./sources"
import { useHostChecks, type CheckLog, type Checks } from "./use-host-checks"

interface Answer {
  report: SourceReport
  found: FoundName[]
}

interface Found {
  domain: string
  answers: Answer[]
  checks: CheckLog
}

const NO_CHECKS: Checks = new Map()

const ORDER = SUBDOMAIN_SOURCES.map((source) => source.id)

const EXAMPLES = ["badssl.com", "wikimedia.org"]

const FIRST = SUBDOMAIN_SOURCES.filter((source) => !source.extra)

async function askAll(
  { signal, update }: RunContext<Found>,
  domain: string,
  sources: readonly SubdomainSource[],
  // answers from an earlier run that stay on the page
  kept: readonly Answer[],
  checks: CheckLog
): Promise<Found> {
  const answers = new Map<SubdomainSourceId, Answer>(
    kept.map((answer) => [answer.report.id, answer])
  )
  for (const { id } of sources) {
    answers.set(id, { report: { id, state: "waiting", names: 0 }, found: [] })
  }
  const current = () => ({
    domain,
    answers: ORDER.flatMap((id) => answers.get(id) ?? []),
    checks,
  })
  update(current())
  await Promise.all(
    sources.map(async (source) => {
      const { id } = source
      try {
        const { found, note } = await askSource(source, domain, signal)
        const names = mergeNames(domain, [{ id, found }]).length
        answers.set(id, { report: { id, state: "ok", names, note }, found })
      } catch (error) {
        signal.throwIfAborted()
        answers.set(id, { report: { id, state: "failed", names: 0, error }, found: [] })
      }
      update(current())
    })
  )
  return current()
}

function summarize(
  names: readonly Subdomain[],
  reports: readonly SourceReport[],
  checks: Checks,
  busy: boolean
): string {
  const silent = reports.filter(({ state }) => state === "failed" || state === "stopped")
  const partial = silent.length > 0 ? " Not every source answered, so there may be more." : ""
  if (names.length === 0) {
    if (busy) return "Asking the sources."
    if (silent.length < reports.length) return `No names on file.${partial}`
    return silent.every(({ state }) => state === "stopped")
      ? "Stopped before any source answered."
      : "No source answered, so this says nothing about the domain."
  }
  const checked = names.flatMap((row) => checks.get(row.name) ?? [])
  const untested = checked.filter((check) => check.state === "untested").length
  const live = checked.filter((check) => check.state === "resolves").length + untested
  const wild = checked.filter((check) => check.state === "catch-all").length
  const look = checked.filter((check) => check.worthChecking).length
  const failed = checked.filter((check) => check.state === "unknown").length
  const total = `${names.length.toLocaleString("en")} ${names.length === 1 ? "name" : "names"} found.`
  const state =
    failed === checked.length
      ? ""
      : checked.length === names.length
        ? ` ${live.toLocaleString("en")} ${live === 1 ? "resolves" : "resolve"} now.`
        : ` ${live.toLocaleString("en")} of the ${checked.length.toLocaleString("en")} checked so far ${live === 1 ? "resolves" : "resolve"}.`
  const unchecked =
    failed === 0
      ? ""
      : failed === names.length
        ? ` ${failed === 1 ? "It" : "None of them"} could${failed === 1 ? " not" : ""} be checked, because DNS gave no usable answer.`
        : ` ${failed.toLocaleString("en")} could not be checked.`
  const wildcard =
    wild === 0
      ? ""
      : ` ${wild.toLocaleString("en")} ${wild === 1 ? "gets" : "get"} the same wildcard answer as any made-up name, so DNS cannot say whether ${wild === 1 ? "it exists" : "they exist"}.`
  const unsure =
    untested === 0
      ? ""
      : ` The wildcard test got no reply for ${untested.toLocaleString("en")} of those, so any made-up name may get the same answer.`
  const broken =
    look === 0
      ? ""
      : look === 1
        ? " One broken alias is worth checking."
        : ` ${look} broken aliases are worth checking.`
  return `${total}${state}${unsure}${wildcard}${unchecked}${broken}${busy ? "" : partial}`
}

// the www of a site is one of its subdomains, not the place to look for them
const withoutWww = (host: string) => host.replace(/^www\.(?=.+\.)/, "")

export function SubdomainFinder() {
  const [query, setQuery] = useQueryStates(
    { domain: parseAsString.withDefault("") },
    { history: "replace" }
  )
  const [invalid, setInvalid] = useState<string | null>(null)
  const [slow, setSlow] = useState(false)
  const slowId = useId()

  const asIs = parseTarget(query.domain)
  const search = useRun<[string, readonly SubdomainSource[], readonly Answer[], CheckLog], Found>(
    askAll,
    {
      name: "subdomain-finder/search",
      input: asIs?.kind === "domain" ? [withoutWww(asIs.host), FIRST, [], new Map()] : null,
      by: (name) => name,
      worth: ({ answers }) => answers.some(({ report }) => report.state === "ok"),
    }
  )
  const log = search.data?.checks
  const { checks, checkingAll, checkPage, checkAll, stop: stopChecks, reset } = useHostChecks(log)

  const start = (value: string) => {
    const target = parseTarget(value)
    if (target?.kind !== "domain") {
      search.reset()
      return setInvalid("Enter a domain, such as example.com. Subdomains only exist under names.")
    }
    setInvalid(null)
    reset()
    // a pasted link can carry a login or a token, which has no place in the address bar
    if (/[/@?#]/.test(value)) void setQuery({ domain: target.host })
    search.run(withoutWww(target.host), slow ? SUBDOMAIN_SOURCES : FIRST, [], new Map())
  }

  const { busy } = search
  const domain = search.data?.domain
  const answers = useMemo(
    () =>
      (search.data?.answers ?? []).map((answer) =>
        answer.report.state === "waiting" && !busy
          ? { ...answer, report: { ...answer.report, state: "stopped" as const } }
          : answer
      ),
    [search.data, busy]
  )
  const names = useMemo(
    () =>
      domain
        ? mergeNames(
            domain,
            answers.map(({ report, found }) => ({ id: report.id, found }))
          )
        : [],
    [domain, answers]
  )
  const reports = answers.map((answer) => answer.report)
  const ask = (sources: readonly SubdomainSource[]) => {
    if (!domain || !log) return
    const again = new Set(sources.map((source) => source.id))
    search.run(
      domain,
      sources,
      answers.filter(({ report }) => !again.has(report.id)),
      log
    )
  }
  // the counts move with every dns answer, so only the settled ones are read out
  const settled = names.length > 0 && names.every((row) => checks.has(row.name))

  const checkVisible = useCallback(
    (list: readonly string[]) => {
      if (domain) checkPage(domain, list)
    },
    [domain, checkPage]
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Network}
        title="Subdomain Finder"
        description="Host names under a domain from public records, and which of them still resolve"
      />
      <div className="space-y-8">
        <TargetForm
          label="Domain"
          value={query.domain}
          onChange={(value) => {
            void setQuery({ domain: value || null })
            setInvalid(null)
          }}
          onRun={start}
          onStop={search.stop}
          busy={busy}
          runLabel="Find"
          placeholder="example.com"
          error={invalid}
          examples={EXAMPLES}
        >
          <Checkbox
            id={slowId}
            checked={slow}
            onCheckedChange={(checked) => setSlow(checked === true)}
          />
          <Label htmlFor={slowId} className="min-h-6 font-normal">
            Also ask slower sources
          </Label>
        </TargetForm>

        <p role="status" className="sr-only">
          {domain && !busy
            ? `${domain}: ${summarize(names, reports, settled ? checks : NO_CHECKS, false)}`
            : ""}
        </p>

        {search.error !== null && (
          <RunError error={search.error} onRetry={() => start(query.domain)} />
        )}

        {!search.data && !busy && search.error === null && (
          <EmptyResult>
            Names from certificate logs and DNS records other people collected. Nothing is sent to
            the domain itself; each name is only looked up in public DNS.
          </EmptyResult>
        )}

        {domain && (
          <>
            <p className="text-lg text-pretty">
              <strong className="break-all">{domain}</strong>:{" "}
              {summarize(names, reports, checks, busy)}
            </p>
            {names.length === 0 && busy && <LoadingRows label="Asking the sources" />}
            {names.length > 0 && (
              <NamesTable
                key={domain}
                domain={domain}
                answer={`${domain}: ${summarize(names, reports, checks, busy)}`}
                busy={busy}
                names={names}
                checks={checks}
                checkingAll={checkingAll}
                onCheckPage={checkVisible}
                onCheckAll={(list) => void checkAll(domain, list)}
                onStop={stopChecks}
              />
            )}
            <Sources reports={reports} busy={busy} onAsk={ask} />
          </>
        )}
      </div>
    </div>
  )
}
