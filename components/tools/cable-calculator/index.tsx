"use client"

import { Cable } from "lucide-react"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { COPPER_SPECS, answerCables, findCables, formatRun } from "@/lib/cable-specs"
import { toCsv } from "@/lib/csv"
import CopperPanel from "./copper"
import FiberPanel from "./fiber"
import FinderPanel from "./finder"
import { fromSaved, toSaved } from "./saved"
import { useCable, type CableState, type Tab } from "./state"

type Row = Record<string, string | number | boolean>

function rowsFor({ tab, pick, copper, fiber }: CableState): Row[] {
  if (tab === "pick") {
    if (!pick.need) return []
    return findCables(pick.need).map((option) => ({
      cable: option.cable,
      port: option.port,
      reachM: option.reach,
      spareM: Math.round(option.spare * 10) / 10,
      verdict: option.verdict,
      note: option.note,
    }))
  }
  if (tab === "copper") {
    const { result } = copper.outcome
    if (!result) return []
    return [
      {
        cable: COPPER_SPECS[copper.category].name,
        permanentLinkM: result.permanentLinkM,
        patchCordM: result.patchCordM,
        channelM: result.channelM,
        fastestGbps: result.best ?? "",
        inStandard: result.withinSpec,
        channelDelayNs: result.channelDelayNs,
        poe: copper.poe ?? "",
        deviceVolts: copper.power?.volts?.toFixed(1) ?? "",
        notes: [...result.warnings, ...result.notes].join(" "),
      },
    ]
  }
  const { result } = fiber.outcome
  if (!result) return []
  return [
    {
      optic: fiber.portName,
      fibre: fiber.grade,
      lengthM: result.metres,
      cableLossDb: result.cableLoss,
      connectorLossDb: result.connectorLoss,
      spliceLossDb: result.spliceLoss,
      totalLossDb: result.totalLoss,
      allowedDb: result.powerBudget,
      spareDb: result.margin,
      works: result.works,
    },
  ]
}

function nameFor({ tab, pick, copper, fiber }: CableState): string {
  if (tab === "pick") {
    if (!pick.need) return "Cable"
    const best = answerCables(pick.need, findCables(pick.need)).pick
    return `${pick.speed} Gbit/s over ${pick.dist.trim()}${best ? `, ${best.cable}` : ""}`
  }
  if (tab === "copper") {
    const { result } = copper.outcome
    return `${COPPER_SPECS[copper.category].name} channel${result ? `, ${formatRun(result.channelM, result.imperial)}` : ""}`
  }
  const what = fiber.port ? fiber.port.port : `${fiber.wavelengthNm} nm`
  return `${fiber.grade.toUpperCase()} ${what}, ${fiber.lengthText}`
}

export function CableCalculator() {
  const cable = useCable()
  const { tab, setQuery } = cable
  const rows = rowsFor(cable)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Cable}
        title="Cable Calculator"
        description="Which copper or fibre carries your speed over your distance, and what the link loses on the way"
        actions={
          <>
            <LoadFromProject
              itemType="cable"
              onLoad={(data) => {
                const loaded = fromSaved(data)
                if (!loaded) return false
                void setQuery(loaded)
              }}
              size="sm"
            />
            <ExportMenu
              name={`cable-${tab}`}
              disabled={rows.length === 0}
              formats={[
                csvFormat(() =>
                  toCsv(
                    Object.keys(rows[0]),
                    rows.map((row) => Object.values(row).map(String))
                  )
                ),
                jsonFormat(() => rows),
              ]}
            />
            {rows.length > 0 && (
              <SaveToProject
                itemType="cable"
                itemName={nameFor(cable)}
                itemData={toSaved(cable)}
                toolSource="Cable Calculator"
                size="sm"
              />
            )}
          </>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(next) => void setQuery({ tab: next as Tab })}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="pick">What works</TabsTrigger>
          <TabsTrigger value="copper">Copper and PoE</TabsTrigger>
          <TabsTrigger value="fiber">Fibre loss</TabsTrigger>
        </TabsList>

        <TabsContent value="pick">
          <FinderPanel />
        </TabsContent>
        <TabsContent value="copper">
          <CopperPanel />
        </TabsContent>
        <TabsContent value="fiber">
          <FiberPanel />
        </TabsContent>
      </Tabs>
    </div>
  )
}
