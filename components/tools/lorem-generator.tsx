"use client"

import { useId, useMemo, useState } from "react"
import { parseAsBoolean, parseAsInteger, parseAsStringLiteral, useQueryStates } from "nuqs"
import { FileText, RefreshCw } from "lucide-react"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToolHeader } from "@/components/ui/tool-header"
import { TEXT_KINDS, describeText, isProse, makeText, type TextKind } from "@/lib/sample-data"
import { cn } from "@/lib/utils"

const KINDS = Object.keys(TEXT_KINDS) as TextKind[]
const GROUPS = [
  { label: "Placeholder text", kinds: KINDS.filter((kind) => isProse(kind)) },
  { label: "Network sample data", kinds: KINDS.filter((kind) => !isProse(kind)) },
]

export function LoremGenerator() {
  const id = useId()
  // the seed is in the address, so a link opens the same text
  const [query, setQuery] = useQueryStates(
    {
      mode: parseAsStringLiteral(KINDS).withDefault("paragraphs"),
      count: parseAsInteger.withDefault(TEXT_KINDS.paragraphs.start),
      classic: parseAsBoolean.withDefault(true),
      seed: parseAsInteger.withDefault(1),
    },
    { history: "replace" }
  )
  // what is in the box while it is not a usable number
  const [draft, setDraft] = useState<string | null>(null)
  const { mode, classic, seed } = query
  const { max, start, many, note } = TEXT_KINDS[mode]
  const count = Math.min(Math.max(query.count, 1), max)
  const text = useMemo(() => makeText(mode, count, seed, classic), [mode, count, seed, classic])
  const said = describeText(mode, count, text)
  const [lead, ...rest] = said.split(", ")
  const outside = draft !== null || count !== query.count

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileText}
        title="Lorem Ipsum Generator"
        description="Make placeholder text, or sample host names, addresses and log lines that belong to no one"
        actions={
          <ExportMenu
            name={isProse(mode) ? "lorem-ipsum" : `sample-${mode}`}
            formats={[
              { label: "Text", extension: "txt", mime: "text/plain", build: () => `${text}\n` },
            ]}
          />
        }
      />

      <div className="flex flex-wrap items-start gap-4">
        <Field label="What to make" className="w-full sm:w-60">
          {(control) => (
            <Select
              value={mode}
              onValueChange={(next) => {
                const kind = next as TextKind
                setDraft(null)
                void setQuery({ mode: kind, count: TEXT_KINDS[kind].start })
              }}
            >
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {GROUPS.map((group) => (
                  <SelectGroup key={group.label}>
                    <SelectLabel>{group.label}</SelectLabel>
                    {group.kinds.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {TEXT_KINDS[kind].label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field
          label="How many"
          error={outside ? `Use a whole number from 1 to ${max}, such as ${start}.` : null}
          className="w-full sm:w-40"
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              inputMode="numeric"
              min={1}
              max={max}
              value={draft ?? String(query.count)}
              onChange={(event) => {
                const typed = event.target.value
                const next = Number(typed)
                const good = typed !== "" && Number.isInteger(next) && next >= 1 && next <= max
                setDraft(good ? null : typed)
                if (good) void setQuery({ count: next })
              }}
            />
          )}
        </Field>
        <Button
          type="button"
          className="sm:mt-5"
          onClick={() => void setQuery({ seed: Math.floor(Math.random() * 1_000_000) })}
        >
          <RefreshCw aria-hidden="true" />
          Generate again
        </Button>
        {isProse(mode) && (
          <Label
            htmlFor={`${id}-classic`}
            className="min-h-9 w-full gap-2 font-normal sm:mt-5 sm:w-auto"
          >
            <Checkbox
              id={`${id}-classic`}
              checked={classic}
              onCheckedChange={(on) => void setQuery({ classic: on === true })}
            />
            Start with &quot;Lorem ipsum&quot;
          </Label>
        )}
      </div>

      <div className="space-y-3">
        <Answer spoken={said}>
          <strong>{lead}</strong>, {rest.join(", ")}
        </Answer>
        {note && <p className="text-muted-foreground max-w-3xl text-sm text-pretty">{note}</p>}
        <div
          className={cn("bg-muted flex items-start gap-2 rounded-md", isProse(mode) && "max-w-3xl")}
        >
          <div
            tabIndex={0}
            role="region"
            aria-label={`Generated ${many}`}
            className={cn(
              "focus-visible:ring-ring scrollbar-slim max-h-[28rem] min-w-0 flex-1 overflow-auto rounded-md px-4 py-3 outline-none focus-visible:ring-2",
              isProse(mode)
                ? "text-sm leading-relaxed whitespace-pre-line"
                : "font-mono text-xs leading-relaxed whitespace-pre"
            )}
          >
            {text}
          </div>
          <CopyButton value={text} label={many} className="m-1 ml-auto" />
        </div>
      </div>
    </div>
  )
}
