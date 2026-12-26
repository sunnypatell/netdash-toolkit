"use client"

import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Ruler } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Sentence, plain, type Piece } from "@/components/net/sentence"
import { CommandBlock } from "@/components/tools/shared/command-block"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ResultCard } from "@/components/ui/result-card"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  ICMP_HEADER,
  IP_HEADER,
  PLATFORMS,
  PRESETS,
  UDP_HEADER,
  calculateStack,
  clampCommand,
  legacyStack,
  mtuProblems,
  parseMtu,
  parseStack,
  stackText,
  type Layer,
  type PlatformId,
  type StackResult,
} from "@/lib/mtu"
import { OverheadTable } from "./overhead-table"
import { PathTest } from "./path-test"
import { StackEditor } from "./stack-editor"

const PLATFORM_IDS = PLATFORMS.map((platform) => platform.id) as [PlatformId, ...PlatformId[]]
const EXAMPLE_STACK = "wireguard:v6"

export function MTUCalculator() {
  const [query, setQuery] = useQueryStates(
    {
      mtu: parseAsString,
      stack: parseAsString,
      platform: parseAsStringLiteral(PLATFORM_IDS).withDefault("linux"),
      host: parseAsString.withDefault(""),
      // links from when layers were checkboxes and one ip version was picked
      encap: parseAsString,
      ip: parseAsString,
      transport: parseAsString,
    },
    { history: "replace" }
  )

  const mtuText = query.mtu ?? "1500"
  const stack = stackFrom(query)
  const set = (next: { mtu?: string; stack?: readonly Layer[] }) =>
    void setQuery({
      mtu: next.mtu ?? mtuText,
      stack: stackText(next.stack ?? stack),
      encap: null,
      ip: null,
      transport: null,
    })

  const link = mtuText.trim() ? parseMtu(mtuText) : null
  const result = link?.ok ? calculateStack(link.value, stack) : null
  const [problem] = result ? mtuProblems(result) : []
  const usable = result !== null && result.mss.v6 > 0
  const platform = clampFor(query.platform, result, stack)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Ruler}
        title="MTU Calculator"
        description="The MTU and TCP MSS left inside a VPN or tunnel, and the commands to set them"
        actions={
          <>
            <ExportMenu
              name="mtu"
              disabled={!result}
              formats={[csvFormat(() => layersToCsv(result!)), jsonFormat(() => result)]}
            />
            {result && (
              <SaveReport
                name={[`MTU ${result.linkMtu}`, ...result.rows.map(({ label }) => label)].join(
                  ", "
                )}
                summary={plain(headlineOf(result, stack.length > 0))}
                table={() => layersToCsv(result)}
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="Link MTU"
          error={link && !link.ok ? link.error : null}
          hint="1500 on nearly every Ethernet port, 9000 with jumbo frames"
          className="max-w-xs"
        >
          {(control) => (
            <Input
              {...control}
              value={mtuText}
              onChange={(event) => set({ mtu: event.target.value })}
              placeholder="1500"
              inputMode="numeric"
              autoComplete="off"
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples
          values={PRESETS.map((preset) => preset.label)}
          onPick={(label) =>
            set({ stack: parseStack(PRESETS.find((preset) => preset.label === label)!.stack) })
          }
          className="[&_button]:font-sans"
        />
      </div>

      <StackEditor stack={stack} result={result} onChange={(next) => set({ stack: next })} />

      {result && usable ? (
        <div className="space-y-8">
          <div className="space-y-2">
            <Answer spoken={plain(headlineOf(result, stack.length > 0))}>
              <Sentence pieces={headlineOf(result, stack.length > 0)} />
              {result.overhead > 0 && (
                <span className="text-muted-foreground">
                  {" "}
                  The layers take {result.overhead} of {result.linkMtu} bytes.
                </span>
              )}
            </Answer>
            {problem && <p className="text-warning text-pretty">{problem}</p>}
          </div>

          <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
            <ResultCard title="Sizes" data={sizes(result)} />
            <Section
              title="Set it"
              description={platform.note}
              aside={
                <Select
                  value={query.platform}
                  onValueChange={(id) => void setQuery({ platform: id as PlatformId })}
                >
                  <SelectTrigger aria-label="Platform" className="w-52">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLATFORMS.map(({ id, label }) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            >
              <CommandBlock text={platform.text} label="MTU and MSS settings" />
            </Section>
          </div>
        </div>
      ) : (
        <EmptyResult>
          {problem ?? "Enter the MTU of the link. What is left inside the tunnel appears here."}
        </EmptyResult>
      )}

      <PathTest
        host={query.host}
        onHostChange={(host) => void setQuery({ host })}
        mtu={usable ? result.mtu : 1500}
        onUse={(mtu) => set({ mtu: String(mtu) })}
      />
      <OverheadTable
        linkMtu={link?.ok ? link.value : 1500}
        onAdd={(layer) => set({ stack: [...stack, layer] })}
      />
    </div>
  )
}

type Query = Record<"mtu" | "stack" | "encap" | "ip" | "transport", string | null>

function stackFrom({ mtu, stack, encap, ip, transport }: Query): Layer[] {
  if (stack !== null) return parseStack(stack)
  if (encap !== null) return legacyStack(encap)
  // an old link without layers meant plain ethernet; only an empty page shows the example
  return mtu === null && ip === null && transport === null ? parseStack(EXAMPLE_STACK) : []
}

const clampFor = (platform: PlatformId, result: StackResult | null, stack: readonly Layer[]) =>
  clampCommand(
    platform,
    result ?? { mtu: 1500, mss: { v4: 1460, v6: 1440 } },
    stack.findLast((layer) => layer.kind !== "vlan")?.kind
  )

const layersToCsv = ({ rows }: StackResult) =>
  toCsv(
    ["Layer", "Bytes taken", "Bytes left", "Made of"],
    rows.map((row) => [
      row.label,
      String(row.cost),
      String(row.leaves),
      row.parts.map((part) => `${part.bytes} ${part.label}`).join(" + "),
    ])
  )

function headlineOf({ mtu, mss, overhead }: StackResult, tunnelled: boolean): Piece[] {
  const inside = tunnelled && overhead > 0
  return [
    inside ? "Set the MTU inside to " : "Packets can be ",
    { strong: String(mtu) },
    inside ? " and the TCP MSS to " : " bytes, with a TCP MSS of ",
    { strong: String(mss.v4) },
    " for IPv4 or ",
    { strong: String(mss.v6) },
    " for IPv6.",
  ]
}

function sizes({ mtu, mss, frame }: StackResult) {
  return [
    { label: "MTU inside", value: mtu },
    {
      label: "TCP MSS, IPv4",
      value: mss.v4,
      description: "MTU less 40 bytes of IP and TCP headers",
    },
    { label: "TCP MSS, IPv6", value: mss.v6, description: "MTU less 60 bytes" },
    {
      label: "Largest UDP payload",
      value: `${mtu - IP_HEADER.v4 - UDP_HEADER} (IPv4), ${mtu - IP_HEADER.v6 - UDP_HEADER} (IPv6)`,
    },
    {
      label: "Largest ping size",
      value: `${mtu - IP_HEADER.v4 - ICMP_HEADER} (IPv4), ${mtu - IP_HEADER.v6 - ICMP_HEADER} (IPv6)`,
    },
    {
      label: "Ethernet frame",
      value: frame,
      description: "Header, any VLAN tag, packet and checksum of a full packet on the link",
    },
  ]
}
