"use client"

import { parseAsString, useQueryStates } from "nuqs"
import { Calculator, Minus, Plus } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { BitRuler } from "@/components/ui/bit-ruler"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { ResultCard } from "@/components/ui/result-card"
import { SaveToProject } from "@/components/ui/save-to-project"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  bigIntToAddress,
  blockSize,
  formatBlock,
  halvesOf,
  lastAddress,
  neighbours,
  parentOf,
  parsePrefix,
  reverseZones,
  widthOf,
  type Block,
} from "@/lib/net/cidr"
import { nonPublicBlock } from "@/lib/net/target"
import {
  calculateIPv4Subnet,
  calculateIPv6Subnet,
  type IPv4Result,
  type IPv6Result,
} from "@/lib/network-utils"

const DEFAULT = "192.168.1.1/24"
const EXAMPLES = ["10.0.0.0/8", "172.16.5.9 255.255.240.0", "192.0.2.10/31", "2001:db8::/48"]
// what a bare address means: the size people give a lan
const BARE = { 4: 24, 6: 64 }

export function SubnetCalculator() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links saved before address and prefix became one field
      tab: parseAsString,
      ip: parseAsString,
      prefix: parseAsString,
      ip6: parseAsString,
      prefix6: parseAsString,
    },
    { history: "replace" }
  )
  const text = query.q ?? legacyText(query) ?? DEFAULT
  const setText = (q: string) =>
    void setQuery({ q, tab: null, ip: null, prefix: null, ip6: null, prefix6: null })

  // the zone in fe80::1%eth0/64 names an interface and changes no number
  const parsed = text.trim() ? parsePrefix(text.replace(/%[^\s/]+/, ""), BARE) : null
  const subnet = parsed?.ok ? describe(parsed.address, parsed.block) : null

  const resize = (by: number) => {
    if (!parsed?.ok) return
    setText(`${parsed.address}/${parsed.block.prefix + by}`)
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Calculator}
        title="Subnet Calculator"
        description="Network, range, mask and neighbours for any IPv4 or IPv6 prefix"
        actions={
          <>
            <LoadFromProject
              itemType="subnet"
              size="sm"
              onLoad={(data) => {
                const input = data.input as { address?: string; prefix?: string } | undefined
                if (!input?.address) return false
                setText(`${input.address}/${input.prefix ?? ""}`)
              }}
            />
            <ExportMenu
              name="subnet-calculation"
              disabled={!subnet}
              formats={[
                csvFormat(() => toCsv(["Property", "Value"], Object.entries(subnet!.raw))),
                jsonFormat(() => subnet!.raw),
              ]}
            />
            {subnet && (
              <SaveToProject
                itemType="subnet"
                itemName={subnet.cidr}
                itemData={{
                  version: subnet.block.version === 4 ? "ipv4" : "ipv6",
                  input: { address: subnet.address, prefix: String(subnet.block.prefix) },
                  results: subnet.raw,
                }}
                toolSource="Subnet Calculator"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="Address and prefix"
          error={parsed && !parsed.ok ? parsed.error : null}
          className="max-w-2xl"
        >
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={DEFAULT}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
              <Button
                type="button"
                variant="outline"
                className="size-10 shrink-0"
                aria-label="Larger network"
                disabled={!parsed?.ok || parsed.block.prefix === 0}
                onClick={() => resize(-1)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                className="size-10 shrink-0"
                aria-label="Smaller network"
                disabled={!parsed?.ok || parsed.block.prefix === widthOf(parsed.block.version)}
                onClick={() => resize(1)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
      </div>

      {subnet && (
        <div className="space-y-8">
          <Answer spoken={subnet.sentence}>
            <strong className="font-mono">{subnet.cidr}</strong>{" "}
            {subnet.sentence.split(" ").slice(1).join(" ")}
          </Answer>

          {subnet.block.version === 4 && (
            <BitRuler address={subnet.address} prefix={subnet.block.prefix} />
          )}

          <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
            <ResultCard title="Network" data={subnet.network} badges={subnet.badges} />
            <ResultCard title="Hosts" data={subnet.hosts} />
          </div>

          <Section title="Around it">
            <Around block={subnet.block} onPick={(block) => setText(formatBlock(block))} />
          </Section>

          {nonPublicBlock(subnet.block) === null && (
            <p className="text-muted-foreground text-sm">
              This is public space. Look up who announces <Entity value={subnet.cidr} />.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function legacyText(query: Record<"tab" | "ip" | "prefix" | "ip6" | "prefix6", string | null>) {
  const v6 = query.tab === "ipv6" || (!query.ip && query.ip6)
  const address = v6 ? query.ip6 : query.ip
  const prefix = v6 ? query.prefix6 : query.prefix
  if (address === null && prefix === null) return null
  return `${address ?? "192.168.1.1"}${prefix ? `/${prefix}` : ""}`
}

const count = (value: bigint | number) => value.toLocaleString("en-US")

function describe(address: string, block: Block) {
  const cidr = formatBlock(block)
  const total = blockSize(block)
  // a badge is about the network, and 10.0.0.0/7 is only half private
  const mixed = nonPublicBlock(block) === "mixed"
  const zones = reverseZones(block)
  const reverse = {
    label: zones.length === 1 ? "Reverse zone" : "Reverse zones",
    value: zones.join(", "),
  }

  if (block.version === 4) {
    const raw = calculateIPv4Subnet(address, block.prefix)
    const range = raw.hostCount === 1 ? raw.firstHost : `${raw.firstHost} to ${raw.lastHost}`
    return {
      address,
      block,
      cidr,
      raw: raw as object,
      sentence:
        raw.hostCount === 1
          ? `${cidr} is the single address ${raw.firstHost}.`
          : `${cidr} has ${count(raw.hostCount)} usable hosts, ${range}.`,
      badges: mixed ? [] : ipv4Badges(raw),
      network: [
        { label: "Network", value: raw.network },
        // rfc 3021: a /31 or /32 has no broadcast address
        ...(block.prefix < 31 ? [{ label: "Broadcast", value: raw.broadcast }] : []),
        { label: "Netmask", value: raw.netmask },
        { label: "Wildcard mask", value: raw.wildcardMask },
      ],
      hosts: [
        { label: "First host", value: raw.firstHost },
        { label: "Last host", value: raw.lastHost },
        { label: "Usable hosts", value: count(raw.hostCount) },
        { label: "Total addresses", value: count(total) },
        reverse,
      ],
    }
  }

  const raw = calculateIPv6Subnet(address, block.prefix)
  const subnets = block.prefix <= 64 ? 1n << BigInt(64 - block.prefix) : 0n
  const last = bigIntToAddress(lastAddress(block), 6)
  return {
    address,
    block,
    cidr,
    raw: raw as object,
    sentence:
      block.prefix === 128
        ? `${cidr} is a single address.`
        : subnets > 1n
          ? `${cidr} holds ${count(subnets)} networks of /64 size.`
          : `${cidr} ${block.prefix === 64 ? "is one standard network" : `leaves ${raw.hostBits} host bits`}, ${raw.compressed} to ${last}.`,
    badges: mixed ? [] : ipv6Badges(raw),
    network: [
      { label: "Network", value: raw.compressed },
      { label: "Last address", value: last },
      { label: "Expanded network", value: raw.network },
      { label: "Expanded address", value: raw.expanded },
    ],
    hosts: [
      { label: "Host bits", value: raw.hostBits },
      { label: "Total addresses", value: count(total) },
      ...(raw.solicitedNode ? [{ label: "Solicited-node group", value: raw.solicitedNode }] : []),
      reverse,
    ],
  }
}

function ipv4Badges(result: IPv4Result) {
  return (
    [
      [result.isPrivate, "Private"],
      [result.isSharedAddressSpace, "Shared (CGNAT)"],
      [result.isLoopback, "Loopback"],
      [result.isLinkLocal, "Link-local"],
      [result.isDocumentation, "Documentation"],
      [result.isBenchmarking, "Benchmarking"],
      [result.isMulticast, "Multicast"],
      [result.isReserved, "Reserved"],
    ] as const
  ).flatMap(([applies, label]) => (applies ? [{ label }] : []))
}

function ipv6Badges(result: IPv6Result) {
  return (
    [
      [result.isPrivate, "Private"],
      [result.isLoopback, "Loopback"],
      [result.isLinkLocal, "Link-local"],
      [result.isMulticast, "Multicast"],
    ] as const
  ).flatMap(([applies, label]) => (applies ? [{ label }] : []))
}

function Around({ block, onPick }: { block: Block; onPick: (block: Block) => void }) {
  const { previous, next } = neighbours(block)
  const parent = parentOf(block)
  const halves = halvesOf(block)
  const rows: Array<[string, Block[]]> = [
    ["Before", previous ? [previous] : []],
    ["After", next ? [next] : []],
    ["Part of", parent ? [parent] : []],
    ["Splits into", halves ?? []],
  ]
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-x-6 gap-y-3">
      {rows
        .filter(([, blocks]) => blocks.length > 0)
        .map(([label, blocks]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-0.5 flex flex-wrap gap-x-3">
              {blocks.map((item) => (
                <button
                  key={formatBlock(item)}
                  type="button"
                  onClick={() => onPick(item)}
                  className="text-link focus-visible:ring-ring min-h-6 rounded-sm font-mono text-sm break-all underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                >
                  {formatBlock(item)}
                </button>
              ))}
            </dd>
          </div>
        ))}
    </dl>
  )
}
