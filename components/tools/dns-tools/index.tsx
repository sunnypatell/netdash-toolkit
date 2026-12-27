"use client"

import { useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Globe } from "lucide-react"
import { EmptyResult, LoadingRows, RunError } from "@/components/net/run-status"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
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
  ALL,
  digOutput,
  explainOutcome,
  lookupSentence,
  outcomeOf,
  recordGroups,
  runLookup,
  type Lookup,
  type LookupType,
} from "@/lib/net/dns-lookup"
import {
  parseDnsQuery,
  pickServer,
  privateAddressText,
  serversFor,
  type DnsQuery,
  type DnsServer,
} from "@/lib/net/dns-query"
import { RECORD_TYPES, TYPE_MEANING, digText } from "@/lib/net/dns-records"
import { CompareSection, DnssecSection, TraceSection } from "./checks"
import { RecordsSection } from "./records"
import { SavedAnswer, fromSaved, toSaved, type SavedLookup } from "./saved"

const EXAMPLES = ["github.com", "wikipedia.org", "8.8.8.8", "dnssec-failed.org"]

// both pickers and the button fit one row on a phone without the address and the meaning
const TRIGGER =
  "h-10 w-auto max-sm:px-2.5 max-sm:[&_[data-slot=select-value]_.text-muted-foreground]:hidden"

const readType = (text: string): LookupType =>
  RECORD_TYPES.find((type) => type === text.toUpperCase()) ?? ALL

