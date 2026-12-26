"use client"

import { Suspense, lazy } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Activity } from "lucide-react"
import { LoadingRows } from "@/components/net/run-status"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { useIsElectron } from "@/components/use-is-electron"

const PingPanel = lazy(() => import("./ping"))
const TraceroutePanel = lazy(() => import("./traceroute"))
const InterfacesPanel = lazy(() => import("./interfaces"))

const TABS = ["ping", "traceroute", "interfaces"] as const

export function PingTraceroute() {
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsStringLiteral(TABS).withDefault("ping"),
      host: parseAsString.withDefault(""),
      // older links carried the traceroute target separately
      trace: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const desktop = useIsElectron()
  const tab = query.tab === "interfaces" && !desktop ? "ping" : query.tab
  const host = (tab === "traceroute" && query.trace) || query.host || query.trace
  const setHost = (value: string) => void setQuery({ host: value || null, trace: null })

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Activity}
        title="Ping & Traceroute"
        description={
          desktop
            ? "Real ICMP from this machine, and from probes around the world"
            : "Real ICMP ping and traceroute from probes around the world"
        }
      />
      <Tabs
        value={tab}
        onValueChange={(value) => void setQuery({ tab: value as (typeof TABS)[number] })}
        className="gap-5"
      >
        <TabsList>
          <TabsTrigger value="ping">Ping</TabsTrigger>
          <TabsTrigger value="traceroute">Traceroute</TabsTrigger>
          {desktop && <TabsTrigger value="interfaces">This machine</TabsTrigger>}
        </TabsList>
        <Suspense fallback={<LoadingRows />}>
          <TabsContent value="ping">
            <PingPanel host={host} onHostChange={setHost} />
          </TabsContent>
          <TabsContent value="traceroute">
            <TraceroutePanel host={host} onHostChange={setHost} />
          </TabsContent>
          {desktop && (
            <TabsContent value="interfaces">
              <InterfacesPanel />
            </TabsContent>
          )}
        </Suspense>
      </Tabs>
    </div>
  )
}
