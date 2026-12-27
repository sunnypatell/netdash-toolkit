"use client"

import { useId, useMemo } from "react"
import { parseAsBoolean, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Cpu } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import { ResultCard } from "@/components/ui/result-card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  NOTATIONS,
  eui64,
  findMacs,
  linkLocalOf,
  macFromEui64,
  macInfo,
  rewriteMacs,
  writeMac,
  type MacFormat,
} from "@/lib/mac-format"
import { solicitedNodeMulticast } from "@/lib/network-utils"
import { useAddressText } from "@/lib/oui/use-address-text"

const EXAMPLES = ["00-1A-2B-3C-4D-5E", "001a.2b3c.4d5e", "fe80::21a:2bff:fe3c:4d5e"]
const FORMATS = NOTATIONS.map(({ id }) => id) as [MacFormat, ...MacFormat[]]
const CASES = ["usual", "lower", "upper"] as const

export function MACFormatter() {
  const { text, setText, unlinked } = useAddressText()
  const input = useMemo(() => read(text), [text])
  const [first] = input.hexes

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Cpu}
        title="MAC Address Formatter"
        description="One address in every notation, or a whole list rewritten in the one you need"
        actions={
          <ExportMenu
            name="mac-formats"
            disabled={input.hexes.length === 0}
            formats={[
              csvFormat(() =>
                toCsv(
                  NOTATIONS.map(({ label }) => label),
                  input.hexes.map((hex) => NOTATIONS.map(({ id }) => writeMac(hex, id)))
                )
              ),
              jsonFormat(() =>
                input.hexes.map((hex) =>
                  Object.fromEntries(NOTATIONS.map(({ id }) => [id, writeMac(hex, id)]))
                )
              ),
            ]}
          />
        }
      />

      <div className="space-y-2" data-not-in-link={unlinked || undefined}>
        <Field
          label="MAC addresses"
          hint={
            input.partial
              ? `${input.partial} of 12 hex digits so far.`
              : "One address, or any text that contains some: a table, a config, a list."
          }
          error={
            input.invalid
              ? "No MAC address here. One has 12 hex digits, such as 00:1a:2b:3c:4d:5e or 001a.2b3c.4d5e."
              : null
          }
          className="max-w-3xl"
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              wrap="off"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="00:1a:2b:3c:4d:5e"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="max-h-80 font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
      </div>

      {input.hexes.length === 0 && !input.invalid && (
        <EmptyResult>
          Paste one address for every notation, its bits and its IPv6 form. Paste a table or a
          config to have each address in it rewritten.
        </EmptyResult>
      )}
      {input.hexes.length === 1 && <One hex={first} from={input.eui64 ? text.trim() : undefined} />}
      {input.hexes.length > 1 && <Many text={text} hexes={input.hexes} />}
    </div>
  )
}

interface Input {
  // every address in the text, once each
  hexes: string[]
  // the text was an ipv6 address or interface id, and the mac was read out of it
  eui64: boolean
  partial: number | null
  invalid: boolean
}

function read(text: string): Input {
  const trimmed = text.trim()
  const hexes = [...new Set(findMacs(text).map(({ hex }) => hex))]
  if (hexes.length > 0) return { hexes, eui64: false, partial: null, invalid: false }
  const recovered = macFromEui64(trimmed)
  if (recovered) return { hexes: [recovered], eui64: true, partial: null, invalid: false }
  const digits = /^[0-9a-f:.\-\s]+$/i.test(trimmed) ? trimmed.replace(/[^0-9a-f]/gi, "").length : 0
  const partial = digits > 0 && digits < 12 ? digits : null
  return { hexes: [], eui64: false, partial, invalid: trimmed !== "" && partial === null }
}

