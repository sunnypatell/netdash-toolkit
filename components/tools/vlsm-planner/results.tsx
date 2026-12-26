"use client"

import { useState } from "react"
import { Section } from "@/components/net/section"
import { BlockLink, rangeText as blockRange } from "@/components/tools/cidr-workbench/results"
import { TextOutput } from "@/components/tools/cidr-workbench/text-output"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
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
import { counted, formatCount } from "@/lib/cidr-workbench"
import { blockSize, countAddresses, formatBlock, rangeOf } from "@/lib/net/cidr"
import { PLAN_SNIPPETS, gatewayText, rangeText } from "@/lib/vlsm-export"
import {
  addresses,
  freeBlocks,
  type NeededSize,
  type Plan,
  type PlannedSubnet,
} from "@/lib/vlsm-utils"
import { AddressMap } from "./address-map"

export function PlanResults({ plan }: { plan: Plan }) {
  const [active, setActive] = useState<string | null>(null)
  return (
    <>
      <Section title="Address map">
        <AddressMap plan={plan} active={active} onActive={setActive} />
      </Section>
      <SubnetTable plan={plan} active={active} onActive={setActive} />
      <FreeBlocks plan={plan} active={active} onActive={setActive} />
      <Snippets plan={plan} />
    </>
  )
}

interface PointedProps {
  plan: Plan
  active: string | null
  onActive: (cidr: string | null) => void
}

function SubnetTable({ plan, active, onActive }: PointedProps) {
  const v4 = plan.parent.version === 4
  const sized = plan.subnets.some((subnet) => subnet.hosts !== undefined)
  const gateways = plan.subnets.some((subnet) => subnet.gateway !== null)
  const notes = plan.subnets.some((subnet) => subnet.note)
  return (
    <Section title="Subnets" aside={counted(plan.subnets.length, "subnet")}>
      <Table aria-label="Subnets">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Subnet</TableHead>
            <TableHead>Usable range</TableHead>
            {gateways && <TableHead>Gateway</TableHead>}
            {sized && <TableHead className="text-right">Hosts</TableHead>}
            {v4 && <TableHead className="text-right">Usable</TableHead>}
            {v4 && sized && <TableHead className="text-right">Spare</TableHead>}
            {notes && <TableHead>Note</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {plan.subnets.map((subnet) => (
            <TableRow
              key={formatBlock(subnet.block)}
              data-state={active === formatBlock(subnet.block) ? "selected" : undefined}
              onPointerEnter={() => onActive(formatBlock(subnet.block))}
              onPointerLeave={() => onActive(null)}
            >
              <TableCell className="font-medium">
                {subnet.name}
                {subnet.fixed && (
                  <Badge variant="outline" className="ml-2">
                    Already there
                  </Badge>
                )}
              </TableCell>
              <TableCell>
                <BlockLink block={subnet.block} />
              </TableCell>
              <TableCell className="font-mono">{rangeText(subnet)}</TableCell>
              {gateways && (
                <TableCell className="font-mono">
                  {gatewayText(subnet) || <span className="text-muted-foreground">none</span>}
                </TableCell>
              )}
              {sized && <TableCell className="tabular text-right">{hostsText(subnet)}</TableCell>}
              {v4 && (
                <TableCell className="tabular text-right">{formatCount(subnet.usable!)}</TableCell>
              )}
              {v4 && sized && (
                <TableCell className="tabular text-right">
                  {subnet.spare === null ? "" : formatSpare(subnet.spare)}
                </TableCell>
              )}
              {notes && (
                <TableCell className="text-muted-foreground max-w-xs whitespace-normal">
                  {subnet.note}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

// an existing subnet can hold fewer hosts than its line asks for
const formatSpare = (spare: number) =>
  spare < 0 ? `${formatCount(-spare)} too few` : formatCount(spare)

function hostsText({ hosts, needed, usable }: Pick<PlannedSubnet, "hosts" | "needed" | "usable">) {
  if (hosts === undefined) return ""
  return usable !== null && needed !== undefined && needed !== hosts
    ? `${formatCount(hosts)}, planned as ${formatCount(needed)}`
    : formatCount(hosts)
}

function FreeBlocks({ plan, active, onActive }: PointedProps) {
  const { blocks, rest } = freeBlocks(plan)
  if (plan.free.length === 0) {
    return (
      <Section title="Still free">
        <p className="text-muted-foreground text-sm">Nothing: the subnets fill the parent.</p>
      </Section>
    )
  }
  const total = countAddresses(blocks.map(rangeOf))
  const leftover = rest && (
    <p className="text-muted-foreground max-w-3xl text-sm">
      What is left of {rest} is free too. It is not listed, because a /64 usually serves one
      network.
    </p>
  )
  if (blocks.length === 0) return <Section title="Still free">{leftover}</Section>
  return (
    <Section
      title="Still free"
      aside={
        <span className="flex items-center gap-1">
          {counted(blocks.length, "block")}, {addresses(total, plan.parent.version)}
          <CopyButton value={blocks.map(formatBlock).join("\n")} label="free blocks" />
        </span>
      }
    >
      <Table aria-label="Free blocks">
        <TableHeader>
          <TableRow>
            <TableHead>Block</TableHead>
            <TableHead>Range</TableHead>
            <TableHead className="text-right">Size</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {blocks.map((block) => (
            <TableRow
              key={formatBlock(block)}
              data-state={active === formatBlock(block) ? "selected" : undefined}
              onPointerEnter={() => onActive(formatBlock(block))}
              onPointerLeave={() => onActive(null)}
            >
              <TableCell>
                <BlockLink block={block} />
              </TableCell>
              <TableCell className="font-mono">{blockRange(rangeOf(block))}</TableCell>
              <TableCell className="tabular text-right">
                {addresses(blockSize(block), block.version)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {leftover}
    </Section>
  )
}

function Snippets({ plan }: { plan: Plan }) {
  const [id, setId] = useState(PLAN_SNIPPETS[0].id)
  const snippet = PLAN_SNIPPETS.find((item) => item.id === id)!
  const blocked = snippet.blocked(plan)
  return (
    <Section title="Take it with you">
      <Field label="Write the plan as" className="max-w-60">
        {(control) => (
          <Select value={id} onValueChange={setId}>
            <SelectTrigger {...control} className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PLAN_SNIPPETS.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {blocked ? (
        <p className="text-muted-foreground text-sm">{blocked}</p>
      ) : (
        <TextOutput text={snippet.build(plan)} label={`plan as ${snippet.label}`} />
      )}
    </Section>
  )
}

export function NeedsTable({ needs }: { needs: readonly NeededSize[] }) {
  return (
    <Section title="What each subnet needs">
      <Table aria-label="What each subnet needs">
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead className="text-right">Hosts</TableHead>
            <TableHead>Size</TableHead>
            <TableHead>Room</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {needs.map((need, index) => (
            <TableRow key={index}>
              <TableCell className="font-medium">{need.name}</TableCell>
              <TableCell className="tabular text-right">
                {hostsText({ ...need, usable: 0 })}
              </TableCell>
              <TableCell className="font-mono">/{need.prefix}</TableCell>
              <TableCell>
                {need.placed ? (
                  "Fits"
                ) : (
                  <span className="border-destructive border-l-2 pl-2 font-medium">
                    No room left
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
