"use client"

import { useMemo, useState } from "react"
import { parseAsString, useQueryState } from "nuqs"
import { ScanSearch } from "lucide-react"
import { RawOutput } from "@/components/net/raw-output"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Sentence, plain, type Piece } from "@/components/net/sentence"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Progress } from "@/components/ui/progress"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  TRICK_LABEL,
  defang,
  lookalikes,
  readDomain,
  type Candidate,
  type DomainParts,
  type DomainReading,
} from "@/lib/lookalike"
import { parseTarget } from "@/lib/net/target"
import { NameTable } from "./name-table"
import { scanLookalikes, type Registered, type ScanReport } from "./scan"

const EXAMPLES = ["wikipedia.org", "example.com", "bbc.co.uk"]

const sameOwner = (item: Registered) => item.relation?.sameOwner === true

interface Filter {
  id: string
  label: string
  keep: (item: Registered) => boolean
  // only means something once the real domain could be compared with
  compares?: boolean
}

const FILTERS: Filter[] = [
  { id: "all", label: "All registered", keep: () => true },
  { id: "others", label: "Held by others", keep: (item) => !sameOwner(item), compares: true },
  { id: "mail", label: "Accepts mail", keep: (item) => item.mail.length > 0 },
  { id: "parked", label: "Likely parked", keep: (item) => item.parked !== null },
  { id: "own", label: "Probably the same owner", keep: sameOwner, compares: true },
]

function readInput(text: string): DomainReading {
  const target = parseTarget(text)
  if (target?.kind === "domain") return readDomain(target.host)
  return {
    ok: false,
    error: target
      ? "Enter a domain name rather than an address, such as example.com."
      : "Enter a domain name, such as example.com.",
  }
}

const list = (names: readonly Candidate[]) => names.map((item) => item.domain).join("\n")
const names = ({ length }: readonly Candidate[]) => `${length} ${length === 1 ? "name" : "names"}`

export function LookalikeDomains() {
  const [query, setQuery] = useQueryState(
    "q",
    parseAsString.withDefault("").withOptions({ history: "replace" })
  )
  const [invalid, setInvalid] = useState<string | null>(null)
  const [filter, setFilter] = useState("all")
  const asIs = readInput(query)
  const scan = useRun<[DomainParts], ScanReport>(scanLookalikes, {
    name: "lookalike-domains/scan",
    input: asIs.ok ? [asIs.parts] : null,
    worth: ({ trouble, checked, unclear }) => trouble === null && checked > unclear.length,
  })

  // an error means no name was ever answered, so there is nothing partial worth showing
  const data = scan.error === null ? scan.data : null
  const { busy } = scan
  const planned = useMemo(() => {
    if (!query.trim()) return null
    const reading = readInput(query)
    return reading.ok ? { ...reading.parts, names: lookalikes(reading.parts) } : null
  }, [query])

  const start = (value: string) => {
    const reading = readInput(value)
    if (!reading.ok) return setInvalid(reading.error)
    setInvalid(null)
    setFilter("all")
    scan.run(reading.parts)
  }

  const registered = data?.registered ?? []
  const options = FILTERS.filter(({ compares }) => !compares || data?.known === "yes").map(
    (option) => ({ ...option, items: registered.filter(option.keep) })
  )
  const shown = options.find((option) => option.id === filter) ?? options[0]
  const partly = data !== null && data.checked < data.total

  return (
    <div className="tool-container">
      <ToolHeader
        icon={ScanSearch}
        title="Lookalike Domain Checker"
        description="Find registered domains that imitate yours by typo, swap or homoglyph"
        actions={
          <>
            <ExportMenu
              name="lookalike-domains"
              disabled={!data || busy}
              formats={[csvFormat(() => toCsv(CSV_HEAD, csvRows(data!))), jsonFormat(() => data)]}
            />
            {data && !busy && data.checked > 0 && (
              <SaveReport
                name={data.domain}
                summary={plain(verdictOf(data))}
                table={() => toCsv(CSV_HEAD, csvRows(data))}
                query={{ q: data.domain }}
              />
            )}
          </>
        }
      />

      <TargetForm
        label="Your domain"
        value={query}
        onChange={(value) => {
          void setQuery(value || null)
          setInvalid(null)
        }}
        onRun={start}
        onStop={scan.stop}
        busy={busy}
        runLabel="Check"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
      />

      {scan.error !== null && <RunError error={scan.error} onRetry={() => start(query)} />}

      <div aria-live="polite">
        {data && (
          <p className="text-lg text-pretty">
            {busy ? (
              <>
                Checking {data.total} names that look like <strong>{data.domain}</strong>
              </>
            ) : (
              <Sentence pieces={verdictOf(data)} />
            )}
          </p>
        )}
      </div>

      {data?.trouble && !busy && (
        <p className="max-w-prose text-sm text-pretty">
          The scan stopped asking because its lookups kept failing. {data.trouble.title}.{" "}
          {data.trouble.detail}
        </p>
      )}

      {data && busy && (
        <div className="space-y-2">
          <Progress
            value={data.total ? (data.checked / data.total) * 100 : 0}
            aria-label="Names checked"
          />
          <p className="text-muted-foreground tabular text-sm">
            {data.checked} of {data.total} checked, {registered.length} registered
          </p>
        </div>
      )}

      {!data && !busy && scan.error === null && !planned && (
        <EmptyResult>
          Hundreds of misspelled, swapped and look-alike versions of your domain, and which of them
          somebody has registered.
        </EmptyResult>
      )}

      {!data && !busy && scan.error === null && planned && (
        <div className="space-y-3">
          <p className="text-sm">
            {planned.names.length} names look like{" "}
            <strong className="font-mono">{planned.registrable}</strong>. Check looks each one up in
            DNS from this browser, which takes a few seconds.
          </p>
          <RawOutput text={list(planned.names)} label="See the names" />
        </div>
      )}

      {data && registered.length > 0 && (
        <Section
          title="Registered"
          aside={
            <span className="flex items-center gap-1">
              <Select value={shown.id} onValueChange={setFilter}>
                <SelectTrigger size="sm" className="w-auto" aria-label="Show">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label} ({option.items.length})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {shown.items.length > 0 && (
                <CopyButton
                  value={shown.items.map((item) => defang(item.domain)).join("\n")}
                  label="defanged names"
                />
              )}
            </span>
          }
          description="Looking alike is not proof of bad intent. Short names, family names and other companies end up here too. Open a name to see who registered it and when."
        >
          {shown.items.length > 0 ? (
            <div className="@container">
              <NameTable items={shown.items} />
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">None of the registered names match.</p>
          )}
        </Section>
      )}

      {data && !busy && data.checked > 0 && (
        <div className="space-y-3">
          <RawOutput text={list(data.absent)} label={`${names(data.absent)} not in DNS`} />
          <RawOutput
            text={list(data.unclear)}
            label={`${names(data.unclear)} that could not be checked`}
          />
          <Notes report={data} partly={partly} />
        </div>
      )}
    </div>
  )
}

