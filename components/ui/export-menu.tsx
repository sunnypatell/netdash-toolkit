"use client"

import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { dateStamp, downloadTextFile, type DownloadMime } from "@/lib/download"

export interface ExportFormat {
  // shown in the menu, for example "CSV"
  label: string
  extension: string
  mime: DownloadMime
  // built on demand, so an open page never holds a second copy of its results
  build: () => string
}

export const csvFormat = (build: () => string): ExportFormat => ({
  label: "CSV",
  extension: "csv",
  mime: "text/csv",
  build,
})

export const jsonFormat = (build: () => unknown): ExportFormat => ({
  label: "JSON",
  extension: "json",
  mime: "application/json",
  build: () => JSON.stringify(build(), null, 2),
})

interface ExportMenuProps {
  // file name without date or extension
  name: string
  formats: readonly ExportFormat[]
  disabled?: boolean
}

export function ExportMenu({ name, formats, disabled }: ExportMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          <Download aria-hidden="true" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {formats.map((format) => (
          <DropdownMenuItem
            key={format.label}
            onSelect={() =>
              downloadTextFile(
                format.build(),
                `${name}-${dateStamp()}.${format.extension}`,
                format.mime
              )
            }
          >
            {format.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
