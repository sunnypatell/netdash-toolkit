"use client"

import { useDeferredValue, useEffect, useMemo, useState } from "react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ChoiceRow } from "@/components/tools/shared/choice-row"
import { EntryTable } from "@/components/tools/shared/entry-table"
import { SourceLink, ToolLink } from "@/components/tools/shared/reference-links"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { parsePrefix } from "@/lib/net/cidr"
import { lookupHref, nonPublicBlock, parseHost } from "@/lib/net/target"
import { ENTRIES } from "@/lib/reference/all"
import {
  REFERENCE_TABLES,
  sourceOf,
  subjectOf,
  tableInfo,
  toolOf,
  type ReferenceEntry,
  type TableId,
} from "@/lib/reference/entry"
import { find, normalize, type Found } from "@/lib/reference/find"
import {
  loadRegistry,
  parsePortQuery,
  portEntry,
  rangeOf,
  searchRegistry,
  type RegisteredPort,
} from "@/lib/reference/service-ports"
import { commonEntry, registeredEntry } from "@/lib/reference/tables/ports"

const PAGE = 30

interface ResultsProps {
  q: string
  table: TableId | null
  onTable: (table: TableId | null) => void
  // opens a table whole, dropping the search
  onBrowse: (table: TableId) => void
  onShown: (entries: readonly ReferenceEntry[]) => void
}

export function Results({ q, table, onTable, onBrowse, onShown }: ResultsProps) {
  const term = useDeferredValue(q.trim())
  const curated = useMemo(() => find(ENTRIES, term, table), [term, table])
  const registry = useRegistry(term, curated)
  const found = useMemo(
    () => withRegistry(curated, registry.entries, term),
    [curated, registry.entries, term]
  )

  const inTable = (entry: ReferenceEntry) => table === null || entry.table === table
  const exact = found.exact.filter(inTable)
  const related = found.related.filter(inTable)
  const browsed = useMemo(() => ENTRIES.filter((entry) => entry.table === table), [table])

  useEffect(() => {
    onShown(
      term
        ? [...found.exact, ...found.related].filter(
            (entry) => table === null || entry.table === table
          )
        : browsed
    )
  }, [onShown, term, found, table, browsed])

  return (
    <div className="space-y-6">
      <TablePicker found={term ? found : null} table={table} onTable={onTable} />
      {term ? (
        <Matches
          key={`${term} ${table}`}
          term={term}
          found={found}
          exact={exact}
          related={related}
          table={table}
          registry={registry.state}
          onTable={onTable}
          onBrowse={onBrowse}
        />
      ) : (
        table && (
          <EntryTable
            table={table}
            entries={browsed}
            term=""
            aside={
              <span className="flex flex-wrap items-center gap-x-4">
                <span>{browsed.length} rows</span>
                <TableTool table={table} />
              </span>
            }
          />
        )
      )}
    </div>
  )
}

function TableTool({ table }: { table: TableId }) {
  const { tool } = tableInfo(table)
  return tool ? <ToolLink link={tool} /> : null
}

