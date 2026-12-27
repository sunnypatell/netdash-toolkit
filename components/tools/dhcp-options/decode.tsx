"use client"

import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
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
import { OPTIONS, toHex, type Decoded, type DecodedOption } from "@/lib/dhcp-options"
import { PartsTable } from "./parts"

const EXAMPLES = [
  "f108c0a80a05c0a80a14",
  "option 121 hex 180a0a0ac0a80101",
  "350105 3604c0a80101 ff",
]

interface DecodeTabProps {
  text: string
  readAs: string
  error: string | null
  result: Decoded | null
  // what the paste sets besides, in words
  left?: string
  onText: (text: string) => void
  onReadAs: (code: string) => void
}

export function DecodeTab(props: DecodeTabProps) {
  const { text, readAs, error, result, left, onText, onReadAs } = props
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="grid max-w-4xl items-start gap-4 md:grid-cols-[1fr_16rem]">
          <Field
            label="Hex to read"
            hint="One option, a whole options field, a packet from Wireshark, or lines from a server config."
            error={error}
          >
            {(control) => (
              <Textarea
                {...control}
                value={text}
                onChange={(event) => onText(event.target.value)}
                placeholder="0104c0a8010a"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="max-h-72 min-h-24 font-mono break-all md:text-sm"
              />
            )}
          </Field>
          <Field label="Read it as">
            {(control) => (
              <Select value={readAs} onValueChange={onReadAs}>
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Work it out</SelectItem>
                  <SelectItem value="field">A list of options</SelectItem>
                  {OPTIONS.map((info) => (
                    <SelectItem key={info.code} value={String(info.code)}>
                      {info.code} {info.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        <Examples values={EXAMPLES} onPick={onText} className="[&_button]:break-all" />
      </div>

      {result ? (
        <DecodedResult result={result} left={left} />
      ) : (
        !error && <EmptyResult>Paste some hex and every option in it is named here.</EmptyResult>
      )}
    </div>
  )
}

const lower = (text: string) =>
  /^[A-Z][a-z]+(?![A-Za-z])/.test(text) ? text[0].toLowerCase() + text.slice(1) : text

export function describeDecoded({ options, how, packet }: Decoded): string {
  if (options.length === 0) return "Nothing here reads as a DHCP option."
  if (options.length === 1 && how !== "packet") {
    const [only] = options
    return `Option ${only.code}, ${lower(only.name)}: ${only.value}`
  }
  const message = options.find((item) => item.code === 53)?.value
  const holds = `${options.length} ${options.length === 1 ? "option" : "options"}`
  if (message && packet) return `A DHCP ${message} for ${packet.clientMac}, with ${holds}.`
  return message ? `A DHCP ${message} with ${holds}.` : `${holds}.`
}

function DecodedResult({ result, left }: { result: Decoded; left?: string }) {
  const { options, how, packet, problem } = result
  const sentence = describeDecoded(result)
  const single = options.length === 1 && how !== "packet"
  const problems = [
    ...(problem ? [{ id: "field", severity: "broken" as const, title: problem }] : []),
    ...options.flatMap((item) =>
      item.problem
        ? [
            {
              id: `option-${item.code}`,
              severity: "broken" as const,
              title: `Option ${item.code} does not fit its type.`,
              why: item.problem,
            },
          ]
        : []
    ),
  ]

  return (
    <>
      <div className="space-y-1">
        <Answer spoken={sentence} className="break-words">
          {sentence}
        </Answer>
        {how === "guess" && (
          <p className="text-muted-foreground text-sm">
            The option number was not in the paste, so this is a guess from the bytes. Choose
            another under Read it as if it looks wrong.
          </p>
        )}
        {left && <p className="text-muted-foreground text-sm break-words">{left}</p>}
      </div>

      {problems.length > 0 && <FindingList findings={problems} />}

      {packet && (
        <Facts
          items={[
            { label: "Client MAC", value: packet.clientMac, mono: true },
            { label: "Address offered", value: packet.offered ?? "None", mono: true },
            { label: "Next server", value: packet.server ?? "None", mono: true },
            { label: "Relay", value: packet.relay ?? "None, same network", mono: true },
          ]}
        />
      )}

      {single ? (
        <Section title="Byte by byte">
          <PartsTable parts={options[0].parts} />
        </Section>
      ) : (
        options.length > 0 && <OptionTable options={options} />
      )}
    </>
  )
}

function OptionTable({ options }: { options: readonly DecodedOption[] }) {
  return (
    <Section title="Options">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="text-right">Option</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Value</TableHead>
            <TableHead>
              <span className="sr-only">Copy</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {options.map((item) => (
            <TableRow key={item.code}>
              <TableCell className="text-right align-top font-mono">{item.code}</TableCell>
              <TableCell className="align-top whitespace-normal">{item.name}</TableCell>
              <TableCell className="align-top break-words whitespace-normal">
                {item.value}
                <span className="text-muted-foreground mt-0.5 block font-mono text-xs break-all">
                  {toHex(item.data, " ")}
                </span>
              </TableCell>
              <TableCell className="p-1 text-right align-top">
                <CopyButton value={toHex(item.data)} label={`option ${item.code} hex`} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
