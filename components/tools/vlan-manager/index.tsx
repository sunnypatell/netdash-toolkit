"use client"

import { useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Layers } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { ToolHeader } from "@/components/ui/tool-header"
import { counted } from "@/lib/cidr-workbench"
import { toCsv } from "@/lib/csv"
import { formatBlock } from "@/lib/net/cidr"
import { holdsKey } from "@/lib/net/config-keys"
import { isValidIPv4 } from "@/lib/network-utils"
import type { PortLine, Vlan } from "@/lib/vlan/model"
import { parsePorts, parseVlans, readSavedPlan } from "@/lib/vlan/parse"
import { VLAN_PLATFORMS, vlanPlatform } from "@/lib/vlan/platforms"
import { countPorts } from "@/lib/vlan/ports"
import { reviewPlan } from "@/lib/vlan/review"
import { Config } from "./config"
import { ListBox } from "./list-box"
import { VlanTable } from "./vlan-table"

const SAMPLE_VLANS = `10 Management 10.0.10.0/24
20 Users 10.0.20.0/24
30 Servers 10.0.30.0/24
40 Voice 10.0.40.0/24
999 Native
`
const SAMPLE_PORTS = `Gi1/0/1-24 access 20 voice 40 # desks
Gi1/0/25-28 access 30 # servers
Gi1/0/48 trunk 10,20,30,40 native 999 # core switch
`
// a saved item keeps its link up to 2,000 characters
const LINK_MAX = 1700

interface Lists {
  vlans: string
  ports: string
}

