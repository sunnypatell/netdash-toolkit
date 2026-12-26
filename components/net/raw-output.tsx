"use client"

import { CopyButton } from "@/components/ui/copy-button"

// the untouched answer, for anyone who trusts the tool's own words more than ours
export function RawOutput({ text, label = "Raw output" }: { text: string; label?: string }) {
  if (!text.trim()) return null
  return (
    <details className="group rounded-lg border">
      <summary className="focus-visible:ring-ring flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium outline-none focus-visible:ring-2">
        {label}
      </summary>
      <div className="relative border-t">
        <CopyButton value={text} label="raw output" className="absolute top-1 right-1" />
        <pre
          tabIndex={0}
          aria-label={label}
          className="focus-visible:ring-ring scrollbar-slim max-h-96 overflow-auto p-3 pr-12 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset"
        >
          {text.trimEnd()}
        </pre>
      </div>
    </details>
  )
}
