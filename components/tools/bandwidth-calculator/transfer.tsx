import { AppLink } from "@/components/app-link"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ResultCard } from "@/components/ui/result-card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  COMMON_LINKS,
  MAX_OVERHEAD,
  OVERHEADS,
  explainOverhead,
  usableRate,
  type ReadField,
  type Transfer,
} from "@/lib/bandwidth"
import { formatBits, formatSize, formatSpeed } from "@/lib/data-units"
import { TransferAnswer, span } from "./answer"
import type { TransferFields } from "./index"

const EXAMPLES: Record<string, Partial<TransferFields>> = {
  "2.5 TB over 1 Gbps": { size: "2.5 TB", speed: "1 Gbps", time: "" },
  "500 GB in 8 hours": { size: "500 GB", speed: "", time: "8 hours" },
  "100 Mbps for a day": { size: "", speed: "100 Mbps", time: "1 day" },
  "4 TB, 10 Gbps, 1 hour": { size: "4 TB", speed: "10 Gbps", time: "1 hour" },
}

interface TransferPanelProps {
  fields: TransferFields
  onChange: (fields: Partial<TransferFields>) => void
  size: ReadField<number>
  speed: ReadField<number>
  time: ReadField<number>
  transfer: Transfer | null
}

export function TransferPanel({
  fields,
  onChange,
  size,
  speed,
  time,
  transfer,
}: TransferPanelProps) {
  // an empty field shows what was worked out for it
  const inputs = [
    {
      key: "size" as const,
      label: "Move this much",
      read: size,
      placeholder: transfer?.solved === "size" ? formatSize(transfer.bytes) : "2.5 TB",
    },
    {
      key: "speed" as const,
      label: "Over a line of",
      read: speed,
      placeholder: transfer?.solved === "speed" ? formatSpeed(transfer.bitsPerSecond) : "1 Gbps",
    },
    {
      key: "time" as const,
      label: "In this time",
      read: time,
      placeholder: transfer?.solved === "time" ? span(transfer.seconds) : "8 hours",
    },
  ]

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="grid max-w-4xl gap-4 sm:grid-cols-3">
          {inputs.map(({ key, label, read, placeholder }) => (
            <Field key={key} label={label} error={read.error} hint={read.note}>
              {(control) => (
                <Input
                  {...control}
                  value={fields[key]}
                  onChange={(event) => onChange({ [key]: event.target.value })}
                  placeholder={placeholder}
                  inputMode="text"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 font-mono md:text-sm"
                />
              )}
            </Field>
          ))}
        </div>
        <p className="text-muted-foreground text-sm">
          Leave one empty to work it out, or fill all three to see if it fits.
        </p>
        <Examples
          values={Object.keys(EXAMPLES)}
          onPick={(example) => onChange(EXAMPLES[example])}
          className="[&_button]:font-sans"
        />
      </div>

      {transfer ? (
        <TransferAnswer transfer={transfer} />
      ) : (
        <EmptyResult>Fill in any two of size, speed and time. The third appears here.</EmptyResult>
      )}

      <Overhead percent={fields.overhead} onChange={(overhead) => onChange({ overhead })} />

      {transfer && (
        <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
          <ResultCard title="In numbers" data={figures(transfer)} />
          <LinkTable transfer={transfer} overhead={fields.overhead} onChange={onChange} />
        </div>
      )}

      <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
        Sizes in MB and GB are powers of 1000, MiB and GiB powers of 1024. Line speeds always count
        bits in thousands.{" "}
        <AppLink
          href={`/tools/data-unit-converter/?${new URLSearchParams({ q: fields.speed || "1 Gbps" })}`}
          className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          Convert between them
        </AppLink>
        .
      </p>
    </div>
  )
}

const CUSTOM = "custom"

