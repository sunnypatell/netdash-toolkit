import { CopyButton } from "@/components/ui/copy-button"

// text to paste into a terminal or a config, with its copy button beside it
export function CommandBlock({ text, label }: { text: string; label: string }) {
  return (
    <div className="bg-muted flex items-start gap-2 rounded-md py-1 pr-1 pl-3">
      <pre
        tabIndex={0}
        role="region"
        aria-label={label}
        className="focus-visible:ring-ring scrollbar-slim min-w-0 flex-1 overflow-x-auto rounded-sm py-1.5 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
      >
        {text}
      </pre>
      <CopyButton value={text} label={label} />
    </div>
  )
}
