"use client"

import { Suspense, lazy, useEffect, useRef, useState, type KeyboardEvent } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { BookOpen } from "lucide-react"
import { Section } from "@/components/net/section"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  REFERENCE_TABLES,
  TABLE_IDS,
  type ReferenceEntry,
  type TableId,
} from "@/lib/reference/entry"
import { toRecord, toRows } from "@/lib/reference/export"

const loadResults = () => import("./results")
const Results = lazy(() => loadResults().then((m) => ({ default: m.Results })))

const EXAMPLES = ["443", "169.254.10.4", "nxdomain", "gre", "418", "option 66", "vlan 1002"]

export function ReferenceHub() {
  const [{ q, table }, setQuery] = useQueryStates(
    { q: parseAsString.withDefault(""), table: parseAsStringLiteral(TABLE_IDS) },
    { history: "replace" }
  )
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState<readonly ReferenceEntry[]>([])
  const searching = q.trim() !== "" || table !== null

  // the tables arrive behind the first paint, so the first keystroke already has them
  useEffect(() => void loadResults(), [])

  const results = () => [
    ...(list.current?.querySelectorAll<HTMLElement>("[data-result] > a:first-child") ?? []),
  ]

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const links = results()
    const at = links.indexOf(document.activeElement as HTMLElement)
    const inInput = document.activeElement === input.current
    let target: HTMLElement | null | undefined
    if (event.key === "ArrowDown" && (inInput || at >= 0)) target = links[at + 1]
    else if (event.key === "Enter" && inInput) target = links[0]
    else if (event.key === "ArrowUp" && at >= 0) target = links[at - 1] ?? input.current
    else if (event.key === "Escape" && at >= 0) target = input.current
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  const pickTable = (next: TableId | null) => void setQuery({ table: next })

  return (
    // overflow-visible: table headers stick to the page, and a scroll container here would stop them
    <div className="tool-container overflow-visible" onKeyDown={onKeyDown}>
      <ToolHeader
        icon={BookOpen}
        title="Reference Hub"
        description="Ports, protocols, codes, ranges and options in one search, each with a plain explanation"
        actions={
          <ExportMenu
            name="reference"
            disabled={!searching || shown.length === 0}
            formats={[csvFormat(() => toRows(shown)), jsonFormat(() => shown.map(toRecord))]}
          />
        }
      />

      <div className="space-y-2">
        <Field
          label="Number, name, code or address"
          hint={
            <span className="max-md:hidden">
              Arrow keys move through the results, Esc comes back here.
            </span>
          }
        >
          {(control) => (
            <Input
              {...control}
              ref={input}
              type="search"
              value={q}
              onChange={(event) => void setQuery({ q: event.target.value })}
              placeholder="443, gre, 169.254.10.4 or nxdomain"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 max-w-xl font-mono md:text-sm"
            />
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={(value) => void setQuery({ q: value, table: null })} />
      </div>

      <div ref={list}>
        {searching ? (
          <Suspense
            fallback={
              <p data-panel-fallback className="text-muted-foreground py-8 text-sm">
                Loading tables
              </p>
            }
          >
            <Results
              q={q}
              table={table}
              onTable={pickTable}
              onBrowse={(next) => void setQuery({ q: "", table: next })}
              onShown={setShown}
            />
          </Suspense>
        ) : (
          <Section title="Tables" aside={REFERENCE_TABLES.length}>
            <ul className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {REFERENCE_TABLES.map(({ id, label, about }) => (
                <li key={id} className="border-b">
                  <button
                    type="button"
                    onClick={() => pickTable(id)}
                    className="focus-visible:ring-ring group flex h-full w-full flex-col rounded-sm py-3 text-left outline-none focus-visible:ring-2"
                  >
                    <span className="text-link font-medium underline-offset-4 group-hover:underline">
                      {label}
                    </span>
                    <span className="text-muted-foreground mt-0.5 block text-sm text-pretty">
                      {about}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  )
}