function TablePicker({
  found,
  table,
  onTable,
}: {
  found: Found | null
  table: TableId | null
  onTable: (table: TableId | null) => void
}) {
  const counts = new Map<TableId, number>()
  for (const entry of found ? [...found.exact, ...found.related] : []) {
    counts.set(entry.table, (counts.get(entry.table) ?? 0) + 1)
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
  const tables = REFERENCE_TABLES.filter(({ id }) => !found || counts.has(id) || id === table)
  // one table holds every match, so there is nothing to narrow
  if (found && table === null && counts.size < 2) return null
  return (
    <ChoiceRow
      label="Table"
      value={table ?? "all"}
      onChange={(next) => onTable(next === "all" ? null : next)}
      options={[
        { value: "all" as const, label: "All tables", count: found ? total : undefined },
        ...tables.map(({ id, label }) => ({
          value: id,
          label,
          count: found ? (counts.get(id) ?? 0) : undefined,
        })),
      ]}
    />
  )
}

interface MatchesProps {
  term: string
  found: Found
  exact: readonly ReferenceEntry[]
  related: readonly ReferenceEntry[]
  table: TableId | null
  registry: RegistryState
  onTable: (table: TableId | null) => void
  onBrowse: (table: TableId) => void
}

function Matches({
  term,
  found,
  exact,
  related,
  table,
  registry,
  onTable,
  onBrowse,
}: MatchesProps) {
  const [all, setAll] = useState(false)
  const [top, ...others] = exact
  const asked = found.address ?? found.network
  const elsewhere = found.exact.length + found.related.length
  const shown = all ? related : related.slice(0, PAGE)

  return (
    <div className="space-y-8">
      {top ? (
        <TopHit entry={top} address={asked} others={others.length} />
      ) : table !== null && related.length === 0 && elsewhere > 0 ? (
        <EmptyResult>
          Nothing in {tableInfo(table).label} matches {term}. Other tables have {elsewhere}{" "}
          {elsewhere === 1 ? "match" : "matches"}.{" "}
          <Button variant="link" className="h-auto p-0" onClick={() => onTable(null)}>
            Search all tables
          </Button>
        </EmptyResult>
      ) : (
        <NoExactHit term={term} found={found} related={related.length} registry={registry} />
      )}

      {found.tables.length > 0 && table === null && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {found.tables.map((id) => (
            <Button
              key={id}
              variant="link"
              className="h-auto min-h-6 p-0"
              onClick={() => onBrowse(id)}
            >
              Browse all {tableInfo(id).label}
            </Button>
          ))}
        </p>
      )}

      {others.length > 0 && (
        <Section
          title={asked && top.table !== "masks" ? "Also inside" : `Other meanings of ${term}`}
          aside={others.length}
        >
          <HitList entries={others} />
        </Section>
      )}

      {related.length > 0 && (
        <Section
          title={found.network && !top ? `Inside ${found.network}` : `Mentions ${term}`}
          aside={related.length}
        >
          <HitList entries={shown} />
          {shown.length < related.length && (
            <Button variant="outline" onClick={() => setAll(true)}>
              Show all {related.length}
            </Button>
          )}
        </Section>
      )}

      {registry === "failed" && (
        <p className="text-muted-foreground text-sm">
          The full IANA port list did not load, so a rarely used port could be missing here. Reload
          the page to try again.
        </p>
      )}
    </div>
  )
}

function headline(entry: ReferenceEntry, address: string | undefined): [string, string] {
  if (address && (entry.table === "ipv4" || entry.table === "ipv6") && entry.key !== address) {
    return [address, ` is in ${entry.key}, ${entry.name}`]
  }
  return [subjectOf(entry), `: ${entry.name}`]
}

function TopHit({
  entry,
  address,
  others,
}: {
  entry: ReferenceEntry
  address?: string
  others: number
}) {
  const [subject, name] = headline(entry, address)
  const more =
    others === 0 ? "" : ` ${others} other ${others === 1 ? "match is" : "matches are"} below.`
  return (
    <div className="space-y-2">
      <Answer spoken={`${subject}${name}. ${entry.text}${more}`}>
        <span className="tabular font-semibold break-words">
          {subject}
          {name}
        </span>
        <CopyButton
          value={entry.key}
          label={subjectOf(entry)}
          size="icon-sm"
          className="ml-1 align-middle"
        />
      </Answer>
      <Meaning entry={entry} className="max-w-3xl" />
    </div>
  )
}

function Meaning({ entry, className }: { entry: ReferenceEntry; className?: string }) {
  const tool = toolOf(entry)
  return (
    <div className={className}>
      <p className="text-pretty">{entry.text}</p>
      {entry.check && <p className="text-muted-foreground mt-1 text-pretty">{entry.check}</p>}
      <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-result>
        {tool && <ToolLink link={tool} />}
        <SourceLink link={sourceOf(entry)} />
        <span className="text-muted-foreground text-xs">
          {[tableInfo(entry.table).label, entry.note].filter(Boolean).join(", ")}
        </span>
      </p>
    </div>
  )
}

function HitList({ entries }: { entries: readonly ReferenceEntry[] }) {
  return (
    <ul>
      {entries.map((entry) => (
        <li
          key={`${entry.table} ${entry.key} ${entry.name} ${entry.note ?? ""}`}
          className="grid gap-x-6 gap-y-1 border-b py-3 text-sm first:pt-0 md:grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)]"
        >
          <div className="min-w-0">
            <p className="flex items-start gap-1">
              <span className="tabular min-w-0 font-mono font-medium break-words">
                {subjectOf(entry)}
              </span>
              <CopyButton
                value={entry.key}
                label={`${subjectOf(entry)}, ${entry.name}`}
                size="icon-sm"
                className="-my-1.5 shrink-0"
              />
            </p>
            <p className="break-words">{entry.name}</p>
          </div>
          <Meaning entry={entry} className="min-w-0" />
        </li>
      ))}
    </ul>
  )
}

