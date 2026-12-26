"use client"

import { useId, type ReactNode } from "react"
import { EmptyResult } from "@/components/net/run-status"
import { TextOutput } from "@/components/tools/cidr-workbench/text-output"
import { ProblemList } from "@/components/tools/vlan-manager/problem-list"
import { Checkbox } from "@/components/ui/checkbox"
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
import { counted } from "@/lib/cidr-workbench"
import type { LineProblem } from "@/lib/routing/lines"
import type { RoutingValues } from "@/lib/routing/saved"

export interface PanelProps {
  values: RoutingValues
  onChange: (patch: RoutingValues) => void
  // the text is too long for the link, or holds a key
  unlinked: ReactNode
}

export function Choice({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: string
  options: ReadonlyArray<{ id: string; label: string }>
  onChange: (id: string) => void
  className?: string
}) {
  return (
    <Field label={label} className={className}>
      {(control) => (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger {...control} className="h-10">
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

export function Entry({
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  numeric,
  className,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
  error?: string | null
  placeholder?: string
  numeric?: boolean
  className?: string
}) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(control) => (
        <Input
          {...control}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          inputMode={numeric ? "numeric" : undefined}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-10 font-mono md:text-sm"
        />
      )}
    </Field>
  )
}

// a set of yes or no answers kept in one field as "static,connected"
export function Flags({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: ReadonlyArray<{ id: string; label: string }>
  value: ReadonlySet<string>
  onChange: (value: string) => void
}) {
  return (
    <fieldset className="flex flex-wrap gap-x-6 gap-y-1">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {options.map((option) => (
        <Label key={option.id} className="flex min-h-9 items-center gap-2 font-normal">
          <Checkbox
            checked={value.has(option.id)}
            onCheckedChange={(checked) =>
              onChange(
                options
                  .filter(({ id }) => (id === option.id ? checked === true : value.has(id)))
                  .map(({ id }) => id)
                  .join(",")
              )
            }
          />
          {option.label}
        </Label>
      ))}
    </fieldset>
  )
}

export function ConfigResult({
  text,
  label,
  blocked,
  problems,
  notes,
}: {
  text: string
  label: string
  blocked: string | null
  problems: readonly LineProblem[]
  notes: readonly string[]
}) {
  const leftOutId = useId()
  if (blocked !== null) return <EmptyResult>{blocked}</EmptyResult>
  return (
    <div className="space-y-4">
      {problems.length > 0 && (
        <ProblemList
          id={leftOutId}
          title={`${counted(problems.length, "line")} left out of the ${label} config`}
          items={problems.map((problem) => ({
            where: `Line ${problem.line}`,
            text: problem.text,
            reason: problem.reason,
          }))}
        />
      )}
      {text ? (
        <TextOutput text={text} label={`${label} config`} />
      ) : (
        <EmptyResult>There is nothing to write for {label} yet.</EmptyResult>
      )}
      {notes.length > 0 && (
        <ul className="text-muted-foreground max-w-3xl list-disc space-y-1 pl-5 text-sm">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