export function VLANManager() {
  const [query, setQuery] = useQueryStates(
    {
      vlans: parseAsString,
      ports: parseAsString,
      vendor: parseAsString.withDefault("cisco-ios"),
      dns: parseAsString.withDefault(""),
      // links from when this page had tabs
      tab: parseAsString,
    },
    { history: "replace" }
  )
  // lists too long for the link, or with a key in them, live here instead
  const [long, setLong] = useState<Lists | null>(null)

  // held lists leave empty parameters behind, so a new link still replaces them
  const held = query.vlans === "" && query.ports === "" ? long : null
  const sample = query.vlans === null && query.ports === null
  const lists: Lists = held ?? {
    vlans: query.vlans ?? (sample ? SAMPLE_VLANS : ""),
    ports: query.ports ?? (sample ? SAMPLE_PORTS : ""),
  }
  const setLists = (next: Lists, vendor = query.vendor) => {
    const fits =
      !Object.values(next).some(holdsKey) &&
      new URLSearchParams({ ...next }).toString().length <= LINK_MAX
    setLong(fits ? null : next)
    void setQuery({ ...(fits ? next : { vlans: "", ports: "" }), vendor, tab: null })
  }

  const platform = vlanPlatform(query.vendor)
  const { vlans, problems: vlanProblems } = useMemo(() => parseVlans(lists.vlans), [lists.vlans])
  const { ports, problems: portProblems } = useMemo(() => parsePorts(lists.ports), [lists.ports])
  const findings = useMemo(() => reviewPlan(vlans, ports, platform), [vlans, ports, platform])

  const dnsWords = query.dns.split(/[\s,]+/).filter(Boolean)
  const badDns = dnsWords.find((word) => !isValidIPv4(word))
  const output = useMemo(
    () => platform.build({ vlans, ports, dns: query.dns.split(/[\s,]+/).filter(isValidIPv4) }),
    [platform, vlans, ports, query.dns]
  )
  const config = [output.ports, output.gateways, output.dhcp].filter(Boolean).join("\n")

  const broken =
    findings.filter((finding) => finding.severity === "broken").length +
    vlanProblems.length +
    portProblems.length
  const sentence = summary(vlans, ports, broken, findings.length)
  const empty = vlans.length === 0 && ports.length === 0

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Layers}
        title="VLAN Manager"
        description="Turn a VLAN list and a port list into switch config, with the mistakes pointed out first"
        actions={
          <>
            <LoadFromProject
              itemType="vlan"
              size="sm"
              onLoad={(data) => {
                const saved = readSavedPlan(data)
                if (!saved) return false
                setLists(
                  saved,
                  VLAN_PLATFORMS.find((item) => item.id === data.vendor)?.id ?? "cisco-ios"
                )
              }}
            />
            <ExportMenu
              name="vlans"
              disabled={empty}
              formats={[
                {
                  label: `${platform.label} config`,
                  extension: platform.extension,
                  mime: "text/plain",
                  build: () => config,
                },
                csvFormat(() => vlansCsv(vlans, ports)),
              ]}
            />
            {!empty && (
              <SaveToProject
                itemType="vlan"
                itemName={`VLAN plan (${counted(vlans.length, "VLAN")})`}
                itemData={{
                  vlanList: lists.vlans,
                  portList: lists.ports,
                  vendor: platform.id,
                  vlans: vlans.map((vlan) => ({
                    id: vlan.id,
                    name: vlan.name,
                    subnets: vlan.subnets.map((subnet) => formatBlock(subnet.block)),
                  })),
                  config,
                }}
                toolSource="VLAN Manager"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
        <ListBox
          label="VLANs"
          hint={
            <>
              One per line: ID, name and subnet. Write{" "}
              <span className="font-mono">10.0.10.254/24</span> to set the gateway to .254. Output
              of show vlan brief works too.
            </>
          }
          value={lists.vlans}
          placeholder={SAMPLE_VLANS}
          problems={vlanProblems}
          onChange={(next) => setLists({ ...lists, vlans: next })}
        />
        <ListBox
          label="Ports"
          hint={
            <>
              <span className="font-mono">Gi1/0/1-24 access 20</span> or{" "}
              <span className="font-mono">Gi1/0/48 trunk 10,20 native 99</span>, with a note after
              #. Interface lines from a running config work too.
            </>
          }
          value={lists.ports}
          placeholder={SAMPLE_PORTS}
          problems={portProblems}
          onChange={(next) => setLists({ ...lists, ports: next })}
        />
      </div>
      {held !== null && (
        <p data-not-in-link className="text-muted-foreground text-sm">
          {Object.values(held).some(holdsKey)
            ? "These lists hold a key, so they stay out of the link."
            : "These lists are too long for the link, so a shared link opens without them."}
        </p>
      )}

      {empty ? (
        <EmptyResult>
          List a VLAN, such as 10 Users 10.0.10.0/24, and the config appears here.
        </EmptyResult>
      ) : (
        <div className="space-y-8">
          <div className="space-y-3">
            <Answer spoken={sentence}>{sentence}</Answer>
            {findings.length > 0 && <FindingList findings={findings} />}
          </div>
          {vlans.length > 0 && <VlanTable vlans={vlans} ports={ports} />}
          <Config
            platform={platform}
            onPlatform={(vendor) => void setQuery({ vendor, tab: null })}
            output={output}
            broken={broken}
            dns={query.dns}
            dnsError={
              badDns === undefined ? null : `"${badDns}" is not an IPv4 address. Try 10.0.10.53.`
            }
            onDns={(value) => void setQuery({ dns: value })}
          />
        </div>
      )}
    </div>
  )
}

function summary(
  vlans: readonly Vlan[],
  ports: readonly PortLine[],
  broken: number,
  found: number
): string {
  const count = (mode: PortLine["mode"]) =>
    ports.filter((port) => port.mode === mode).reduce((sum, port) => sum + countPorts(port.runs), 0)
  const access = count("access")
  const trunks = count("trunk")
  const parts = [
    counted(vlans.length, "VLAN"),
    ...(access > 0 ? [counted(access, "access port")] : []),
    ...(trunks > 0 ? [counted(trunks, "trunk")] : []),
  ]
  const listed =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
  if (broken > 0) return `${listed}. ${counted(broken, "problem")} to fix first.`
  return found > 0
    ? `${listed}. ${counted(found, "thing")} to look at.`
    : `${listed}, and they fit together.`
}

const vlansCsv = (vlans: readonly Vlan[], ports: readonly PortLine[]): string =>
  toCsv(
    ["VLAN", "Name", "Subnet", "Gateway", "Access ports", "Trunks"],
    vlans.map((vlan) => [
      vlan.id,
      vlan.name,
      vlan.subnets.map((subnet) => formatBlock(subnet.block)).join(" "),
      vlan.subnets.map((subnet) => subnet.gateway).join(" "),
      ports
        .filter((port) => port.access === vlan.id || port.voice === vlan.id)
        .map((port) => port.text)
        .join(" "),
      ports
        .filter(
          (port) =>
            port.mode === "trunk" &&
            (port.allowed === "all" || port.allowed.includes(vlan.id) || port.native === vlan.id)
        )
        .map((port) => port.text)
        .join(" "),
    ])
  )
