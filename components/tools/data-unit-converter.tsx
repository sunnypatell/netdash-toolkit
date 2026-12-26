"use client"

import { parseAsString, useQueryStates } from "nuqs"
import { HardDrive } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  BINARY_UNITS,
  DECIMAL_UNITS,
  convertAll,
  exactString,
  formatBits,
  parseQuantity,
  rateSymbol,
  type Conversion,
  type DataUnit,
  type Quantity,
} from "@/lib/data-units"

const DEFAULT = "1.5 TiB"
const EXAMPLES = ["100 Mbps", "4.7 GB", "1 TB", "10 Gbps", "512 MiB", "2 TB/day"]

export function DataUnitConverter() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links saved before value and unit became one field
      value: parseAsString,
      unit: parseAsString,
    },
    { history: "replace" }
  )
  const legacy =
    query.value === null && query.unit === null
      ? null
      : `${query.value ?? "100"} ${query.unit ?? "MB"}`
  const text = query.q ?? legacy ?? DEFAULT
  const setText = (q: string) => void setQuery({ q, value: null, unit: null })

  const parsed = text.trim() ? parseQuantity(text) : null
  const quantity = parsed?.ok ? parsed.value : null
  const conversions = quantity && convertAll(quantity.bits, "bit")
  const symbolOf = (unit: DataUnit) => (quantity?.rate ? rateSymbol(unit) : unit.symbol)
  const rows = conversions?.map(({ unit, value }) => [symbolOf(unit), exactString(value)]) ?? []
  const sentence = quantity && describe(quantity)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={HardDrive}
        title="Data Unit Converter"
        description="Any size or speed in bits and bytes, by the thousand and by 1024"
        actions={
          <ExportMenu
            name="data-units"
            disabled={!conversions}
            formats={[
              csvFormat(() => toCsv(["Unit", "Value"], rows)),
              jsonFormat(() => ({ input: quantity?.label, values: Object.fromEntries(rows) })),
            ]}
          />
        }
      />

      <div className="space-y-2">
        <Field
          label="Size or speed"
          error={parsed && !parsed.ok ? parsed.error : null}
          hint={quantity?.note}
          className="max-w-md"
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
      </div>

      {quantity && conversions && sentence && (
        <div className="space-y-8">
          <div className="space-y-1">
            <Answer spoken={sentence.join(" ")}>
              <strong className="tabular">{quantity.label}</strong> {sentence[1]}
            </Answer>
            {quantity.rate && (
              <p className="text-muted-foreground text-sm">
                <AppLink
                  href={`/tools/bandwidth-calculator/?${new URLSearchParams({ size: "100 GB", speed: formatBits(quantity.bits, { kind: "bit", rate: true }), overhead: "5.1" })}`}
                  className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                >
                  See how long a file takes at this speed
                </AppLink>
              </p>
            )}
          </div>

          <Section title="In every unit" description="The copy button takes the unrounded figure.">
            <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
              {UNIT_GROUPS.map(({ heading, units }) => (
                <UnitList
                  key={heading}
                  heading={heading}
                  conversions={conversions.filter(({ unit }) => units.includes(unit))}
                  symbolOf={symbolOf}
                />
              ))}
            </div>
          </Section>
        </div>
      )}

      <Explanation />
    </div>
  )
}

function describe({ bits, rate, label }: Quantity): [string, string] {
  if (!rate) {
    const decimal = formatBits(bits, { kind: "byte" })
    const binary = formatBits(bits, { kind: "byte", base: "binary" })
    const other = [decimal, binary].filter((value) => value !== label)
    return [label, `is ${other.join(", or ")}, or ${formatBits(bits, { kind: "bit" })}.`]
  }
  const speed = formatBits(bits, { kind: "bit", rate: true })
  const moved = (seconds: number) => formatBits(bits * seconds, { kind: "byte" })
  return [
    label,
    `${speed === label ? "" : `is ${speed} and `}moves ${moved(1)} a second, ${moved(3600)} an hour, ${moved(86400)} a day.`,
  ]
}

const UNIT_GROUPS = [
  { heading: "Bytes, by the thousand", units: DECIMAL_UNITS.filter(({ kind }) => kind === "byte") },
  { heading: "Bits, by the thousand", units: DECIMAL_UNITS.filter(({ kind }) => kind === "bit") },
  { heading: "Bytes, by 1024", units: BINARY_UNITS.filter(({ kind }) => kind === "byte") },
  { heading: "Bits, by 1024", units: BINARY_UNITS.filter(({ kind }) => kind === "bit") },
]

function UnitList({
  heading,
  conversions,
  symbolOf,
}: {
  heading: string
  conversions: readonly Conversion[]
  symbolOf: (unit: DataUnit) => string
}) {
  return (
    <div className="min-w-0">
      <h3 className="border-b pb-2 text-sm font-medium">{heading}</h3>
      <ul className="divide-y text-sm">
        {conversions.map(({ unit, value, display }) => (
          <li key={unit.id} className="flex items-center justify-between gap-2 py-0.5">
            <span className="tabular min-w-0 font-mono wrap-anywhere">
              <span>{display}</span> <span className="text-muted-foreground">{symbolOf(unit)}</span>
            </span>
            <CopyButton
              value={exactString(value)}
              label={`value in ${symbolOf(unit)}`}
              className="-mr-2"
            />
          </li>
        ))}
      </ul>
    </div>
  )
}

const GAPS = ["k", "M", "G", "T", "P", "E"].map((prefix, index) => {
  const thousand = 1000 ** (index + 1)
  return {
    prefix,
    binary: `${prefix.toUpperCase()}iB`,
    gap: `${((1024 ** (index + 1) / thousand - 1) * 100).toFixed(1)}%`,
  }
})

function Explanation() {
  return (
    <Section title="Why the numbers differ">
      <dl className="grid max-w-5xl gap-x-10 gap-y-4 text-sm md:grid-cols-2">
        <div className="space-y-1">
          <dt className="font-medium">Bits or bytes: a factor of 8</dt>
          <dd className="text-muted-foreground text-pretty">
            Networks count bits, files count bytes, and a byte is 8 bits. A 100 Mbps line moves at
            most 12.5 MB a second. A small b means bits, a capital B bytes, which is why this page
            spells out Mbit.
          </dd>
        </div>
        <div className="space-y-1">
          <dt className="font-medium">1000 or 1024: a gap that grows</dt>
          <dd className="text-muted-foreground text-pretty">
            MB, GB and TB are powers of 1000; MiB, GiB and TiB are powers of 1024. Drive makers and
            macOS use the first. Windows counts the second but writes GB, so a 1 TB drive shows as
            931 GB.
          </dd>
        </div>
      </dl>
      <p className="text-muted-foreground flex flex-wrap gap-x-5 gap-y-1 text-sm">
        How much larger the 1024 unit is:
        {GAPS.map(({ prefix, binary, gap }) => (
          <span key={prefix} className="tabular text-foreground font-mono whitespace-nowrap">
            {binary} {gap}
          </span>
        ))}
      </p>
    </Section>
  )
}
