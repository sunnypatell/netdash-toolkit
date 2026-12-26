"use client"

import { Suspense, lazy } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Gauge } from "lucide-react"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToolHeader } from "@/components/ui/tool-header"
import { DEFAULT_OVERHEAD, readSize, readSpeed, readTime, solveTransfer } from "@/lib/bandwidth"
import { answerText } from "./answer"
import { TransferPanel } from "./transfer"

const NeedPanel = lazy(() => import("./need"))

export interface TransferFields {
  size: string
  speed: string
  time: string
  overhead: number
}

const EXAMPLE: TransferFields = {
  size: "2.5 TB",
  speed: "1 Gbps",
  time: "",
  overhead: DEFAULT_OVERHEAD,
}

// links from before units were typed into the field kept them in parameters of their own
const LEGACY = { sizeUnit: null, speedUnit: null, timeUnit: null, value: null, unit: null }

export function BandwidthCalculator() {
  const [query, setQuery] = useQueryStates(
    {
      tab: parseAsString,
      size: parseAsString,
      speed: parseAsString,
      time: parseAsString,
      overhead: parseAsString,
      need: parseAsString,
      extra: parseAsString,
      spare: parseAsString,
      sizeUnit: parseAsString,
      speedUnit: parseAsString,
      timeUnit: parseAsString,
      value: parseAsString,
      unit: parseAsString,
    },
    { history: "replace" }
  )

  const fields = fieldsFrom(query)
  const setFields = (next: Partial<TransferFields>) => {
    const merged = { ...fields, ...next }
    void setQuery({ ...merged, overhead: String(merged.overhead), ...LEGACY })
  }

  const size = readSize(fields.size)
  const speed = readSpeed(fields.speed)
  const time = readTime(fields.time)
  const transfer =
    size.error || speed.error || time.error
      ? null
      : solveTransfer({
          bytes: size.value,
          bitsPerSecond: speed.value,
          seconds: time.value,
          overheadPercent: fields.overhead,
        })
  const planning = query.tab === "need"

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Gauge}
        title="Bandwidth Calculator"
        description="Transfer time, size or the speed you need, and how much bandwidth a site takes"
        actions={
          !planning && (
            <>
              <LoadFromProject
                itemType="bandwidth"
                size="sm"
                onLoad={(data) => setFields(fromSaved(data.input))}
              />
              <ExportMenu
                name="transfer"
                disabled={!transfer}
                formats={[jsonFormat(() => ({ input: fields, result: transfer }))]}
              />
              {transfer && (
                <SaveToProject
                  itemType="bandwidth"
                  itemName={answerText(transfer)}
                  itemData={{ input: { ...fields }, result: transfer }}
                  toolSource="Bandwidth Calculator"
                  size="sm"
                />
              )}
            </>
          )
        }
      />

      <Tabs
        value={planning ? "need" : "transfer"}
        onValueChange={(tab) => void setQuery({ tab: tab === "need" ? tab : null })}
        className="gap-6"
      >
        <TabsList>
          <TabsTrigger value="transfer">Transfer</TabsTrigger>
          <TabsTrigger value="need">How much do I need?</TabsTrigger>
        </TabsList>
        <TabsContent value="transfer">
          <TransferPanel
            fields={fields}
            onChange={setFields}
            size={size}
            speed={speed}
            time={time}
            transfer={transfer}
          />
        </TabsContent>
        <TabsContent value="need">
          <Suspense
            fallback={
              <p className="text-muted-foreground text-sm" data-panel-fallback>
                Loading
              </p>
            }
          >
            <NeedPanel
              need={query.need}
              extra={query.extra ?? ""}
              spare={query.spare}
              onChange={(next) => void setQuery(next)}
            />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  )
}

type Query = Partial<Record<keyof TransferFields | "tab" | keyof typeof LEGACY, string | null>>

const LEGACY_UNITS: Record<string, string> = { KB: "kB" }
// "GBps" and friends meant bytes, and still parse that way
const isBare = (amount: string): boolean => /^[\d.]+$/.test(amount.trim())
const withUnit = (amount: string, unit: string | null | undefined): string =>
  unit && isBare(amount) ? `${amount} ${LEGACY_UNITS[unit] ?? unit}` : amount

export function fieldsFrom(query: Query): TransferFields {
  const { size, speed, time, tab, sizeUnit, speedUnit, timeUnit } = query
  if (tab === "converter") {
    const rate = withUnit(query.value ?? "100", query.unit ?? "Mbps")
    return { ...EXAMPLE, speed: rate }
  }
  if (tab === "download-size") {
    return {
      size: "",
      speed: withUnit(speed ?? "100", speedUnit ?? "Mbps"),
      time: withUnit(time ?? "1", timeUnit ?? "hours"),
      overhead: overheadOf(query.overhead, 0),
    }
  }
  const legacy = tab === "transfer-time" || Boolean(sizeUnit || speedUnit)
  const given = [size, speed, time].filter((value) => typeof value === "string")
  if (!given.length && !legacy) return { ...EXAMPLE, overhead: overheadOf(query.overhead) }
  // old links kept the unit in its own parameter and left it out when it was the default
  const old = legacy || (query.overhead === null && given.every(isBare))
  return {
    size: withUnit(size ?? (old ? "1" : ""), sizeUnit ?? (old ? "GB" : null)),
    speed: withUnit(speed ?? (old ? "100" : ""), speedUnit ?? (old ? "Mbps" : null)),
    time: time ?? "",
    // the old calculator took 10% unless the link said otherwise
    overhead: overheadOf(query.overhead, old ? 10 : DEFAULT_OVERHEAD),
  }
}

function overheadOf(text: string | null | undefined, fallback = DEFAULT_OVERHEAD): number {
  const value = Number(text?.trim() || Number.NaN)
  return value >= 0 && value < 100 ? value : fallback
}

const textOf = (value: unknown): string | null =>
  typeof value === "string" || typeof value === "number" ? String(value) : null

// items saved by every earlier version still open with the answer they were saved with
export function fromSaved(input: unknown): Partial<TransferFields> {
  if (typeof input !== "object" || input === null) return {}
  const saved = input as Record<string, unknown>
  const overhead = textOf(saved.overhead)
  if (textOf(saved.size) !== null || textOf(saved.speed) !== null) {
    return {
      size: textOf(saved.size) ?? "",
      speed: textOf(saved.speed) ?? "",
      time: textOf(saved.time) ?? "",
      overhead: overheadOf(overhead),
    }
  }
  const speed = textOf(saved.transferSpeed)
  const fields: Partial<TransferFields> = speed
    ? { speed: withUnit(speed, textOf(saved.transferSpeedUnit) ?? "Mbps") }
    : {}
  const size = textOf(saved.fileSize)
  if (size) {
    return {
      ...fields,
      size: withUnit(size, textOf(saved.fileSizeUnit) ?? "GB"),
      time: "",
      overhead: overheadOf(overhead, 10),
    }
  }
  const time = textOf(saved.time)
  if (time) {
    return {
      ...fields,
      size: "",
      time: withUnit(time, textOf(saved.timeUnit) ?? "hours"),
      overhead: overheadOf(overhead, 0),
    }
  }
  return fields
}
