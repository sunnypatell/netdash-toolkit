"use client"

import { parseAsString, useQueryStates } from "nuqs"
import { Binary, Minus, Plus } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { BitRuler } from "@/components/ui/bit-ruler"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ResultCard } from "@/components/ui/result-card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import { explainWildcard, maskInfo, readMask, toBinary, type MaskReading } from "@/lib/mask-convert"
import { intToIpv4 } from "@/lib/network-utils"

const DEFAULT = "255.255.255.0"
const EXAMPLES = ["/22", "255.255.255.240", "0.0.0.63", "0xfffffe00", "500 hosts", "0.0.254.255"]
const count = (value: number) => value.toLocaleString("en-US")

export function SubnetMaskConverter() {
  const [query, setQuery] = useQueryStates(
    { mask: parseAsString.withDefault(DEFAULT) },
    { history: "replace" }
  )
  const { mask } = query
  const setMask = (value: string) => void setQuery({ mask: value })
  const read = readMask(mask)
  const prefix = read?.kind === "mask" ? read.prefix : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Binary}
        title="Subnet Mask Converter"
        description="Any form of an IPv4 mask in, every form out: prefix, netmask, wildcard, hex, binary"
      />

      <div className="space-y-2">
        <Field
          label="Subnet mask"
          error={read?.kind === "error" ? read.message : null}
          className="max-w-2xl"
        >
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                value={mask}
                onChange={(event) => setMask(event.target.value)}
                placeholder="/24, 255.255.255.0 or 500 hosts"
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
                disabled={prefix === null || prefix === 0}
                onClick={() => setMask(`/${prefix! - 1}`)}
              >
                <Minus aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                className="size-10 shrink-0"
                aria-label="Smaller network"
                disabled={prefix === null || prefix === 32}
                onClick={() => setMask(`/${prefix! + 1}`)}
              >
                <Plus aria-hidden="true" />
              </Button>
            </div>
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setMask} />
      </div>

      {read?.kind === "mask" && <Mask read={read} />}
      {read?.kind === "gaps" && <Gaps value={read.value} />}
    </div>
  )
}

function Mask({ read }: { read: Extract<MaskReading, { kind: "mask" }> }) {
  const info = maskInfo(read.prefix)
  const hosts = `${count(info.usableHosts)} usable ${info.usableHosts === 1 ? "address" : "hosts"}`
  const sentence =
    read.form === "hosts"
      ? `The smallest subnet for ${count(read.hosts!)} ${read.hosts === 1 ? "host" : "hosts"} is a /${info.prefix}, mask ${info.netmask}, with ${hosts}.`
      : read.form === "wildcard"
        ? `Wildcard ${info.wildcard} is a /${info.prefix}, mask ${info.netmask}, with ${hosts}.`
        : `/${info.prefix} is mask ${info.netmask}, wildcard ${info.wildcard}, with ${hosts}.`
  const note = noteFor(read)
  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {note && <p className="text-muted-foreground max-w-3xl text-sm">{note}</p>}
      </div>
      <BitRuler address={info.netmask} prefix={info.prefix} />
      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <ResultCard
          title="The same mask"
          data={[
            { label: "Prefix length", value: `/${info.prefix}` },
            { label: "Netmask", value: info.netmask },
            { label: "Wildcard mask", value: info.wildcard },
            { label: "Hex", value: info.hex },
            { label: "Binary", value: info.binary },
            { label: "Decimal", value: info.decimal },
          ]}
        />
        <ResultCard
          title="What it holds"
          data={[
            { label: "Usable hosts", value: count(info.usableHosts) },
            { label: "Total addresses", value: count(info.totalAddresses) },
            { label: "Host bits", value: info.hostBits },
            {
              label: `/${info.prefix} blocks in all of IPv4`,
              value: count(info.blocksInIPv4Space),
            },
          ]}
        />
      </div>
      <p className="text-muted-foreground text-sm">
        All 33 sizes side by side, with what AWS, Azure and Google Cloud leave usable, are in the{" "}
        <AppLink
          href="/tools/cidr-reference/"
          className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          CIDR reference
        </AppLink>
        .
      </p>
    </div>
  )
}

function noteFor({ prefix, form }: Extract<MaskReading, { kind: "mask" }>): string | null {
  if (prefix === 0 && form === "netmask") {
    return "This was read as a netmask. As an ACL wildcard, 0.0.0.0 means the opposite: one exact address."
  }
  if (prefix === 32 && form === "netmask") {
    return "This was read as a netmask. As an ACL wildcard, 255.255.255.255 means the opposite: any address."
  }
  if (prefix === 31)
    return "Both addresses of a /31 are usable on a point-to-point link (RFC 3021)."
  return null
}

function Gaps({ value }: { value: number }) {
  const text = intToIpv4(value)
  const { comparedBits, matches, octets } = explainWildcard(value)
  const sentence = `${text} is not a subnet mask, because its 1 bits have gaps. It is valid as an ACL wildcard, where one line matches ${count(matches)} addresses.`
  return (
    <div className="space-y-8">
      <Answer spoken={sentence}>{sentence}</Answer>
      <WildcardBits value={value} />
      <Section
        title="As an ACL wildcard"
        description="A wildcard compares the bits that are 0 and ignores the bits that are 1, so the 1 bits can sit anywhere. A subnet mask needs every 1 bit before every 0 bit."
      >
        <Table aria-label="What each octet matches">
          <TableHeader>
            <TableRow>
              <TableHead>Octet</TableHead>
              <TableHead className="text-right">Wildcard</TableHead>
              <TableHead>That octet of the packet</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {octets.map((octet, index) => (
              <TableRow key={index}>
                <TableCell>{index + 1}</TableCell>
                <TableCell className="tabular text-right font-mono">{octet.wildcard}</TableCell>
                <TableCell className="whitespace-normal">{octet.meaning}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
      <ResultCard
        title="The same pattern"
        data={[
          { label: "Opposite bits", value: intToIpv4(~value >>> 0) },
          { label: "Hex", value: `0x${value.toString(16).padStart(8, "0")}` },
          { label: "Binary", value: toBinary(value) },
          { label: "Bits compared", value: comparedBits },
        ]}
      />
    </div>
  )
}

// a bit ruler splits once at the prefix, and this pattern has no single split to draw
function WildcardBits({ value }: { value: number }) {
  return (
    <figure className="space-y-2">
      <div
        role="img"
        aria-label={`Wildcard bits ${toBinary(value)}: 0 is compared, 1 is ignored`}
        className="flex flex-wrap gap-x-3 gap-y-2 font-mono text-[0.8125rem]"
      >
        {toBinary(value)
          .split(".")
          .map((octet, index) => (
            <div key={index} className="flex overflow-hidden rounded-sm" aria-hidden="true">
              {[...octet].map((bit, position) => (
                <span
                  key={position}
                  className={
                    bit === "0"
                      ? "bg-primary/15 text-foreground flex h-6 w-4 items-center justify-center tabular-nums sm:w-5"
                      : "bg-muted text-muted-foreground flex h-6 w-4 items-center justify-center tabular-nums sm:w-5"
                  }
                >
                  {bit}
                </span>
              ))}
            </div>
          ))}
      </div>
      <figcaption className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="bg-primary/15 size-2.5 rounded-sm" aria-hidden="true" />0 is compared
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bg-muted border-border size-2.5 rounded-sm border" aria-hidden="true" />1
          is ignored
        </span>
      </figcaption>
    </figure>
  )
}
