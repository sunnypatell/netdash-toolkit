"use client"

import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TextOutput } from "@/components/tools/cidr-workbench/text-output"
import { ListBox } from "@/components/tools/vlan-manager/list-box"
import { Answer } from "@/components/ui/answer"
import { counted, formatCount, readingNotes } from "@/lib/cidr-workbench"
import { formatBlock, type Block } from "@/lib/net/cidr"
import { planSummary, prefixList, SAMPLE_PREFIXES, type SummaryPlan } from "@/lib/routing/plan"
import { ANNOUNCE, ANNOUNCE_LABELS, announceConfig } from "@/lib/routing/summary"
import { Choice, type PanelProps } from "./controls"

export function SummarizePanel({ values, onChange, unlinked }: PanelProps) {
  const plan = planSummary(values)
  const { list, blocks, single, untouched, announce } = plan
  const sentence = describe(plan)
  const merged = blocks.filter((block) => !untouched.includes(block))
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <ListBox
          label="Prefixes to summarise"
          hint={
            readingNotes(list).join(" ") ||
            "IPv4 and IPv6 prefixes, ranges, masks, or whole config lines."
          }
          value={plan.text}
          placeholder={SAMPLE_PREFIXES}
          problems={list.problems}
          onChange={(prefixes) => onChange({ prefixes })}
        />
        {unlinked}
      </div>
      {blocks.length === 0 ? (
        <EmptyResult>
          List prefixes such as 10.20.0.0/24 and 10.20.1.0/24 to see the fewest that cover them.
        </EmptyResult>
      ) : (
        <>
          <div className="space-y-2">
            <Answer spoken={sentence}>{sentence}</Answer>
            <TextOutput text={prefixList(blocks)} label="covering prefixes" />
            {single.map(({ block, extra }) => (
              <p key={block.version} className="max-w-3xl text-sm text-pretty">
                As one route, use <span className="font-mono">{formatBlock(block)}</span>. It also
                covers {counted(extra, "address", "addresses")} that {extra === 1n ? "is" : "are"}{" "}
                not in your list, so this router would attract that traffic too.
              </p>
            ))}
          </div>
          <Section
            title="Announce it"
            description="Commands for Cisco IOS. 65000, 1, 100 and the interface are examples: use your own."
          >
            <Choice
              label="Announce with"
              value={announce}
              options={ANNOUNCE.map((id) => ({ id, label: ANNOUNCE_LABELS[id] }))}
              onChange={(id) => onChange({ announce: id })}
              className="max-w-xs"
            />
            <TextOutput text={announceConfig(merged, announce)} label="summary route config" />
            {untouched.length > 0 && (
              <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
                <span className="font-mono">{shortList(untouched)}</span>{" "}
                {untouched.length === 1 ? "is a route" : "are routes"} you already have, so{" "}
                {untouched.length === 1 ? "it needs" : "they need"} no summary.
              </p>
            )}
          </Section>
        </>
      )}
      <p className="text-muted-foreground text-sm">
        To compare, split or subtract lists of prefixes, use the{" "}
        <AppLink href="/tools/cidr-workbench/" className="text-link underline underline-offset-4">
          CIDR Workbench
        </AppLink>
        .
      </p>
    </div>
  )
}

const shortList = (blocks: readonly Block[]): string =>
  blocks.slice(0, 4).map(formatBlock).join(", ") +
  (blocks.length > 4 ? ` and ${formatCount(blocks.length - 4)} more` : "")

function describe({ list, blocks, addresses }: SummaryPlan): string {
  const from = list.entries.length
  if (blocks.length >= from) {
    return `${from === 1 ? "This prefix is" : `These ${formatCount(from)} prefixes are`} already as short as ${from === 1 ? "it gets" : "they get"}.`
  }
  return `${formatCount(from)} prefixes become ${formatCount(blocks.length)}, with exactly the same ${counted(addresses, "address", "addresses")}.`
}
