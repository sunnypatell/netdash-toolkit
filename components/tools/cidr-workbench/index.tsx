"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { ArrowLeftRight, Combine } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, type ExportFormat } from "@/components/ui/export-menu"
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
import { PREFIX_EXPORTS, parsePort, type ExportOptions, type PrefixExport } from "@/lib/cidr-export"
import { parseCidrList, type ParsedList } from "@/lib/cidr-list"
import {
  OPERATIONS,
  counted,
  runOperation,
  suggestParent,
  type Operation,
  type Outcome,
} from "@/lib/cidr-workbench"
import { toCsv } from "@/lib/csv"
import { formatBlock, parsePrefix } from "@/lib/net/cidr"
import { parsePrefixText } from "@/lib/network-utils"
import { paragraphs } from "@/lib/projects/saved-report"
import { ListField } from "./list-field"
import { OPERATION_TEXT, OperationPicker } from "./operation-picker"
import { ConvertedTable, GroupResult, OverlapTable, RELATION_TEXT, rangeText } from "./results"

const SAMPLE_A = `# paste anything: prefixes, ranges, masks, config lines
10.0.0.0/24
10.0.1.0 255.255.255.0
10.0.1.128/25
10.0.4.0/23
192.0.2.0 - 192.0.2.95
permit ip 172.16.8.0 0.0.3.255 any
2001:db8::/48
2001:db8:1::/48
`
const SAMPLE_B = `10.0.1.64/26
192.0.2.0/27
2001:db8:1::/48
`
const TWO_LISTS: ReadonlySet<Operation> = new Set(["exclude", "compare"])
// past this a link breaks in chat apps and mail clients
const LINK_MAX = 2000
const fitsLink = (key: string, text: string) =>
  text.length <= LINK_MAX && new URLSearchParams({ [key]: text }).toString().length <= LINK_MAX
const TABLE = "table"
const FORMAT_IDS = [TABLE, ...PREFIX_EXPORTS.map((item) => item.id)]

type ListKey = "a" | "b"

