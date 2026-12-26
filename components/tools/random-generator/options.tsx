"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { NOTATIONS, writeMac, type MacFormat } from "@/lib/mac-format"
import type { MacKind, UuidStyle } from "@/lib/random-gen"

const SAMPLE_MAC = "001A2B3C4D5E"

const MAC_KIND_LABELS: Array<{ id: MacKind; label: string }> = [
  { id: "local", label: "Set by software, safe in a lab" },
  { id: "universal", label: "Looks like a manufacturer's" },
  { id: "multicast", label: "Multicast group" },
  { id: "any", label: "Any 48 bits" },
]

const UUID_STYLE_LABELS: Array<{ id: UuidStyle; label: string }> = [
  { id: "plain", label: "Lower case with hyphens" },
  { id: "upper", label: "Upper case" },
  { id: "bare", label: "No hyphens" },
  { id: "braces", label: "In braces, for the Windows registry" },
  { id: "urn", label: "urn:uuid:" },
]

interface ChooseProps<T extends string> {
  label: string
  value: T
  options: ReadonlyArray<{ id: T; label: string }>
  hint?: string
  disabled?: boolean
  onChange: (value: T) => void
}

export function Choose<T extends string>({
  label,
  value,
  options,
  hint,
  disabled,
  onChange,
}: ChooseProps<T>) {
  return (
    <Field label={label} hint={hint}>
      {(control) => (
        <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger {...control} className="data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}

interface TextProps {
  label: string
  value: string
  placeholder: string
  examples: readonly string[]
  hint?: string
  error?: string | null
  onChange: (value: string) => void
}

export function SourceText({
  label,
  value,
  placeholder,
  examples,
  hint,
  error,
  onChange,
}: TextProps) {
  return (
    <div className="max-w-2xl space-y-2">
      <Field label={label} hint={hint} error={error}>
        {(control) => (
          <Input
            {...control}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 font-mono md:text-sm"
          />
        )}
      </Field>
      <Examples values={examples} onPick={onChange} />
    </div>
  )
}

export interface MacChoice {
  kind: MacKind
  prefix: string
  format: MacFormat
  upper: boolean
}

export function MacOptionsForm({
  value,
  error,
  onChange,
}: {
  value: MacChoice
  error: string | null
  onChange: (next: Partial<MacChoice>) => void
}) {
  const fixed = value.prefix.trim() !== ""
  return (
    <div className="grid max-w-4xl gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Start with" hint="A vendor prefix, or empty." error={error}>
        {(control) => (
          <Input
            {...control}
            value={value.prefix}
            onChange={(event) => onChange({ prefix: event.target.value })}
            placeholder="00:50:56"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            className="h-10 font-mono md:text-sm"
          />
        )}
      </Field>
      <Choose
        label="Kind"
        value={value.kind}
        options={MAC_KIND_LABELS}
        disabled={fixed}
        hint={fixed ? "The prefix decides this." : undefined}
        onChange={(kind) => onChange({ kind })}
      />
      <div className="space-y-2">
        <Choose
          label="Notation"
          value={value.format}
          options={NOTATIONS.map(({ id }) => ({
            id,
            label: writeMac(SAMPLE_MAC, id, value.upper),
          }))}
          onChange={(format) => onChange({ format })}
        />
        <div className="flex min-h-6 items-center gap-2">
          <Checkbox
            id="random-mac-upper"
            checked={value.upper}
            onCheckedChange={(checked) => onChange({ upper: checked === true })}
          />
          <Label htmlFor="random-mac-upper" className="font-normal">
            Upper case
          </Label>
        </div>
      </div>
    </div>
  )
}

export function UuidOptionsForm({
  version,
  style,
  onChange,
}: {
  version: "4" | "7"
  style: UuidStyle
  onChange: (next: { uuid?: "4" | "7"; uuidStyle?: UuidStyle }) => void
}) {
  return (
    <div className="grid max-w-2xl gap-x-6 gap-y-4 sm:grid-cols-2">
      <Choose
        label="Version"
        value={version}
        options={[
          { id: "4", label: "4, all random" },
          { id: "7", label: "7, sorts by time" },
        ]}
        hint={version === "7" ? "Anyone can read the creation time from it." : undefined}
        onChange={(uuid) => onChange({ uuid })}
      />
      <Choose
        label="Written as"
        value={style}
        options={UUID_STYLE_LABELS}
        onChange={(uuidStyle) => onChange({ uuidStyle })}
      />
    </div>
  )
}
