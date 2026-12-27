"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { FileSearch } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  explainRegex,
  fromOtherDialect,
  plainRegexError,
  readRegexLiteral,
  type RegexExplanation,
} from "@/lib/regex-explain"
import { REGEX_PRESETS } from "@/lib/regex-presets"
import {
  REGEX_FLAGS,
  createRegexWorker,
  runRegexMatch,
  type RegexMatchItem,
  type RegexMatchResult,
} from "@/lib/regex-run"
import { cn } from "@/lib/utils"

// a match cannot be interrupted, so one that runs away is stopped by killing its worker
const DEADLINE_MS = 1000
const DEBOUNCE_MS = 150
const MAX_MATCHES = 500
const ROWS = 25
// longer text would make a link nobody can paste
const MAX_LINKED = 500

const FIRST = REGEX_PRESETS[0]

interface Outcome {
  pattern: string
  input: string
  // null when it was stopped
  result: RegexMatchResult | null
}

interface Request {
  pattern: string
  flags: string
  input: string
  replacement: string
}

function compile(pattern: string, flags: string): string | null {
  try {
    new RegExp(pattern, flags)
    return null
  } catch (error) {
    return plainRegexError(error instanceof Error ? error.message : String(error), pattern)
  }
}

const canonical = (flags: string) =>
  REGEX_FLAGS.filter(({ key }) => flags.includes(key) && !(key === "u" && flags.includes("v")))
    .map(({ key }) => key)
    .join("")

const readEscapes = (text: string) =>
  text.replace(/\\([nt\\])/g, (_, char: string) =>
    char === "n" ? "\n" : char === "t" ? "\t" : "\\"
  )

function useMatches(request: Request | null) {
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [offThread, setOffThread] = useState(true)
  const held = useRef<{ worker: Worker; url: string } | null>(null)
  const lastId = useRef(0)

  const stop = () => {
    if (!held.current) return
    held.current.worker.terminate()
    URL.revokeObjectURL(held.current.url)
    held.current = null
  }
  useEffect(() => stop, [])

  useEffect(() => {
    if (!request) {
      setOutcome(null)
      return
    }
    const { pattern, input } = request
    const settle = (result: RegexMatchResult | null) =>
      setOutcome({ pattern, input, result: result?.deadlineHit ? null : result })
    // set while the worker is busy with this request
    let release: (() => void) | null = null

    const wait = setTimeout(() => {
      held.current ??= createRegexWorker(DEADLINE_MS)
      const worker = held.current?.worker
      setOffThread(Boolean(worker))
      if (!worker) {
        settle(runRegexMatch({ ...request, maxMatches: MAX_MATCHES }, DEADLINE_MS))
        return
      }
      const id = ++lastId.current
      const onMessage = (event: MessageEvent<RegexMatchResult>) => {
        if (event.data.id !== id) return
        release?.()
        settle(event.data)
      }
      const limit = setTimeout(() => {
        release?.()
        stop()
        settle(null)
      }, DEADLINE_MS + 100)
      release = () => {
        clearTimeout(limit)
        worker.removeEventListener("message", onMessage)
        release = null
      }
      worker.addEventListener("message", onMessage)
      worker.postMessage({ ...request, id, maxMatches: MAX_MATCHES })
    }, DEBOUNCE_MS)

    return () => {
      clearTimeout(wait)
      if (!release) return
      // a busy worker would make the next request wait, and be blamed for the time
      release()
      stop()
    }
  }, [request])

  return { outcome, offThread }
}

