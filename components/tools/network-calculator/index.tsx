"use client"

import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Calculator } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { plain } from "@/components/net/sentence"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { parseNumber, parseQuantity } from "@/lib/data-units"
import { commonParent, formatBlock, parsePrefix, rangeOf } from "@/lib/net/cidr"
import {
  MAX_WINDOW_BYTES,
  parseLoss,
  parsePath,
  tcpLimits,
  type Medium,
  type TcpPath,
} from "@/lib/network-math"
import { factText } from "@/lib/projects/saved-report"
import { Distances } from "./distances"
import { Verdict, verdictOf } from "./verdict"

const MEDIA: Record<Medium, string> = {
  fiber: "Fibre, 0.67 c",
  copper: "Twisted pair, 0.65 c",
  wireless: "Radio through air, 1 c",
}

const EXAMPLE = { bandwidth: "10 Gbps", rtt: "70 ms", window: "4 MiB" }
type Fields = Record<
  "bandwidth" | "rtt" | "window" | "loss" | "connections" | "mtu" | "measured",
  string
>

const WINDOWS = ["64 KiB", "4 MiB", "16 MiB", "128 MiB"]
const LEGACY = { tab: null, distance: null, unit: null, ip1: null, ip2: null }

export function NetworkCalculator() {
  const [query, setQuery] = useQueryStates(
    {
      bandwidth: parseAsString,
      rtt: parseAsString,
      window: parseAsString,
      loss: parseAsString,
      connections: parseAsString,
      mtu: parseAsString,
      measured: parseAsString,
      medium: parseAsStringLiteral(["fiber", "copper", "wireless"] as const).withDefault("fiber"),
      // links from when this page had three tabs
      tab: parseAsString,
      distance: parseAsString,
      unit: parseAsString,
      ip1: parseAsString,
      ip2: parseAsString,
    },
    { history: "replace" }
  )

  const fields = fieldsFrom(query)
  const setFields = (next: Partial<Fields>) => void setQuery({ ...fields, ...next, ...LEGACY })
  const read = readPath(fields, query.medium)
  const limits = read.path && tcpLimits(read.path)

  const field = (
    key: keyof Fields,
    label: string,
    placeholder: string,
    hint?: string,
    inputMode: "text" | "numeric" | "decimal" = "text"
  ) => (
    <Field label={label} error={read.errors[key]} hint={hint}>
      {(control) => (
        <Input
          {...control}
          value={fields[key]}
          onChange={(event) => setFields({ [key]: event.target.value })}
          placeholder={placeholder}
          inputMode={inputMode}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-10 font-mono md:text-sm"
        />
      )}
    </Field>
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Calculator}
        title="TCP Throughput Calculator"
        description="Why a transfer is slower than the line: distance, window size or packet loss"
        actions={
          <>
            <ExportMenu
              name="tcp-throughput"
              disabled={!limits}
              formats={[jsonFormat(() => ({ path: read.path, limits }))]}
            />
            {read.path && limits && (
              <SaveReport
                name={`${fields.bandwidth} over ${fields.rtt}`}
                summary={plain(verdictOf(read.path, limits))}
                text={() =>
                  factText([
                    ["Line speed", fields.bandwidth],
                    ["Round trip or distance", fields.rtt],
                    ["TCP window", fields.window],
                    ["Packet loss", fields.loss],
                    ["Connections at once", fields.connections],
                    ["MTU", fields.mtu],
                    ["Speed you measured", fields.measured],
                  ])
                }
              />
            )}
          </>
        }
      />

      {query.tab === "ipmath" && <AddressMathMoved first={query.ip1} second={query.ip2} />}

      <div className="max-w-5xl space-y-2">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {field("bandwidth", "Line speed", "10 Gbps")}
          <div className="space-y-2">
            {field(
              "rtt",
              "Round trip or distance",
              "70 ms",
              read.km === null ? "A ping time, or a distance such as 5570 km" : undefined
            )}
            {read.km !== null && (
              <Select
                value={query.medium}
                onValueChange={(medium) => void setQuery({ medium: medium as Medium })}
              >
                <SelectTrigger aria-label="What the signal travels through">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(MEDIA).map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1">
            {field("window", "TCP window", "4 MiB")}
            <Examples values={WINDOWS} onPick={(window) => setFields({ window })} />
          </div>
          {field("loss", "Packet loss", "0%", "Such as 0.01% or 1 in 10,000")}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {field("connections", "Connections at once", "1", undefined, "numeric")}
          {field("mtu", "MTU", "1500", undefined, "numeric")}
          {field("measured", "Speed you measure (optional)", "350 Mbps")}
        </div>
        <p className="text-muted-foreground text-sm text-pretty">
          Windows: 64 KiB without window scaling, 4 MiB is the usual Linux send limit, 16 MiB the
          Windows receive limit.
        </p>
      </div>

      {read.path && limits ? (
        <div className="space-y-8">
          <Verdict path={read.path} limits={limits} km={read.km} measured={read.measured} />
          <Distances path={read.path} onPick={(rtt) => setFields({ rtt })} />
        </div>
      ) : (
        <EmptyResult>
          Enter a line speed, a round trip and a window. What holds the transfer back appears here.
        </EmptyResult>
      )}
    </div>
  )
}

type Query = Record<keyof Fields | keyof typeof LEGACY, string | null>

export function fieldsFrom(query: Query): Fields {
  const throughput = query.tab === "throughput"
  // the latency tab was the default, so its links may carry no tab at all
  const distance =
    query.rtt === null && !throughput && (query.distance !== null || query.unit !== null)
      ? `${query.distance ?? "1000"} ${query.unit === "mi" ? "mi" : "km"}`
      : null
  const old = throughput ? { bandwidth: "1000", rtt: "50", window: "65535" } : EXAMPLE
  const withUnit = (text: string, unit: string) =>
    throughput && /^[\d.]+$/.test(text) ? `${text} ${unit}` : text
  return {
    bandwidth: withUnit(query.bandwidth ?? old.bandwidth, "Mbps"),
    rtt: distance ?? withUnit(query.rtt ?? old.rtt, "ms"),
    window: withUnit(query.window ?? old.window, "B"),
    loss: query.loss ?? "",
    connections: query.connections ?? "1",
    mtu: query.mtu ?? "1500",
    measured: query.measured ?? "",
  }
}

interface ReadPath {
  path: TcpPath | null
  km: number | null
  measured: number | null
  errors: Partial<Record<keyof Fields, string>>
}

function readPath(fields: Fields, medium: Medium): ReadPath {
  const errors: ReadPath["errors"] = {}

  const speed = (key: "bandwidth" | "measured"): number | null => {
    if (!fields[key].trim()) return null
    const parsed = parseQuantity(fields[key], { expect: "rate", bareUnit: "Mbit" })
    if (parsed.ok && parsed.value.bits > 0) return parsed.value.bits
    errors[key] = parsed.ok ? "Enter a speed above zero." : parsed.error
    return null
  }
  const bitsPerSecond = speed("bandwidth")
  const measured = speed("measured")

  const distance = fields.rtt.trim() ? parsePath(fields.rtt, medium) : null
  if (distance && !distance.ok) errors.rtt = distance.error

  let windowBytes: number | null = null
  if (fields.window.trim()) {
    const parsed = parseQuantity(fields.window, { expect: "size", bareUnit: "B" })
    if (!parsed.ok) errors.window = parsed.error
    else if (parsed.value.rate || parsed.value.bits === 0)
      errors.window = "Enter a size, such as 4 MiB."
    else if (parsed.value.bits / 8 > MAX_WINDOW_BYTES)
      errors.window = "TCP cannot open a window past 1 GiB."
    else windowBytes = parsed.value.bits / 8
  }

  const loss = parseLoss(fields.loss)
  if (loss === null) errors.loss = "Enter a loss below 100%, such as 0.01% or 1 in 10,000."

  const whole = (key: "connections" | "mtu", min: number, max: number): number | null => {
    const value = parseNumber(fields[key])
    if (value !== null && Number.isInteger(value) && value >= min && value <= max) return value
    if (fields[key].trim()) errors[key] = `Enter a whole number from ${min} to ${max}.`
    return null
  }
  const connections = whole("connections", 1, 1000)
  const mtu = whole("mtu", 68, 65535)

  const path =
    bitsPerSecond && distance?.ok && windowBytes && loss !== null && connections && mtu
      ? { bitsPerSecond, rttMs: distance.rttMs, windowBytes, loss, connections, mtu }
      : null
  return { path, km: distance?.ok ? distance.km : null, measured, errors }
}

function AddressMathMoved({ first, second }: { first: string | null; second: string | null }) {
  const blocks = [first ?? "192.168.1.0", second ?? "192.168.1.255"].map((address) =>
    parsePrefix(address, { 4: 32, 6: 128 })
  )
  const ranges = blocks.flatMap((parsed) => (parsed.ok ? [rangeOf(parsed.block)] : []))
  const parent = ranges.length === 2 ? commonParent(ranges) : null
  const link =
    "text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
  return (
    <p className="text-sm">
      Address math lives in the other tools now.{" "}
      {parent && (
        <>
          The smallest block holding both addresses is{" "}
          <AppLink
            href={`/tools/subnet-calculator/?${new URLSearchParams({ q: formatBlock(parent) })}`}
            className={`${link} font-mono`}
          >
            {formatBlock(parent)}
          </AppLink>
          .{" "}
        </>
      )}
      For ranges and lists, open the{" "}
      <AppLink
        href={`/tools/cidr-workbench/?${new URLSearchParams({ a: `${first ?? "192.168.1.0"} - ${second ?? "192.168.1.255"}` })}`}
        className={link}
      >
        CIDR Workbench
      </AppLink>
      .
    </p>
  )
}
