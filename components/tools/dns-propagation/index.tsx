"use client"

import { useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Globe2 } from "lucide-react"
import { PlacePicker } from "@/components/net/place-picker"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { usePlaces } from "@/components/net/use-places"
import { useRun } from "@/components/net/use-run"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { useIsElectron } from "@/components/use-is-electron"
import { toCsv } from "@/lib/csv"
import {
  AUTHORITY_TESTS,
  judge,
  runPropagation,
  type Propagation,
  type Verdict,
} from "@/lib/net/dns-propagation"
import { parseDnsQuery, privateAddressText, type DnsQuery } from "@/lib/net/dns-query"
import { TYPE_MEANING } from "@/lib/net/dns-records"
import { GLOBALPING_TYPES } from "@/lib/net/dns-trace"
import { RESOLVERS } from "@/lib/net/doh"
import type { DnsQueryType } from "@/lib/net/globalping/types"
import { PropagationResults } from "./results"

const EXAMPLES = ["example.com", "github.com", "wikipedia.org"]

const votesOf = ({ groups, failed }: Verdict) =>
  toCsv(
    ["place", "network", "resolver", "answer", "state", "ttl", "values"],
    [
      ...groups.flatMap((group) =>
        group.votes.map((vote) => [
          vote.label,
          vote.network,
          vote.resolver,
          group.letter,
          group.state,
          vote.answer?.ttl,
          [...(group.alias ? [group.alias] : []), ...vote.answer!.values].join(" | "),
        ])
      ),
      ...failed.map((vote) => [
        vote.label,
        vote.network,
        vote.resolver,
        "",
        "failed",
        "",
        vote.failure,
      ]),
    ]
  )

export function DNSPropagation() {
  const desktop = useIsElectron()
  const { codes, setCodes } = usePlaces("world")
  const [params, setParams] = useQueryStates(
    {
      name: parseAsString.withDefault(""),
      type: parseAsString.withDefault("A"),
      expect: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const type = GLOBALPING_TYPES.find((each) => each === params.type.toUpperCase()) ?? "A"
  const [invalid, setInvalid] = useState<string | null>(null)

  const asIs = parseDnsQuery(params.name)
  const typeAsIs = GLOBALPING_TYPES.find((each) => each === (asIs?.type ?? type))
  const check = useRun<[DnsQuery, DnsQueryType], Propagation>(
    (context, query, wanted) => runPropagation(query, wanted, codes, context, desktop),
    {
      name: "dns-propagation/check",
      input: asIs && typeAsIs ? [asIs, typeAsIs] : null,
      by: (query, wanted) => [query.name, wanted, codes],
      worth: ({ votes }) => votes.some((vote) => vote.answer !== null),
    }
  )

  const start = (text: string) => {
    const query = parseDnsQuery(text)
    if (!query) return setInvalid("Enter a domain name, such as example.com.")
    const hidden = privateAddressText(query)
    if (hidden) return setInvalid(hidden)
    const wanted = query.type ?? type
    const asked = GLOBALPING_TYPES.find((each) => each === wanted)
    if (!asked) {
      return setInvalid(
        `The probes cannot ask for ${wanted} records. DNS Tools can compare them across public resolvers.`
      )
    }
    setInvalid(null)
    void setParams({
      name: query.address ?? query.name,
      ...(query.address ? {} : { type: asked === "A" ? null : asked }),
    })
    check.run(query, asked)
  }

  const { data } = check
  const asked = data?.query.address ?? data?.query.name
  const verdict = data && judge(data, check.busy)
  const tests = codes.length + (desktop ? 0 : AUTHORITY_TESTS)

  return (
    <div className="tool-container overflow-visible">
      <ToolHeader
        icon={Globe2}
        title="DNS Propagation Checker"
        description="Ask resolvers around the world for a record and compare them with the domain's own name servers"
        actions={
          <>
            <ExportMenu
              name={`propagation-${asked ?? "results"}`}
              disabled={!verdict}
              formats={[
                csvFormat(() => votesOf(verdict!)),
                jsonFormat(() => ({
                  name: asked,
                  type: data?.type,
                  verdict: verdict?.kind,
                  sentence: verdict?.sentence,
                  notes: verdict?.notes,
                  authorities: data?.authorities,
                  votes: data?.votes,
                })),
              ]}
            />
            {data && verdict && !check.busy && (
              <SaveReport
                name={`${asked} ${data.type}`}
                summary={verdict.sentence}
                text={() => verdict.notes.join("\n")}
                table={() => votesOf(verdict)}
                query={{ name: asked ?? "", type: data.type }}
              />
            )}
          </>
        }
      />

      <div className="space-y-4">
        <TargetForm
          label="Domain name"
          value={params.name}
          onChange={(name) => {
            void setParams({ name: name || null })
            setInvalid(null)
          }}
          onRun={start}
          onStop={check.stop}
          busy={check.busy}
          runLabel="Check"
          placeholder="example.com"
          error={invalid}
          hint={`Uses about ${tests} of your 250 free tests an hour: one per place${desktop ? "" : `, ${AUTHORITY_TESTS} for the domain's own name servers`}, and a few more only when answers differ.`}
          examples={EXAMPLES}
        >
          <Select
            value={type}
            onValueChange={(value) => void setParams({ type: value === "A" ? null : value })}
          >
            <SelectTrigger
              className="h-10 w-auto max-sm:[&_[data-slot=select-value]_.text-muted-foreground]:hidden"
              aria-label="Record type"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GLOBALPING_TYPES.map((each) => (
                <SelectItem key={each} value={each}>
                  {each}
                  <span className="text-muted-foreground">{TYPE_MEANING[each]}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <PlacePicker codes={codes} onChange={setCodes} disabled={check.busy} />
        </TargetForm>

        <Field label="Value you expect (optional)" className="max-w-md">
          {(control) => (
            <Input
              {...control}
              value={params.expect}
              onChange={(event) => void setParams({ expect: event.target.value || null })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !check.busy) start(params.name)
              }}
              placeholder="203.0.113.10"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
      </div>

      {check.error !== null && <RunError error={check.error} onRetry={() => start(params.name)} />}
      {!data && !check.busy && check.error === null && (
        <EmptyResult>
          Whether a DNS change has reached everyone, who still has the old answer, and how long it
          can last.
        </EmptyResult>
      )}

      <div className="space-y-8">
        <p role="status" className="text-lg text-pretty">
          {check.busy
            ? `Asking ${codes.length} places and ${RESOLVERS.length} public resolvers about ${asked ?? params.name}`
            : check.error === null && verdict?.sentence}
        </p>
        {!data && check.busy && <LoadingRows rows={6} label="Asking around the world" />}
        {data && verdict && check.error === null && (
          <PropagationResults
            run={data}
            verdict={verdict}
            busy={check.busy}
            expected={params.expect}
          />
        )}
      </div>
    </div>
  )
}
