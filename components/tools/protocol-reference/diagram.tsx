"use client"

import { layOut, sizeText, type DiagramCell, type HeaderSpec } from "@/lib/reference/headers"
import { cn } from "@/lib/utils"

interface HeaderDiagramProps {
  header: HeaderSpec
  selected: string
  onSelect: (field: string) => void
}

// 32 bits to a row where a flag stays readable, 16 on a narrow screen
export function HeaderDiagram({ header, selected, onSelect }: HeaderDiagramProps) {
  if (header.width === 16) {
    return <Grid header={header} width={16} selected={selected} onSelect={onSelect} />
  }
  return (
    <div className="@container">
      <Grid
        header={header}
        width={32}
        selected={selected}
        onSelect={onSelect}
        className="hidden @3xl:block"
      />
      <Grid
        header={header}
        width={16}
        selected={selected}
        onSelect={onSelect}
        className="@3xl:hidden"
      />
    </div>
  )
}

function Grid({
  header,
  width,
  selected,
  onSelect,
  className,
}: HeaderDiagramProps & { width: 16 | 32; className?: string }) {
  const columns = { gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }
  return (
    <div
      role="group"
      aria-label={`${header.title}, ${width} bits to a row`}
      className={cn("max-w-5xl pt-1", className)}
    >
      <div aria-hidden="true" className="flex">
        <span className="text-muted-foreground w-9 shrink-0 text-xs">Byte</span>
        <div className="grid flex-1" style={columns}>
          {Array.from({ length: width }, (_, bit) => (
            <span
              key={bit}
              className={cn(
                "tabular pb-0.5 text-center text-[0.6875rem] leading-4",
                bit % 8 === 0 ? "font-medium" : "text-muted-foreground"
              )}
            >
              {bit}
            </span>
          ))}
        </div>
      </div>
      <div className="border-foreground/40 ml-9 border-t border-l">
        {layOut(header, width).map((row, index) => (
          <div key={index} className="relative grid" style={columns}>
            <span
              aria-hidden="true"
              className="text-muted-foreground tabular absolute top-1 -left-9 text-xs"
            >
              {row.byte}
            </span>
            {row.cells.map((cell) => (
              <Cell
                key={`${cell.field.id} ${cell.continued}`}
                cell={cell}
                width={width}
                rows={row.rows}
                selected={cell.field.id === selected}
                onSelect={onSelect}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function Cell({
  cell: { field, span, continued },
  width,
  rows,
  selected,
  onSelect,
}: {
  cell: DiagramCell
  width: 16 | 32
  rows: number
  selected: boolean
  onSelect: (field: string) => void
}) {
  // a name needs about four bits of room before it beats the abbreviation
  const label = field.short && span <= width / 8 ? field.short : field.name
  // starts with the text on screen, so voice control can press it by what it shows
  const spoken = [
    label,
    continued && "(cont.)",
    sizeText(field),
    label !== field.name && field.name,
  ]
    .filter(Boolean)
    .join(" ")
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={spoken}
      onClick={() => onSelect(field.id)}
      style={{ gridColumn: `span ${span}`, minHeight: `${2.75 + Math.min(rows - 1, 3) * 0.75}rem` }}
      className={cn(
        "border-foreground/40 focus-visible:ring-ring flex min-w-0 items-center justify-center overflow-hidden border-r border-b px-0.5 text-center text-xs leading-tight outline-none focus-visible:relative focus-visible:z-10 focus-visible:ring-2",
        field.optional && "border-dashed",
        selected ? "bg-primary text-primary-foreground" : "hover:bg-muted"
      )}
    >
      <span
        className={cn(
          "min-w-0 break-words",
          span === 1 && "tracking-tight [writing-mode:vertical-rl]"
        )}
      >
        {label}
        {continued && <span className="opacity-80"> (cont.)</span>}
        {rows > 1 && span === width && (
          <>
            {" "}
            <span className="block opacity-80">{sizeText(field)}</span>
          </>
        )}
      </span>
    </button>
  )
}
