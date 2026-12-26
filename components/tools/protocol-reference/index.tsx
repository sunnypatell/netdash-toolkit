"use client"

import { Suspense, lazy } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { FileText } from "lucide-react"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { HEADER_IDS } from "@/lib/reference/headers"
import type { CodeTable } from "./codes"
import { HeadersPanel } from "./headers"

const CodesPanel = lazy(() => import("./codes").then((m) => ({ default: m.CodesPanel })))

const CODE_TABS: readonly { id: CodeTable; label: string; example: string }[] = [
  { id: "protocols", label: "IP protocols", example: "47, gre or ospf" },
  { id: "icmp", label: "ICMP", example: "3/4, unreachable or timestamp" },
  { id: "icmpv6", label: "ICMPv6", example: "135, packet too big or neighbor" },
  { id: "tcp-flags", label: "TCP flags", example: "syn, rst or xmas" },
  { id: "ethertypes", label: "EtherTypes", example: "0x0806, vlan or lldp" },
  { id: "dns-codes", label: "DNS codes", example: "nxdomain, 2 or refused" },
]

// "unreachable" was its own tab once; saved links still name it
const TABS = ["headers", ...CODE_TABS.map(({ id }) => id), "unreachable"] as const

export function ProtocolReference() {
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsStringLiteral(TABS),
      q: parseAsString.withDefault(""),
      header: parseAsStringLiteral(HEADER_IDS).withDefault("ipv4"),
      field: parseAsString,
    },
    { history: "replace" }
  )
  // an old link with only ?q= searched the protocol list
  const wanted = query.tab ?? (query.q ? "protocols" : "headers")
  const tab = wanted === "unreachable" ? "icmp" : wanted

  return (
    // overflow-visible: table headers stick to the page, and a scroll container here would stop them
    <div className="tool-container overflow-visible">
      <ToolHeader
        icon={FileText}
        title="Protocol Reference"
        description="Packet headers field by field, and what the numbers in them mean"
      />

      <Tabs
        value={tab}
        onValueChange={(value) => void setQuery({ tab: value as (typeof TABS)[number] })}
        className="gap-6"
      >
        <TabsList aria-label="Reference">
          <TabsTrigger value="headers">Header diagrams</TabsTrigger>
          {CODE_TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="headers">
          <HeadersPanel
            header={query.header}
            field={query.field}
            onHeader={(header) => void setQuery({ header, field: null })}
            onField={(field) => void setQuery({ field })}
          />
        </TabsContent>

        {CODE_TABS.map(({ id, example }) => (
          <TabsContent key={id} value={id} className="space-y-6">
            <Field label="Number, name or word">
              {(control) => (
                <Input
                  {...control}
                  type="search"
                  value={query.q}
                  onChange={(event) => void setQuery({ tab: id, q: event.target.value })}
                  placeholder={example}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 max-w-xl font-mono md:text-sm"
                />
              )}
            </Field>
            <Suspense
              fallback={
                <p data-panel-fallback className="text-muted-foreground py-8 text-sm">
                  Loading table
                </p>
              }
            >
              <CodesPanel table={id} term={query.q} />
            </Suspense>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}
