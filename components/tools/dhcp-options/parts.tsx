import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { CopyButton } from "@/components/ui/copy-button"
import type { Part } from "@/lib/dhcp-options"

// each run of bytes beside what it says
export function PartsTable({ parts }: { parts: readonly Part[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-1/2">Bytes</TableHead>
          <TableHead>Meaning</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {parts.map((part, index) => (
          <TableRow key={index}>
            <TableCell className="align-top font-mono text-xs break-all whitespace-normal">
              {part.hex || "none"}
            </TableCell>
            <TableCell className="align-top break-words whitespace-normal">
              {part.meaning}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function CodeBlock({ text, label }: { text: string; label: string }) {
  return (
    <div className="bg-muted relative rounded-md">
      <CopyButton value={text} label={label} className="bg-muted absolute top-1 right-1" />
      <pre
        tabIndex={0}
        aria-label={label}
        className="focus-visible:ring-ring scrollbar-slim overflow-x-auto rounded-md p-3 pr-12 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
      >
        {text}
      </pre>
    </div>
  )
}
