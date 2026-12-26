"use client"

import type { MouseEvent } from "react"
import { useRouter } from "next/navigation"
import { parseAsString, useQueryStates } from "nuqs"
import { Network } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import { useSettledText } from "@/components/use-settled-text"
import { CIDR_TABLE, CLOUD_RULES, searchCidrs, type Cloud } from "@/lib/cidr-reference"
import { toCsv } from "@/lib/csv"
import { cidrToRange, intToIpv4 } from "@/lib/network-utils"
import { IPV4_SPECIAL_RANGES } from "@/lib/reference/ipv4-ranges"

const CLOUDS = Object.keys(CLOUD_RULES) as Cloud[]
const count = (value: number) => value.toLocaleString("en-US")
const LINK =
  "text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

const calculatorHref = (cidr: string) => `/tools/subnet-calculator/?q=${encodeURIComponent(cidr)}`

export function CIDRReference() {
  const [{ q }, setQuery] = useQueryStates(
    { q: parseAsString.withDefault("") },
    { history: "replace" }
  )
  const { entries, hosts } = searchCidrs(q)
  const status =
    entries.length === 0
      ? "No size matches. Try /26, 255.255.255.192, 0.0.0.63 or 500 hosts."
      : hosts !== undefined
        ? `The smallest subnet for ${count(hosts)} hosts is a /${entries[0].prefix}.`
        : q.trim()
          ? `${entries.length} of ${CIDR_TABLE.length} sizes`
          : "Select a row to open it in the subnet calculator."
  const settled = useSettledText(q.trim() ? status : "")

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Network}
        title="CIDR Reference"
        description="Mask, wildcard and usable hosts for every IPv4 prefix, and what each cloud leaves you"
        actions={<ExportMenu name="cidr-reference" formats={[csvFormat(tableCsv)]} />}
      />

      <Field label="Find a size" hint={status} className="max-w-md">
        {(control) => (
          <Input
            {...control}
            type="search"
            value={q}
            onChange={(event) => void setQuery({ q: event.target.value || null })}
            placeholder="/26, 255.255.255.192 or 500 hosts"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 font-mono md:text-sm"
          />
        )}
      </Field>
      <span role="status" className="sr-only">
        {settled}
      </span>

      <div className="space-y-8">
        {entries.length > 0 && (
          <div className="space-y-2">
            <PrefixTable entries={entries} />
            <p className="text-muted-foreground max-w-3xl text-sm">
              A cloud keeps some addresses of every subnet for itself: {CLOUD_RULES.aws.reserved} on{" "}
              <a href={CLOUD_RULES.aws.source} target="_blank" rel="noreferrer" className={LINK}>
                AWS
                <span className="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              and{" "}
              <a href={CLOUD_RULES.azure.source} target="_blank" rel="noreferrer" className={LINK}>
                Azure
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              , {CLOUD_RULES.gcp.reserved} on{" "}
              <a href={CLOUD_RULES.gcp.source} target="_blank" rel="noreferrer" className={LINK}>
                Google Cloud
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              . n/a means that provider does not accept a subnet of that size.
            </p>
          </div>
        )}

        <Section title="Ranges with a special purpose">
          <SpecialRanges />
        </Section>
      </div>
    </div>
  )
}

function PrefixTable({ entries }: { entries: typeof CIDR_TABLE }) {
  const router = useRouter()
  const open = (event: MouseEvent, prefix: number) => {
    // copying a mask out of the row is as common as opening it
    if ((event.target as Element).closest("a, button") || window.getSelection()?.toString()) return
    router.push(calculatorHref(`10.0.0.0/${prefix}`))
  }
  return (
    <Table aria-label="IPv4 prefixes">
      <TableHeader>
        <TableRow>
          <TableHead>Prefix</TableHead>
          <TableHead>Netmask</TableHead>
          <TableHead className="text-right">Usable</TableHead>
          {CLOUDS.map((cloud) => (
            <TableHead key={cloud} className="text-right">
              {CLOUD_RULES[cloud].name}
            </TableHead>
          ))}
          <TableHead className="text-right">Addresses</TableHead>
          <TableHead>Wildcard</TableHead>
          <TableHead>Typical use</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {entries.map((entry) => (
          <TableRow
            key={entry.prefix}
            className="group cursor-pointer"
            onClick={(event) => open(event, entry.prefix)}
          >
            <TableCell className="py-0">
              <AppLink
                href={calculatorHref(`10.0.0.0/${entry.prefix}`)}
                aria-label={`/${entry.prefix}, open in the subnet calculator`}
                className={`${LINK} inline-flex min-h-8 items-center font-mono font-medium`}
              >
                /{entry.prefix}
              </AppLink>
            </TableCell>
            <TableCell className="py-0">
              <span className="flex items-center font-mono">
                {entry.mask}
                <CopyButton
                  value={entry.mask}
                  label={`mask ${entry.mask}`}
                  size="icon-sm"
                  className="ml-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                />
              </span>
            </TableCell>
            <TableCell className="tabular py-0 text-right font-medium">
              {count(entry.usableHosts)}
            </TableCell>
            {CLOUDS.map((cloud) => (
              <TableCell key={cloud} className="tabular py-0 text-right">
                {entry.cloud[cloud] === null ? (
                  <span className="text-muted-foreground">n/a</span>
                ) : (
                  count(entry.cloud[cloud])
                )}
              </TableCell>
            ))}
            <TableCell className="tabular py-0 text-right">{count(entry.totalAddresses)}</TableCell>
            <TableCell className="py-0 font-mono">{entry.wildcard}</TableCell>
            <TableCell className="text-muted-foreground min-w-48 py-0 whitespace-normal">
              {entry.use}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function SpecialRanges() {
  return (
    <Table aria-label="Special-purpose IPv4 ranges">
      <TableHeader>
        <TableRow>
          <TableHead>Range</TableHead>
          <TableHead>First and last</TableHead>
          <TableHead>What it is for</TableHead>
          <TableHead>Defined in</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {IPV4_SPECIAL_RANGES.map((entry) => {
          const { start, end } = cidrToRange(entry.range)
          return (
            <TableRow key={entry.range}>
              <TableCell>
                <AppLink href={calculatorHref(entry.range)} className={`${LINK} font-mono`}>
                  {entry.range}
                </AppLink>
              </TableCell>
              <TableCell className="font-mono">
                {intToIpv4(start)} - {intToIpv4(end)}
              </TableCell>
              <TableCell className="min-w-64 whitespace-normal">
                {entry.type}
                <span className="text-muted-foreground block text-xs">{entry.description}</span>
              </TableCell>
              <TableCell className="text-muted-foreground">{entry.rfc}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function tableCsv(): string {
  return toCsv(
    [
      "Prefix",
      "Netmask",
      "Wildcard",
      "Addresses",
      "Usable hosts",
      ...CLOUDS.map((cloud) => `${CLOUD_RULES[cloud].name} usable`),
      "Typical use",
    ],
    CIDR_TABLE.map((entry) => [
      `/${entry.prefix}`,
      entry.mask,
      entry.wildcard,
      entry.totalAddresses,
      entry.usableHosts,
      ...CLOUDS.map((cloud) => entry.cloud[cloud] ?? "n/a"),
      entry.use,
    ])
  )
}
