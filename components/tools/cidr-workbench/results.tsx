"use client"

import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { ExportOptions, PrefixExport } from "@/lib/cidr-export"
import {
  counted,
  describeSize,
  type ConvertedRow,
  type Group,
  type OverlapRow,
} from "@/lib/cidr-workbench"
import {
  bigIntToAddress,
  formatBlock,
  rangeOf,
  type AddressRange,
  type Block,
} from "@/lib/net/cidr"
import { TextOutput } from "./text-output"

const ROWS_SHOWN = 200

export function BlockLink({ block }: { block: Block }) {
  const cidr = formatBlock(block)
  return (
    <AppLink
      href={`/tools/subnet-calculator/?q=${encodeURIComponent(cidr)}`}
      className="text-link focus-visible:ring-ring rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {cidr}
    </AppLink>
  )
}

export function rangeText({ version, start, end }: AddressRange): string {
  const first = bigIntToAddress(start, version)
  return start === end ? first : `${first} - ${bigIntToAddress(end, version)}`
}

function Rest({ total, what }: { total: number; what: string }) {
  if (total <= ROWS_SHOWN) return null
  return (
    <p className="text-muted-foreground text-sm">
      Showing the first {ROWS_SHOWN} of {total.toLocaleString("en-US")} {what}. Copy and export
      include them all.
    </p>
  )
}

export function GroupResult({
  group,
  format,
  options,
  children,
}: {
  group: Group
  // null draws the table
  format: PrefixExport | null
  options: ExportOptions
  // a table with more to say than the plain one
  children?: ReactNode
}) {
  const { blocks, title } = group
  if (blocks.length === 0) {
    return (
      <Section title={title}>
        <p className="text-muted-foreground text-sm">{group.empty}</p>
      </Section>
    )
  }
  const plain = blocks.map(formatBlock).join("\n")
  return (
    <Section
      title={title}
      aside={
        <span className="flex items-center gap-1">
          {counted(blocks.length, "prefix", "prefixes")}, {describeSize(blocks.map(rangeOf))}
          {!format && <CopyButton value={plain} label={`${title.toLowerCase()} as text`} />}
        </span>
      }
    >
      {format ? (
        <TextOutput
          text={format.build(blocks, options)}
          label={`${title.toLowerCase()} as ${format.label}`}
        />
      ) : (
        (children ?? <BlockTable title={title} blocks={blocks} />)
      )}
    </Section>
  )
}

function BlockTable({ title, blocks }: { title: string; blocks: readonly Block[] }) {
  return (
    <>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>Prefix</TableHead>
            <TableHead>Range</TableHead>
            <TableHead className="text-right">Size</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {blocks.slice(0, ROWS_SHOWN).map((block, index) => (
            <TableRow key={index}>
              <TableCell>
                <BlockLink block={block} />
              </TableCell>
              <TableCell className="font-mono">{rangeText(rangeOf(block))}</TableCell>
              <TableCell className="tabular text-right">{describeSize([rangeOf(block)])}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Rest total={blocks.length} what="prefixes" />
    </>
  )
}

export function ConvertedTable({ rows }: { rows: readonly ConvertedRow[] }) {
  return (
    <>
      <Table aria-label="Each entry as prefixes">
        <TableHeader>
          <TableRow>
            <TableHead>Line</TableHead>
            <TableHead>Prefixes</TableHead>
            <TableHead>Range</TableHead>
            <TableHead className="text-right">Size</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, ROWS_SHOWN).map(({ entry, blocks }, index) => (
            <TableRow key={index}>
              <TableCell className="tabular align-top">{entry.line}</TableCell>
              <TableCell className="whitespace-normal">
                <span className="flex max-w-xl flex-wrap gap-x-3 gap-y-1">
                  {blocks.map((block) => (
                    <BlockLink key={formatBlock(block)} block={block} />
                  ))}
                </span>
              </TableCell>
              <TableCell className="align-top font-mono">{rangeText(entry.range)}</TableCell>
              <TableCell className="tabular text-right align-top">
                {describeSize([entry.range])}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Rest total={rows.length} what="entries" />
    </>
  )
}

export const RELATION_TEXT: Record<OverlapRow["relation"], string> = {
  same: "is the same as",
  inside: "is inside",
  contains: "contains",
  partial: "partly overlaps",
}

export function OverlapTable({
  title,
  rows,
  total,
  between,
}: {
  title: string
  rows: readonly OverlapRow[]
  total: number
  // two lists, so the line numbers belong to different ones
  between: boolean
}) {
  return (
    <Section title={title} aside={counted(total, "pair")}>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead>{between ? "Line in A" : "Line"}</TableHead>
            <TableHead>Entry</TableHead>
            <TableHead>How they meet</TableHead>
            <TableHead>{between ? "Line in B" : "Line"}</TableHead>
            <TableHead>Entry</TableHead>
            <TableHead className="text-right">Shared</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, ROWS_SHOWN).map((row, index) => (
            <TableRow key={index}>
              <TableCell className="tabular">{row.first.line}</TableCell>
              <TableCell className="font-mono">{row.first.text}</TableCell>
              <TableCell>{RELATION_TEXT[row.relation]}</TableCell>
              <TableCell className="tabular">{row.second.line}</TableCell>
              <TableCell className="font-mono">{row.second.text}</TableCell>
              <TableCell className="tabular text-right">{describeSize([row.shared])}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {total > Math.min(rows.length, ROWS_SHOWN) && (
        <p className="text-muted-foreground text-sm">
          Showing the first {Math.min(rows.length, ROWS_SHOWN)} of {total.toLocaleString("en-US")}{" "}
          pairs. The export holds the first {rows.length.toLocaleString("en-US")}.
        </p>
      )}
    </Section>
  )
}
