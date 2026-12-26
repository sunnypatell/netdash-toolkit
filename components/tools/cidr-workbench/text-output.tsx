"use client"

import { CopyButton } from "@/components/ui/copy-button"

const SHOWN = 1000

// text to paste somewhere else. copying always takes all of it, however little is drawn
export function TextOutput({ text, label }: { text: string; label: string }) {
  const lines = text.trimEnd().split("\n")
  const cut = lines.length > SHOWN
  return (
    <div className="space-y-2">
      <div className="bg-muted/50 relative rounded-lg border">
        <CopyButton value={text} label={label} className="bg-muted absolute top-1 right-1" />
        <pre
          tabIndex={0}
          aria-label={label}
          className="focus-visible:ring-ring scrollbar-slim max-h-96 overflow-auto rounded-lg p-3 pr-12 font-mono text-[0.8125rem] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset"
        >
          {cut ? lines.slice(0, SHOWN).join("\n") : text.trimEnd()}
        </pre>
      </div>
      {cut && (
        <p className="text-muted-foreground text-sm">
          Showing the first {SHOWN.toLocaleString("en-US")} of{" "}
          {lines.length.toLocaleString("en-US")} lines. Copy takes them all.
        </p>
      )}
    </div>
  )
}
