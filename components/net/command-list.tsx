import { CopyButton } from "@/components/ui/copy-button"

export interface Command {
  // the system or shell it runs in
  where: string
  text: string
}

// the same job on each system, ready to copy
export function CommandList({ commands }: { commands: readonly Command[] }) {
  return (
    <dl className="divide-y">
      {commands.map(({ where, text }) => (
        <div key={where} className="grid gap-1 py-2 sm:grid-cols-[12rem_1fr] sm:items-center">
          <dt className="text-muted-foreground text-sm">{where}</dt>
          <dd className="bg-muted flex min-w-0 items-center gap-2 rounded-md pl-3">
            <code className="min-w-0 flex-1 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
              {text}
            </code>
            <CopyButton value={text} label={`${where} command`} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
