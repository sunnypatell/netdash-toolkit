"use client"

import { useEffect, useMemo, useState } from "react"
import {
  parseAsBoolean,
  parseAsInteger,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs"
import { Shuffle } from "lucide-react"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { IntegerInput } from "@/components/ui/integer-input"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { LIST_FORMAT, LIST_FORMATS, writeList } from "@/lib/list-format"
import { NOTATIONS, type MacFormat } from "@/lib/mac-format"
import {
  LEGACY_POOLS,
  MAC_KINDS,
  UUID_STYLES,
  drawPorts,
  drawUnique,
  macPoolSize,
  randomMac,
  randomUla,
  randomUuid,
  readMacPrefix,
  readPool,
  readPorts,
  type MacKind,
} from "@/lib/random-gen"
import { Choose, MacOptionsForm, SourceText, UuidOptionsForm } from "./options"

const TABS = ["address", "mac", "ula", "port", "uuid"] as const
type Tab = (typeof TABS)[number]

const TAB_LABEL: Record<Tab, string> = {
  address: "Addresses",
  mac: "MAC",
  ula: "Private IPv6",
  port: "Ports",
  uuid: "UUID",
}

const MAX_COUNT = 10_000
const DEFAULT_POOL = "10.0.0.0/8"
const POOLS = ["192.168.0.0/16", "10.0.0.50-99", "2001:db8::/32", "public ipv4"]
const PORTS = ["49152-65535", "1024-49151", "8000-8999"]

// the kinds and notations links had before
const OLD_MAC_KINDS: Record<string, MacKind> = {
  "unicast-local": "local",
  unicast: "local",
  universal: "universal",
}
const OLD_MAC_FORMATS: Record<string, MacFormat> = { dash: "hyphen", dot: "cisco", none: "bare" }

const oneOf = <T extends string>(options: readonly T[], value: string | null): T | null =>
  options.find((option) => option === value) ?? null

export function RandomGenerator() {
  // the options go in the url; the drawn values never do, or the draw would not be random
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsString,
      from: parseAsString,
      count: parseAsInteger.withDefault(10),
      macScope: parseAsString,
      macPrefix: parseAsString.withDefault(""),
      macFormat: parseAsString,
      macUpper: parseAsBoolean.withDefault(true),
      ports: parseAsString.withDefault(PORTS[0]),
      uuid: parseAsStringLiteral(["4", "7"] as const).withDefault("4"),
      uuidStyle: parseAsStringLiteral(UUID_STYLES).withDefault("plain"),
      as: parseAsStringLiteral(LIST_FORMATS).withDefault("lines"),
      ip4: parseAsString,
      ip6: parseAsString,
    },
    { history: "replace" }
  )
  // values opened from a project stay until something is changed
  const [saved, setSaved] = useState<string[] | null>(null)
  const [drawn, setDrawn] = useState<string[]>([])
  const [round, setRound] = useState(0)

  const change = (next: Parameters<typeof setQuery>[0]) => {
    setSaved(null)
    void setQuery(next)
  }

  const tab = oneOf(TABS, query.tab) ?? "address"
  const from =
    query.from ??
    (query.tab === "ipv6"
      ? LEGACY_POOLS.ipv6[query.ip6 ?? "global"]
      : query.tab === "ipv4"
        ? LEGACY_POOLS.ipv4[query.ip4 ?? "any"]
        : null) ??
    DEFAULT_POOL
  const count = Math.min(Math.max(query.count, 1), MAX_COUNT)
  const macKind = OLD_MAC_KINDS[query.macScope ?? ""] ?? oneOf(MAC_KINDS, query.macScope) ?? "local"
  const macFormat =
    OLD_MAC_FORMATS[query.macFormat ?? ""] ??
    oneOf(
      NOTATIONS.map(({ id }) => id),
      query.macFormat
    ) ??
    "colon"
  const { macPrefix, macUpper, uuid, uuidStyle } = query

  const source = useMemo<Source>(() => {
    switch (tab) {
      case "address": {
        const pool = readPool(from)
        if ("error" in pool) return pool
        return {
          draw: () => drawUnique(count, pool.size, () => pool.draw()),
          say: (made) =>
            made < count
              ? `Only ${plural(made, "different address", "different addresses")} in ${pool.name}, in random order.`
              : `${plural(made, "random address", "random addresses")} from ${pool.name}.`,
        }
      }
      case "mac": {
        const prefix = macPrefix.trim() ? readMacPrefix(macPrefix) : ""
        if (prefix === null) {
          return { error: "2 to 11 hex digits in any notation, such as 00:50:56 or 0050.56." }
        }
        const options = { kind: macKind, prefix, format: macFormat, upper: macUpper }
        return {
          draw: () => drawUnique(count, macPoolSize(options), () => randomMac(options)),
          say: (made) =>
            `${plural(made, "random MAC address", "random MAC addresses")}${
              prefix ? ` starting with ${macPrefix.trim()}` : ""
            }.`,
        }
      }
      case "ula":
        return {
          draw: () => drawUnique(count, 1n << 40n, () => randomUla()),
          say: (made) =>
            `${plural(made, "private IPv6 prefix", "private IPv6 prefixes")}, a /48 each.`,
        }
      case "port": {
        const ports = readPorts(query.ports)
        if (!ports) return { error: "Port numbers from 1 to 65535, such as 8000-8999, 9443." }
        return {
          draw: () => drawPorts(count, ports),
          say: (made) =>
            made < count
              ? `All ${plural(made, "port", "ports")} in ${query.ports.trim()}, in random order.`
              : `${plural(made, "random port", "random ports")} from ${query.ports.trim()}.`,
        }
      }
      case "uuid": {
        const options = { version: uuid, style: uuidStyle }
        return {
          draw: () => {
            const now = Date.now()
            const values = drawUnique(count, null, () => randomUuid(options, now))
            return uuid === "7" ? values.sort() : values
          },
          say: (made) => `${plural(made, `version ${uuid} UUID`, `version ${uuid} UUIDs`)}.`,
        }
      }
    }
  }, [tab, from, count, macKind, macPrefix, macFormat, macUpper, query.ports, uuid, uuidStyle])

  // drawn after mount: the page is prerendered, and everyone would get the same values
  useEffect(() => {
    setDrawn("draw" in source ? source.draw() : [])
  }, [source, round])

  const values = saved ?? drawn
  const error = "error" in source ? source.error : null
  const sentence = saved
    ? `${plural(saved.length, "saved value", "saved values")}, as you left them.`
    : "say" in source && drawn.length > 0
      ? source.say(drawn.length)
      : ""
  const output = useMemo(() => writeList(values, query.as), [values, query.as])

  const load = (data: Record<string, unknown>) => {
    const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])
    const old = (["ipv4", "ipv6", "mac"] as const).find((key) => list(data[key]).length > 0)
    const values = old
      ? [...list(data.ipv4), ...list(data.ipv6), ...list(data.mac)]
      : list(data.values)
    if (values.length === 0) return false
    void setQuery({ tab: old === "mac" ? "mac" : (oneOf(TABS, String(data.kind)) ?? "address") })
    setSaved(values)
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Shuffle}
        title="Random Generator"
        description="Addresses inside any prefix, MACs, private IPv6 prefixes, ports and UUIDs, from your browser's secure random source"
        actions={
          <>
            <LoadFromProject itemType="random-gen" onLoad={load} size="sm" />
            <ExportMenu
              name={`random-${tab}`}
              disabled={values.length === 0}
              formats={LIST_FORMATS.map((id) => ({
                ...LIST_FORMAT[id],
                build: () => writeList(values, id),
              }))}
            />
            {values.length > 0 && (
              <SaveToProject
                itemType="random-gen"
                itemName={`${values.length} random ${TAB_LABEL[tab]}`}
                itemData={{ kind: tab, values }}
                toolSource="Random Generator"
                size="sm"
              />
            )}
          </>
        }
      />

      <Tabs value={tab} onValueChange={(next) => change({ tab: next, from, ip4: null, ip6: null })}>
        <TabsList aria-label="What to generate">
          {TABS.map((id) => (
            <TabsTrigger key={id} value={id}>
              {TAB_LABEL[id]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="address" className="pt-4">
          <SourceText
            label="Prefix or range"
            value={from}
            placeholder={DEFAULT_POOL}
            examples={POOLS}
            hint="The network and broadcast addresses of a prefix are left out. A range is used whole."
            error={tab === "address" ? error : null}
            onChange={(next) => change({ from: next, tab: null, ip4: null, ip6: null })}
          />
        </TabsContent>
        <TabsContent value="mac" className="pt-4">
          <MacOptionsForm
            value={{ kind: macKind, prefix: macPrefix, format: macFormat, upper: macUpper }}
            error={error}
            onChange={(next) =>
              change({
                ...(next.kind ? { macScope: next.kind } : {}),
                ...(next.prefix !== undefined ? { macPrefix: next.prefix } : {}),
                ...(next.format ? { macFormat: next.format } : {}),
                ...(next.upper !== undefined ? { macUpper: next.upper } : {}),
              })
            }
          />
        </TabsContent>
        <TabsContent value="ula" className="pt-4">
          <p className="text-muted-foreground max-w-prose text-sm text-pretty">
            Pick one and keep it: the 40 random bits are what let two networks join later without a
            clash (RFC 4193). Each /48 holds 65,536 subnets.
          </p>
        </TabsContent>
        <TabsContent value="port" className="pt-4">
          <SourceText
            label="Port range"
            value={query.ports}
            placeholder={PORTS[0]}
            examples={PORTS}
            hint="49152 and up is never assigned to a service, but systems use it for outgoing connections."
            error={error}
            onChange={(ports) => change({ ports })}
          />
        </TabsContent>
        <TabsContent value="uuid" className="pt-4">
          <UuidOptionsForm version={uuid} style={uuidStyle} onChange={change} />
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field label="How many" hint={`Up to ${MAX_COUNT.toLocaleString("en-US")}.`}>
          {(control) => (
            <IntegerInput
              {...control}
              value={count}
              min={1}
              max={MAX_COUNT}
              onChange={(next) => change({ count: next })}
              className="h-10 w-28 font-mono md:text-sm"
            />
          )}
        </Field>
        <div className="w-52">
          <Choose
            label="Listed as"
            value={query.as}
            options={LIST_FORMATS.map((id) => ({ id, label: LIST_FORMAT[id].label }))}
            onChange={(as) => void setQuery({ as })}
          />
        </div>
        <Button
          type="button"
          className="mt-5 h-10"
          disabled={error !== null}
          onClick={() => {
            setSaved(null)
            setRound((n) => n + 1)
          }}
        >
          Generate again
        </Button>
      </div>

      {values.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Answer spoken={sentence}>{sentence}</Answer>
            <CopyButton value={output} variant="outline" size="default">
              Copy
            </CopyButton>
          </div>
          <pre
            tabIndex={0}
            role="region"
            aria-label="Generated values"
            className="focus-visible:ring-ring scrollbar-slim max-h-[28rem] overflow-auto rounded-lg border p-3 font-mono text-[0.8125rem] leading-6 break-all whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            {output.trimEnd()}
          </pre>
        </div>
      )}
    </div>
  )
}

type Source = { error: string } | { draw: () => string[]; say: (made: number) => string }

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

export default RandomGenerator
