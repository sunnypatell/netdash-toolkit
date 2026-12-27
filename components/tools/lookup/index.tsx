"use client"

import { Suspense, lazy, useMemo, useState } from "react"
import { parseAsString, useQueryState } from "nuqs"
import { Search } from "lucide-react"
import { LoadingRows } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { forgetRuns, runKey } from "@/components/net/use-run"
import { ToolHeader } from "@/components/ui/tool-header"
import { targetText, type Target } from "@/lib/net/target"
import { MAX_TARGETS, readRequest, requestText, specialAsn, specialSpace } from "./request"
import { SpecialReport } from "./special"

const DomainReport = lazy(() => import("./domain"))
const AddressReport = lazy(() => import("./address"))
const PrefixReport = lazy(() => import("./prefix"))
const AsnReport = lazy(() => import("./asn"))
const BulkReport = lazy(() => import("./bulk"))

const STARTERS: [example: string, answers: string][] = [
  ["example.com", "Registration, DNS, mail, certificate and hosting"],
  ["8.8.8.8", "Owner, route, location, open ports and reputation"],
  ["1.1.1.0/24", "Who announces it, RPKI, visibility and route objects"],
  ["AS13335", "Holder, transit providers, customers, prefixes and peering"],
  ["8.8.8.8 1.1.1.1 9.9.9.9", `A table for up to ${MAX_TARGETS} addresses, or a pasted log line`],
]

interface Draft {
  // the query it was typed over
  from: string
  text: string
  error: string | null
}

export function Lookup() {
  const [q, setQ] = useQueryState("q", parseAsString.withDefault(""))
  // edits belong to the query they started from, so a followed link brings its own text
  const [draft, setDraft] = useState<Draft>({ from: q, text: q, error: null })
  const [round, setRound] = useState(0)
  // how many entries were over the cap, which the url no longer shows
  const [cut, setCut] = useState({ from: q, count: 0 })
  const request = useMemo(() => readRequest(q), [q])
  const text = draft.from === q ? draft.text : q
  const refused = text === q && request.kind === "invalid" ? request.error : null
  const error = (draft.from === q ? draft.error : null) ?? refused

  const run = (value: string) => {
    const next = readRequest(value)
    if (next.kind === "empty" || next.kind === "invalid") {
      const reason =
        next.kind === "empty" ? "Enter a domain, address, prefix or AS number." : next.error
      return setDraft({ from: q, text: value, error: reason })
    }
    const wanted = requestText(next)
    setDraft({ from: wanted, text: wanted, error: null })
    setCut({ from: wanted, count: next.kind === "many" ? next.dropped : 0 })
    setRound((count) => count + 1)
    // the button asks again, only arriving here brings the old table back
    forgetRuns(runKey("lookup/bulk", wanted))
    // every report is a page of its own, so the back button returns to the one before
    if (wanted !== q) void setQ(wanted, { history: "push" })
  }

  return (
    // fills a phone's first screen, or an opening report throws what follows off it
    <div className="tool-container max-sm:min-h-[calc(100svh-8.5rem)]">
      <ToolHeader
        icon={Search}
        title="Lookup"
        description="Everything public about a domain, IP address, prefix or AS number, on one page"
      />
      <div data-not-in-link={(text !== "" && text !== q) || undefined}>
        <TargetForm
          label="Domain, address, prefix or AS number"
          value={text}
          onChange={(value) => setDraft({ from: q, text: value, error: null })}
          onRun={run}
          runLabel="Look up"
          placeholder="example.com"
          error={error}
        />
      </div>
      {/* a followed link swaps the report in place, which nothing else would announce */}
      <p role="status" className="sr-only">
        {request.kind === "one"
          ? `Report on ${targetText(request.target)}`
          : request.kind === "many"
            ? `Report on ${request.targets.length} entries`
            : ""}
      </p>
      {request.kind === "one" ? (
        <Suspense
          key={`${targetText(request.target)}#${round}`}
          fallback={<LoadingRows rows={6} label="Opening the report" />}
        >
          <Report target={request.target} />
        </Suspense>
      ) : request.kind === "many" ? (
        <Suspense key={`${q}#${round}`} fallback={<LoadingRows rows={6} />}>
          <BulkReport
            targets={request.targets}
            dropped={request.dropped || (cut.from === q ? cut.count : 0)}
          />
        </Suspense>
      ) : (
        <Starters onPick={run} />
      )}
    </div>
  )
}

function Starters({ onPick }: { onPick: (value: string) => void }) {
  return (
    <section aria-label="What to look up" className="space-y-1">
      <h2 className="text-muted-foreground text-sm">Try one of these</h2>
      <ul className="divide-y">
        {STARTERS.map(([example, answers]) => (
          <li key={example} className="flex flex-col gap-x-6 py-2 sm:flex-row sm:items-baseline">
            <button
              type="button"
              onClick={() => onPick(example)}
              className="text-link focus-visible:ring-ring min-h-6 shrink-0 rounded-sm text-left font-mono text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 sm:w-60"
            >
              {example}
            </button>
            <span className="text-muted-foreground text-sm">{answers}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Report({ target }: { target: Target }) {
  if (target.kind === "domain") return <DomainReport domain={target.host} />
  if (target.kind === "asn") {
    const reserved = specialAsn(target.asn)
    if (!reserved) return <AsnReport asn={target.asn} />
    return <SpecialReport text={targetText(target)} space={reserved} />
  }
  const text = targetText(target)
  const special = specialSpace(text)
  if (special) return <SpecialReport text={text} space={special} />
  return target.kind === "ip" ? <AddressReport target={target} /> : <PrefixReport target={target} />
}
