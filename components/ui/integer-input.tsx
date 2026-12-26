"use client"

import { useEffect, useState, type ComponentProps } from "react"
import { Input } from "@/components/ui/input"

interface IntegerInputProps extends Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange" | "min" | "max" | "type"
> {
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}

// the text is free while typing, so clearing the field to type a new number works
export function IntegerInput({ value, min, max, onChange, ...props }: IntegerInputProps) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])

  const settle = () => {
    const digits = draft.replace(/[\s,_]/g, "")
    const next = /^\d+$/.test(digits) ? Math.min(Math.max(Number(digits), min), max) : value
    setDraft(String(next))
    if (next !== value) onChange(next)
  }

  return (
    <Input
      {...props}
      inputMode="numeric"
      autoComplete="off"
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value)
        const next = Number(event.target.value.replace(/[\s,_]/g, "") || NaN)
        if (Number.isInteger(next) && next >= min && next <= max) onChange(next)
      }}
      onBlur={settle}
      onKeyDown={(event) => {
        if (event.key === "Enter") settle()
      }}
    />
  )
}
