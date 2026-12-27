"use client"

import { useDeferredValue, useEffect, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Server } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { CommandList } from "@/components/net/command-list"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import {
  PORT_CATEGORY_LABELS,
  PORT_RANGES,
  isByConvention,
  loadRegistry,
  parsePortQuery,
  portEntry,
  rangeOf,
  riskOf,
  searchPorts,
  searchRegistry,
  transportsOf,
  type CategorizedPortEntry,
  type PortCategory,
  type PortQuery,
  type RegisteredPort,
} from "@/lib/reference/service-ports"

const CATEGORIES = [
  "all",
  "risk",
  ...(Object.keys(PORT_CATEGORY_LABELS) as PortCategory[]),
] as const
type Category = (typeof CATEGORIES)[number]

const EXAMPLES = ["3389", "rdp", "80-90", "database", "22, 443, 8080"]
const REGISTERED_SHOWN = 100

const inCategory = (entry: CategorizedPortEntry, category: Category) =>
  category === "all" ||
  (category === "risk" ? riskOf(entry.port) !== null : entry.category === category)

const categoryLabel = (category: Category) =>
  category === "all"
    ? "Every category"
    : category === "risk"
      ? "Risky when exposed"
      : PORT_CATEGORY_LABELS[category]

export function PortReference() {
  const [{ category, q }, setQuery] = useQueryStates(
    {
      category: parseAsStringLiteral(CATEGORIES).withDefault("all"),
      q: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const query = parsePortQuery(useDeferredValue(q))
  const registered = useRegistered(query)

  const matches = searchPorts(query)
  // one named port is an answer whatever the filter says
  const rows =
    query.kind === "port" ? matches : matches.filter((entry) => inCategory(entry, category))
  const others = registered.rows.filter(({ start, end, name }) => {
    const known = start === end && matches.find((entry) => entry.port === start)
    // tcp 514 is not udp 514: a page about one port says who else holds the number
    return !known || (query.kind === "port" && known.ianaName !== name)
  })

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Server}
        title="Port Reference"
        description="What runs on a port, who it is assigned to, and whether it is safe to expose"
        actions={
          <ExportMenu
            name="ports"
            disabled={rows.length === 0}
            formats={[csvFormat(() => toRows(rows)), jsonFormat(() => rows.map(withRisk))]}
          />
        }
      />

      <div className="space-y-2">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <Field
            label="Port number, service or range"
            error={query.kind === "invalid" ? query.error : null}
            className="w-full max-w-xl"
          >
            {(control) => (
              <Input
                {...control}
                value={q}
                onChange={(event) => void setQuery({ q: event.target.value })}
                placeholder="3389, rdp or 80-90"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <Field label="Category" className="sm:w-56">
            {(control) => (
              <Select
                value={category}
                onValueChange={(value) => void setQuery({ category: value as Category })}
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {categoryLabel(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <Examples values={EXAMPLES} onPick={(value) => void setQuery({ q: value })} />
      </div>

      <div className="space-y-8">
        <Summary
          query={query}
          rows={rows}
          others={others}
          registry={registered.state}
          category={category}
        />
        {query.kind === "port" && <OnePort port={query.port} registered={registered.rows} />}

        {rows.length > 0 && query.kind !== "port" && (
          <Section
            title="In common use"
            aside={`${rows.length} ${rows.length === 1 ? "port" : "ports"}`}
          >
            <PortTable rows={rows} />
          </Section>
        )}

        {others.length > 0 && (
          <Section
            title="Also in the IANA registry"
            aside={
              others.length > REGISTERED_SHOWN
                ? `first ${REGISTERED_SHOWN} of ${others.length}`
                : undefined
            }
            description="Assigned on paper. Many of these are rarely seen, or were never deployed."
          >
            <RegisteredTable rows={others.slice(0, REGISTERED_SHOWN)} />
          </Section>
        )}

        {rows.length === 0 && others.length === 0 && query.kind === "text" && (
          <EmptyResult>
            Try a shorter word, a port number, or{" "}
            {category === "all" ? "a category" : "every category"}.
          </EmptyResult>
        )}

        <Section title="How the numbers are divided">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Range</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Rule (RFC 6335)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {PORT_RANGES.map((range) => (
                <TableRow key={range.name}>
                  <TableCell className="tabular font-mono">
                    {range.start}-{range.end}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {range.name}
                    <span className="text-muted-foreground block text-xs">
                      also {range.alias.toLowerCase()}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal md:min-w-56">
                    {range.assignment}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      </div>
    </div>
  )
}

type Registry =
  { state: "loading" | "failed"; rows: null } | { state: "ready"; rows: RegisteredPort[] }

// the short table answers most questions; the full registry loads behind the first search
function useRegistered(query: PortQuery): { state: Registry["state"]; rows: RegisteredPort[] } {
  const [registry, setRegistry] = useState<Registry>({ state: "loading", rows: null })
  const wanted =
    query.kind === "port" ||
    query.kind === "ports" ||
    (query.kind === "text" && query.words.join("").length > 1)
  const missing = wanted && registry.state === "loading"

  useEffect(() => {
    if (!missing) return
    let current = true
    loadRegistry().then(
      (rows) => current && setRegistry({ state: "ready", rows }),
      () => current && setRegistry({ state: "failed", rows: null })
    )
    return () => {
      current = false
    }
  }, [missing])

  return {
    state: registry.state,
    rows: wanted && registry.rows ? searchRegistry(registry.rows, query) : [],
  }
}

function Summary({
  query,
  rows,
  others,
  registry,
  category,
}: {
  query: PortQuery
  rows: readonly CategorizedPortEntry[]
  others: readonly RegisteredPort[]
  registry: Registry["state"]
  category: Category
}) {
  if (query.kind === "invalid") return null
  const { lead, rest } =
    query.kind === "port"
      ? describePort(query.port, others, registry)
      : {
          lead: `${rows.length} ${rows.length === 1 ? "port" : "ports"}`,
          rest:
            query.kind === "all"
              ? ` in common use${category === "all" ? "" : `, ${categoryLabel(category).toLowerCase()}`}.`
              : query.kind === "text"
                ? rows.length === 1
                  ? `: ${rows[0].service} on ${rows[0].port}, ${rows[0].protocol}.`
                  : ` in common use match${rows.length > 0 ? `, starting with ${rows[0].service} on ${rows[0].port}` : ""}.`
                : ` in common use in that range.`,
        }
  return (
    <Answer spoken={lead + rest}>
      <strong>{lead}</strong>
      {rest}
    </Answer>
  )
}

function describePort(
  port: number,
  others: readonly RegisteredPort[],
  registry: Registry["state"]
) {
  const entry = portEntry(port)
  if (entry) {
    const transports = transportsOf(entry.protocol).join(" and ")
    return { lead: `Port ${port} is ${entry.service}`, rest: ` over ${transports}.` }
  }
  if (port === 0) {
    return { lead: "Port 0 is reserved.", rest: " Asking for it means any free port will do." }
  }
  if (registry === "loading") return { lead: `Looking up port ${port}`, rest: "" }
  if (registry === "failed") {
    return {
      lead: `Port ${port} is not in the short list`,
      rest: ", and the full registry could not be loaded. Reload the page to try again.",
    }
  }
  const [registered] = others
  if (registered && !registered.name) {
    return {
      lead: `Port ${port} is set aside for ${registered.description}.`,
      rest: " IANA names no service for it, and no common use is known here.",
    }
  }
  if (registered) {
    return {
      lead: `Port ${port} is registered to ${registered.name}`,
      rest: ", but no common use is known here.",
    }
  }
  return rangeOf(port)?.start === 49152
    ? {
        lead: `Port ${port} belongs to nobody.`,
        rest: " It is in the range systems pick from for outgoing connections.",
      }
    : { lead: `Port ${port} has no registered service`, rest: " and no common use known here." }
}

function OnePort({ port, registered }: { port: number; registered: readonly RegisteredPort[] }) {
  const entry = portEntry(port)
  const transports: readonly string[] = entry
    ? transportsOf(entry.protocol)
    : registered.flatMap((row) => row.transports)
  // a number nobody registered can still have a program on it
  const overTcp = transports.length === 0 || transports.includes("TCP")
  // a program can take either one, whatever the number is registered for
  const tcpOrUdp = overTcp || transports.includes("UDP")
  const risk = riskOf(port)
  const commands = [
    tcpOrUdp && {
      where: "Windows PowerShell, TCP",
      text: `Get-Process -Id (Get-NetTCPConnection -LocalPort ${port} -State Listen).OwningProcess`,
    },
    tcpOrUdp && {
      where: "Windows PowerShell, UDP",
      text: `Get-Process -Id (Get-NetUDPEndpoint -LocalPort ${port}).OwningProcess`,
    },
    {
      where: "Linux",
      text: `sudo ss -tulpn${transports.includes("SCTP") ? "S" : ""} 'sport = :${port}'`,
    },
    tcpOrUdp && { where: "macOS", text: `sudo lsof -nP -i :${port}` },
  ].filter((command) => command !== false)
  return (
    <>
      {entry && (
        <div className="max-w-prose space-y-2">
          <p>{entry.description}.</p>
          <p className="text-muted-foreground text-sm">
            <Assignment entry={entry} />
          </p>
          {risk && (
            <p className="border-warning border-l-2 pl-3 text-sm text-pretty">
              <strong className="font-medium">If it faces the internet: </strong>
              {risk}
            </p>
          )}
        </div>
      )}
      {port > 0 && overTcp && (
        <p className="text-sm">
          <TestLink port={port}>Test port {port} on a host</TestLink>
        </p>
      )}
      {port > 0 && (
        <Section
          title="What is using it on this computer"
          description={
            tcpOrUdp
              ? "Windows has one command for TCP and one for UDP. An error from one of them means nothing is listening that way."
              : `This port is registered for ${transports.join(" and ")} only. The usual Windows and macOS commands list TCP and UDP, so they cannot show it.`
          }
        >
          <CommandList commands={commands} />
        </Section>
      )}
    </>
  )
}

function Assignment({ entry }: { entry: CategorizedPortEntry }) {
  const name = <code className="font-mono">{entry.ianaName}</code>
  if (!isByConvention(entry.port)) return <>Assigned by IANA as {name}.</>
  return entry.ianaName === "unassigned" ? (
    <>Used by convention. IANA has not assigned this number.</>
  ) : (
    <>Used by convention. IANA assigned the number to {name}.</>
  )
}

function TestLink({ port, children }: { port: number; children: React.ReactNode }) {
  return (
    <AppLink
      href={`/tools/port-scanner/?ports=${port}`}
      className="text-link focus-visible:ring-ring inline-flex min-h-6 items-center rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {children}
    </AppLink>
  )
}

function PortTable({ rows }: { rows: readonly CategorizedPortEntry[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Port</TableHead>
          <TableHead>Service</TableHead>
          <TableHead>What it is</TableHead>
          <TableHead className="max-md:hidden">IANA name</TableHead>
          <TableHead className="max-md:hidden">
            <span className="sr-only">Test it</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((entry) => {
          const risk = riskOf(entry.port)
          return (
            <TableRow key={entry.port}>
              <TableCell className="align-top">
                <span className="tabular font-mono font-medium">{entry.port}</span>
                <span className="text-muted-foreground block text-xs">{entry.protocol}</span>
              </TableCell>
              <TableCell className="align-top font-medium whitespace-normal md:min-w-32">
                {entry.service}
              </TableCell>
              <TableCell className="align-top whitespace-normal md:min-w-64">
                {entry.description}
                {risk && (
                  <span className="border-warning text-muted-foreground mt-1 block max-w-prose border-l-2 pl-2 text-xs">
                    <span className="text-foreground font-medium">If exposed: </span>
                    {risk}
                  </span>
                )}
              </TableCell>
              <TableCell className="align-top max-md:hidden">
                <span className="font-mono text-xs">{entry.ianaName}</span>
                {isByConvention(entry.port) && entry.ianaName !== "unassigned" && (
                  <span className="text-muted-foreground block text-xs">a different service</span>
                )}
              </TableCell>
              <TableCell className="align-top max-md:hidden">
                {entry.protocol !== "UDP" && (
                  <TestLink port={entry.port}>
                    Test<span className="sr-only"> port {entry.port}</span>
                  </TestLink>
                )}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function RegisteredTable({ rows }: { rows: readonly RegisteredPort[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Port</TableHead>
          <TableHead>IANA name</TableHead>
          <TableHead>Registered as</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ start, end, transports, name, description }) => (
          <TableRow key={`${start}-${name}`}>
            <TableCell>
              <span className="tabular font-mono">{start === end ? start : `${start}-${end}`}</span>
              <span className="text-muted-foreground ml-2 text-xs">{transports.join("/")}</span>
            </TableCell>
            <TableCell className="font-mono text-xs break-all whitespace-normal">
              {name || <span className="text-muted-foreground font-sans">none</span>}
            </TableCell>
            <TableCell className="whitespace-normal md:min-w-48">{description}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

const withRisk = (entry: CategorizedPortEntry) => ({
  ...entry,
  official: !isByConvention(entry.port),
  risk: riskOf(entry.port),
})

const toRows = (rows: readonly CategorizedPortEntry[]) =>
  toCsv(
    ["port", "protocol", "service", "iana_name", "official", "category", "description", "risk"],
    rows
      .map(withRisk)
      .map((entry) => [
        entry.port,
        entry.protocol,
        entry.service,
        entry.ianaName,
        entry.official ? "yes" : "no",
        PORT_CATEGORY_LABELS[entry.category],
        entry.description,
        entry.risk ?? "",
      ])
  )