export function CIDRWorkbench() {
  const [query, setQuery] = useQueryStates(
    {
      op: parseAsStringLiteral(OPERATIONS).withDefault("merge"),
      a: parseAsString,
      b: parseAsString,
      parent: parseAsString.withDefault(""),
      size: parseAsString.withDefault(""),
      as: parseAsStringLiteral(FORMAT_IDS).withDefault(TABLE),
      name: parseAsString.withDefault("PREFIXES"),
      action: parseAsStringLiteral(["allow", "deny"] as const).withDefault("allow"),
      port: parseAsString.withDefault("443"),
    },
    { history: "replace" }
  )
  // lists too long for the link live here instead
  const [long, setLong] = useState<Record<ListKey, string | null>>({ a: null, b: null })

  const { op } = query
  // a long list leaves an empty parameter behind, so a new link still replaces it
  const longA = query.a === "" ? long.a : null
  const longB = query.b === "" ? long.b : null
  const a = longA ?? query.a ?? SAMPLE_A
  // the second sample only makes sense against the first
  const b = longB ?? query.b ?? (query.a === null ? SAMPLE_B : "")
  const setLists = (lists: Partial<Record<ListKey, string>>) => {
    const links: Partial<Record<ListKey, string>> = {}
    const kept = { ...long }
    for (const key of ["a", "b"] as const) {
      const text = lists[key]
      if (text === undefined) continue
      const fits = fitsLink(key, text)
      links[key] = fits ? text : ""
      kept[key] = fits ? null : text
    }
    setLong(kept)
    void setQuery(links)
  }

  // a long paste must not hold up the next keystroke
  const listA = useParsed(a)
  const listB = useParsed(b)
  const two = TWO_LISTS.has(op)

  const suggested = useMemo(() => suggestParent(listA.entries), [listA])
  const parent = query.parent.trim() ? parsePrefix(query.parent, { 4: 32, 6: 128 }) : null
  const parentBlock = parent?.ok ? parent.block : null
  const parentCidr = parentBlock ? formatBlock(parentBlock) : null
  const length = parsePrefixText(query.size.trim().replace(/^\//, ""), 128)
  const lengthError =
    query.size.trim() && length === null
      ? "Enter a prefix length from 0 to 32, or up to 128 for IPv6, such as /26."
      : null

  const ready =
    listA.entries.length > 0 &&
    (!two || listB.entries.length > 0) &&
    (op !== "free" || !parent || parent.ok) &&
    !((op === "split" || op === "free") && lengthError)

  const outcome = useMemo<Outcome | null>(() => {
    if (!ready) return null
    const block = parentCidr ? parsePrefix(parentCidr, { 4: 32, 6: 128 }) : null
    return runOperation(op, {
      a: listA.entries,
      b: listB.entries,
      parent: block?.ok ? block.block : null,
      length: length ?? (op === "split" ? defaultSplit(listA) : null),
    })
  }, [ready, op, listA, listB, parentCidr, length])

  const format = PREFIX_EXPORTS.find((item) => item.id === query.as) ?? null
  const options: ExportOptions = { name: query.name, action: query.action, port: query.port }
  const skipped = listA.problems.length + (two ? listB.problems.length : 0)
  const facts = [
    ...(skipped > 0
      ? [
          `${counted(skipped, "pasted line")} ${skipped === 1 ? "was" : "were"} not used, so this answer leaves ${skipped === 1 ? "it" : "them"} out.`,
        ]
      : []),
    ...(outcome?.details ?? []),
  ]

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Combine}
        title="CIDR Workbench"
        description="Merge, subtract, compare and split lists of prefixes, and turn ranges into CIDR"
        actions={
          <>
            <ExportMenu
              name={`cidr-${op}`}
              disabled={!outcome}
              formats={outcome ? exportsOf(outcome, format, options) : []}
            />
            {outcome && (
              <SaveReport
                name={`${OPERATION_TEXT[op].label}, ${counted(listA.entries.length, "line")}`}
                summary={outcome.sentence}
                text={() =>
                  paragraphs(
                    facts.join("\n"),
                    ...outcome.groups
                      .filter((group) => group.blocks.length > 0)
                      .map((group) => {
                        const kind = format ?? PREFIX_EXPORTS.find((item) => item.id === "plain")!
                        return `${group.title}\n${kind.build(group.blocks, options)}`
                      })
                  )
                }
                table={outcome.overlaps ? () => overlapsToCsv(outcome.overlaps!.rows) : undefined}
              />
            )}
          </>
        }
      />

      <OperationPicker value={op} onChange={(next) => void setQuery({ op: next })} />

      <div className="space-y-4">
        <div className={two ? "grid gap-x-6 gap-y-4 lg:grid-cols-2" : "max-w-3xl"}>
          <ListField
            label={two ? "List A" : "Your list"}
            value={a}
            list={listA}
            unlinked={longA !== null}
            onChange={(text) => setLists({ a: text })}
          />
          {two && (
            <ListField
              label="List B"
              value={b}
              list={listB}
              unlinked={longB !== null}
              onChange={(text) => setLists({ b: text })}
            />
          )}
        </div>
        {two && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLists({ a: b, b: a })}
          >
            <ArrowLeftRight aria-hidden="true" />
            Swap A and B
          </Button>
        )}
        {(op === "free" || op === "split") && (
          <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
            {op === "free" && (
              <Field
                label="Look inside"
                hint={
                  suggested && !query.parent.trim()
                    ? `Empty means ${formatBlock(suggested)}, the smallest block around the list.`
                    : undefined
                }
                error={parent && !parent.ok ? parent.error : null}
              >
                {(control) => (
                  <Input
                    {...control}
                    value={query.parent}
                    onChange={(event) => void setQuery({ parent: event.target.value })}
                    placeholder={suggested ? formatBlock(suggested) : "10.0.0.0/16"}
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 font-mono"
                  />
                )}
              </Field>
            )}
            <Field
              label={op === "free" ? "Size you need (optional)" : "New prefix length"}
              hint={op === "free" ? "Finds the first free block of that size." : undefined}
              error={lengthError}
            >
              {(control) => (
                <Input
                  {...control}
                  value={query.size}
                  onChange={(event) => void setQuery({ size: event.target.value })}
                  placeholder={op === "free" ? "/26" : `/${defaultSplit(listA)}`}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-10 font-mono"
                />
              )}
            </Field>
          </div>
        )}
      </div>

      {!outcome ? (
        <EmptyResult>
          {listA.entries.length === 0
            ? "Paste a list and the answer appears here."
            : two && listB.entries.length === 0
              ? "Paste a second list to set against the first."
              : "Fix the field marked above to see the answer."}
        </EmptyResult>
      ) : (
        <div className="space-y-8">
          <div className="space-y-1">
            <Answer spoken={[outcome.sentence, ...facts].join(" ")}>{outcome.sentence}</Answer>
            {facts.map((fact) => (
              <p key={fact} className="text-muted-foreground text-sm">
                {fact}
              </p>
            ))}
          </div>

          {outcome.groups.length > 0 && (
            <FormatBar
              format={format}
              options={options}
              blocksNote={
                format?.note?.(
                  outcome.groups.flatMap((group) => group.blocks),
                  options
                ) ?? null
              }
              onChange={(patch) => void setQuery(patch)}
            />
          )}

          {outcome.groups.map((group) => (
            <GroupResult key={group.id} group={group} format={format} options={options}>
              {outcome.converted && <ConvertedTable rows={outcome.converted} />}
            </GroupResult>
          ))}

          {outcome.overlaps && outcome.overlaps.rows.length > 0 && (
            <OverlapTable
              title={two ? "Entries that match only in part" : "Overlaps"}
              rows={outcome.overlaps.rows}
              total={outcome.overlaps.total}
              between={two}
            />
          )}
        </div>
      )}
    </div>
  )
}

