"use client"

import { SaveToProject } from "@/components/ui/save-to-project"
import { buildReport } from "@/lib/projects/saved-report"

interface SaveReportProps {
  // what was looked at, such as the host
  name: string
  // the answer the page gives, as plain text
  summary: string
  // what stands behind it, built from what the tool already copies or exports
  text?: () => string
  // csv
  table?: () => string
  // what to ask again to get it, by the tool's own parameter names
  query?: Record<string, string>
  disabled?: boolean
}

// for a tool that cannot load a result back: the project keeps a copy to read
export function SaveReport({ name, summary, text, table, query, disabled }: SaveReportProps) {
  return (
    <SaveToProject
      itemType="report"
      itemName={name}
      itemData={() => ({ ...buildReport({ summary, text: text?.(), table: table?.() }) })}
      query={query}
      disabled={disabled}
    />
  )
}
