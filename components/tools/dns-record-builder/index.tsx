"use client"

import { Suspense, lazy, useState, type ComponentType } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { FileCog } from "lucide-react"
import { LoadingRows } from "@/components/net/run-status"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import type { PanelProps, SavedDraft } from "./draft"
import SpfPanel from "./spf"

const KINDS = [
  "spf",
  "dkim",
  "dmarc",
  "mta-sts",
  "tls-rpt",
  "bimi",
  "caa",
  "tlsa",
  "srv",
  "https",
] as const
type Kind = (typeof KINDS)[number]

// the first tab is always needed, and brings what the others share so each does not carry a copy
const PANELS: Record<Kind, { label: string; Panel: ComponentType<PanelProps> }> = {
  spf: { label: "SPF", Panel: SpfPanel },
  dkim: { label: "DKIM", Panel: lazy(() => import("./dkim")) },
  dmarc: { label: "DMARC", Panel: lazy(() => import("./dmarc")) },
  "mta-sts": { label: "MTA-STS", Panel: lazy(() => import("./mta-sts")) },
  "tls-rpt": { label: "TLS reports", Panel: lazy(() => import("./tls-rpt")) },
  bimi: { label: "BIMI", Panel: lazy(() => import("./bimi")) },
  caa: { label: "CAA", Panel: lazy(() => import("./caa")) },
  tlsa: { label: "TLSA", Panel: lazy(() => import("./tlsa")) },
  srv: { label: "SRV", Panel: lazy(() => import("./srv")) },
  https: { label: "HTTPS", Panel: lazy(() => import("./https")) },
}

// a full certificate in a tlsa record would make a link nobody can paste
const LONGEST_LINK = 2000

export function DNSRecordBuilder() {
  const [query, setQuery] = useQueryStates(
    {
      type: parseAsStringLiteral(KINDS).withDefault("spf"),
      domain: parseAsString.withDefault(""),
      name: parseAsString.withDefault(""),
      value: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  // what each type held when its tab was left; a private key lives here and nowhere else
  const [saved, setSaved] = useState<Partial<Record<Kind, SavedDraft>>>({})
  // what a link brought, still there after a look at another type
  const [linked, setLinked] = useState<Partial<Record<Kind, { name: string; value: string }>>>({})

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileCog}
        title="DNS Record Builder"
        description="Build mail, certificate and service records, checked as you type and ready to paste"
      />
      <Tabs
        value={query.type}
        onValueChange={(next) => {
          const kind = KINDS.find((id) => id === next) ?? "spf"
          const { type, name, value } = query
          if (name || value) setLinked((prev) => ({ ...prev, [type]: { name, value } }))
          const draft = saved[kind] ?? linked[kind]
          void setQuery({ type: kind, name: draft?.name || null, value: draft?.value || null })
        }}
        className="gap-6"
      >
        <TabsList aria-label="Record type">
          {KINDS.map((id) => (
            <TabsTrigger key={id} value={id}>
              {PANELS[id].label}
            </TabsTrigger>
          ))}
        </TabsList>
        {KINDS.map((id) => {
          const { Panel } = PANELS[id]
          return (
            <TabsContent key={id} value={id}>
              <Suspense fallback={<LoadingRows rows={6} />}>
                <Panel
                  domain={query.domain}
                  onDomainChange={(domain) => void setQuery({ domain: domain || null })}
                  link={{ name: query.name, values: query.value.split("\n").filter(Boolean) }}
                  saved={saved[id]}
                  onEdit={(draft) => {
                    setSaved((prev) => ({ ...prev, [id]: draft }))
                    void setQuery({
                      type: id,
                      name: draft.name || null,
                      value: draft.value.length <= LONGEST_LINK ? draft.value || null : null,
                    })
                  }}
                />
              </Suspense>
            </TabsContent>
          )
        })}
      </Tabs>
    </div>
  )
}
