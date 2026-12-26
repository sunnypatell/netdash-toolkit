import { cn } from "@/lib/utils"

interface ExamplesProps {
  values: readonly string[]
  onPick: (value: string) => void
  className?: string
}

// values worth trying, so an empty page is never a dead end
export function Examples({ values, onPick, className }: ExamplesProps) {
  return (
    <p
      // the shift cancels each button's padding, so a wrapped row lines up with the first
      className={cn(
        "text-muted-foreground -ml-1 flex flex-wrap items-center gap-x-1 text-sm",
        className
      )}
    >
      <span className="pl-1">Try</span>
      {values.map((value) => (
        <button
          key={value}
          type="button"
          className="text-link focus-visible:ring-ring min-h-6 rounded-sm px-1 text-left font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
          onClick={() => onPick(value)}
        >
          {value}
        </button>
      ))}
    </p>
  )
}