export function RegexTester() {
  const id = useId()
  const [query, setQuery] = useQueryStates(
    {
      pattern: parseAsString.withDefault(FIRST.pattern),
      flags: parseAsString.withDefault(FIRST.flags),
      test: parseAsString.withDefault(FIRST.sample),
      replace: parseAsString.withDefault(""),
    },
    { history: "replace" }
  )
  const [longText, setLongText] = useState<string | null>(null)
  const { pattern, replace } = query
  const flags = canonical(query.flags)
  // empty in the link and not missing, or the link would open on the example text
  const held = query.test === "" ? longText : null
  const text = held ?? query.test

  const setText = (value: string) => {
    const long = value.length > MAX_LINKED
    setLongText(long ? value : null)
    void setQuery({ test: long ? "" : value })
  }

  const error = useMemo(() => (pattern ? compile(pattern, flags) : null), [pattern, flags])
  const valid = Boolean(pattern) && !error
  const explained = useMemo(
    () => (valid ? explainRegex(pattern, flags) : null),
    [valid, pattern, flags]
  )
  const translated = useMemo(() => fromOtherDialect(pattern, flags), [pattern, flags])
  const request = useMemo(
    () => (valid ? { pattern, flags, input: text, replacement: readEscapes(replace) } : null),
    [valid, pattern, flags, text, replace]
  )
  const { outcome, offThread } = useMatches(request)
  const result = outcome?.result
  const preset = REGEX_PRESETS.find((one) => one.pattern === pattern && one.flags === flags)
  const names = explained?.groups.map((name, i) => name ?? `Group ${i + 1}`) ?? []

  const toggle = (key: string, on: boolean) => {
    // u and v rule each other out
    const others = on && key === "u" ? "v" : on && key === "v" ? "u" : ""
    const rest = flags.replace(key, "").replace(others, "")
    void setQuery({ flags: canonical(on ? rest + key : rest) })
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileSearch}
        title="Regex Tester"
        description="Test a JavaScript regular expression on your own text, with its groups, a replace preview and the pattern in words"
        actions={
          <ExportMenu
            name="regex-matches"
            disabled={!result?.matches.length}
            formats={[
              csvFormat(() =>
                toCsv(
                  ["Position", "Match", ...names],
                  (result?.matches ?? []).map((match) => [
                    match.index,
                    match.match,
                    ...match.groups.map((group) => group.value ?? ""),
                  ])
                )
              ),
              jsonFormat(() =>
                (result?.matches ?? []).map((match) => ({
                  index: match.index,
                  match: match.match,
                  groups: Object.fromEntries(
                    match.groups.map((group, i) => [names[i], group.value])
                  ),
                }))
              ),
            ]}
          />
        }
      />

      <div className="space-y-4">
        <div className="flex flex-wrap items-start gap-4">
          <Field
            label="Regular expression"
            error={error}
            className="w-full min-w-0 flex-1 basis-80"
          >
            {(control) => (
              <div className="flex gap-2">
                <Textarea
                  {...control}
                  rows={1}
                  value={pattern}
                  onChange={(event) =>
                    void setQuery({ pattern: event.target.value.replace(/[\r\n]/g, "") })
                  }
                  onPaste={(event) => {
                    const { selectionStart, selectionEnd, value } = event.currentTarget
                    if (selectionStart !== 0 || selectionEnd !== value.length) return
                    const literal = readRegexLiteral(event.clipboardData.getData("text/plain"))
                    if (!literal) return
                    event.preventDefault()
                    void setQuery(literal)
                  }}
                  placeholder="\d+ or /\d+/g"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="min-h-10 resize-none font-mono break-all"
                />
                <CopyButton
                  value={pattern}
                  label="regular expression"
                  variant="outline"
                  className="size-10"
                />
              </div>
            )}
          </Field>
          <Field label="Start from" className="w-full sm:w-60">
            {(control) => (
              <Select
                value={preset?.label ?? "own"}
                onValueChange={(label) => {
                  const next = REGEX_PRESETS.find((one) => one.label === label)
                  if (!next) return
                  setLongText(null)
                  void setQuery({ pattern: next.pattern, flags: next.flags, test: next.sample })
                }}
              >
                <SelectTrigger {...control} className="data-[size=default]:h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-80">
                  {!preset && (
                    <SelectItem value="own" disabled>
                      Your own pattern
                    </SelectItem>
                  )}
                  {REGEX_PRESETS.map(({ label }) => (
                    <SelectItem key={label} value={label}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>

        {translated && (
          <p className="text-sm">
            Part of this is Python, PCRE or POSIX spelling, which JavaScript reads differently.{" "}
            {translated.note && `${translated.note} `}
            <button
              type="button"
              className="text-link focus-visible:ring-ring min-h-6 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
              onClick={() =>
                void setQuery({ pattern: translated.pattern, flags: translated.flags })
              }
            >
              Rewrite it for JavaScript
            </button>
          </p>
        )}

        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-sm font-medium">Flags</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {REGEX_FLAGS.map(({ key, label }) => (
              <Label key={key} htmlFor={`${id}-${key}`} className="min-h-6 gap-2 font-normal">
                <Checkbox
                  id={`${id}-${key}`}
                  checked={flags.includes(key)}
                  onCheckedChange={(on) => toggle(key, on === true)}
                />
                <span>
                  <code className="font-mono font-medium">{key}</code>{" "}
                  <span className="text-muted-foreground">{label}</span>
                </span>
              </Label>
            ))}
          </div>
        </fieldset>

        <Field
          label="Text to search"
          hint={held !== null ? "Text this long is not put in the page address." : undefined}
        >
          {(control) => (
            <Textarea
              {...control}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Paste a log, a config or any text"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="scrollbar-slim field-sizing-fixed h-32 resize-y font-mono md:text-sm"
            />
          )}
        </Field>

        {!offThread && (
          <p className="text-muted-foreground text-sm">
            This browser has no background workers, so a pattern that runs away can freeze the page.
          </p>
        )}
      </div>

      {!pattern ? (
        <EmptyResult>Type a pattern, or start from one in the list.</EmptyResult>
      ) : (
        explained && (
          <div className="space-y-8">
            {outcome &&
              (result ? (
                <Found result={result} input={outcome.input} />
              ) : (
                <Stopped nested={explained.nested} />
              ))}

            <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
              {result && result.matches.length > 0 && (
                <Matches result={result} input={outcome.input} names={names} />
              )}
              <InWords explained={explained} />
            </div>

            <Section title="Replace">
              <div className="space-y-3">
                <Field
                  label="Replace each match with"
                  hint="$1 or $<name> is a group, $& the whole match, \n a line break. Empty removes the matches."
                  className="max-w-2xl"
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={replace}
                      onChange={(event) => void setQuery({ replace: event.target.value })}
                      placeholder="[$&]"
                      autoCapitalize="none"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="font-mono"
                    />
                  )}
                </Field>
                {result?.replaced && result.total > 0 && (
                  <TextBlock
                    label="Text after replacing"
                    aside={<CopyButton value={result.replaced} label="text after replacing" />}
                  >
                    {result.replaced}
                  </TextBlock>
                )}
              </div>
            </Section>
          </div>
        )
      )}
    </div>
  )
}

