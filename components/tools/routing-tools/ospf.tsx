"use client"

import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ListBox } from "@/components/tools/vlan-manager/list-box"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { counted } from "@/lib/cidr-workbench"
import {
  formatRate,
  OSPF_DEFAULT_REFERENCE,
  ospfCost,
  suggestReference,
} from "@/lib/routing/metrics"
import { AREA_LABELS, AREA_TYPES, OSPF_PLATFORMS, writeAreaTypes } from "@/lib/routing/ospf"
import { planOspf, type OspfTab } from "@/lib/routing/plan"
import { Choice, ConfigResult, Entry, Flags, type PanelProps } from "./controls"

const COMMON_LINKS = [
  1544, 10_000, 100_000, 1_000_000, 10_000_000, 25_000_000, 40_000_000, 100_000_000, 400_000_000,
]
const SENDS = [
  { id: "default", label: "Default route" },
  { id: "static", label: "Static routes" },
  { id: "connected", label: "Connected networks" },
]

export function OspfPanel({ values, onChange, unlinked }: PanelProps) {
  const plan = planOspf(values)
  return (
    <div className="space-y-8">
      <Cost plan={plan} onChange={onChange} />
      <Section title="Configuration">
        <div className="space-y-2">
          <ListBox
            label="Networks and interfaces"
            hint={
              <>
                <span className="font-mono">10.0.10.0/24 area 0</span> or{" "}
                <span className="font-mono">Gi0/1 area 0</span>. After an interface you can add{" "}
                <span className="font-mono">cost 10</span>,{" "}
                <span className="font-mono">passive</span>, <span className="font-mono">p2p</span>{" "}
                or <span className="font-mono">md5 1 key</span>.{" "}
                <span className="font-mono">default passive</span> makes every other interface
                passive.
              </>
            }
            value={plan.linesText}
            placeholder={plan.platform.sample}
            problems={plan.unread}
            onChange={(ospf) => onChange({ ospf })}
          />
          {unlinked}
        </div>
        <div className="grid gap-4 sm:grid-cols-3 lg:max-w-3xl">
          <Choice
            label="Platform"
            value={plan.platform.id}
            options={OSPF_PLATFORMS}
            onChange={(os) => onChange({ os })}
          />
          <Entry
            label="Process ID"
            value={plan.processText}
            onChange={(process) => onChange({ process })}
            error={plan.processError}
            numeric
          />
          <Entry
            label="Router ID (optional)"
            value={plan.routerId}
            onChange={(rid) => onChange({ rid })}
            error={plan.routerIdError}
            placeholder="192.0.2.1"
          />
          {plan.areas
            .filter((area) => area !== 0)
            .map((area) => (
              <Choice
                key={area}
                label={`Area ${area} type`}
                value={plan.areaTypes.get(area) ?? "standard"}
                options={AREA_TYPES.map((id) => ({ id, label: AREA_LABELS[id] }))}
                onChange={(id) => {
                  const types = new Map(plan.areaTypes)
                  const type = AREA_TYPES.find((item) => item === id)
                  if (!type || type === "standard") types.delete(area)
                  else types.set(area, type)
                  onChange({ areas: writeAreaTypes(types) })
                }}
              />
            ))}
        </div>
        <Flags
          label="Also send into OSPF"
          options={SENDS}
          value={plan.sends}
          onChange={(send) => onChange({ send })}
        />
        <ConfigResult
          text={plan.config}
          label={plan.platform.label}
          blocked={plan.blocked}
          problems={plan.problems}
          notes={plan.notes}
        />
      </Section>
    </div>
  )
}

function Cost({ plan, onChange }: { plan: OspfTab; onChange: PanelProps["onChange"] }) {
  const { links, reference } = plan
  const costs = links.links.map((link) => ospfCost(link.kbps, reference))
  const total = costs.reduce((sum, cost) => sum + cost, 0)
  const name = formatRate(reference * 1000)
  const sentence =
    costs.length === 1
      ? `A ${formatRate(links.links[0].kbps)} link costs ${total.toLocaleString("en-US")} with a ${name} reference.`
      : `This path costs ${total.toLocaleString("en-US")} with a ${name} reference.`
  // links of different speed that ospf now sees as equal
  const flat = links.links.filter((link) => link.kbps > reference * 1000)
  const suggested = suggestReference(links.links)
  const compared = reference === OSPF_DEFAULT_REFERENCE ? suggested : OSPF_DEFAULT_REFERENCE
  const columns = [reference, compared].sort((a, b) => a - b)
  return (
    <Section title="Cost">
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-3xl">
        <Entry
          label="Link speeds along the path"
          value={plan.linksText}
          onChange={(text) => onChange({ links: text })}
          hint="Each exit interface on the way, such as 10G 1G 100M or T1. A plain number is Mbps."
          error={links.bad === null ? null : `"${links.bad}" is not a speed. Try 10G, 100M or T1.`}
          placeholder="10G 1G 1G"
        />
        <div className="space-y-1.5">
          <Entry
            label="Reference bandwidth in Mbps"
            value={plan.referenceText}
            onChange={(ref) => onChange({ ref })}
            hint="100 unless someone changed it, or 40000 on NX-OS."
            error={plan.referenceError}
            numeric
          />
          <Examples values={["100", "40000", "100000"]} onPick={(ref) => onChange({ ref })} />
        </div>
      </div>
      {costs.length === 0 ? (
        <EmptyResult>Enter a link speed, such as 1G, to see its cost.</EmptyResult>
      ) : (
        <div className="space-y-2">
          <Answer spoken={sentence}>{sentence}</Answer>
          {costs.length > 1 && (
            <p className="tabular text-muted-foreground text-sm">
              {links.links
                .map((link, index) => `${costs[index].toLocaleString("en-US")} (${link.text})`)
                .join(" + ")}
            </p>
          )}
          {flat.length > 0 && (
            <p className="text-warning max-w-3xl text-sm text-pretty">
              {counted(flat.length, "link")} here {flat.length === 1 ? "is" : "are"} faster than the
              reference and still {flat.length === 1 ? "costs" : "cost"} 1, so OSPF cannot prefer{" "}
              {flat.length === 1 ? "it" : "them"}. Set the reference to{" "}
              {suggested.toLocaleString("en-US")} on every router.
            </p>
          )}
        </div>
      )}
      <Table className="max-w-xl">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Link</TableHead>
            {columns.map((mbps) => (
              <TableHead key={mbps} scope="col" className="text-right">
                Cost at {formatRate(mbps * 1000)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {COMMON_LINKS.map((kbps) => (
            <TableRow key={kbps}>
              <TableCell>{formatRate(kbps)}</TableCell>
              {columns.map((mbps) => (
                <TableCell key={mbps} className="tabular text-right">
                  {ospfCost(kbps, mbps).toLocaleString("en-US")}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
        Cost = reference bandwidth ÷ link bandwidth, rounded down, never below 1 or above 65,535. A
        path adds up the cost of each interface traffic leaves through.
      </p>
    </Section>
  )
}
