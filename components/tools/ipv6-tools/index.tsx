"use client"

import { parseAsString, useQueryStates } from "nuqs"
import { Globe } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  describeIPv6,
  eui64Address,
  lengthOf,
  linkLocalFromMac,
  readIPv6Input,
  type IPv6Input,
} from "@/lib/ipv6-address"
import { fieldLabel } from "@/lib/projects/field-label"
import { factText } from "@/lib/projects/saved-report"
import { AddressReport, addressAnswer } from "./address"
import { MacReport, macSentence } from "./mac"

const DEFAULT = "2001:db8:0:1:211:22ff:fe33:4455/64"
const EXAMPLES = [
  "2001:db8::/48",
  "00:11:22:33:44:55",
  "2001:0:4136:e378:8000:63bf:3fff:fdd2",
  "ff02::1:2",
]

export function IPv6Tools() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links saved when address, length and mac were three fields
      ip6: parseAsString,
      prefix: parseAsString,
      mac: parseAsString,
      tab: parseAsString,
    },
    { history: "replace" }
  )
  const text = query.q ?? legacyText(query) ?? DEFAULT
  const setText = (q: string) => void setQuery({ q, ip6: null, prefix: null, mac: null, tab: null })

  const input = text.trim() ? readIPv6Input(text) : null
  const good = input?.ok ? input : null

  const newPrefix = async () => {
    const { randomUla } = await import("@/lib/random-gen")
    setText(randomUla())
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Globe}
        title="IPv6 Tools"
        description="What an IPv6 address, prefix or MAC address is, bit by bit"
        actions={
          <>
            <ExportMenu
              name="ipv6"
              disabled={!good}
              formats={[
                csvFormat(() => toCsv(["Property", "Value"], Object.entries(record(good!)))),
                jsonFormat(() => record(good!)),
              ]}
            />
            {good && (
              <SaveReport
                {...answerOf(good)}
                text={() =>
                  factText(
                    Object.entries(record(good))
                      // the expanded address has these already
                      .filter(([key]) => !key.startsWith("bits "))
                      .map(([key, value]) => [fieldLabel(key), value])
                  )
                }
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="IPv6 address, prefix or MAC"
          hint="Add a MAC address after a prefix to see the address it makes there."
          error={input && !input.ok ? input.error : null}
          className="max-w-2xl"
        >
          {(control) => (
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
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setText} />
        <Button type="button" variant="outline" onClick={() => void newPrefix()}>
          Make a private /48 (ULA)
        </Button>
      </div>

      {!input && (
        <EmptyResult>
          Paste an address to see what it is and what it carries, a prefix to plan its subnets, or a
          MAC address to see the IPv6 addresses made from it.
        </EmptyResult>
      )}
      {good?.address && <AddressReport key={text} address={good.address} mac={good.mac} />}
      {good && !good.address && good.mac && <MacReport mac={good.mac} />}

      <p className="text-muted-foreground text-sm">
        Every block, multicast group and prefix length is in the{" "}
        <AppLink
          href="/tools/ipv6-reference/"
          className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          IPv6 reference
        </AppLink>
        .
      </p>
    </div>
  )
}

function answerOf({ address, mac }: IPv6Input): { name: string; summary: string } {
  const { subject, sentence } = address
    ? addressAnswer(address)
    : { subject: mac!.colon.toLowerCase(), sentence: macSentence(mac!) }
  return { name: subject, summary: `${subject} ${sentence}` }
}

function legacyText(query: Record<"ip6" | "prefix" | "mac", string | null>): string | null {
  const { ip6, prefix, mac } = query
  if (ip6 === null && prefix === null && mac === null) return null
  const address = ip6 ?? (mac === null || prefix !== null ? "2001:db8::1" : "")
  return `${address}${address && prefix !== null ? `/${prefix}` : ""} ${mac ?? ""}`.trim()
}

function record({ address, mac }: IPv6Input): Record<string, string> {
  // no device makes an address from a group mac
  const device = mac && !mac.isMulticast ? mac : null
  const fromMac: Record<string, string> = {
    ...(mac ? { mac: mac.colon.toLowerCase() } : {}),
    ...(device ? { linkLocal: linkLocalFromMac(device.colon) } : {}),
  }
  if (!address) return fromMac
  const report = describeIPv6(address.text, lengthOf(address))
  return {
    compressed: report.compressed,
    expanded: report.expanded,
    type: report.kind.name,
    block: report.kind.range,
    source: report.kind.rfc,
    scope: report.scope,
    routed: report.routable,
    reverseName: report.reverse,
    ...(report.solicitedNode ? { solicitedNode: report.solicitedNode } : {}),
    ...(report.interfaceId ? { interfaceId: report.interfaceId.kind } : {}),
    ...(report.interfaceId?.mac ? { madeFromMac: report.interfaceId.mac } : {}),
    ...Object.fromEntries(report.embedded.map((item) => [item.label, item.address])),
    ...Object.fromEntries(
      report.parts.map((part) => [`bits ${part.from}-${part.to - 1}`, part.hex])
    ),
    ...fromMac,
    ...(device && (address.prefix ?? 64) <= 64
      ? { addressFromMac: eui64Address(address.text, device.colon, address.prefix ?? 64) }
      : {}),
  }
}

export default IPv6Tools
