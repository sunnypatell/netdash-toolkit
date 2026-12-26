"use client"

import { useId } from "react"
import { OPERATIONS, type Operation } from "@/lib/cidr-workbench"

export const OPERATION_TEXT: Record<Operation, { label: string; does: string }> = {
  merge: { label: "Merge", does: "The shortest list of prefixes that covers the same addresses." },
  exclude: { label: "Exclude", does: "What is left of list A after taking out list B." },
  compare: { label: "Compare", does: "What two lists share, and what is only in one of them." },
  overlaps: { label: "Find overlaps", does: "Entries that repeat, contain or cross each other." },
  free: { label: "Free space", does: "What is still unused inside a larger block." },
  convert: { label: "Range to CIDR", does: "Each entry as exact prefixes, with nothing joined." },
  split: { label: "Split", does: "Each entry cut into smaller prefixes of one size." },
}

export function OperationPicker({
  value,
  onChange,
}: {
  value: Operation
  onChange: (value: Operation) => void
}) {
  const id = useId()
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="sr-only">What to do with the list</legend>
      <div className="flex flex-wrap gap-2">
        {OPERATIONS.map((operation) => (
          <label
            key={operation}
            className="has-checked:border-foreground has-checked:bg-primary has-checked:text-primary-foreground hover:border-foreground has-focus-visible:ring-ring relative flex h-10 cursor-pointer items-center rounded-md border px-3 text-sm font-medium transition-colors has-focus-visible:ring-[3px]"
          >
            <input
              type="radio"
              name={id}
              value={operation}
              checked={value === operation}
              onChange={() => onChange(operation)}
              className="absolute inset-0 cursor-pointer appearance-none rounded-md outline-none"
            />
            {OPERATION_TEXT[operation].label}
          </label>
        ))}
      </div>
      <p className="text-muted-foreground text-sm">{OPERATION_TEXT[value].does}</p>
    </fieldset>
  )
}
