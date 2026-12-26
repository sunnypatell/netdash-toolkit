"use client"

import { Fragment, type ReactNode } from "react"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { filterRows } from "@/lib/reference/search"
import { cn } from "@/lib/utils"

export interface ReferenceColumn<T> {
  key: string
  header: string
  headClassName?: string
  cellClassName?: string
  // the string a search matches on and the copy button copies
  text: (row: T) => string
  cell?: (row: T) => ReactNode
  // names what the copy button copies: "port 443", so no two buttons share a name
  copyLabel?: (row: T) => string
  // on a phone the header row is gone; set this where the value needs its name beside it
  labelled?: boolean
}

interface ReferenceTableProps<T> {
  title: string
  description?: ReactNode
  rows: readonly T[]
  columns: readonly ReferenceColumn<T>[]
  rowKey: (row: T) => string
  // keeps the rows that contain the term in a column or in `keywords`
  term?: string
  keywords?: (row: T) => string
  // a heading row wherever this changes from one row to the next
  groupOf?: (row: T) => string | undefined
  aside?: ReactNode
  emptyMessage?: ReactNode
  isSelected?: (row: T) => boolean
  // caps the height and scrolls inside; without it the header sticks to the page
  maxHeight?: string
}

// under 768px each row folds: the first column on the left, the others stacked beside it.
// display: grid drops table semantics in some browsers, so the roles are spelled out
export function ReferenceTable<T>({
  title,
  description,
  rows,
  columns,
  rowKey,
  term = "",
  keywords,
  groupOf,
  aside,
  emptyMessage = "No rows match your search",
  isSelected,
  maxHeight,
}: ReferenceTableProps<T>) {
  const shown = filterRows(rows, term, (row) => [
    ...columns.map((column) => column.text(row)),
    keywords?.(row) ?? "",
  ])
  const count =
    shown.length === rows.length ? `${rows.length}` : `${shown.length} of ${rows.length}`

  const table = (
    <table
      role="table"
      aria-label={title}
      className="w-full border-separate border-spacing-0 text-sm max-md:block"
    >
      <thead role="rowgroup" className="max-md:sr-only">
        <tr role="row">
          {columns.map((column) => (
            <th
              key={column.key}
              role="columnheader"
              scope="col"
              className={cn(
                "bg-background sticky top-0 z-10 h-10 border-b px-2 text-left align-middle font-medium whitespace-nowrap first:pl-0",
                column.headClassName
              )}
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="max-md:block">
        {shown.length === 0 ? (
          <tr role="row" className="max-md:block">
            <td
              role="cell"
              colSpan={columns.length}
              className="text-muted-foreground py-8 text-center max-md:block"
            >
              {emptyMessage}
            </td>
          </tr>
        ) : (
          shown.map((row, index) => {
            const group = groupOf?.(row)
            const heading = group && group !== (index > 0 && groupOf?.(shown[index - 1]))
            return (
              <Fragment key={rowKey(row)}>
                {heading && (
                  <tr role="row" className="max-md:block">
                    <th
                      role="rowheader"
                      scope="rowgroup"
                      colSpan={columns.length}
                      className="text-muted-foreground border-b pt-6 pb-2 text-left text-xs font-medium max-md:block"
                    >
                      {group}
                    </th>
                  </tr>
                )}
                <Row row={row} columns={columns} selected={isSelected?.(row) ?? false} />
              </Fragment>
            )
          })
        )}
      </tbody>
    </table>
  )

  return (
    <Section title={title} aside={aside ?? count} description={description}>
      {maxHeight ? (
        <div
          role="group"
          tabIndex={0}
          aria-label={`${title}, scrollable`}
          className={cn(
            "scrollbar-slim focus-visible:ring-ring overflow-y-auto rounded-sm outline-none focus-visible:ring-2",
            maxHeight
          )}
        >
          {table}
        </div>
      ) : (
        table
      )}
    </Section>
  )
}

function Row<T>({
  row,
  columns,
  selected,
}: {
  row: T
  columns: readonly ReferenceColumn<T>[]
  selected: boolean
}) {
  return (
    <tr
      role="row"
      aria-selected={selected || undefined}
      className={cn(
        "max-md:grid max-md:grid-cols-[minmax(3.5rem,auto)_1fr] max-md:gap-x-3 max-md:border-b max-md:py-2",
        selected && "bg-muted"
      )}
    >
      {columns.map((column, index) => {
        const content = column.cell ? column.cell(row) : column.text(row)
        return (
          <td
            key={column.key}
            role="cell"
            className={cn(
              "min-w-0 break-words max-md:block md:border-b md:px-2 md:py-2 md:align-top md:first:pl-0",
              // every column after the first shares the right-hand track
              index === 0 ? "max-md:row-span-full" : "max-md:col-start-2",
              column.cellClassName
            )}
          >
            {column.labelled && column.text(row) && (
              <span aria-hidden="true" className="text-muted-foreground mr-1 text-xs md:hidden">
                {column.header}
              </span>
            )}
            {column.copyLabel && column.text(row) ? (
              <span className="flex items-start gap-1">
                <span className="min-w-0">{content}</span>
                <CopyButton
                  value={column.text(row)}
                  label={column.copyLabel(row)}
                  size="icon-sm"
                  className="-my-1.5 shrink-0"
                />
              </span>
            ) : (
              content
            )}
          </td>
        )
      })}
    </tr>
  )
}
