"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import {
  parseAsBoolean,
  parseAsInteger,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs"
import { Download, List, X } from "lucide-react"
import { toast } from "sonner"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { IntegerInput } from "@/components/ui/integer-input"
import { Label } from "@/components/ui/label"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { Pager } from "@/components/ui/pager"
import { Progress } from "@/components/ui/progress"
import { ResultCard } from "@/components/ui/result-card"
import { SaveToProject } from "@/components/ui/save-to-project"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { useLinkedText } from "@/components/use-linked-text"
import { readingNotes } from "@/lib/cidr-workbench"
import { dateStamp, downloadBlob } from "@/lib/download"
import {
  COPY_MAX,
  DOWNLOAD_MAX,
  PAGE_SIZE,
  PLAIN_LINE,
  buildListFile,
  fillLine,
  hasEnds,
  pageOf,
  parseNumbers,
  prefixesFor,
  readRanges,
  repeats,
  selectAddresses,
  type ListOptions,
  type RangeEntry,
  type Selection,
} from "@/lib/ip-enumerate"
import { LIST_FORMAT, LIST_FORMATS, writeList, type ListFormatId } from "@/lib/list-format"
import { bigIntToAddress } from "@/lib/net/cidr"

const DEFAULT = "192.168.1.0/28"
const EXAMPLES = ["10.0.0.0/22", "10.0.0.50-99", "10.0.1-3.*", "2001:db8::/120"]
const LINES = [PLAIN_LINE, "{ip}/{prefix}", "host-{n} {ip}", "{ptr}"]
const COVER_SHOWN = 32

