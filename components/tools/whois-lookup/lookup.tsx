"use client"

import { useState } from "react"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { describeRegistration } from "@/lib/net/rdap/describe"
import {
  holderName,
  isPool,
  lookupNetwork,
  unregisteredReason,
  type NetworkRecord,
} from "@/lib/net/rdap/network"
import { parseDomainList, parseWhoisQuery } from "@/lib/net/rdap/query"
import {
  addRegistrarRecord,
  lookupRegistration,
  type Registration,
} from "@/lib/net/rdap/registration"
import { targetText, type Target } from "@/lib/net/target"
import { DomainResult } from "./domain-result"
import { NetworkResult } from "./network-result"

type Result =
  | { kind: "domain"; host: string; record: Registration }
  | { kind: "network"; record: NetworkRecord }
  // private, reserved or set aside, which is an answer without asking anyone
  | { kind: "unassigned"; text: string }

function spokenVerdict(result: Result): string {
  if (result.kind === "domain") {
    const { text, flag } = describeRegistration(result.record)
    return [`${result.record.domain} ${text}`, flag?.label].filter(Boolean).join(" ")
  }
  if (result.kind === "unassigned") return result.text
  const { record } = result
  if (isPool(record)) {
    return `${record.registry} answered with ${record.range} as a whole, which does not say who holds ${record.query}, or whether anyone does.`
  }
  return `${record.query} is registered to ${holderName(record) ?? "a holder the record does not name"} at ${record.registry}.`
}

const EXAMPLES = ["wikipedia.org", "bbc.co.uk", "8.8.8.8", "AS13335"]

export default function LookupPanel({
  query,
  onQueryChange,
  onList,
}: {
  query: string
  onQueryChange: (query: string) => void
  // several names at once belong to the other tab
  onList: (list: string) => void
}) {
  const [invalid, setInvalid] = useState<string | null>(null)

  const asIs = parseWhoisQuery(query)
  const lookup = useRun<[Target], Result>(
    async ({ signal, update }, target) => {
      if (target.kind !== "domain") {
        const reason = unregisteredReason(target)
        if (reason) return { kind: "unassigned", text: reason }
        return { kind: "network", record: await lookupNetwork(target, signal) }
      }
      const { host } = target
      const record = await lookupRegistration(host, signal)
      update({ kind: "domain", host, record })
      return { kind: "domain", host, record: await addRegistrarRecord(record, signal) }
    },
    { name: "whois-lookup/lookup", input: asIs && [asIs], by: targetText }
  )

  // an answer to the last question would read as one to this
  const refuse = (message: string) => {
    lookup.reset()
    setInvalid(message)
  }

  const start = (value: string) => {
    if (!value.trim()) {
      return refuse("Enter a domain, an IP address or an AS number, such as example.com.")
    }
    const target = parseWhoisQuery(value)
    if (!target) {
      const { domains } = parseDomainList(value)
      if (domains.length > 1) return onList(domains.join(","))
      return refuse(
        `"${value.trim()}" is not a domain, an IP address or an AS number. Try example.com, 8.8.8.8 or AS13335.`
      )
    }
    setInvalid(null)
    // a pasted link can carry a login or a token, which has no place in the address bar
    if (target.kind !== "prefix" && /[/@?#]/.test(value)) onQueryChange(targetText(target))
    lookup.run(target)
  }

  const { data } = lookup

  return (
    <div className="space-y-6">
      <TargetForm
        label="Domain, IP address or AS number"
        value={query}
        onChange={(value) => {
          onQueryChange(value)
          setInvalid(null)
        }}
        onRun={start}
        onStop={lookup.stop}
        busy={lookup.busy}
        runLabel="Look up"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
      />

      {/* always mounted, because a live region that arrives with its text is often not read */}
      <p role="status" className="sr-only">
        {data ? spokenVerdict(data) : ""}
      </p>

      {lookup.error !== null && <RunError error={lookup.error} onRetry={() => start(query)} />}

      {!data && !lookup.busy && lookup.error === null && (
        <EmptyResult>
          The holder, registrar, expiry date, name servers and abuse contact, read from the registry
          itself.
        </EmptyResult>
      )}

      {!data && lookup.busy && <LoadingRows label={`Looking up ${query}`} />}

      {data && (
        <div aria-busy={lookup.busy}>
          {data.kind === "domain" ? (
            <DomainResult
              host={data.host}
              answer={spokenVerdict(data)}
              record={data.record}
              pending={lookup.busy}
              at={lookup.at ?? undefined}
            />
          ) : data.kind === "unassigned" ? (
            <p className="text-lg text-pretty">{data.text}</p>
          ) : (
            <NetworkResult
              record={data.record}
              answer={spokenVerdict(data)}
              at={lookup.at ?? undefined}
            />
          )}
        </div>
      )}
    </div>
  )
}