export function DNSTools() {
  const desktop = useIsElectron()
  const [params, setParams] = useQueryStates(
    {
      name: parseAsString.withDefault(""),
      type: parseAsString.withDefault(ALL),
      provider: parseAsString.withDefault("cloudflare"),
    },
    { history: "replace" }
  )
  const type = readType(params.type)
  const { server, notice } = pickServer(params.provider, desktop)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedLookup | null>(null)

  const serverFor = (query: DnsQuery) =>
    query.server ? pickServer(`@${query.server}`, desktop).server : server
  const asIs = parseDnsQuery(params.name)
  const lookup = useRun<[DnsServer, DnsQuery, LookupType], Lookup>(
    ({ signal, update }, with_, query, wanted) => runLookup(with_, query, wanted, signal, update),
    {
      name: "dns-tools/lookup",
      input: asIs && [serverFor(asIs), asIs, asIs.type ?? type],
      by: (with_, query, wanted) => [with_.id, query.name, wanted],
      worth: (found) => outcomeOf(found) !== "failed",
    }
  )

  const start = (text: string, wanted: LookupType = type) => {
    const query = parseDnsQuery(text)
    if (!query) {
      return setInvalid("Enter a domain name or one IP address, such as example.com or 8.8.8.8.")
    }
    const picked = serverFor(query)
    const hidden = privateAddressText(query)
    if (hidden && !picked.direct) return setInvalid(hidden)
    setInvalid(null)
    const askFor = query.type ?? wanted
    void setParams({
      name: query.address ?? query.name,
      // the picker keeps its place while an address is looked up in reverse
      ...(query.address ? {} : { type: askFor === ALL ? null : askFor }),
      ...(query.server ? { provider: `@${query.server}` } : {}),
    })
    lookup.run(picked, query, askFor)
  }

  const { data } = lookup
  const explanation = data && !lookup.busy ? explainOutcome(data) : null
  const servers = serversFor(desktop)
  const listed = servers.some((entry) => entry.id === server.id) ? servers : [...servers, server]

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Globe}
        title="DNS Tools"
        description="Every common record for a name, explained, from the resolver you pick"
        actions={
          <>
            <LoadFromProject
              itemType="dns"
              size="sm"
              onLoad={(data, item) => {
                const next = fromSaved(data, item.createdAt)
                if (!next) return false
                const wanted = readType(next.type)
                lookup.reset()
                setInvalid(null)
                setSaved(next)
                void setParams({
                  name: next.name,
                  type: wanted === ALL ? null : wanted,
                  provider: next.resolver || null,
                })
              }}
            />
            <ExportMenu
              name={`dns-${data?.query.address ?? data?.query.name ?? "records"}`}
              disabled={!data}
              formats={[
                csvFormat(() => toCsv(["name", "type", "ttl", "value"], rowsOf(data))),
                jsonFormat(() => exportOf(data)),
                {
                  label: "Zone file",
                  extension: "zone",
                  mime: "text/plain",
                  build: () => `${digText(recordsOf(data))}\n`,
                },
              ]}
            />
            {data && !lookup.busy && (
              <SaveToProject
                itemType="dns"
                itemName={`${data.query.address ?? data.query.name} DNS${data.type === ALL ? "" : ` ${data.type}`}`}
                itemData={toSaved(data)}
                toolSource="DNS Tools"
                size="sm"
              />
            )}
          </>
        }
      />

      <TargetForm
        label="Domain name or IP address"
        value={params.name}
        onChange={(name) => {
          void setParams({ name: name || null })
          setInvalid(null)
        }}
        onRun={start}
        onStop={lookup.stop}
        busy={lookup.busy}
        runLabel="Look up"
        placeholder="example.com"
        error={invalid}
        hint={notice}
        examples={EXAMPLES}
      >
        <Select
          value={type}
          onValueChange={(value) => void setParams({ type: value === ALL ? null : value })}
        >
          <SelectTrigger className={TRIGGER} aria-label="Record type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All common</SelectItem>
            {RECORD_TYPES.map((each) => (
              <SelectItem key={each} value={each}>
                {each}
                <span className="text-muted-foreground">{TYPE_MEANING[each]}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={server.id}
          onValueChange={(value) =>
            void setParams({ provider: value === "cloudflare" ? null : value })
          }
        >
          <SelectTrigger className={TRIGGER} aria-label="Resolver">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {listed.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.label}
                {entry.address && entry.address !== entry.label && (
                  <span className="text-muted-foreground font-mono text-xs">{entry.address}</span>
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TargetForm>

      {lookup.error !== null && (
        <RunError error={lookup.error} onRetry={() => start(params.name)} />
      )}
      {!data && !lookup.busy && lookup.error === null && (
        <EmptyResult>
          Addresses, mail, name servers, text records and DNSSEC in one go. Paste an IP address for
          its reverse name, or a whole dig command.
        </EmptyResult>
      )}

      <div className="space-y-8">
        <div className="space-y-2">
          <p role="status" className="text-lg text-pretty">
            {data && (
              <>
                <strong className="break-all">{data.query.address ?? data.query.name}</strong>{" "}
                {lookupSentence(data)}
              </>
            )}
          </p>
          {explanation && (
            <p className="text-muted-foreground max-w-prose text-sm text-pretty">{explanation}</p>
          )}
        </div>

        {!data && lookup.busy && <LoadingRows label={`Asking ${server.label}`} />}
        {data && (
          <>
            <RecordsSection
              lookup={data}
              busy={lookup.busy}
              onLookup={(name) => start(name, ALL)}
              output={digOutput(data)}
            />
            <DnssecSection lookup={data} busy={lookup.busy} />
            {!lookup.busy && (
              // keyed by the run, so an old comparison never sits under a new answer
              <div key={lookup.at} className="space-y-8">
                <CompareSection lookup={data} at={lookup.at} />
                <TraceSection lookup={data} at={lookup.at} desktop={desktop} />
              </div>
            )}
          </>
        )}
        {saved && saved.name === params.name && (
          <SavedAnswer saved={saved} renewed={data !== null} />
        )}
      </div>
    </div>
  )
}

const recordsOf = (lookup: Lookup | null) =>
  lookup ? recordGroups(lookup).flatMap((group) => group.records) : []

const rowsOf = (lookup: Lookup | null) =>
  recordsOf(lookup).map((record) => [record.name, record.type, record.ttl, record.data])

const exportOf = (lookup: Lookup | null) =>
  lookup && {
    name: lookup.query.name,
    address: lookup.query.address,
    resolver: lookup.server.label,
    zone: lookup.zone,
    dnssec: lookup.dnssec?.state,
    dnssecBrokenAt: lookup.dnssec?.behindAlias?.target,
    results: lookup.results.map(({ type, name, reply, bogus }) => ({
      type,
      name,
      status: reply?.status ?? "no answer",
      failedDnssec: Boolean(bogus),
      chain: reply?.chain,
      records: reply?.records,
    })),
  }