function Overhead({ percent, onChange }: { percent: number; onChange: (percent: number) => void }) {
  const preset = OVERHEADS.find((item) => item.percent === percent)
  return (
    <div className="max-w-4xl space-y-2">
      <div className="grid gap-4 sm:grid-cols-[1fr_2fr] sm:items-end">
        <Field label="Overhead">
          {(control) => (
            <Select
              value={preset?.id ?? CUSTOM}
              onValueChange={(id) => {
                const next = OVERHEADS.find((item) => item.id === id)
                if (next) onChange(next.percent)
              }}
            >
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OVERHEADS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
                {!preset && <SelectItem value={CUSTOM}>Custom</SelectItem>}
              </SelectContent>
            </Select>
          )}
        </Field>
        <div className="flex h-10 items-center gap-4">
          <Slider
            value={[Math.min(percent, MAX_OVERHEAD)]}
            onValueChange={([value]) => onChange(value)}
            max={MAX_OVERHEAD}
            step={0.1}
            aria-label="Overhead percent"
          />
          <span className="tabular w-14 shrink-0 text-right font-mono text-sm">{percent}%</span>
        </div>
      </div>
      <p className="text-muted-foreground text-sm text-pretty">{explainOverhead(percent)}</p>
    </div>
  )
}

const bytesPerSecond = (bitsPerSecond: number, base: "decimal" | "binary") =>
  formatBits(bitsPerSecond, { kind: "byte", base, rate: true })

function figures(transfer: Transfer) {
  const { bytes, bitsPerSecond, usableBitsPerSecond, seconds } = transfer
  return [
    {
      label: "Size",
      value: formatSize(bytes),
      description: `${formatSize(bytes, "binary")}, the figure Windows shows as ${formatSize(bytes, "binary").replace("iB", "B")}`,
    },
    {
      label: "Line speed",
      value: formatSpeed(bitsPerSecond),
      description: `${bytesPerSecond(bitsPerSecond, "decimal")} before overhead`,
    },
    {
      label: "Left for your data",
      value: formatSpeed(usableBitsPerSecond),
      description: `${bytesPerSecond(usableBitsPerSecond, "decimal")}, or ${bytesPerSecond(usableBitsPerSecond, "binary")}`,
    },
    {
      label: "Time",
      value: span(seconds),
      description: `${seconds.toLocaleString("en-US", { maximumFractionDigits: seconds < 100 ? 3 : 0 })} seconds`,
    },
  ]
}

function LinkTable({
  transfer,
  overhead,
  onChange,
}: {
  transfer: Transfer
  overhead: number
  onChange: (fields: Partial<TransferFields>) => void
}) {
  const { solved, bytes, seconds, allowedSeconds } = transfer
  const bySize = solved === "size"
  const limit = solved === "speed" ? seconds : allowedSeconds

  return (
    <Section
      title="On common links"
      description="Wired links use the overhead above. Wi-Fi rows assume two streams and 60% of the link rate, an estimate."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Link</TableHead>
            <TableHead className="text-right">Speed</TableHead>
            <TableHead className="text-right">
              {bySize ? `Moves in ${span(seconds)}` : `Time for ${formatSize(bytes)}`}
            </TableHead>
            {limit !== null && <TableHead>Within {span(limit)}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {COMMON_LINKS.map((link) => {
            const rate = usableRate(link, overhead)
            const time = (bytes * 8) / rate
            return (
              <TableRow key={link.name}>
                <TableCell className="py-1 whitespace-normal">
                  <button
                    type="button"
                    onClick={() => onChange({ speed: formatSpeed(link.bitsPerSecond) })}
                    className="text-link focus-visible:ring-ring min-h-8 min-w-24 rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {link.name}
                  </button>
                </TableCell>
                <TableCell className="tabular text-right font-mono">
                  {formatSpeed(link.bitsPerSecond)}
                </TableCell>
                <TableCell className="tabular text-right font-mono">
                  {bySize ? formatSize((rate * seconds) / 8) : span(time)}
                </TableCell>
                {limit !== null && (
                  <TableCell className={time <= limit ? "" : "text-muted-foreground"}>
                    {time <= limit ? "Fits" : "Too slow"}
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}