function NoExactHit({
  term,
  found,
  related,
  registry,
}: {
  term: string
  found: Found
  related: number
  registry: RegistryState
}) {
  const asked = found.address ?? found.network
  const parsed = asked && parsePrefix(asked, { 4: 32, 6: 128 })
  if (parsed && parsed.ok) {
    const reason = nonPublicBlock(parsed.block)
    const sentence =
      related > 0
        ? `No one range here holds all of ${asked}. The ones inside it are below.`
        : reason
          ? `${asked} is ${reason}, and no named range here holds it.`
          : `${asked} is ${found.address ? "an ordinary public address" : "ordinary public space"}. No reserved range holds it.`
    return (
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {!reason && (
          <p className="text-sm" data-result>
            <ToolLink link={{ label: "See who runs it", href: lookupHref(asked) }} />
          </p>
        )}
      </div>
    )
  }

  const length = Number(/^\/(\d{1,3})$/.exec(term)?.[1] ?? 0)
  if (length > 32 && length <= 128) {
    const sentence = `/${length} is an IPv6 prefix length, as in 2001:db8::/${length}. IPv4 stops at /32.`
    return (
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        <p className="text-sm" data-result>
          <ToolLink
            link={{
              label: "See what each length is used for",
              href: "/tools/ipv6-reference/#lengths",
            }}
          />
        </p>
      </div>
    )
  }

  const ports = parsePortQuery(normalize(term))
  if (ports.kind === "port" && registry === "ready") {
    const range = rangeOf(ports.port)
    const sentence =
      ports.port === 0
        ? "Port 0 is reserved. Asking for it means any free port will do."
        : `Port ${ports.port} has no registered service.`
    return (
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {range && ports.port > 0 && (
          <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
            It is in {range.start} to {range.end}, the {range.name.toLowerCase()}.{" "}
            {range.assignment}
          </p>
        )}
      </div>
    )
  }
  if (related > 0) return null
  if (registry === "loading") {
    return (
      <p role="status" className="text-muted-foreground py-8 text-center text-sm">
        Searching the full IANA port list
      </p>
    )
  }

  const host = parseHost(term)
  return (
    <EmptyResult>
      Nothing here matches {term}. Try a number, a name or an address.
      {host?.kind === "domain" && term.includes(".") && (
        <>
          {" "}
          For a domain, <ToolLink link={{ label: "look it up", href: lookupHref(term) }} /> instead.
        </>
      )}
    </EmptyResult>
  )
}

type RegistryState = "idle" | "loading" | "ready" | "failed"

const NO_ENTRIES: readonly ReferenceEntry[] = []

// iana lists 6,400 ports, too many to load before a search needs one
function useRegistry(
  term: string,
  curated: Found
): { state: RegistryState; entries: readonly ReferenceEntry[] } {
  const [loaded, setLoaded] = useState<readonly RegisteredPort[] | "failed" | null>(null)
  const query = useMemo(() => {
    if (!term || curated.address || curated.network) return null
    const parsed = parsePortQuery(normalize(term))
    const wanted =
      parsed.kind === "port"
        ? !curated.exact.some(({ table }) => table === "ports")
        : parsed.kind === "text" && curated.exact.length === 0 && term.length > 2
    return wanted ? parsed : null
  }, [term, curated])
  const needed = query !== null

  useEffect(() => {
    if (!needed) return
    let live = true
    loadRegistry().then(
      (rows) => live && setLoaded(rows),
      () => live && setLoaded("failed")
    )
    return () => {
      live = false
    }
  }, [needed])

  const entries = useMemo(() => {
    if (!query) return NO_ENTRIES
    // 5902 has no row of its own: vnc counts up to it
    const counted = query.kind === "port" ? portEntry(query.port) : undefined
    const registered = loaded !== null && loaded !== "failed" ? searchRegistry(loaded, query) : []
    return [
      ...(counted ? [commonEntry(counted)] : []),
      ...registered.filter(({ name }) => name !== counted?.ianaName).map(registeredEntry),
    ]
  }, [query, loaded])
  const state = !query
    ? "idle"
    : loaded === null
      ? "loading"
      : loaded === "failed"
        ? "failed"
        : "ready"
  return { state, entries }
}

function withRegistry(found: Found, registered: readonly ReferenceEntry[], term: string): Found {
  if (registered.length === 0) return found
  const known = new Set(
    found.related.filter(({ table }) => table === "ports").map(({ key }) => key)
  )
  const added = registered.filter(({ key }) => !known.has(key))
  const named = parsePortQuery(normalize(term)).kind === "port"
  const isExact = (entry: ReferenceEntry) => named || entry.name === normalize(term)
  return {
    ...found,
    exact: [...found.exact, ...added.filter(isExact)],
    related: [...found.related, ...added.filter((entry) => !isExact(entry))],
  }
}