function useParsed(text: string): ParsedList {
  const deferred = useDeferredValue(text)
  return useMemo(() => parseCidrList(deferred), [deferred])
}

// one bit past the largest entry would be a strange default, so a lan-sized one
function defaultSplit(list: ParsedList): number {
  const v4 = list.entries.length === 0 || list.entries.some((entry) => entry.range.version === 4)
  return v4 ? 26 : 64
}

type FormatPatch = Partial<{
  as: string
  name: string
  action: ExportOptions["action"]
  port: string
}>

function FormatBar({
  format,
  options,
  blocksNote,
  onChange,
}: {
  format: PrefixExport | null
  options: ExportOptions
  blocksNote: string | null
  onChange: (patch: FormatPatch) => void
}) {
  const uses = (key: keyof ExportOptions) => format?.uses.includes(key) ?? false
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-4">
        <Field label="Show as" className="w-full sm:w-60">
          {(control) => (
            <Select value={format?.id ?? TABLE} onValueChange={(as) => onChange({ as })}>
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TABLE}>Table</SelectItem>
                {PREFIX_EXPORTS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        {uses("action") && (
          <Field label="These prefixes are" className="w-full sm:w-40">
            {(control) => (
              <Select
                value={options.action}
                onValueChange={(action) =>
                  onChange({ action: action === "deny" ? "deny" : "allow" })
                }
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="allow">Allowed</SelectItem>
                  <SelectItem value="deny">Denied</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
        {uses("name") && (
          <Field label={format?.id === "aws" ? "Description" : "Name"} className="w-full sm:w-52">
            {(control) => (
              <Input
                {...control}
                value={options.name}
                onChange={(event) => onChange({ name: event.target.value })}
                autoComplete="off"
                spellCheck={false}
                className="h-10 font-mono"
              />
            )}
          </Field>
        )}
        {uses("port") && (
          <Field
            label="TCP port or range"
            className="w-full sm:w-44"
            error={
              parsePort(options.port) ? null : "Not a port, so 443 is used. Try 8080 or 8000-8100."
            }
          >
            {(control) => (
              <Input
                {...control}
                value={options.port}
                onChange={(event) => onChange({ port: event.target.value })}
                inputMode="numeric"
                autoComplete="off"
                className="h-10 font-mono"
              />
            )}
          </Field>
        )}
      </div>
      {blocksNote && <p className="text-muted-foreground max-w-3xl text-sm">{blocksNote}</p>}
    </div>
  )
}

const overlapsToCsv = (rows: NonNullable<Outcome["overlaps"]>["rows"]) =>
  toCsv(
    ["Line", "Entry", "How they meet", "Other line", "Other entry", "Shared range"],
    rows.map((row) => [
      row.first.line,
      row.first.text,
      RELATION_TEXT[row.relation],
      row.second.line,
      row.second.text,
      rangeText(row.shared),
    ])
  )

function exportsOf(
  { groups, overlaps }: Outcome,
  chosen: PrefixExport | null,
  options: ExportOptions
): ExportFormat[] {
  const always = PREFIX_EXPORTS.filter((item) => item.id === "csv" || item.id === "plain")
  const kinds = chosen && !always.includes(chosen) ? [chosen, ...always] : always
  const files = groups
    .filter((group) => group.blocks.length > 0)
    .flatMap((group) =>
      kinds.map((kind): ExportFormat => ({
        label: groups.length > 1 ? `${group.title}, ${kind.label}` : kind.label,
        extension: kind.extension,
        mime: kind.mime,
        build: () => kind.build(group.blocks, options),
      }))
    )
  if (overlaps && overlaps.rows.length > 0) {
    files.push({
      ...csvFormat(() => overlapsToCsv(overlaps.rows)),
      label: "Overlapping pairs, CSV",
    })
  }
  return files
}
