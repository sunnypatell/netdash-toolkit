"use client"

import { useMemo, useState } from "react"
import { Section } from "@/components/net/section"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Pager } from "@/components/ui/pager"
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
import { toCsv } from "@/lib/csv"
import { planLengths, subnetAt } from "@/lib/ipv6-address"
import { formatBlock, type Block } from "@/lib/net/cidr"

const PER_PAGE = 16n
const EXPORT_MAX = 65_536n

export function SubnetPlan({ block }: { block: Block }) {
  const lengths = planLengths(block.prefix)
  // from a wide block the next useful step is one /48 per site
  const [length, setLength] = useState(block.prefix < 48 ? 48 : 64)
  const [page, setPage] = useState(0n)
  const [find, setFind] = useState("")

  const total = 1n << BigInt(length - block.prefix)
  const rows = useMemo(() => {
    const start = page * PER_PAGE
    const size = total - start < PER_PAGE ? total - start : PER_PAGE
    return Array.from({ length: Number(size) }, (_, offset) =>
      subnetAt(block, length, start + BigInt(offset))
    )
  }, [block, length, page, total])

  const wanted = /^\d{1,20}$/.test(find.trim()) ? BigInt(find.trim()) : null
  const found = wanted !== null && wanted < total ? subnetAt(block, length, wanted) : null

  return (
    <Section
      title="Subnet plan"
      aside={`${total.toLocaleString("en-US")} subnets of /${length}`}
      description="Each step of 4 bits is one hex digit, so the subnet number can be read off the address."
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field label="Split into" className="w-36">
          {(control) => (
            <Select
              value={String(length)}
              onValueChange={(value) => {
                setLength(Number(value))
                setPage(0n)
              }}
            >
              <SelectTrigger {...control} className="data-[size=default]:h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {lengths.map((item) => (
                  <SelectItem key={item} value={String(item)}>
                    /{item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field
          label="Find subnet number"
          error={
            find.trim() && !found
              ? `Enter a number from 0 to ${(total - 1n).toLocaleString("en-US")}.`
              : null
          }
          hint="Such as a VLAN ID."
          className="w-48"
        >
          {(control) => (
            <Input
              {...control}
              inputMode="numeric"
              value={find}
              onChange={(event) => setFind(event.target.value)}
              placeholder="100"
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <div className="sm:pt-6">
          <ExportMenu
            name={`subnets-${formatBlock(block).replace(/[:/]+/g, "-")}`}
            disabled={total > EXPORT_MAX}
            formats={[
              csvFormat(() =>
                toCsv(
                  ["Number", "Prefix", "First address"],
                  Array.from({ length: Number(total) }, (_, index) => {
                    const row = subnetAt(block, length, BigInt(index))
                    return [index, row.cidr, row.first]
                  })
                )
              ),
            ]}
          />
        </div>
      </div>
      {found && (
        <p className="text-sm">
          Subnet {found.index.toLocaleString("en-US")} is{" "}
          <span className="font-mono font-medium break-all">{found.cidr}</span>
          <CopyButton value={found.cidr} label={found.cidr} />
        </p>
      )}
      <Table aria-label="Subnets">
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">Number</TableHead>
            <TableHead>Prefix</TableHead>
            <TableHead>First address</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.cidr}>
              <TableCell className="tabular font-mono text-[0.8125rem]">
                {row.index.toLocaleString("en-US")}
              </TableCell>
              <TableCell className="py-0.5 font-mono text-[0.8125rem]">
                <span className="inline-flex items-center gap-1">
                  {row.cidr}
                  <CopyButton value={row.cidr} label={row.cidr} />
                </span>
              </TableCell>
              <TableCell className="font-mono text-[0.8125rem]">{row.first}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Pager
        label="Subnets"
        page={page}
        pages={(total + PER_PAGE - 1n) / PER_PAGE}
        onChange={setPage}
      />
    </Section>
  )
}
