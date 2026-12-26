"use client"

import { Suspense, lazy } from "react"
import { parseAsStringLiteral, useQueryStates } from "nuqs"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Gauge } from "lucide-react"
import { ToolHeader } from "@/components/ui/tool-header"

const TransferTimePanel = lazy(() => import("./transfer-time"))
const DownloadSizePanel = lazy(() => import("./download-size"))
const SpeedConverterPanel = lazy(() => import("./converter"))

const TABS = ["transfer-time", "download-size", "converter"] as const

const fallback = (
  <p className="text-muted-foreground py-8 text-center text-sm" data-panel-fallback>
    Loading panel
  </p>
)

export function BandwidthCalculator() {
  const [{ tab }, setQuery] = useQueryStates(
    { tab: parseAsStringLiteral(TABS).withDefault("transfer-time") },
    { history: "replace" }
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Gauge}
        title="Bandwidth Calculator"
        description="Transfer times, download capacity and rate conversion in consistent units"
      />

      <Tabs
        value={tab}
        onValueChange={(value) => setQuery({ tab: value as (typeof TABS)[number] })}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="transfer-time">Transfer Time</TabsTrigger>
          <TabsTrigger value="download-size">Download Size</TabsTrigger>
          <TabsTrigger value="converter">Unit Converter</TabsTrigger>
        </TabsList>

        <TabsContent value="transfer-time">
          <Suspense fallback={fallback}>
            <TransferTimePanel embedded />
          </Suspense>
        </TabsContent>

        <TabsContent value="download-size">
          <Suspense fallback={fallback}>
            <DownloadSizePanel embedded />
          </Suspense>
        </TabsContent>

        <TabsContent value="converter">
          <Suspense fallback={fallback}>
            <SpeedConverterPanel embedded />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default BandwidthCalculator
