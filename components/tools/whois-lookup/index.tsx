"use client"

import { Suspense, lazy } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Search } from "lucide-react"
import { LoadingRows } from "@/components/net/run-status"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import LookupPanel from "./lookup"

const BulkPanel = lazy(() => import("./bulk"))

export function WhoisLookup() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString.withDefault(""),
      // older links name the panels of a single result here, and those all open the lookup
      tab: parseAsString.withDefault("lookup"),
      list: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Search}
        title="WHOIS Lookup"
        description="Who holds a domain, IP address or AS number, and when a domain expires"
      />
      <Tabs
        value={query.tab === "bulk" ? "bulk" : "lookup"}
        onValueChange={(tab) => void setQuery({ tab })}
        className="gap-5"
      >
        <TabsList>
          <TabsTrigger value="lookup">Lookup</TabsTrigger>
          <TabsTrigger value="bulk">Expiry check</TabsTrigger>
        </TabsList>
        <TabsContent value="lookup">
          <LookupPanel
            query={query.q}
            onQueryChange={(q) => void setQuery({ q: q || null })}
            onList={(list) => void setQuery({ tab: "bulk", list })}
          />
        </TabsContent>
        <TabsContent value="bulk">
          <Suspense fallback={<LoadingRows />}>
            <BulkPanel list={query.list} onListChange={(list) => void setQuery({ list })} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  )
}
