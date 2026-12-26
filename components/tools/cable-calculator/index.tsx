"use client"

import { Suspense, lazy } from "react"
import { parseAsStringLiteral, useQueryStates } from "nuqs"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Cable } from "lucide-react"
import { ToolHeader } from "@/components/ui/tool-header"

const FiberPanel = lazy(() => import("./fiber"))
const CopperPanel = lazy(() => import("./copper"))

const TABS = ["fiber", "copper"] as const

const fallback = (
  <p className="text-muted-foreground py-8 text-center text-sm" data-panel-fallback>
    Loading panel
  </p>
)

export function CableCalculator() {
  const [{ tab }, setQuery] = useQueryStates(
    { tab: parseAsStringLiteral(TABS).withDefault("fiber") },
    { history: "replace" }
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Cable}
        title="Cable Length & Signal Loss Calculator"
        description="Fiber loss budgets and copper channel limits from the TIA and IEEE 802.3 figures"
      />

      <Tabs
        value={tab}
        onValueChange={(value) => setQuery({ tab: value as (typeof TABS)[number] })}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="fiber">Fiber Optic</TabsTrigger>
          <TabsTrigger value="copper">Copper Ethernet</TabsTrigger>
        </TabsList>

        <TabsContent value="fiber">
          <Suspense fallback={fallback}>
            <FiberPanel embedded />
          </Suspense>
        </TabsContent>

        <TabsContent value="copper">
          <Suspense fallback={fallback}>
            <CopperPanel embedded />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default CableCalculator
