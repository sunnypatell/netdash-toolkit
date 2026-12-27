"use client"

import { FindingList } from "@/components/net/findings"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import {
  OPTIONS,
  VENDORS,
  VENDOR_IDS,
  decodeOption,
  optionInfo,
  toHex,
  type Encoded,
  type Outcome,
  type VendorId,
} from "@/lib/dhcp-options"
import { SERVERS, SERVER_IDS, type ServerId } from "@/lib/dhcp-servers"
import { CodeBlock, PartsTable } from "./parts"

export const JOB_IDS = ["devices", "routes", "search", "boot", "list"] as const
type JobId = (typeof JOB_IDS)[number]

interface Job {
  label: string
  field: string
  example: string
  hint: string
}

export const JOBS: Record<JobId, Job> = {
  devices: { label: "Point devices at a controller (43, 138)", field: "", example: "", hint: "" },
  routes: {
    label: "Push static routes (121, 249)",
    field: "Routes",
    example: "10.0.0.0/8 via 192.168.1.1\n0.0.0.0/0 via 192.168.1.254",
    hint: "One per line. A Cisco ip route line works too.",
  },
  search: {
    label: "DNS search list (119)",
    field: "Domains to search",
    example: "corp.example.com, example.com",
    hint: "In the order clients should try them.",
  },
  boot: {
    label: "Network boot and phones (66, 67, 150)",
    field: "TFTP server",
    example: "10.0.0.5",
    hint: "A name, or one or more addresses.",
  },
  list: {
    label: "Any other option by number",
    field: "Options",
    example: "42 192.168.1.5\n26 1400",
    hint: "One per line: the option number, then its value. Start raw bytes with 0x.",
  },
}

interface EncodeTabProps {
  job: JobId
  vendor: VendorId
  value: string
  file: string
  server: ServerId
  isSecret: boolean
  heldBack: boolean
  encoded: Outcome<Encoded>
  onJob: (job: JobId) => void
  onVendor: (vendor: VendorId) => void
  onValue: (value: string) => void
  onFile: (file: string) => void
  onServer: (server: ServerId) => void
}

const mono = {
  autoCapitalize: "none",
  autoComplete: "off",
  autoCorrect: "off",
  spellCheck: false,
} as const

