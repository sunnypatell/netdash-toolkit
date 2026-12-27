"use client"

import { useDeferredValue, useMemo, useState } from "react"
import { parseAsBoolean, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Braces, CornerLeftUp, CornerUpLeft, Download, TriangleAlert, Wrench } from "lucide-react"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ChoiceRow } from "@/components/tools/shared/choice-row"
import { Choose } from "@/components/tools/shared/choose"
import { TextSource, type SourceText } from "@/components/tools/shared/text-source"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ToolHeader } from "@/components/ui/tool-header"
import { dateStamp, downloadTextFile, type DownloadMime } from "@/lib/download"
import { formatBytes } from "@/lib/format"
import { plural, type JsonIndent, type JsonProblem } from "@/lib/json-format"
import type { JsonOutput, JsonRequest } from "@/lib/json-document"
import { cn } from "@/lib/utils"
import { JsonTree } from "./tree"
import { useJson } from "./use-json"

const OUTPUTS: ReadonlyArray<{ value: JsonOutput; label: string }> = [
  { value: "pretty", label: "Formatted" },
  { value: "minify", label: "Minified" },
  { value: "tree", label: "Tree" },
  { value: "yaml", label: "YAML" },
  { value: "csv", label: "CSV" },
]
const INDENTS: ReadonlyArray<{ value: JsonIndent; label: string }> = [
  { value: "2", label: "2 spaces" },
  { value: "4", label: "4 spaces" },
  { value: "tab", label: "Tab" },
]
const FILES: Partial<Record<JsonOutput, { extension: string; mime: DownloadMime }>> = {
  yaml: { extension: "yaml", mime: "text/plain" },
  csv: { extension: "csv", mime: "text/csv" },
}

// more text than this in one block makes the page scroll badly
const SHOWN = 200_000

const EXAMPLES = [
  {
    label: "a list of hosts",
    text: '{"site":"lab","hosts":[{"name":"web-1","ip":"192.0.2.10","ports":[80,443],"up":true},{"name":"db-1","ip":"192.0.2.20","ports":[5432],"up":false}]}',
  },
  {
    label: "one with mistakes",
    text: '{\n  // copied from a config file\n  name: \'web-1\',\n  "ports": [80, 443,],\n  "up": True\n}',
  },
  {
    label: "numbers that get rounded",
    text: '{"id": 9007199254740993, "role": "user", "role": "admin"}',
  },
]

interface Change {
  previous: SourceText
  notes: string[]
}

