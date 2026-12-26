"use client"

import { Suspense, lazy } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Lock } from "lucide-react"
import { LoadingRows } from "@/components/net/run-status"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"

const CheckPanel = lazy(() => import("./check"))
const ExpiryPanel = lazy(() => import("./expiry-list"))

const TABS = ["check", "expiry"] as const

export function SSLChecker() {
  // arriving with ?host= fills the field but sends nothing until check is pressed
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsStringLiteral(TABS).withDefault("check"),
      host: parseAsString.withDefault(""),
      hosts: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Lock}
        title="SSL/TLS Checker"
        description="The certificate a server really sends: whether it is trusted, what it covers, when it ends and how to fix it"
      />
      <Tabs
        value={query.tab}
        onValueChange={(tab) => void setQuery({ tab: tab as (typeof TABS)[number] })}
        className="gap-5"
      >
        <TabsList>
          <TabsTrigger value="check">One host</TabsTrigger>
          <TabsTrigger value="expiry">Expiry list</TabsTrigger>
        </TabsList>
        <Suspense fallback={<LoadingRows />}>
          <TabsContent value="check">
            <CheckPanel
              host={query.host}
              onHostChange={(host) => void setQuery({ host: host || null })}
              onList={(hosts) => void setQuery({ tab: "expiry", hosts, host: null })}
            />
          </TabsContent>
          <TabsContent value="expiry">
            <ExpiryPanel
              hosts={query.hosts}
              onHostsChange={(hosts) => void setQuery({ hosts: hosts || null })}
            />
          </TabsContent>
        </Suspense>
      </Tabs>
    </div>
  )
}
