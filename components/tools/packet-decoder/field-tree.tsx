"use client"

import { memo, useMemo, type KeyboardEvent, type RefObject } from "react"
import { ChevronRight, OctagonAlert } from "lucide-react"
import type { Field } from "@/lib/packet/types"
import { cn } from "@/lib/utils"

interface Row {
  field: Field
  level: number
  position: number
  size: number
  open: boolean
}

export type IsOpen = (field: Field) => boolean

function visibleRows(fields: readonly Field[], isOpen: IsOpen, level = 1): Row[] {
  return fields.flatMap((field, i) => {
    const open = isOpen(field)
    const row = { field, level, position: i + 1, size: fields.length, open }
    return open && field.children ? [row, ...visibleRows(field.children, isOpen, level + 1)] : [row]
  })
}

interface FieldTreeProps {
  layers: readonly Field[]
  isOpen: IsOpen
  selected: string | null
  onSelect: (field: Field) => void
  onToggle: (field: Field, open: boolean) => void
  treeRef: RefObject<HTMLDivElement | null>
}

export function FieldTree({
  layers,
  isOpen,
  selected,
  onSelect,
  onToggle,
  treeRef,
}: FieldTreeProps) {
  const rows = useMemo(() => visibleRows(layers, isOpen), [layers, isOpen])
  const tabStop = rows.some((row) => row.field.id === selected) ? selected : rows[0]?.field.id

  const handleKey = (event: KeyboardEvent) => {
    const id = (event.target as HTMLElement).dataset.id
    const at = rows.findIndex((row) => row.field.id === id)
    if (at < 0) return
    const { field, open, level } = rows[at]
    const go = (row: Row | undefined) => {
      if (!row) return
      onSelect(row.field)
      const items = treeRef.current?.querySelectorAll<HTMLElement>("[role=treeitem]")
      items?.[rows.indexOf(row)]?.focus({ preventScroll: true })
    }
    const actions: Record<string, () => void> = {
      ArrowDown: () => go(rows[at + 1]),
      ArrowUp: () => go(rows[at - 1]),
      Home: () => go(rows[0]),
      End: () => go(rows[rows.length - 1]),
      ArrowRight: () => field.children && (open ? go(rows[at + 1]) : onToggle(field, true)),
      ArrowLeft: () =>
        field.children && open
          ? onToggle(field, false)
          : go(rows.slice(0, at).findLast((row) => row.level < level)),
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  return (
    <div ref={treeRef} role="tree" aria-label="Packet fields" onKeyDown={handleKey}>
      {rows.map(({ field, level, position, size, open }) => (
        <TreeRow
          key={field.id}
          field={field}
          level={level}
          position={position}
          size={size}
          open={open}
          selected={field.id === selected}
          tabbable={field.id === tabStop}
          onSelect={onSelect}
          onToggle={onToggle}
        />
      ))}
    </div>
  )
}

interface TreeRowProps extends Row {
  selected: boolean
  tabbable: boolean
  onSelect: (field: Field) => void
  onToggle: (field: Field, open: boolean) => void
}

const TreeRow = memo(function TreeRow({
  field,
  level,
  position,
  size,
  open,
  selected,
  tabbable,
  onSelect,
  onToggle,
}: TreeRowProps) {
  const hasChildren = Boolean(field.children?.length)
  const isLayer = level === 1
  return (
    <button
      type="button"
      role="treeitem"
      data-id={field.id}
      aria-level={level}
      aria-posinset={position}
      aria-setsize={size}
      aria-expanded={hasChildren ? open : undefined}
      aria-selected={selected}
      tabIndex={tabbable ? 0 : -1}
      onClick={(event) => {
        onSelect(field)
        // the arrow, or enter and space, which arrive as clicks without a pointer
        const onArrow = (event.target as Element).closest("[data-arrow]")
        if (hasChildren && (onArrow || event.detail === 0)) onToggle(field, !open)
      }}
      className={cn(
        "focus-visible:ring-ring group grid min-h-7 w-full grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-x-3 pr-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset pointer-coarse:min-h-11 pointer-coarse:items-center",
        isLayer && "border-t first:border-t-0",
        selected ? "bg-primary text-primary-foreground" : "hover:bg-muted"
      )}
    >
      <span
        className="flex min-w-0 items-start"
        style={{ paddingLeft: `${(level - 1) * 0.875}rem` }}
      >
        <span
          data-arrow={hasChildren ? "" : undefined}
          className="flex h-7 w-6 shrink-0 items-center justify-center"
        >
          {hasChildren && (
            <ChevronRight
              className={cn("size-4 transition-transform", open && "rotate-90")}
              aria-hidden="true"
            />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 py-1 break-words",
            isLayer ? "font-semibold" : !selected && "text-muted-foreground"
          )}
        >
          {field.label}
        </span>
      </span>
      <span className="line-clamp-2 min-w-0 py-1 break-words">
        {field.bad && (
          <OctagonAlert
            className={cn(
              "mr-1.5 inline size-4 align-text-bottom",
              !selected && "text-destructive"
            )}
            role="img"
            aria-label="Problem"
          />
        )}
        <span className={cn(!isLayer && "tabular font-mono text-xs")}>{field.value}</span>
        {field.note && (
          <span className={cn("ml-2 text-xs", !selected && "text-muted-foreground")}>
            {field.note}
          </span>
        )}
      </span>
    </button>
  )
})
