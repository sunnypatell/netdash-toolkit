import type { DownloadMime } from "@/lib/download"

export const LIST_FORMATS = ["lines", "comma", "json", "powershell"] as const
export type ListFormatId = (typeof LIST_FORMATS)[number]

export interface ListFormat {
  label: string
  open: string
  separator: string
  close: string
  quote: (item: string) => string
  extension: string
  mime: DownloadMime
}

const plain = (item: string) => item

// open, separator and close rather than one join, so a long list can be written in pieces
export const LIST_FORMAT: Record<ListFormatId, ListFormat> = {
  lines: {
    label: "One per line",
    open: "",
    separator: "\n",
    close: "\n",
    quote: plain,
    extension: "txt",
    mime: "text/plain",
  },
  comma: {
    label: "Comma separated",
    open: "",
    separator: ",",
    close: "\n",
    quote: plain,
    extension: "txt",
    mime: "text/plain",
  },
  json: {
    label: "JSON or Python list",
    open: "[\n  ",
    separator: ",\n  ",
    close: "\n]\n",
    quote: (item) => JSON.stringify(item),
    extension: "json",
    mime: "application/json",
  },
  powershell: {
    label: "PowerShell array",
    open: "@(\n  ",
    separator: ",\n  ",
    close: "\n)\n",
    quote: (item) => `'${item.replaceAll("'", "''")}'`,
    extension: "ps1",
    mime: "text/plain",
  },
}

export function writeList(items: readonly string[], format: ListFormatId): string {
  if (items.length === 0) return ""
  const { open, separator, close, quote } = LIST_FORMAT[format]
  return `${open}${items.map(quote).join(separator)}${close}`
}
