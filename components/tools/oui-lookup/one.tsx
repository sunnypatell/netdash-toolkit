"use client"

import { AppLink } from "@/components/app-link"
import { LoadingRows } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { ResultCard } from "@/components/ui/result-card"
import { formatPrefix, isGroup, isLocal } from "@/lib/oui/describe"
import { blockName, blockRange } from "@/lib/oui/lookup"
import type { Row } from "./row"

const LINK =
  "text-link focus-visible:ring-ring inline-flex min-h-6 items-center rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

export function OneAddress({ row, onVendor }: { row: Row; onVendor: (name: string) => void }) {
  const { address, reading, registration, entry } = row
  if (!reading) return row.pending ? <LoadingRows rows={3} label="Finding the vendor" /> : null

  // an empty address sits in a real block, and showing its owner would suggest a device
  const placeholder = reading.use?.kind === "placeholder"
  const assigned = registration?.status === "assigned" && !placeholder ? registration : null
  const range = assigned && blockRange(assigned.prefix)
  const whole = entry.hex.length === 12

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Answer spoken={`${address} ${reading.verdict}`}>
          <strong className="font-mono">{address}</strong> {reading.verdict}
        </Answer>
        {reading.detail && (
          <p className="text-muted-foreground max-w-3xl text-sm text-pretty">{reading.detail}</p>
        )}
      </div>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        {assigned && range && (
          <ResultCard
            title="Block"
            data={[
              { label: "Registered to", value: assigned.name },
              ...(row.country ? [{ label: "Country", value: row.country }] : []),
              { label: "Prefix", value: `${formatPrefix(assigned.prefix)}/${assigned.bits}` },
              { label: "Block type", value: blockName(assigned.prefix) },
              { label: "First address", value: formatPrefix(range.first) },
              { label: "Last address", value: formatPrefix(range.last) },
              { label: "Addresses", value: range.size.toLocaleString("en-US") },
            ]}
          />
        )}
        <ResultCard
          title="Address"
          data={[
            {
              label: "Assigned by",
              value: placeholder
                ? "Nobody"
                : isLocal(entry.hex)
                  ? "Software (local bit set)"
                  : reading.use || isGroup(entry.hex)
                    ? "The owner of the block"
                    : "The manufacturer",
            },
            {
              label: "Sent to",
              value: placeholder
                ? "Nobody"
                : entry.hex === "FFFFFFFFFFFF"
                  ? "Every device (broadcast)"
                  : isGroup(entry.hex)
                    ? "A group (multicast)"
                    : "One device (unicast)",
            },
            ...(entry.ip ? [{ label: "IP on the same line", value: entry.ip }] : []),
            ...(entry.where ? [{ label: "Interface on the same line", value: entry.where }] : []),
          ]}
        />
      </div>

      <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {assigned && (
          <button type="button" className={LINK} onClick={() => onVendor(assigned.name)}>
            All prefixes of {assigned.name}
          </button>
        )}
        {whole && (
          <AppLink className={LINK} href={`/tools/mac-formatter/?q=${encodeURIComponent(address)}`}>
            Write it in another format
          </AppLink>
        )}
      </p>
    </div>
  )
}
