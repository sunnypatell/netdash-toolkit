import { Fragment, type ReactNode } from "react"
import { fieldLabel, foldFlags } from "@/lib/projects/field-label"
import { isRecord } from "@/lib/projects/model"
import { cn } from "@/lib/utils"

// a saved acl or address list can run to hundreds of entries; the json copy carries the rest
const OBJECT_LIMIT = 10
const VALUE_LIMIT = 24
const LINE_LIMIT = 24
const DEPTH_LIMIT = 3

function isScalar(value: unknown): value is string | number | boolean | null {
  return value === null || ["string", "number", "boolean"].includes(typeof value)
}

const MONO = "font-mono text-[0.8125rem] leading-5 break-all"

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground text-xs">{children}</span>
}

function More({ count, noun }: { count: number; noun?: string }) {
  return <Muted>{` and ${count} more${noun ? ` ${noun}` : ""}, in the JSON`}</Muted>
}

function Value({ value, depth }: { value: unknown; depth: number }) {
  if (value === null || value === undefined || value === "") return <Muted>empty</Muted>

  if (typeof value === "string") {
    if (!value.includes("\n")) return <span className={MONO}>{value}</span>
    const lines = value.split("\n")
    return (
      <>
        <pre className="font-mono text-[0.8125rem] leading-5 break-words whitespace-pre-wrap">
          {lines.slice(0, LINE_LIMIT).join("\n")}
        </pre>
        {lines.length > LINE_LIMIT && <More count={lines.length - LINE_LIMIT} noun="lines" />}
      </>
    )
  }

  if (typeof value === "boolean") return <span className="text-sm">{value ? "yes" : "no"}</span>
  if (typeof value === "number") return <span className={MONO}>{value}</span>

  if (Array.isArray(value)) {
    if (value.length === 0) return <Muted>none</Muted>
    if (value.every(isScalar)) {
      return (
        <span>
          <span className={MONO}>{value.slice(0, VALUE_LIMIT).map(String).join(", ")}</span>
          {value.length > VALUE_LIMIT && <More count={value.length - VALUE_LIMIT} />}
        </span>
      )
    }
    if (depth >= DEPTH_LIMIT) return <Muted>{value.length} entries, in the JSON</Muted>
    return (
      <ol className="space-y-2">
        {value.slice(0, OBJECT_LIMIT).map((entry, i) => (
          <li key={i} className="border-l-2 pl-3">
            {isRecord(entry) ? (
              <Fields record={entry} depth={depth + 1} />
            ) : (
              <Value value={entry} depth={depth + 1} />
            )}
          </li>
        ))}
        {value.length > OBJECT_LIMIT && (
          <li>
            <Muted>{value.length - OBJECT_LIMIT} more entries, in the JSON</Muted>
          </li>
        )}
      </ol>
    )
  }

  if (isRecord(value)) {
    if (depth >= DEPTH_LIMIT) return <Muted>{Object.keys(value).length} fields, in the JSON</Muted>
    return <Fields record={value} depth={depth + 1} />
  }

  return <span className={MONO}>{String(value)}</span>
}

function Fields({ record, depth }: { record: Record<string, unknown>; depth: number }) {
  const entries = Object.entries(foldFlags(record))
  if (entries.length === 0) return <Muted>empty</Muted>
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[9rem_minmax(0,1fr)]">
      {entries.map(([key, value]) => {
        // a group of its own spans both columns, so every level keeps the same two
        const group = isRecord(value) && Object.keys(value).length > 0
        return (
          <Fragment key={key}>
            <dt
              className={cn(
                "text-xs",
                group ? "col-span-full pt-2 font-medium" : "text-muted-foreground pt-1 sm:pt-0.5"
              )}
            >
              {fieldLabel(key)}
            </dt>
            <dd className={cn("min-w-0 text-sm leading-5", group && "col-span-full")}>
              <Value value={value} depth={depth} />
            </dd>
          </Fragment>
        )
      })}
    </dl>
  )
}

// a readable view of whatever the tool saved; untrusted keys and values only ever render as text
export function ItemPreview({ id, data }: { id: string; data: Record<string, unknown> }) {
  return (
    <div id={id} className="mt-3 border-l-2 pl-4">
      <Fields record={data} depth={0} />
    </div>
  )
}
