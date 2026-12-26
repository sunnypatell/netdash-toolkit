"use client"

import { useEffect, useMemo } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Globe2 } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  IPV6_KINDS,
  holds,
  multicastGroupName,
  readIPv6Input,
  type IPv6Kind,
} from "@/lib/ipv6-address"
import {
  MULTICAST_GROUPS,
  MULTICAST_SCOPES,
  SOLICITED_NODE,
  type MulticastGroup,
  type MulticastScope,
} from "@/lib/reference/ipv6-multicast"
import { filterRows } from "@/lib/reference/search"
import { ReferenceSection, type Column } from "./reference-section"
import {
  COUNTERPARTS,
  PREFIX_LENGTHS,
  WRITING_RULES,
  type CounterpartRow,
  type LengthRow,
  type WritingRow,
} from "./tables"

const EXAMPLES = ["multicast", "documentation", "ff02::2", "2606:4700::1111"]
// where the three tabs of old links went
const OLD_TABS: Record<string, string> = {
  types: "blocks",
  special: "blocks",
  format: "writing",
}

// in address order, a block before the smaller ones inside it
const BLOCKS = [...IPV6_KINDS].sort((a, b) =>
  a.block.base === b.block.base
    ? a.block.prefix - b.block.prefix
    : a.block.base < b.block.base
      ? -1
      : 1
)
const GROUPS = [...MULTICAST_GROUPS, SOLICITED_NODE]

const BLOCK_COLUMNS: Column<IPv6Kind>[] = [
  { header: "Block", text: (row) => row.range, mono: true, copy: true },
  { header: "Name", text: (row) => row.name },
  { header: "Public", text: (row) => (row.routable === "Varies" ? "Depends" : row.routable) },
  { header: "What it is for", text: (row) => row.description, wrap: true },
  { header: "Source", text: (row) => row.rfc },
]
const GROUP_COLUMNS: Column<MulticastGroup>[] = [
  { header: "Group", text: (row) => row.address, mono: true, copy: true },
  { header: "Name", text: (row) => row.name },
  { header: "Used for", text: (row) => row.use, wrap: true },
  { header: "Source", text: (row) => row.source },
]
const SCOPE_COLUMNS: Column<MulticastScope>[] = [
  { header: "Prefix", text: (row) => `ff0${row.value.toString(16)}::/16`, mono: true },
  { header: "Scope", text: (row) => row.name },
  { header: "How far a packet goes", text: (row) => row.reach, wrap: true },
  { header: "Source", text: (row) => row.source },
]
const LENGTH_COLUMNS: Column<LengthRow>[] = [
  { header: "Length", text: (row) => row.length, mono: true },
  { header: "Used for", text: (row) => row.use, wrap: true },
  { header: "Holds /64 subnets", text: (row) => row.holds },
  { header: "Source", text: (row) => row.source },
]
const COUNTERPART_COLUMNS: Column<CounterpartRow>[] = [
  { header: "IPv4", text: (row) => row.ipv4, mono: true },
  { header: "IPv6", text: (row) => row.ipv6, mono: true },
  { header: "Notes", text: (row) => row.note, wrap: true },
]
const WRITING_COLUMNS: Column<WritingRow>[] = [
  { header: "Rule", text: (row) => row.rule },
  { header: "Right", text: (row) => row.right, mono: true },
  { header: "Wrong", text: (row) => row.wrong, mono: true },
  { header: "Source", text: (row) => row.source },
]

const matching = <T,>(rows: readonly T[], columns: readonly Column<T>[], term: string): T[] =>
  filterRows(rows, term, (row) => columns.map((column) => column.text(row)))

