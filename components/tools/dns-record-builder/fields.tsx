"use client"

import { useId, type ReactNode } from "react"
import { ChevronRight, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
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
import { Textarea } from "@/components/ui/textarea"
import type { Draft } from "@/lib/dns-records-build/record"

export const errorFor = ({ problems }: Pick<Draft, "problems">, field: string) =>
  problems.find((problem) => problem.level === "error" && problem.field === field)?.text ?? null

interface TextFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
  error?: string | null
  placeholder?: string
  // grows with its text
  long?: boolean
  suggestions?: readonly { value: string; label: string }[]
  inputMode?: "numeric" | "url" | "email"
  className?: string
}

export function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  long,
  suggestions,
  inputMode,
  className,
}: TextFieldProps) {
  const listId = useId()
  const shared = {
    value,
    placeholder,
    spellCheck: false,
    autoCapitalize: "none",
    autoComplete: "off",
    className: "font-mono md:text-sm",
  }
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(control) =>
        long ? (
          <Textarea
            {...control}
            {...shared}
            onChange={(event) => onChange(event.target.value)}
            className="scrollbar-slim max-h-48 min-h-20 font-mono break-all"
          />
        ) : (
          <>
            <Input
              {...control}
              {...shared}
              inputMode={inputMode}
              list={suggestions ? listId : undefined}
              onChange={(event) => onChange(event.target.value)}
            />
            {suggestions && (
              <datalist id={listId}>
                {suggestions.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </datalist>
            )}
          </>
        )
      }
    </Field>
  )
}

interface ChoiceProps<T extends string> {
  label: string
  value: T
  onChange: (value: T) => void
  options: readonly { id: T; label: string }[]
  hint?: ReactNode
  error?: string | null
  className?: string
}

export function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
  hint,
  error,
  className,
}: ChoiceProps<T>) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(control) => (
        <Select
          value={value}
          onValueChange={(next) => {
            const option = options.find(({ id }) => id === next)
            if (option) onChange(option.id)
          }}
        >
          <SelectTrigger {...control}>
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

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        aria-describedby={`${id}-hint`}
        className="mt-0.5"
      />
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      </div>
    </div>
  )
}

export function MoreOptions({
  children,
  open,
  label = "More options",
}: {
  children: ReactNode
  open?: boolean
  label?: string
}) {
  return (
    <details className="group/more" open={open}>
      <summary className="focus-visible:ring-ring flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-sm font-medium outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="text-muted-foreground size-4 shrink-0 group-open/more:rotate-90"
          aria-hidden="true"
        />
        {label}
      </summary>
      <div className="mt-3 space-y-5">{children}</div>
    </details>
  )
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Remove ${label}`}
      onClick={onClick}
      className="text-muted-foreground shrink-0"
    >
      <Trash2 />
    </Button>
  )
}
