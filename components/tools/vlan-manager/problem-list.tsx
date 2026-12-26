export interface Problem {
  // "Line 12" or "Rule 3"
  where: string
  text?: string
  reason: string
}

// a pasted config can hold hundreds, and past these nobody reads on
const SHOWN = 20

export const problemItemsId = (id: string) => `${id}-items`

export function ProblemList({
  id,
  title,
  items,
}: {
  id: string
  title?: string
  items: readonly Problem[]
}) {
  const more = items.length - SHOWN
  return (
    <div className="border-warning border-l-2 pl-3 text-sm">
      {title && (
        <p id={id} className="mb-1 font-medium">
          {title}
        </p>
      )}
      <ul
        id={problemItemsId(id)}
        tabIndex={0}
        aria-labelledby={id}
        className="scrollbar-slim text-muted-foreground focus-visible:ring-ring max-h-48 space-y-1 overflow-y-auto outline-none focus-visible:ring-2"
      >
        {items.slice(0, SHOWN).map((item, index) => (
          <li key={index} className="break-words">
            <span className="text-foreground">{item.where}</span>
            {item.text && <span className="text-foreground font-mono"> {item.text}</span>}:{" "}
            {item.reason}
          </li>
        ))}
        {more > 0 && <li>And {more.toLocaleString("en-US")} more.</li>}
      </ul>
    </div>
  )
}
