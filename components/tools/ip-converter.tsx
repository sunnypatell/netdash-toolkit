"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { ArrowRightLeft } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { ResultCard } from "@/components/ui/result-card"
import { SaveToProject } from "@/components/ui/save-to-project"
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
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { useLinkedText } from "@/components/use-linked-text"
import { toCsv } from "@/lib/csv"
import {
  formsOf,
  howOthersRead,
  ipv4Forms,
  ipv4Relatives,
  ipv6Forms,
  readList,
  specialUseScope,
  withFormat,
  type ListRow,
  type Reading,
} from "@/lib/ip-formats"
import { classifyIPv6, describeIPv6 } from "@/lib/ipv6-address"

const DEFAULT = "192.168.1.1"
const EXAMPLES = ["3232235777", "0x7f.1", "0177.0.0.1", "0100007F", "2001:db8::1"]
const ROWS_SHOWN = 500

export function IPConverter() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links saved when the notation had to be picked first
      value: parseAsString,
      format: parseAsString,
    },
    { history: "replace" }
  )
  const linked = query.q ?? (query.value === null ? DEFAULT : withFormat(query.value, query.format))
  const { text, setText, unlinked } = useLinkedText(
    linked,
    (q) => void setQuery({ q, value: null, format: null })
  )
  const settled = useDeferredValue(text)
  const rows = useMemo(() => readList(settled), [settled])
  const good = rows.flatMap(({ input, reading }) => (reading ? [{ input, reading }] : []))
  const single = rows.length === 1 && good.length === 1 ? good[0].reading : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={ArrowRightLeft}
        title="IP Address Converter"
        description="Any spelling of an IPv4 or IPv6 address in, every other spelling out"
        actions={
          <>
            <LoadFromProject
              itemType="ip-converter"
              size="sm"
              onLoad={(data) => {
                const input = data.input as { value?: string; format?: string } | undefined
                if (!input?.value) return false
                setText(withFormat(input.value, input.format ?? null))
              }}
            />
            <ExportMenu
              name="ip-conversion"
              disabled={good.length === 0}
              formats={[
                csvFormat(() => exportCsv(good)),
                jsonFormat(() => good.map(({ input, reading }) => record(input, reading))),
              ]}
            />
            {single && (
              <SaveToProject
                itemType="ip-converter"
                itemName={single.address}
                itemData={{
                  input: { value: text.trim() },
                  result: record(text.trim(), single),
                }}
                toolSource="IP Converter"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="IP address or list"
          hint={
            unlinked
              ? "This list is too long for the link, so a shared link opens without it."
              : "Dotted, integer, hex, octal, binary, IPv6, or a URL with an address in it. One per line for a list."
          }
          error={
            rows.length === 1 && good.length === 0
              ? "That is not a valid address in any notation. Try 192.168.1.1, 0xC0A80101 or 2001:db8::1."
              : null
          }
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
              className="max-h-80 min-h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
      </div>

      {rows.length === 0 && (
        <EmptyResult>Every spelling of the address appears here as you type.</EmptyResult>
      )}
      {single && <One reading={single} onPick={setText} />}
      {rows.length > 1 && <Many rows={rows} />}
    </div>
  )
}

const kindOf = (reading: Reading): string =>
  reading.version === 4
    ? specialUseScope(Number(reading.value)).name
    : classifyIPv6(reading.address).type

function reachOf(reading: Reading, kind: string): string {
  if (kind === "Public" || kind === "Global unicast") return "Public"
  const routable =
    reading.version === 4
      ? specialUseScope(Number(reading.value)).routable
      : describeIPv6(reading.address, false).routable
  // some blocks, such as teredo and multicast, are public in one network and not in another
  if (routable === "Varies") return kind
  return `${routable === true || routable === "Yes" ? "Public" : "Not public"}: ${kind}`
}

function record(input: string, reading: Reading): Record<string, string> {
  return {
    input,
    kind: kindOf(reading),
    ...Object.fromEntries(formsOf(reading).map(({ id, value }) => [id, value])),
  }
}

function exportCsv(rows: ReadonlyArray<{ input: string; reading: Reading }>): string {
  const records = rows.map(({ input, reading }) => record(input, reading))
  const columns = [...new Set(records.flatMap((item) => Object.keys(item)))]
  return toCsv(
    columns,
    records.map((item) => columns.map((column) => item[column] ?? ""))
  )
}

function One({ reading, onPick }: { reading: Reading; onPick: (text: string) => void }) {
  const { address, how, others, notes, version, written, zone } = reading
  const plain = version === 4 && written === address
  const kind = kindOf(reading)
  const reach = reachOf(reading, kind)
  const value = Number(reading.value)
  const readers = version === 4 ? howOthersRead(written) : []

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Answer
          spoken={
            plain
              ? `${address} is ${value} as an integer. ${reach}.`
              : `${address}, read as ${how}. ${reach}.`
          }
        >
          <strong className="font-mono break-all">{address}</strong>
          {plain ? (
            <>
              {" "}
              is <span className="font-mono">{value}</span> as an integer
            </>
          ) : (
            `, read as ${how}`
          )}
          . {reach}.
        </Answer>
        {notes.map((note) => (
          <p key={note} className="text-sm text-pretty">
            {note}
          </p>
        ))}
        {zone && (
          <p className="text-muted-foreground text-sm">
            The zone <span className="font-mono">%{zone}</span> names an interface on one machine
            and is not part of the address.
          </p>
        )}
        {others.length > 0 && (
          <div className="text-sm">
            <p>The same digits can also mean:</p>
            <ul className="mt-1 space-y-1">
              {others.map((other) => (
                <li key={other.address}>
                  <button
                    type="button"
                    onClick={() => onPick(other.address)}
                    className="text-link focus-visible:ring-ring min-h-6 rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {other.address}
                  </button>
                  , read as {other.how}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {readers.length > 0 && <Readers written={written} readers={readers} />}

      {version === 4 ? (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
          <ResultCard title="Notations" data={ipv4Forms(value)} />
          <ResultCard title="Reverse DNS and IPv6" data={ipv4Relatives(value)} />
        </div>
      ) : (
        <>
          <Embedded address={address} onPick={onPick} />
          <ResultCard title="Notations" data={ipv6Forms(reading.value)} />
        </>
      )}

      {reach.startsWith("Public") && (
        <p className="text-muted-foreground text-sm">
          Look up who runs <Entity value={address} />.
        </p>
      )}
    </div>
  )
}

function Readers({
  written,
  readers,
}: {
  written: string
  readers: ReturnType<typeof howOthersRead>
}) {
  const [browser] = readers
  return (
    <Section
      title="Who reads it how"
      description={
        browser.address
          ? `A filter that compares text, or parses strictly, does not recognise ${written}. A browser or curl still connects to ${browser.address}. Attackers use this to reach internal hosts, so normalise the address first and check the result.`
          : "Browsers do not accept this spelling as an address, so it cannot be used in a link."
      }
    >
      <dl className="divide-y">
        {readers.map(({ who, address, detail }) => (
          <div
            key={who}
            className="grid gap-x-6 gap-y-0.5 py-2 text-sm sm:grid-cols-[minmax(0,26rem)_1fr]"
          >
            <dt className="text-muted-foreground">{who}</dt>
            <dd>
              {address ? (
                <span className="font-mono">{address}</span>
              ) : (
                (detail ?? "Refused as invalid")
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}

function Embedded({ address, onPick }: { address: string; onPick: (text: string) => void }) {
  const { embedded, kind } = describeIPv6(address)
  if (embedded.length === 0) return null
  return (
    <Section
      title="IPv4 inside it"
      description={
        kind.range === "::ffff:0:0/96"
          ? "Most systems connect to the IPv4 address when given this, so a filter that only checks IPv4 text misses it."
          : undefined
      }
    >
      <ul className="space-y-1 text-sm">
        {embedded.map((item) => (
          <li key={item.label} className="flex flex-wrap items-center gap-x-2">
            <span className="text-muted-foreground">{item.label}</span>
            <button
              type="button"
              onClick={() => onPick(item.address)}
              className="text-link focus-visible:ring-ring min-h-6 rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
            >
              {item.address}
            </button>
            <CopyButton value={item.address} label={item.address} />
          </li>
        ))}
      </ul>
    </Section>
  )
}

// the forms both families have come first, a missing one leaves its cell empty
const COLUMNS = [
  { id: "integer", label: "Integer" },
  { id: "hex", label: "Hex" },
  { id: "ptr", label: "Reverse name" },
  { id: "binary", label: "Binary" },
  { id: "octal", label: "Octal, IPv4 only" },
  { id: "octets-hex", label: "Hex octets, IPv4 only" },
  { id: "mapped", label: "IPv4-mapped, IPv4 only" },
  { id: "nat64", label: "NAT64, IPv4 only" },
  { id: "expanded", label: "Expanded, IPv6 only" },
] as const

function Many({ rows }: { rows: readonly ListRow[] }) {
  const [column, setColumn] = useState<string>("integer")
  const failed = rows.filter(({ reading }) => !reading).length
  const label = COLUMNS.find(({ id }) => id === column)!.label
  const values = useMemo(
    () =>
      rows.map(({ input, reading }) => ({
        input,
        reading,
        value: reading && (formsOf(reading).find(({ id }) => id === column)?.value ?? null),
      })),
    [rows, column]
  )
  const written = rows.length - failed
  const sentence = `${written.toLocaleString("en-US")} ${written === 1 ? "address" : "addresses"} read${
    failed ? `, ${failed.toLocaleString("en-US")} not recognised` : ""
  }.`

  return (
    <div className="space-y-4">
      <Answer spoken={sentence}>{sentence}</Answer>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Write them as" className="w-56">
          {(control) => (
            <Select value={column} onValueChange={setColumn}>
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COLUMNS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <CopyColumn
          label="addresses"
          values={values.map(({ reading }) => reading?.address ?? null)}
        />
        <CopyColumn label={label} values={values.map(({ value }) => value)} />
      </div>
      <Table aria-label="Converted addresses">
        <TableHeader>
          <TableRow>
            <TableHead>As written</TableHead>
            <TableHead>Address</TableHead>
            <TableHead>{label}</TableHead>
            <TableHead>Kind</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {values.slice(0, ROWS_SHOWN).map(({ input, reading, value }, index) => (
            <TableRow key={index}>
              <TableCell className="max-w-64 truncate font-mono text-[0.8125rem]">
                {input}
              </TableCell>
              {reading ? (
                <>
                  <TableCell className="font-mono text-[0.8125rem]">{reading.address}</TableCell>
                  <TableCell className="font-mono text-[0.8125rem]">{value}</TableCell>
                  <TableCell>
                    {kindOf(reading)}
                    {reading.others.length > 0 && (
                      <span className="text-muted-foreground">
                        , or {reading.others[0].address} as {reading.others[0].how}
                      </span>
                    )}
                  </TableCell>
                </>
              ) : (
                <TableCell colSpan={3} className="text-destructive">
                  Not an address in any notation
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > ROWS_SHOWN && (
        <p className="text-muted-foreground text-sm">
          Showing the first {ROWS_SHOWN} of {rows.length.toLocaleString("en-US")} rows. Copy and
          export take them all.
        </p>
      )}
    </div>
  )
}

function CopyColumn({ label, values }: { label: string; values: ReadonlyArray<string | null> }) {
  const text = values.filter((value) => value !== null).join("\n")
  return (
    <CopyButton value={text} variant="outline" size="default" disabled={text === ""}>
      Copy {label}
    </CopyButton>
  )
}
