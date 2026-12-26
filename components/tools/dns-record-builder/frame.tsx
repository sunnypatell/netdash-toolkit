"use client"

import { useEffect, useState, type ReactNode } from "react"
import { Mark } from "@/components/tools/email-diagnostics/mark"
import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { sameSet, type Published } from "@/lib/dns-records-build/current"
import {
  EXAMPLE_DOMAIN,
  isHostName,
  readHost,
  type Draft,
  type Problem,
  type RecordType,
} from "@/lib/dns-records-build/record"
import type { Severity } from "@/lib/findings"
import { Output } from "./output"

interface FrameProps {
  // what the record is called in a sentence: "SPF record"
  noun: string
  // "Domain" for most, "Server name" where the record belongs to a host
  hostLabel?: string
  domain: string
  onDomainChange: (domain: string) => void
  draft: Draft
  // where the draft goes, known before there is a value
  target: { name: string; type: RecordType }
  // reads what is published and fills the form with it
  load: (signal: AbortSignal) => Promise<Published>
  // for records whose text says less than the file behind it
  same?: boolean
  children: ReactNode
  // more to publish than dns records
  extra?: ReactNode
}

const LEVEL: Record<Problem["level"], Severity> = {
  error: "broken",
  warning: "risk",
  note: "info",
}

export function Frame({
  noun,
  hostLabel = "Domain",
  domain,
  onDomainChange,
  draft,
  target,
  load,
  same,
  children,
  extra,
}: FrameProps) {
  // nothing is called wrong while it is still being typed
  const [left, setLeft] = useState(false)
  const [asked, setAsked] = useState(false)
  const current = useRun<[], Published>(({ signal }) => load(signal))
  const { reset } = current
  // a late answer for the old name must not fill the form for the new one
  useEffect(() => reset, [reset, target.name, target.type])
  const host = readHost(domain)
  const valid = isHostName(host)
  const error = valid
    ? null
    : host !== "" && (left || asked)
      ? `${domain.trim()} is not a valid name. Enter one such as ${EXAMPLE_DOMAIN}.`
      : asked
        ? `Enter a name first, such as ${EXAMPLE_DOMAIN}.`
        : null

  const published = current.data
  const listed = draft.problems.filter((problem) => !problem.field)
  const broken = draft.problems.some((problem) => problem.level === "error")

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-start"
          onSubmit={(event) => {
            event.preventDefault()
            setAsked(true)
            if (valid) current.run()
          }}
        >
          <Field
            label={hostLabel}
            hint={host === "" ? `Shown for ${EXAMPLE_DOMAIN} until you enter yours.` : undefined}
            error={error}
            className="w-full max-w-md"
          >
            {(control) => (
              <Input
                {...control}
                value={domain}
                onChange={(event) => {
                  setLeft(false)
                  setAsked(false)
                  onDomainChange(event.target.value)
                }}
                onBlur={() => setLeft(true)}
                placeholder={EXAMPLE_DOMAIN}
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="outline"
            className="h-10 self-start sm:mt-5"
            disabled={current.busy}
          >
            {current.busy ? "Loading the current record" : "Load the current record"}
          </Button>
        </form>
        {current.error !== null && <RunError error={current.error} onRetry={() => current.run()} />}
        {published && (
          <Current
            published={published}
            noun={noun}
            same={
              same ??
              sameSet(
                published.values,
                draft.records.map((record) => record.value)
              )
            }
          />
        )}
      </div>

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0 space-y-5">{children}</div>
        <div className="min-w-0 space-y-6">
          <Answer spoken={draft.summary}>{draft.summary}</Answer>
          {listed.length > 0 && (
            <ul className="space-y-2">
              {listed.map((problem) => (
                <li key={problem.text} className="flex items-start gap-2 text-sm text-pretty">
                  <Mark severity={LEVEL[problem.level]} className="mt-0.5" />
                  <span>{problem.text.replace(/\.$/, "")}.</span>
                </li>
              ))}
            </ul>
          )}
          {draft.records.length > 0 && (
            <Output records={draft.records} others={published?.others ?? null} broken={broken} />
          )}
          {extra}
          {draft.parts.length > 0 && (
            <Section title="What it says">
              <dl className="divide-y text-sm">
                {draft.parts.map((part, index) => (
                  <div
                    key={index}
                    className="grid gap-x-4 gap-y-0.5 py-2 first:pt-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
                  >
                    <dt className="font-mono text-[0.8125rem] wrap-anywhere">{part.text}</dt>
                    <dd className="text-muted-foreground text-pretty">{part.meaning}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}

function Current({
  published: { name, values, type },
  noun,
  same,
}: {
  published: Published
  noun: string
  same: boolean
}) {
  if (values.length === 0) {
    return (
      <p role="status" className="text-sm">
        No {noun} is published at <span className="font-mono break-all">{name}</span> yet.
      </p>
    )
  }
  const crowded = type === "TXT" && values.length > 1
  return (
    <div className="space-y-1.5 text-sm">
      <p role="status">
        {crowded
          ? `${values.length} of these are published, and only one may be. Replace them all with the one below.`
          : same
            ? "This is what is published now. Change it below."
            : "What you have below differs from what is published now:"}
      </p>
      {(crowded || !same) && (
        <pre className="bg-muted scrollbar-slim max-h-40 overflow-auto rounded-md px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
          {values.join("\n")}
        </pre>
      )}
    </div>
  )
}