function TextBlock({
  label,
  aside,
  children,
}: {
  label: string
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="bg-muted flex items-start gap-2 rounded-md">
      <pre
        tabIndex={0}
        role="region"
        aria-label={label}
        className="focus-visible:ring-ring scrollbar-slim max-h-80 min-w-0 flex-1 overflow-y-auto rounded-md px-3 py-2.5 font-mono text-sm leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-2"
      >
        {children}
      </pre>
      {aside && <div className="p-1">{aside}</div>}
    </div>
  )
}

function Found({ result, input }: { result: RegexMatchResult; input: string }) {
  const { total, matches } = result
  const count =
    total === 0
      ? "No match"
      : `${total.toLocaleString("en-US")} ${total === 1 ? "match" : "matches"}`
  return (
    <div className="space-y-3">
      <Answer spoken={count}>
        <strong>{count}</strong>
        {total > 0 && ` in ${result.scanMs < 1 ? "under 1" : result.scanMs} ms`}
      </Answer>
      {input && (
        <TextBlock label="Text with the matches marked">{marked(input, matches)}</TextBlock>
      )}
    </div>
  )
}

function marked(input: string, matches: RegexMatchItem[]) {
  const parts: React.ReactNode[] = []
  let at = 0
  matches.forEach(({ index, match }, i) => {
    parts.push(input.slice(at, index))
    parts.push(
      <mark
        key={i}
        // the line style alternates so two matches side by side read as two
        className={cn(
          "bg-warning-surface text-foreground border-warning",
          match ? "border-b-2" : "border-l-2",
          i % 2 === 1 && "border-dashed"
        )}
      >
        {match}
      </mark>
    )
    at = index + match.length
  })
  parts.push(input.slice(at))
  return parts
}