export function IPEnumerator() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      cidr: parseAsString,
      network: parseAsBoolean.withDefault(false),
      broadcast: parseAsBoolean.withDefault(false),
      order: parseAsStringLiteral(["asc", "desc"] as const).withDefault("asc"),
      octets: parseAsString.withDefault(""),
      every: parseAsInteger.withDefault(1),
      as: parseAsStringLiteral(LIST_FORMATS).withDefault("lines"),
      line: parseAsString.withDefault(PLAIN_LINE),
    },
    { history: "replace" }
  )
  const { text, setText, unlinked } = useLinkedText(
    query.q ?? query.cidr ?? DEFAULT,
    (q) => void setQuery({ q, cidr: null })
  )

  const list = useMemo(() => readRanges(text), [text])
  const { entries, problems } = list
  const hints = readingNotes(list)
  if (unlinked) hints.push("This list is too long for the link, so a shared link opens without it.")
  const lastOctets = useMemo(
    () => (query.octets.trim() ? parseNumbers(query.octets, 0, 255) : null),
    [query.octets]
  )
  const octetsError =
    query.octets.trim() && !lastOctets ? "Numbers from 0 to 255, such as 1-50, 254." : null
  const every = Math.max(1, query.every)

  const options = useMemo<ListOptions>(
    () => ({
      includeNetwork: query.network,
      includeBroadcast: query.broadcast,
      lastOctets,
      every,
      descending: query.order === "desc",
    }),
    [query.network, query.broadcast, lastOctets, every, query.order]
  )
  const selection = useMemo(() => selectAddresses(entries, options), [entries, options])
  const ready = entries.length > 0 && !octetsError
  const line = query.line.trim() ? query.line : PLAIN_LINE

  return (
    <div className="tool-container">
      <ToolHeader
        icon={List}
        title="IP Range Enumerator"
        description="Every address in a prefix, range or wildcard, filtered and written the way you need it"
        actions={
          <>
            <LoadFromProject
              itemType="ip-range"
              size="sm"
              onLoad={(data) => {
                const input = data.input as { cidr?: string } | undefined
                if (!input?.cidr) return false
                setText(input.cidr)
              }}
            />
            {ready && (
              <SaveToProject
                itemType="ip-range"
                itemName={text.trim().split("\n")[0].slice(0, 80)}
                itemData={{ input: { cidr: text.trim() }, result: summaryOf(selection) }}
                toolSource="IP Range Enumerator"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="Prefix, range or wildcard"
          hint={
            hints.join(" ") ||
            "10.0.0.0/24, 10.0.0.5-10.0.0.90, 10.0.*.* or an address and mask. Several at once is fine."
          }
          error={problems.length > 0 ? `${problems[0].text}: ${problems[0].reason}` : null}
          className="max-w-3xl"
        >
          {(control) => (
            <Textarea
              {...control}
              rows={1}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={DEFAULT}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="max-h-60 min-h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
      </div>

      <fieldset className="grid max-w-3xl gap-x-6 gap-y-4 sm:grid-cols-[1fr_8rem_1fr]">
        <legend className="sr-only">Which addresses</legend>
        <Field
          label="Last number"
          hint={
            entries.length > 0 && entries.every(({ range }) => range.version === 6)
              ? "IPv4 only."
              : "Empty keeps all."
          }
          error={octetsError}
        >
          {(control) => (
            <Input
              {...control}
              value={query.octets}
              onChange={(event) => void setQuery({ octets: event.target.value })}
              placeholder="1-50, 254"
              autoComplete="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Field label="Keep every" hint={every === 1 ? "1 keeps all." : `1 in ${every}.`}>
          {(control) => (
            <IntegerInput
              {...control}
              value={every}
              min={1}
              max={1_000_000}
              onChange={(next) => void setQuery({ every: next })}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Ends
          entries={entries}
          network={query.network}
          broadcast={query.broadcast}
          descending={query.order === "desc"}
          onChange={(next) => void setQuery(next)}
        />
      </fieldset>

      {entries.length === 0 && problems.length === 0 && (
        <EmptyResult>The count appears first, then the addresses.</EmptyResult>
      )}
      {ready && (
        <div className="space-y-8">
          <Count entries={entries} selection={selection} every={every} filtered={!!lastOctets} />
          {selection.count > 0n && (
            <Listing
              // a new list starts at its first page
              key={`${text}|${JSON.stringify(options)}`}
              selection={selection}
              name={text}
              format={query.as}
              line={line}
              onFormat={(as) => void setQuery({ as })}
              onLine={(next) => void setQuery({ line: next })}
            />
          )}
          <Covering entries={entries} />
        </div>
      )}
    </div>
  )
}

const many = (value: bigint | number) => value.toLocaleString("en-US")
const addressOf = (selection: Selection, index: bigint) => {
  const { value, version } = selection.at(index)
  return bigIntToAddress(value, version)
}

const summaryOf = (selection: Selection) => ({
  count: selection.count.toString(),
  ...(selection.count > 0n
    ? { first: addressOf(selection, 0n), last: addressOf(selection, selection.count - 1n) }
    : {}),
})

function Ends({
  entries,
  network,
  broadcast,
  descending,
  onChange,
}: {
  entries: readonly RangeEntry[]
  network: boolean
  broadcast: boolean
  descending: boolean
  onChange: (next: { network?: boolean; broadcast?: boolean; order?: "asc" | "desc" }) => void
}) {
  const none = !entries.some(hasEnds)
  const boxes = [
    {
      id: "enumerate-network",
      label: "Include network address",
      checked: network,
      disabled: none,
      set: (on: boolean) => onChange({ network: on }),
    },
    {
      id: "enumerate-broadcast",
      label: "Include broadcast address",
      checked: broadcast,
      disabled: none,
      set: (on: boolean) => onChange({ broadcast: on }),
    },
    {
      id: "enumerate-descending",
      label: "Highest first",
      checked: descending,
      disabled: false,
      set: (on: boolean) => onChange({ order: on ? "desc" : "asc" }),
    },
  ]
  return (
    <div className="space-y-1.5">
      {boxes.map((box) => (
        <div key={box.id} className="flex min-h-6 items-center gap-2">
          <Checkbox
            id={box.id}
            checked={box.checked}
            disabled={box.disabled}
            onCheckedChange={(checked) => box.set(checked === true)}
          />
          <Label htmlFor={box.id} className="font-normal">
            {box.label}
          </Label>
        </div>
      ))}
    </div>
  )
}

function Count({
  entries,
  selection,
  every,
  filtered,
}: {
  entries: readonly RangeEntry[]
  selection: Selection
  every: number
  filtered: boolean
}) {
  const { count } = selection
  const [only] = entries
  const name = entries.length === 1 ? only.text : `These ${many(entries.length)} entries`
  const verb = entries.length === 1 ? "has" : "have"
  const rest =
    count === 0n
      ? `${verb} no address left after the filters.`
      : count === 1n
        ? `${verb} one address to list, ${addressOf(selection, 0n)}.`
        : `${verb} ${many(count)} addresses to list, ${addressOf(selection, 0n)} to ${addressOf(selection, count - 1n)}.`
  const pairs = repeats(entries)
  const linkOrHost = entries.find(
    ({ block }) => block?.version === 4 && block.prefix >= 31 && entries.length === 1
  )

  return (
    <div className="space-y-1">
      <Answer spoken={`${name} ${rest}`}>
        <strong className={entries.length === 1 ? "font-mono break-all" : undefined}>{name}</strong>{" "}
        {rest}
      </Answer>
      {(every > 1 || filtered) && (
        <p className="text-muted-foreground text-sm">Counted after the filters.</p>
      )}
      {linkOrHost && (
        <p className="text-muted-foreground text-sm">
          {linkOrHost.block?.prefix === 31
            ? "A /31 is a point-to-point link: both addresses are usable and there is no broadcast address (RFC 3021)."
            : "A /32 is one host, with no network or broadcast address around it."}
        </p>
      )}
      {pairs > 0 && (
        <p className="text-sm">
          Some entries overlap, so the addresses they share are listed twice.
        </p>
      )}
    </div>
  )
}

function Listing({
  selection,
  name,
  format,
  line,
  onFormat,
  onLine,
}: {
  selection: Selection
  name: string
  format: ListFormatId
  line: string
  onFormat: (format: ListFormatId) => void
  onLine: (line: string) => void
}) {
  const [page, setPage] = useState(0n)
  const pages = (selection.count + PAGE_SIZE - 1n) / PAGE_SIZE
  const current = page < pages ? page : 0n
  const shown = useDeferredValue(selection)
  const rows = useMemo(
    () => (current * PAGE_SIZE < shown.count ? pageOf(shown, current, line) : []),
    [shown, current, line]
  )
  const tooLong = selection.count > COPY_MAX
  const start = current * PAGE_SIZE + 1n

  const everything = () => {
    const lines = Array.from({ length: Number(selection.count) }, (_, index) =>
      fillLine(line, selection.at(BigInt(index)), BigInt(index))
    )
    return writeList(lines, format)
  }

  return (
    <Section
      title="Addresses"
      aside={
        pages > 1n
          ? `${many(start)} to ${many(start + BigInt(rows.length) - 1n)} of ${many(selection.count)}`
          : undefined
      }
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field label="Copy and download as" className="w-full sm:w-56">
          {(control) => (
            <Select value={format} onValueChange={(next) => onFormat(next as ListFormatId)}>
              <SelectTrigger {...control} className="data-[size=default]:h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIST_FORMATS.map((id) => (
                  <SelectItem key={id} value={id}>
                    {LIST_FORMAT[id].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <div className="w-full space-y-1 sm:w-80">
          <Field label="Each one reads">
            {(control) => (
              <Input
                {...control}
                value={line}
                onChange={(event) => onLine(event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <Examples values={LINES} onPick={onLine} />
        </div>
        <FileActions
          key={`${format}|${line}`}
          selection={selection}
          name={name}
          format={format}
          line={line}
        >
          <CopyButton value={everything} variant="outline" size="default" disabled={tooLong}>
            Copy {selection.count === 1n ? "it" : `all ${many(selection.count)}`}
          </CopyButton>
        </FileActions>
      </div>
      {tooLong && (
        <p className="text-muted-foreground text-sm">
          Copy takes up to {many(COPY_MAX)} addresses.{" "}
          {selection.count > DOWNLOAD_MAX
            ? `Download writes the first ${many(DOWNLOAD_MAX)}, the size of a /8. Narrow the range or use the filters for the rest.`
            : "Download the file for all of them."}
        </p>
      )}

      <ol
        aria-label="Addresses on this page"
        className={
          line === PLAIN_LINE && !rows[0]?.includes(":")
            ? "grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 font-mono text-[0.8125rem] leading-6"
            : "columns-[20rem] gap-x-6 font-mono text-[0.8125rem] leading-6"
        }
      >
        {rows.map((row, index) => (
          <li key={index} className="tabular break-all">
            {row}
          </li>
        ))}
      </ol>
      <Pager label="Addresses" page={current} pages={pages} onChange={setPage} />
    </Section>
  )
}

function FileActions({
  selection,
  name,
  format,
  line,
  children,
}: {
  selection: Selection
  name: string
  format: ListFormatId
  line: string
  children: React.ReactNode
}) {
  const [progress, setProgress] = useState<number | null>(null)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const download = async () => {
    const controller = new AbortController()
    running.current = controller
    setProgress(0)
    let shown = 0
    try {
      const file = await buildListFile(selection, {
        format,
        line,
        signal: controller.signal,
        onProgress: (done) => {
          // a render per piece would take longer than the piece
          if (done - shown < 0.02) return
          shown = done
          setProgress(done)
        },
      })
      const stem = name
        .trim()
        .split(/\s/)[0]
        .replace(/[^0-9a-z.-]+/gi, "_")
        .slice(0, 60)
      downloadBlob(file, `ip-list-${stem}-${dateStamp()}.${LIST_FORMAT[format].extension}`)
    } catch {
      if (!controller.signal.aborted) {
        toast.error("The list did not fit in this browser's memory", {
          description: "Use a filter or a smaller range",
        })
      }
    } finally {
      if (!controller.signal.aborted) setProgress(null)
    }
  }

  const cancel = () => {
    running.current?.abort()
    setProgress(null)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 sm:pt-5.5">
      {children}
      {progress === null ? (
        <Button type="button" onClick={() => void download()}>
          <Download aria-hidden="true" />
          Download {selection.count > DOWNLOAD_MAX ? `the first ${many(DOWNLOAD_MAX)}` : "file"}
        </Button>
      ) : (
        <>
          <Progress
            value={Math.round(progress * 100)}
            aria-label="Writing the file"
            className="w-32"
          />
          <span className="tabular text-sm">{Math.round(progress * 100)}%</span>
          <Button type="button" variant="outline" onClick={cancel}>
            <X aria-hidden="true" />
            Cancel
          </Button>
        </>
      )}
    </div>
  )
}

// a router or a firewall wants prefixes, so a range that is not one is translated
function Covering({ entries }: { entries: readonly RangeEntry[] }) {
  const rows = entries.flatMap((entry) => {
    const prefixes = prefixesFor(entry)
    return prefixes ? [{ entry, prefixes }] : []
  })
  if (rows.length === 0) return null
  return (
    <div className="space-y-8">
      {rows.slice(0, 5).map(({ entry, prefixes }) => (
        <ResultCard
          key={entry.text}
          title={`${entry.text} as prefixes`}
          description={`${many(prefixes.length)} ${prefixes.length === 1 ? "prefix covers" : "prefixes cover"} exactly this range.`}
          data={[
            {
              label: prefixes.length > COVER_SHOWN ? `First ${COVER_SHOWN}` : "Prefixes",
              value: prefixes.slice(0, COVER_SHOWN).join(", "),
            },
          ]}
        />
      ))}
    </div>
  )
}