export function IPv6Reference() {
  const [{ q, tab }, setQuery] = useQueryStates(
    { q: parseAsString.withDefault(""), tab: parseAsString },
    { history: "replace" }
  )
  const section = OLD_TABS[tab ?? ""] ?? null
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView()
  }, [section])

  // an address finds the blocks around it, and words search every table
  const address = useMemo(() => {
    const input = q.includes(":") ? readIPv6Input(q) : null
    return input?.ok ? input.address : null
  }, [q])
  const term = q.trim()

  const blocks = useMemo(
    () =>
      address
        ? BLOCKS.filter(
            ({ block }) => block.prefix <= (address.prefix ?? 128) && holds(block, address.value)
          ).sort((a, b) => b.block.prefix - a.block.prefix)
        : matching(BLOCKS, BLOCK_COLUMNS, term),
    [address, term]
  )
  const group = address && multicastGroupName(address.text)
  const isGroup = address !== null && address.value >> 120n === 0xffn
  const scopeValue = address && Number((address.value >> 112n) & 0xfn)
  const groups = address
    ? GROUPS.filter(({ name }) => name === group?.name)
    : matching(GROUPS, GROUP_COLUMNS, term)
  const scopes = address
    ? MULTICAST_SCOPES.filter(({ value }) => isGroup && value === scopeValue)
    : matching(MULTICAST_SCOPES, SCOPE_COLUMNS, term)
  // the other tables describe rules, not places an address can be in
  const lengths = address ? [] : matching(PREFIX_LENGTHS, LENGTH_COLUMNS, term)
  const counterparts = address ? [] : matching(COUNTERPARTS, COUNTERPART_COLUMNS, term)
  const writing = address ? [] : matching(WRITING_RULES, WRITING_COLUMNS, term)
  const found =
    blocks.length +
    groups.length +
    scopes.length +
    lengths.length +
    counterparts.length +
    writing.length
  const says = address
    ? blocks.length === 0
      ? "is outside every block handed out so far."
      : `is in ${blocks[0].range}, ${blocks[0].name}.`
    : ""

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Globe2}
        title="IPv6 Reference"
        description="Address blocks, multicast groups, prefix lengths, IPv4 counterparts and how to write an address"
      />

      <div className="space-y-2">
        <Field
          label="Search"
          hint="A word, a prefix, or an address to find the block it belongs to."
          className="max-w-xl"
        >
          {(control) => (
            <Input
              {...control}
              type="search"
              value={q}
              onChange={(event) => void setQuery({ q: event.target.value || null, tab: null })}
              placeholder="ff02::2"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={(next) => void setQuery({ q: next, tab: null })} />
      </div>

      {address && (
        <div className="space-y-1">
          <Answer spoken={`${address.text} ${says}`}>
            <strong className="font-mono break-all">{address.text}</strong> {says}
          </Answer>
          <p className="text-sm">
            <AppLink
              href={`/tools/ipv6-tools/?q=${encodeURIComponent(q.trim())}`}
              className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
            >
              Read it bit by bit in IPv6 Tools
            </AppLink>
          </p>
        </div>
      )}
      {found === 0 && !address && (
        <EmptyResult>
          Nothing matches {term}. Try a protocol such as OSPF, a prefix or an RFC number.
        </EmptyResult>
      )}

      <div className="space-y-10">
        <ReferenceSection
          id="blocks"
          title="Address blocks"
          note="The IANA special-purpose registry as read on 24 December 2026, plus the wider ranges it sits in. The narrowest block that fits is the one that applies."
          rows={blocks}
          columns={BLOCK_COLUMNS}
        />
        <ReferenceSection
          id="multicast"
          title="Multicast groups"
          note={groups.some(({ address }) => address.startsWith("ff0x")) && "An x means any scope."}
          rows={groups}
          columns={GROUP_COLUMNS}
        />
        <ReferenceSection
          id="scopes"
          title="Multicast scopes"
          rows={scopes}
          columns={SCOPE_COLUMNS}
        />
        <ReferenceSection
          id="lengths"
          title="Prefix lengths"
          rows={lengths}
          columns={LENGTH_COLUMNS}
        />
        <ReferenceSection
          id="counterparts"
          title="From IPv4 to IPv6"
          rows={counterparts}
          columns={COUNTERPART_COLUMNS}
        />
        <ReferenceSection
          id="writing"
          title="Writing an address"
          rows={writing}
          columns={WRITING_COLUMNS}
        />
      </div>
    </div>
  )
}

export default IPv6Reference
