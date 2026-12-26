"use client"

import { useId, type ReactNode } from "react"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { counted } from "@/lib/cidr-workbench"
import type { LineProblem } from "@/lib/vlan/model"
import { ProblemList, problemItemsId } from "./problem-list"

// a list typed or pasted one item a line, with every line that was not understood named under it
export function ListBox({
  label,
  hint,
  value,
  placeholder,
  problems = [],
  error,
  onChange,
}: {
  label: string
  hint: ReactNode
  value: string
  placeholder?: string
  problems?: readonly LineProblem[]
  error?: string | null
  onChange: (value: string) => void
}) {
  const unusedId = useId()
  return (
    <div className="min-w-0 space-y-2">
      <Field label={label} hint={hint} error={error}>
        {(control) => (
          <Textarea
            {...control}
            aria-describedby={
              [
                control["aria-describedby"],
                problems.length > 0 && unusedId,
                // a screen reader reads all of this out, so a long list stays behind its count
                problems.length > 0 && problems.length <= 3 && problemItemsId(unusedId),
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="max-h-96 min-h-36 overflow-auto font-mono whitespace-pre md:text-sm"
          />
        )}
      </Field>
      {problems.length > 0 && (
        <ProblemList
          id={unusedId}
          title={`${counted(problems.length, "line")} not used`}
          items={problems.map(({ line, text, reason }) => ({
            where: `Line ${line}`,
            text,
            reason,
          }))}
        />
      )}
    </div>
  )
}