function verdictOf(report: ScanReport): Piece[] {
  const { registered, checked, total, domain } = report
  const mail = registered.filter((item) => item.mail.length > 0 && !sameOwner(item)).length
  const own = registered.filter(sameOwner).length
  const unclear = report.unclear.length
  const answered = checked - unclear
  if (answered === 0) {
    return [
      checked < total
        ? "Stopped before any name was checked."
        : `None of the ${total} names could be checked, so this says nothing about who holds them.`,
    ]
  }
  return [
    checked < total ? `Stopped after ${checked} of ${total} names. ` : "",
    { strong: registered.length === 0 ? "None" : String(registered.length) },
    ` of ${answered} names that look like `,
    { strong: domain },
    ` ${registered.length === 1 ? "is" : "are"} registered.`,
    own > 0 ? ` ${own} probably ${own === 1 ? "belongs" : "belong"} to the same owner.` : "",
    ...(mail > 0
      ? [
          " ",
          { strong: String(mail) },
          ` ${report.known === "yes" ? "held by others " : ""}${mail === 1 ? "accepts" : "accept"} mail.`,
        ]
      : []),
    unclear > 0 ? ` ${unclear} more could not be checked.` : "",
  ]
}

function Notes({ report, partly }: { report: ScanReport; partly: boolean }) {
  return (
    <div className="text-muted-foreground max-w-prose space-y-2 text-sm text-pretty">
      {report.known !== "yes" && (
        <p>
          {report.known === "no"
            ? `${report.domain} itself is not in DNS`
            : `The DNS records of ${report.domain} could not all be read`}
          , so nothing could be compared with it to tell which names have the same owner.
        </p>
      )}
      {report.unclear.length > 0 && report.unclear.length < report.checked && !report.trouble && (
        <p>
          A name that could not be checked is often registered: somebody holds it, but its name
          servers do not answer.
        </p>
      )}
      <p>
        Registered means the name has name servers in DNS. A name that was bought but never set up
        looks the same as a free one, so ask a registrar before you count on it.
      </p>
      {report.unused.length > 0 && (
        <p>
          {report.unused.length} more would sit inside a domain somebody already holds, and{" "}
          {report.unused.length === 1 ? "does" : "do"} not exist there now:{" "}
          {report.unused.map((item) => item.domain).join(", ")}.
        </p>
      )}
      {report.generated > report.total && !partly && (
        <p>
          Only the {report.total} closest of {report.generated} names were checked.
        </p>
      )}
      <p>Similarity is an estimate of how easily the eye takes one name for the other.</p>
    </div>
  )
}

const CSV_HEAD = [
  "Domain",
  "Shown as",
  "Defanged",
  "Difference",
  "Similarity",
  "State",
  "Name servers",
  "Addresses",
  "Mail servers",
  "Likely parked at",
  "Probably same owner",
  "Relation",
]

export function csvRows(report: ScanReport): (string | number)[][] {
  const known = (values: readonly string[], partial: boolean) =>
    values.join(" ") || (partial ? "could not check" : "")
  const plain = (state: string) => (item: Candidate) => [
    item.domain,
    item.display,
    defang(item.domain),
    TRICK_LABEL[item.trick],
    item.similarity,
    state,
  ]
  return [
    ...report.registered.map((item) => [
      ...plain("registered")(item),
      item.nameservers.join(" "),
      known(item.addresses, item.partial),
      known(item.mail, item.partial),
      item.parked ?? "",
      report.known !== "yes" ? "could not check" : sameOwner(item) ? "yes" : "",
      item.relation?.reason ?? "",
    ]),
    ...report.unclear.map(plain("could not check")),
    ...report.unused.map(plain("not in use, parent registered")),
    ...report.absent.map(plain("not in DNS")),
  ]
}
