"use client"

import { useId } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { Field } from "@/components/ui/field"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

interface PickProps<T extends string> {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onPick: (value: T) => void
  hint?: string
  className?: string
}

export function Pick<T extends string>({
  label,
  value,
  options,
  onPick,
  hint,
  className,
}: PickProps<T>) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(control) => (
        <Select value={value} onValueChange={(next) => onPick(next as T)}>
          <SelectTrigger {...control} className="h-10">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(([id, text]) => (
              <SelectItem key={id} value={id}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}

interface TickProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export function Tick({ label, checked, onChange }: TickProps) {
  const id = useId()
  return (
    <div className="flex min-h-6 items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  )
}