export function EncodeTab(props: EncodeTabProps) {
  const { job, vendor, value, encoded, isSecret } = props
  const text = job === "devices" ? VENDORS[vendor] : JOBS[job]
  const multiline =
    job === "routes" || job === "list" || (job === "devices" && vendor === "generic")

  return (
    <div className="space-y-8" data-not-in-link={props.heldBack || undefined}>
      <div className="grid max-w-4xl gap-4 sm:grid-cols-2">
        <Field label="What do you need" className={job === "devices" ? "" : "sm:col-span-2"}>
          {(control) => (
            <Select value={job} onValueChange={(next) => props.onJob(next as JobId)}>
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JOB_IDS.map((id) => (
                  <SelectItem key={id} value={id}>
                    {JOBS[id].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        {job === "devices" && (
          <Field label="Device">
            {(control) => (
              <Select value={vendor} onValueChange={(next) => props.onVendor(next as VendorId)}>
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VENDOR_IDS.map((id) => (
                    <SelectItem key={id} value={id}>
                      {VENDORS[id].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
        <Field
          label={text.field}
          hint={isSecret ? `${text.hint} It holds a key, so it stays out of the link.` : text.hint}
          error={encoded.ok ? null : encoded.error}
          className={job === "boot" ? "" : "sm:col-span-2"}
        >
          {(control) =>
            multiline ? (
              <Textarea
                {...control}
                {...mono}
                value={value}
                onChange={(event) => props.onValue(event.target.value)}
                className="min-h-24 font-mono md:text-sm"
              />
            ) : (
              <Input
                {...control}
                {...mono}
                value={value}
                onChange={(event) => props.onValue(event.target.value)}
                className="h-10 font-mono md:text-sm"
              />
            )
          }
        </Field>
        {job === "boot" && (
          <Field label="Boot file" hint="Path on the TFTP server. Leave blank to skip option 67.">
            {(control) => (
              <Input
                {...control}
                {...mono}
                value={props.file}
                onChange={(event) => props.onFile(event.target.value)}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
        )}
      </div>

      {encoded.ok && (
        <EncodedResult encoded={encoded.value} server={props.server} onServer={props.onServer} />
      )}

      {job === "list" && (
        <Section
          title="Option numbers"
          description="Pick one to add it to the list with a sample value."
        >
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-x-6">
            {OPTIONS.filter((info) => info.example).map((info) => (
              <button
                key={info.code}
                type="button"
                onClick={() =>
                  props.onValue(`${value.trimEnd()}\n${info.code} ${info.example}`.trim())
                }
                className="hover:bg-muted focus-visible:ring-ring flex min-h-9 items-center gap-3 rounded-sm px-1 text-left text-sm outline-none focus-visible:ring-2"
              >
                <span className="text-link w-8 shrink-0 text-right font-mono">{info.code}</span>
                {info.name}
              </button>
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}

export const spokenFor = (encoded: Encoded): string =>
  encoded.options.length === 1
    ? `${sentenceFor(encoded)} ${toHex(encoded.options[0].data)}`
    : sentenceFor(encoded)

function sentenceFor({ options }: Encoded): string {
  if (options.length === 1) {
    const [only] = options
    return `Option ${only.code} is ${only.data.length} ${only.data.length === 1 ? "byte" : "bytes"}:`
  }
  const codes = options.map((item) => item.code)
  return `Options ${codes.slice(0, -1).join(", ")} and ${codes.at(-1)} are ready to paste.`
}

function EncodedResult({
  encoded,
  server,
  onServer,
}: {
  encoded: Encoded
  server: ServerId
  onServer: (server: ServerId) => void
}) {
  const { options, notes } = encoded
  const sentence = sentenceFor(encoded)
  const hex = toHex(options[0].data)
  const single = options.length === 1
  const { label, render, note } = SERVERS[server]
  const serverNote = note?.(encoded)

  return (
    <>
      <Answer spoken={spokenFor(encoded)}>
        {sentence}
        {single && (
          <span className="flex items-start gap-1">
            <strong className="min-w-0 font-mono break-all">{hex}</strong>
            <CopyButton value={hex} label={`option ${options[0].code} hex`} />
          </span>
        )}
      </Answer>

      {notes.some((item) => item.severity === "risk") && (
        <FindingList findings={notes.filter((item) => item.severity === "risk")} />
      )}

      <Section title="Configuration">
        <Field label="DHCP server" className="max-w-xs">
          {(control) => (
            <Select value={server} onValueChange={(next) => onServer(next as ServerId)}>
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SERVER_IDS.map((id) => (
                  <SelectItem key={id} value={id}>
                    {SERVERS[id].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <CodeBlock text={render(encoded)} label={`${label} configuration`} />
        {serverNote && <p className="text-muted-foreground text-sm text-pretty">{serverNote}</p>}
      </Section>

      {!single && (
        <Section title="Option values">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Option</TableHead>
                <TableHead>Hex</TableHead>
                <TableHead className="text-right">Bytes</TableHead>
                <TableHead>
                  <span className="sr-only">Copy</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {options.map((item) => (
                <TableRow key={item.code}>
                  <TableCell className="align-top whitespace-normal">
                    <span className="font-mono">{item.code}</span> {optionInfo(item.code).name}
                  </TableCell>
                  <TableCell className="align-top font-mono text-xs break-all whitespace-normal">
                    {toHex(item.data)}
                  </TableCell>
                  <TableCell className="tabular text-right align-top">{item.data.length}</TableCell>
                  <TableCell className="p-1 text-right align-top">
                    <CopyButton value={toHex(item.data)} label={`option ${item.code} hex`} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      <Section title="What the bytes say">
        <PartsTable
          parts={options
            // 249 repeats 121 byte for byte
            .filter((item) => item.code !== 249 || single)
            .flatMap((item) => decodeOption(item.code, item.data).parts)}
        />
      </Section>

      {notes.some((item) => item.severity !== "risk") && (
        <Section title="Before you roll it out">
          <FindingList findings={notes.filter((item) => item.severity !== "risk")} />
        </Section>
      )}
    </>
  )
}
