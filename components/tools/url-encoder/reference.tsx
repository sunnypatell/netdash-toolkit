import { ChevronRight } from "lucide-react"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { URL_ENCODING_REFERENCE, URL_MODE_LABELS, type UrlEncodeMode } from "@/lib/url-encode"

const COLUMNS: readonly UrlEncodeMode[] = ["component", "form", "uri", "rfc3986"]

export function EncodingReference() {
  return (
    <details className="group">
      <summary className="focus-visible:ring-ring inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-sm text-sm font-medium outline-none focus-visible:ring-2">
        <ChevronRight
          className="text-muted-foreground size-4 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        How each character is encoded
      </summary>
      <Table className="mt-2">
        <TableHeader>
          <TableRow>
            <TableHead>Character</TableHead>
            {COLUMNS.map((column) => (
              <TableHead key={column}>{URL_MODE_LABELS[column]}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {URL_ENCODING_REFERENCE.map((row) => (
            <TableRow key={row.char}>
              <TableCell className="font-mono">{row.char === " " ? "space" : row.char}</TableCell>
              {COLUMNS.map((column) => (
                <TableCell key={column} className="font-mono text-xs">
                  {row[column]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  )
}
