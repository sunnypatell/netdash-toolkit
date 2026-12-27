"use client"

import { useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Route } from "lucide-react"
import { ExportMenu, csvFormat, type ExportFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { counted } from "@/lib/cidr-workbench"
import { toCsv } from "@/lib/csv"
import { formatBlock } from "@/lib/net/cidr"
import { DISTANCES, DISTANCE_VENDORS } from "@/lib/routing"
import { holdsKey } from "@/lib/net/config-keys"
import { hopText } from "@/lib/routing/lookup"
import {
  planEigrp,
  planLookup,
  planOspf,
  planStatic,
  planSummary,
  prefixList,
} from "@/lib/routing/plan"
import {
  isRoutingTab,
  readSavedRouting,
  ROUTING_TABS,
  TAB_FIELDS,
  type RoutingField,
  type RoutingTab,
  type RoutingValues,
} from "@/lib/routing/saved"
import { AdminDistancePanel } from "./admin-distance"
import type { PanelProps } from "./controls"
import { EigrpPanel } from "./eigrp"
import { LookupPanel } from "./lookup"
import { OspfPanel } from "./ospf"
import { StaticRoutesPanel } from "./static-routes"
import { SummarizePanel } from "./summarize"

const LABELS: Record<RoutingTab, string> = {
  lpm: "Route lookup",
  summarize: "Summarise",
  static: "Static routes",
  ospf: "OSPF",
  eigrp: "EIGRP",
  "admin-distance": "Admin distance",
}
// a saved item keeps its link up to 2,000 characters
const LINK_MAX = 1700

const FIELDS: readonly RoutingField[] = ROUTING_TABS.flatMap((tab) => TAB_FIELDS[tab])
const NO_FIELDS = Object.fromEntries(FIELDS.map((field) => [field, null])) as Record<
  RoutingField,
  null
>
const PARSERS = {
  tab: parseAsStringLiteral(ROUTING_TABS).withDefault("lpm"),
  ...(Object.fromEntries(FIELDS.map((field) => [field, parseAsString])) as Record<
    RoutingField,
    typeof parseAsString
  >),
}

// a key or a table too long for the link leaves an empty parameter, or it would open on the example
function place(all: RoutingValues, tab: RoutingTab) {
  const link: RoutingValues = {}
  const held: RoutingValues = { ...all }
  let size = 0
  for (const field of TAB_FIELDS[tab]) {
    const value = all[field]
    if (value === undefined) continue
    const length = new URLSearchParams({ [field]: value }).toString().length
    if (holdsKey(value) || size + length > LINK_MAX) {
      link[field] = ""
      continue
    }
    size += length
    link[field] = value
    delete held[field]
  }
  return { link, held }
}

export function RoutingTools() {
  const [query, setQuery] = useQueryStates(PARSERS, { history: "replace" })
  const [held, setHeld] = useState<RoutingValues>({})
  const { tab } = query

  const all: RoutingValues = { ...held }
  for (const field of FIELDS) {
    const linked = query[field]
    if (linked !== null && !(linked === "" && held[field])) all[field] = linked
  }
  const write = (next: RoutingValues, nextTab: RoutingTab) => {
    const { link, held: rest } = place(next, nextTab)
    setHeld(rest)
    void setQuery({ ...NO_FIELDS, ...link, tab: nextTab })
  }

  const kept = TAB_FIELDS[tab].flatMap((field) => (query[field] ? [] : (held[field] ?? [])))
  const panel: PanelProps = {
    values: all,
    onChange: (patch) => write({ ...all, ...patch }, tab),
    unlinked: kept.length > 0 && (
      <p data-not-in-link className="text-muted-foreground text-sm">
        {kept.some(holdsKey)
          ? "These lines hold a key, so they stay out of the link."
          : "This is too long for the link, so a shared link opens without it."}
      </p>
    ),
  }
  const result = describeTab(tab, all)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Route}
        title="Routing Tools"
        description="See which route wins, convert static routes between vendors, and work out OSPF and EIGRP metrics"
        actions={
          <>
            <LoadFromProject
              itemType="routing"
              size="sm"
              onLoad={(data) => {
                const saved = readSavedRouting(data)
                if (!saved) return false
                const others = Object.fromEntries(
                  Object.entries(all).filter(
                    ([field]) => !(TAB_FIELDS[saved.tab] as readonly string[]).includes(field)
                  )
                )
                write({ ...others, ...saved.values }, saved.tab)
              }}
            />
            <ExportMenu name={result.file} disabled={!result.ready} formats={result.formats} />
            {result.ready && result.save && (
              <SaveToProject
                itemType="routing"
                itemName={result.save.name}
                itemData={{
                  tab,
                  protocol: tab,
                  inputs: Object.fromEntries(TAB_FIELDS[tab].map((field) => [field, all[field]])),
                  ...result.save.data,
                }}
                toolSource={`Routing Tools: ${LABELS[tab]}`}
                size="sm"
              />
            )}
          </>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(next) => isRoutingTab(next) && write(all, next)}
        className="gap-6"
      >
        <TabsList>
          {ROUTING_TABS.map((id) => (
            <TabsTrigger key={id} value={id}>
              {LABELS[id]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="lpm">
          <LookupPanel {...panel} />
        </TabsContent>
        <TabsContent value="summarize">
          <SummarizePanel {...panel} />
        </TabsContent>
        <TabsContent value="static">
          <StaticRoutesPanel {...panel} />
        </TabsContent>
        <TabsContent value="ospf">
          <OspfPanel {...panel} />
        </TabsContent>
        <TabsContent value="eigrp">
          <EigrpPanel {...panel} />
        </TabsContent>
        <TabsContent value="admin-distance">
          <AdminDistancePanel />
        </TabsContent>
      </Tabs>
    </div>
  )
}

interface TabResult {
  file: string
  ready: boolean
  formats: ExportFormat[]
  save: { name: string; data: Record<string, unknown> } | null
}

const textFormat = (label: string, build: () => string): ExportFormat => ({
  label,
  extension: "txt",
  mime: "text/plain",
  build,
})

function describeTab(tab: RoutingTab, values: RoutingValues): TabResult {
  if (tab === "lpm") {
    const plan = planLookup(values)
    return {
      file: "route-lookup",
      ready: plan.lookup !== null,
      formats: [
        csvFormat(() =>
          toCsv(
            ["Prefix", "Result", "Next hop", "Source", "Distance", "Metric", "Line"],
            (plan.lookup?.candidates ?? []).map(({ route, verdict }) => [
              formatBlock(route.block),
              verdict,
              route.drops ? "Discarded" : route.hops.map(hopText).join(" "),
              route.protocol || route.code,
              route.distance,
              route.metric,
              route.line,
            ])
          )
        ),
      ],
      save: plan.lookup && {
        name: `Route for ${plan.lookup.address}`,
        data: { result: plan.words?.answer },
      },
    }
  }
  if (tab === "summarize") {
    const plan = planSummary(values)
    return {
      file: "route-summary",
      ready: plan.blocks.length > 0,
      formats: [textFormat("Prefix list", () => `${prefixList(plan.blocks)}\n`)],
      save: {
        name: `Route summary (${counted(plan.blocks.length, "prefix", "prefixes")})`,
        data: { result: plan.blocks.map(formatBlock) },
      },
    }
  }
  if (tab === "static") {
    const { platform, output, routes } = planStatic(values)
    return {
      file: "static-routes",
      ready: output.text !== "",
      formats: [textFormat(`${platform.label} config`, () => output.text)],
      save: {
        name: `Static routes (${counted(routes.length, "route")})`,
        data: { generatedConfig: output.text },
      },
    }
  }
  if (tab === "ospf") {
    const plan = planOspf(values)
    return {
      file: "ospf",
      ready: plan.config !== "",
      formats: [textFormat(`${plan.platform.label} config`, () => plan.config)],
      save: {
        name: `OSPF process ${plan.processText}`,
        data: { generatedConfig: plan.config },
      },
    }
  }
  if (tab === "eigrp") {
    const plan = planEigrp(values)
    return {
      file: "eigrp",
      ready: plan.config !== "",
      formats: [textFormat("Cisco IOS config", () => plan.config)],
      save: { name: `EIGRP AS ${plan.asText}`, data: { generatedConfig: plan.config } },
    }
  }
  return {
    file: "administrative-distances",
    ready: true,
    formats: [
      csvFormat(() =>
        toCsv(
          ["Route source", ...DISTANCE_VENDORS],
          DISTANCES.map(({ source, values: cells }) => [source, ...cells])
        )
      ),
    ],
    save: null,
  }
}