function Stopped({ nested }: { nested: string | null }) {
  const said = "Stopped: the pattern was still running after 1 second"
  return (
    <div className="space-y-1">
      <Answer spoken={said}>
        <strong>{said}</strong>
      </Answer>
      <p className="max-w-3xl text-sm text-pretty">
        {nested ? (
          <>
            <code className="font-mono break-all">{nested}</code> repeats something that already
            repeats, so text that almost matches is tried in every possible split. Repeat it once,
            or make each round start with a character the inside cannot match.
          </>
        ) : (
          "Two parts of the pattern can probably match the same characters, so text that almost matches is tried in every possible split. Make those parts distinct, or test with less text."
        )}{" "}
        This is called catastrophic backtracking, and on a server it is a way to be knocked over.
      </p>
    </div>
  )
}

function Matches({
  result,
  input,
  names,
}: {
  result: RegexMatchResult
  input: string
  names: string[]
}) {
  const [all, setAll] = useState(false)
  const rows = useMemo(() => {
    let line = 1
    let lineStart = 0
    let at = 0
    return result.matches.map((match) => {
      for (; at < match.index; at++) {
        if (input[at] !== "\n") continue
        line++
        lineStart = at + 1
      }
      return { match, place: `${line}:${match.index - lineStart + 1}` }
    })
  }, [result, input])
  const positions = result.matches.some((match) =>
    match.groups.some((group) => group.start !== undefined)
  )

  return (
    <Section
      title="Matches"
      aside={
        <CopyButton
          value={() => result.matches.map((match) => match.match).join("\n")}
          label="matches"
          className="-my-2"
        />
      }
      description={
        result.truncated ? `The first ${MAX_MATCHES} are listed. The rest are counted.` : undefined
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Line:column</TableHead>
            <TableHead scope="col">Match</TableHead>
            {names.map((name, i) => (
              <TableHead key={i} scope="col">
                {name}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, all ? undefined : ROWS).map(({ match, place }, i) => (
            <TableRow key={i}>
              <TableCell className="tabular text-muted-foreground">{place}</TableCell>
              <TableCell className="max-w-72 min-w-24 font-mono text-xs break-words whitespace-normal">
                {match.match || <Blank>empty</Blank>}
              </TableCell>
              {match.groups.map((group) => (
                <TableCell key={group.key} className="font-mono text-xs">
                  {group.value === null ? (
                    <Blank>not used</Blank>
                  ) : (
                    group.value || <Blank>empty</Blank>
                  )}
                  {positions && group.start !== undefined && (
                    <span className="text-muted-foreground"> at {group.start}</span>
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > ROWS && (
        <Button type="button" variant="outline" size="sm" onClick={() => setAll(!all)}>
          {all ? `Show the first ${ROWS}` : `Show all ${rows.length}`}
        </Button>
      )}
    </Section>
  )
}

function Blank({ children }: { children: string }) {
  return <span className="text-muted-foreground font-sans italic">{children}</span>
}

function InWords({ explained }: { explained: RegexExplanation }) {
  const [all, setAll] = useState(false)
  const { steps } = explained
  return (
    <Section title="The pattern in words" description={explained.needsUnicode}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Part</TableHead>
            <TableHead scope="col">Matches</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {steps.slice(0, all ? undefined : ROWS).map((step, i) => (
            <TableRow key={i}>
              <TableCell
                className="max-w-56 py-1.5 align-top font-mono text-xs break-all whitespace-pre-wrap"
                style={{ paddingInlineStart: `${0.5 + Math.min(step.depth, 5)}rem` }}
              >
                {step.text}
              </TableCell>
              <TableCell className="min-w-40 py-1.5 whitespace-normal">{step.says}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {steps.length > ROWS && (
        <Button type="button" variant="outline" size="sm" onClick={() => setAll(!all)}>
          {all ? `Show the first ${ROWS}` : `Show all ${steps.length}`}
        </Button>
      )}
      {explained.unusual.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Uses {explained.unusual.join(" and ")}, which Go, Rust and ripgrep leave out by default.
        </p>
      )}
      {explained.groups.some(Boolean) && (
        <p className="text-muted-foreground text-sm">
          Python writes a named group as (?P&lt;name&gt;...) and refuses it without the P.
        </p>
      )}
    </Section>
  )
}
