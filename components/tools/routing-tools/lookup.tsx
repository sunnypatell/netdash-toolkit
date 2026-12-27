"use client"

import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ListBox } from "@/components/tools/vlan-manager/list-box"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { counted } from "@/lib/cidr-workbench"
import { formatBlock } from "@/lib/net/cidr"
import { hopText, type Candidate, type Step } from "@/lib/routing/lookup"
import { planLookup, SAMPLE_TABLE } from "@/lib/routing/plan"
import { cn } from "@/lib/utils"
import { Choice, Entry, type PanelProps } from "./controls"

export function LookupPanel({ values, onChange, unlinked }: PanelProps) {
  const plan = planLookup(values)
  const { routes, tables, words, lookup } = plan
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Entry
          label="Destination"
          value={plan.to}
          onChange={(to) => onChange({ to, table: plan.text })}
          placeholder="10.1.100.20"
          error={plan.toError}
          className="max-w-sm"
        />
        <div className="space-y-2">
          <ListBox
            label="Routing table"
            hint="Paste show ip route or show route from Cisco, Arista, Juniper, Huawei, Fortinet, MikroTik or FRR, a BGP table, ip route or netstat -rn, or route print."
            value={plan.text}
            placeholder={SAMPLE_TABLE}
            problems={plan.problems}
            onChange={(table) => onChange({ table, to: plan.to, vrf: undefined })}
          />
          {plan.text !== "" && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto min-h-6 px-0"
              onClick={(event) => {
                event.currentTarget.parentElement?.querySelector("textarea")?.focus()
                onChange({ table: "", to: plan.to, vrf: undefined })
              }}
            >
              Clear the table
            </Button>
          )}
          {unlinked}
        </div>
      </div>

      {!lookup || !words ? (
        <EmptyResult>
          {routes.length === 0
            ? "Paste a routing table to see which route an address takes."
            : `${counted(routes.length, "route")} read. Enter an address to see which one it takes.`}
        </EmptyResult>
      ) : (
        <>
          <div className="space-y-2">
            {tables.length > 1 && (
              <Choice
                label="Table or VRF"
                value={plan.table || "main"}
                options={tables.map((name) => ({
                  id: name || "main",
                  label: name || "Main table",
                }))}
                onChange={(id) =>
                  onChange({ vrf: id === "main" ? "" : id, table: plan.text, to: plan.to })
                }
                className="mb-4 max-w-xs"
              />
            )}
            <Answer spoken={words.answer} className="break-words">
              {words.answer}
            </Answer>
            <p className="text-muted-foreground max-w-3xl text-sm text-pretty">{words.reason}</p>
            {plan.steps.length > 0 && <Recursion steps={plan.steps} />}
          </div>
          {lookup.candidates.length > 0 && <Candidates candidates={lookup.candidates} />}
        </>
      )}
    </div>
  )
}

function Recursion({ steps }: { steps: readonly Step[] }) {
  return (
    <ul className="max-w-3xl space-y-1 text-sm">
      {steps.map(({ hop, route }) => (
        <li key={hop} className="text-pretty">
          The next hop <span className="font-mono">{hop}</span> is reached by{" "}
          <span className="font-mono">{formatBlock(route.block)}</span>
          {route.hops[0] && (
            <>
              {" "}
              through <span className="font-mono">{hopText(route.hops[0])}</span>
            </>
          )}
          .
        </li>
      ))}
    </ul>
  )
}

function Candidates({ candidates }: { candidates: readonly Candidate[] }) {
  return (
    <Section title="Routes that contain it">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Prefix</TableHead>
            <TableHead scope="col">Result</TableHead>
            <TableHead scope="col">Next hop</TableHead>
            <TableHead scope="col">Source</TableHead>
            <TableHead scope="col" className="text-right">
              Distance
            </TableHead>
            <TableHead scope="col" className="text-right">
              Metric
            </TableHead>
            <TableHead scope="col" className="text-right">
              Line
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {candidates.map(({ route, used, verdict }) => (
            <TableRow key={route.line} className={cn(!used && "text-muted-foreground")}>
              <TableCell className={cn("font-mono", used && "font-medium")}>
                {formatBlock(route.block)}
              </TableCell>
              <TableCell className={cn(used && "font-medium")}>{verdict}</TableCell>
              <TableCell className="font-mono">
                {route.drops
                  ? "Discarded"
                  : route.hops.map((hop) => (
                      <span key={hopText(hop)} className="block">
                        {hopText(hop)}
                      </span>
                    ))}
                {route.spare?.map((hop, index) => (
                  <span key={index} className="text-muted-foreground block font-normal">
                    {hopText(hop)} <span className="font-sans">(not selected)</span>
                  </span>
                ))}
              </TableCell>
              <TableCell>{route.protocol || route.code || "Not given"}</TableCell>
              <TableCell className="tabular text-right">{route.distance ?? "Not given"}</TableCell>
              <TableCell className="tabular text-right">{route.metric ?? "Not given"}</TableCell>
              <TableCell className="tabular text-right">{route.line}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
