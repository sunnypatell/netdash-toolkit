"use client"

import { Field } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

interface ChooseProps<T extends string> {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  hint?: string
  className?: string
  onChange: (value: T) => void
}

// a labelled select
export function Choose<T extends string>({
  label,
  value,
  options,
  hint,
  className,
  onChange,
}: ChooseProps<T>) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(control) => (
        <Select value={value} onValueChange={(next) => onChange(next as T)}>
          <SelectTrigger {...control} className="data-[size=default]:h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}