function One({ hex, from }: { hex: string; from?: string }) {
  const info = macInfo(hex)
  const colon = writeMac(hex, "colon")
  const linkLocal = linkLocalOf(info)
  const kind = info.isBroadcast
    ? "the broadcast address"
    : info.isMulticast
      ? "a multicast address"
      : info.isLocallyAdministered
        ? "a device address set by software"
        : "a device address assigned by its manufacturer"
  const origin = from ? `, the address inside ${from}` : ""
  const firstOctet = info.binary.slice(0, 8)

  return (
    <div className="space-y-8">
      <Answer spoken={`${colon} is ${kind}${origin}.`}>
        <strong className="font-mono">{colon}</strong> is {kind}
        {from && (
          <>
            , the address inside <span className="font-mono break-all">{from}</span>
          </>
        )}
        .
      </Answer>

      <Section title="Every notation">
        <dl className="divide-y">
          {NOTATIONS.map((notation) => (
            <div
              key={notation.id}
              className="grid gap-x-4 py-1.5 sm:grid-cols-[minmax(12rem,18rem)_1fr] sm:items-center"
            >
              <dt className="text-sm">
                {notation.label}
                <span className="text-muted-foreground block text-xs">{notation.seenIn}</span>
              </dt>
              <dd className="flex flex-wrap gap-x-6">
                {[
                  ...new Set([writeMac(hex, notation.id, false), writeMac(hex, notation.id, true)]),
                ].map((value) => (
                  <span key={value} className="inline-flex items-center gap-1 font-mono text-sm">
                    {value}
                    <CopyButton value={value} label={value} />
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </Section>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <ResultCard
          title="What the bits say"
          data={[
            {
              label: "Assigned by",
              value: info.isLocallyAdministered ? "Software (local)" : "Manufacturer (universal)",
              description: `U/L, the second lowest bit of the first octet, is ${firstOctet[6]}`,
            },
            {
              label: "Sent to",
              value: info.isBroadcast
                ? "Every device (broadcast)"
                : info.isMulticast
                  ? "A group (multicast)"
                  : "One device (unicast)",
              description: `I/G, the lowest bit of the first octet, is ${firstOctet[7]}`,
            },
            { label: "Vendor prefix", value: info.oui.toLowerCase() },
            { label: "Device part", value: info.nic.toLowerCase() },
            { label: "Binary", value: info.binary },
          ]}
        />
        {!info.isMulticast && (
          <ResultCard
            title="Made from this address"
            data={[
              {
                label: "IPv6 interface ID",
                value: info.modifiedEui64.toLowerCase(),
                description: "Modified EUI-64: ff:fe in the middle, U/L bit flipped",
              },
              {
                label: "IPv6 link-local",
                value: linkLocal,
                description: "Most phones and computers use a random one instead",
              },
              { label: "Solicited-node group", value: solicitedNodeMulticast(linkLocal) },
              {
                label: "EUI-64",
                value: writeMac(eui64(hex), "colon"),
                description: "Not flipped, the form LoRaWAN gateways use",
              },
              {
                label: "DHCP client ID",
                value:
                  `01${hex}`
                    .toLowerCase()
                    .match(/.{1,4}/g)
                    ?.join(".") ?? "",
                description: "As Cisco reservations want it: 01 for Ethernet, then the address",
              },
            ]}
          />
        )}
      </div>

      <p className="text-sm">
        <AppLink
          href={`/tools/oui-lookup/?q=${encodeURIComponent(colon)}`}
          className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          Find who made it
        </AppLink>
      </p>
    </div>
  )
}

function Many({ text, hexes }: { text: string; hexes: readonly string[] }) {
  const [{ format, letters, only }, setQuery] = useQueryStates(
    {
      format: parseAsStringLiteral(FORMATS).withDefault("colon"),
      letters: parseAsStringLiteral(CASES).withDefault("usual"),
      only: parseAsBoolean.withDefault(false),
    },
    { history: "replace" }
  )
  const onlyId = useId()
  const upper = letters === "usual" ? undefined : letters === "upper"
  const write = (hex: string) => writeMac(hex, format, upper)
  const output = only ? hexes.map(write).join("\n") : rewriteMacs(text, write)
  const notation = NOTATIONS.find(({ id }) => id === format) ?? NOTATIONS[0]
  const total = findMacs(text).length
  const repeats = total - hexes.length
  const sentence = `${hexes.length.toLocaleString("en-US")} addresses, written as ${write(hexes[0])}.`

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Answer spoken={sentence}>
          {hexes.length.toLocaleString("en-US")} addresses, written as{" "}
          <span className="font-mono">{write(hexes[0])}</span>.
        </Answer>
        {repeats > 0 && (
          <p className="text-muted-foreground text-sm">
            {repeats === 1
              ? "One is a repeat."
              : `${repeats.toLocaleString("en-US")} more are repeats.`}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <Field label="Notation" className="w-full sm:w-72">
          {(control) => (
            <Select
              value={format}
              onValueChange={(value) => void setQuery({ format: value as MacFormat })}
            >
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {NOTATIONS.map(({ id, label, seenIn }) => (
                  <SelectItem key={id} value={id}>
                    {label} ({seenIn.split(",")[0]})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Letters" className="w-full sm:w-52">
          {(control) => (
            <Select
              value={letters}
              onValueChange={(value) => void setQuery({ letters: value as (typeof CASES)[number] })}
            >
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="usual">
                  As usual ({notation.upper ? "upper" : "lower"})
                </SelectItem>
                <SelectItem value="lower">Lower case</SelectItem>
                <SelectItem value="upper">Upper case</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
        <div className="flex h-10 items-center gap-2">
          <Checkbox
            id={onlyId}
            checked={only}
            onCheckedChange={(value) => void setQuery({ only: value === true })}
          />
          <Label htmlFor={onlyId}>Only the addresses, no repeats</Label>
        </div>
      </div>

      <Section
        title={only ? "Addresses" : "Rewritten text"}
        aside={<CopyButton value={output} label="the result" />}
      >
        <pre
          tabIndex={0}
          aria-label="Result"
          className="focus-visible:ring-ring scrollbar-slim bg-muted max-h-[32rem] overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
        >
          {output}
        </pre>
      </Section>
    </div>
  )
}