export function JSONFormatter() {
  // a pasted document is often somebody's api response, so only the options are in the url
  const [{ indent, output, sort, path }, setQuery] = useQueryStates(
    {
      indent: parseAsStringLiteral(INDENTS.map(({ value }) => value)).withDefault("2"),
      output: parseAsStringLiteral(OUTPUTS.map(({ value }) => value)).withDefault("pretty"),
      sort: parseAsBoolean.withDefault(false),
      path: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const [source, setSource] = useState<SourceText>({ text: "" })
  const [change, setChange] = useState<Change | null>(null)

  const text = useDeferredValue(source.text)
  const request = useMemo<JsonRequest>(
    () => ({ indent, output, sort, path }),
    [indent, output, sort, path]
  )
  const { reply, busy, rows } = useJson(text, request)

  const edit = (next: SourceText) => {
    setSource(next)
    setChange(null)
  }
  const rewrite = (next: string, notes: string[]) => {
    setChange({ previous: source, notes })
    setSource({ text: next })
  }

  const empty = !text.trim()
  const problem = empty ? null : (reply?.problem ?? null)
  const { repair = null, table = null } = reply ?? {}
  const good = !empty && reply && !problem ? reply : null
  const file = FILES[output] ?? { extension: "json", mime: "application/json" as const }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Braces}
        title="JSON Formatter"
        description="Format, check, repair, search and convert JSON, including files of many megabytes"
      />

      <div className="space-y-3">
        <TextSource
          label="JSON"
          value={source}
          onChange={edit}
          placeholder='{"name": "web-1", "ports": [80, 443]}'
          hint="Read in this page and never sent. Comments, single quotes and trailing commas can be repaired."
          error={problem && `${problem.message} Line ${problem.line}, column ${problem.column}.`}
          accept=".json,.jsonl,.geojson,.har,.txt,.csv,.tsv,application/json"
          binaryHelp="JSON is plain text."
          examples={EXAMPLES}
          actions={
            change && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => edit(change.previous)}
              >
                <CornerUpLeft aria-hidden="true" />
                Undo the change
              </Button>
            )
          }
        />
        {problem && (
          <div className="space-y-3">
            <Excerpt problem={problem} />
            <div className="flex flex-wrap items-center gap-2">
              {table ? (
                <Button
                  type="button"
                  onClick={() => rewrite(table.text, [`Read ${plural(table.rows, "row")} of CSV`])}
                >
                  Read it as CSV, {plural(table.rows, "row")}
                </Button>
              ) : repair ? (
                <Button type="button" onClick={() => rewrite(repair.text, repair.changes)}>
                  <Wrench aria-hidden="true" />
                  Repair it
                </Button>
              ) : (
                <p className="text-muted-foreground text-sm">
                  This one cannot be repaired automatically without guessing.
                </p>
              )}
            </div>
            {!table && repair && repair.changes.length > 0 && (
              <Changes title="What it would change" notes={repair.changes} />
            )}
          </div>
        )}
        {change && change.notes.length > 0 && !problem && (
          <Changes title="What changed" notes={change.notes} />
        )}
      </div>

      {empty && (
        <EmptyResult>
          Clean, indented JSON, or the line and column of the mistake. Large files open as a tree
          you can browse.
        </EmptyResult>
      )}
      {!empty && !reply && <LoadingRows label="Reading the document" />}

      {good && (
        <div className="space-y-6">
          <Answer spoken={busy ? "" : `Valid. ${good.summary}`}>
            <span className="text-success font-medium">Valid.</span> {good.summary}
          </Answer>

          {good.warnings.length > 0 && (
            <ul className="space-y-1">
              {good.warnings.map((warning, index) => (
                <li key={index} className="flex gap-2 text-sm">
                  <TriangleAlert
                    className="text-warning mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">{warning.message}</span>
                </li>
              ))}
              {good.hidden > 0 && (
                <li className="text-muted-foreground pl-6 text-sm">
                  And {good.hidden.toLocaleString("en-US")} more like these.
                </li>
              )}
            </ul>
          )}

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
              <ChoiceRow
                label="Show as"
                options={OUTPUTS}
                value={output}
                onChange={(value) => void setQuery({ output: value })}
              />
              <div className="flex min-h-9 items-center gap-2">
                <Checkbox
                  id="json-sort"
                  checked={sort}
                  onCheckedChange={(checked) => void setQuery({ sort: checked === true })}
                />
                <Label htmlFor="json-sort" className="font-normal">
                  Sort keys, to compare two documents
                </Label>
              </div>
            </div>
            <div className={cn("grid gap-4", output === "pretty" && "sm:grid-cols-[1fr_10rem]")}>
              <Field
                label="Only this part"
                error={path.trim() ? good.pathError : null}
                hint={
                  good.matches === null
                    ? "Optional. A JSONPath such as $.hosts[*].ip or $..name"
                    : `${plural(good.matches, "match", "matches")}.`
                }
              >
                {(control) => (
                  <Input
                    {...control}
                    value={path}
                    onChange={(event) => void setQuery({ path: event.target.value || null })}
                    placeholder="$"
                    autoCapitalize="none"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="h-10 font-mono"
                  />
                )}
              </Field>
              {output === "pretty" && (
                <Choose
                  label="Indent"
                  value={indent}
                  options={INDENTS}
                  onChange={(value) => void setQuery({ indent: value })}
                />
              )}
            </div>
          </div>

          <Section
            title={OUTPUTS.find(({ value }) => value === output)!.label}
            aside={
              good.text && (
                <span className="flex flex-wrap items-center gap-1">
                  <CopyButton value={good.text} label="output">
                    Copy
                  </CopyButton>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      downloadTextFile(
                        good.text,
                        `${(source.name ?? "json").replace(/\.\w+$/, "")}-${dateStamp()}.${file.extension}`,
                        file.mime
                      )
                    }
                  >
                    <Download aria-hidden="true" />
                    Download
                  </Button>
                  {(output === "pretty" || output === "minify") && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => rewrite(good.text, [])}
                    >
                      <CornerLeftUp aria-hidden="true" />
                      Use as input
                    </Button>
                  )}
                </span>
              )
            }
          >
            {busy ? (
              <LoadingRows label="Working" />
            ) : good.pathError ? (
              <p className="text-muted-foreground text-sm">
                Nothing to show until the path above is finished.
              </p>
            ) : good.outputError ? (
              <p role="status" className="text-sm">
                {good.outputError}
              </p>
            ) : output === "tree" ? (
              <JsonTree key={`${path}|${sort}`} rows={rows} label="Document" />
            ) : (
              <Text text={good.text} note={good.note} wrap={output === "minify"} />
            )}
          </Section>
        </div>
      )}
    </div>
  )
}

function Excerpt({ problem }: { problem: JsonProblem }) {
  return (
    <pre
      tabIndex={0}
      aria-label={`Line ${problem.line}, with a mark under column ${problem.column}`}
      className="scrollbar-slim bg-muted focus-visible:ring-ring overflow-x-auto rounded-md px-3 py-2 font-mono text-xs leading-5 outline-none focus-visible:ring-2"
    >
      {problem.excerpt || " "}
      {"\n"}
      <span className="text-destructive font-semibold">{`${" ".repeat(problem.caret)}^`}</span>
    </pre>
  )
}

function Changes({ title, notes }: { title: string; notes: readonly string[] }) {
  return (
    <div className="text-sm">
      <p className="font-medium">{title}</p>
      <ul className="text-muted-foreground list-disc pl-5">
        {notes.map((note, index) => (
          <li key={index} className="break-words">
            {note}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Text({ text, note, wrap }: { text: string; note: string | null; wrap: boolean }) {
  return (
    <div className="space-y-2">
      {note && <p className="text-muted-foreground text-sm">{note}</p>}
      <pre
        tabIndex={0}
        aria-label="Output"
        className={cn(
          "scrollbar-slim bg-muted focus-visible:ring-ring max-h-[36rem] overflow-auto rounded-md p-3 font-mono text-[0.8125rem] leading-5 outline-none focus-visible:ring-2",
          wrap && "break-all whitespace-pre-wrap"
        )}
      >
        {text.length > SHOWN ? text.slice(0, SHOWN) : text}
      </pre>
      {text.length > SHOWN && (
        <p className="text-muted-foreground text-sm">
          The first {formatBytes(SHOWN, { binary: false, decimals: 0 })} of{" "}
          {formatBytes(text.length, { binary: false })}. Copy and Download take all of it, and Tree
          browses all of it.
        </p>
      )}
    </div>
  )
}
