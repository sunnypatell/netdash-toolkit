import type { ReactNode } from "react"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"

export interface Column<T> {
  header: string
  text: (row: T) => string
  mono?: boolean
  copy?: boolean
  // long text may wrap, a machine value stays on one line
  wrap?: boolean
}

interface ReferenceSectionProps<T> {
  id: string
  title: string
  note?: ReactNode
  rows: readonly T[]
  columns: readonly Column<T>[]
}

export function ReferenceSection<T>({ id, title, note, rows, columns }: ReferenceSectionProps<T>) {
  if (rows.length === 0) return null
  return (
    <Section id={id} title={title} description={note} className="scroll-mt-20">
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column.header}>{column.header}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={columns.map((column) => column.text(row)).join("|")}>
              {columns.map((column) => {
                const text = column.text(row)
                return (
                  <TableCell
                    key={column.header}
                    className={cn(
                      column.mono && "font-mono text-[0.8125rem]",
                      column.wrap && "min-w-64 whitespace-normal",
                      column.copy && "py-0.5"
                    )}
                  >
                    {column.copy ? (
                      <span className="inline-flex items-center gap-1">
                        {text}
                        <CopyButton value={text} label={text} />
                      </span>
                    ) : (
                      text
                    )}
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}
