"use client"

import { useState } from "react"
import { LookupBudget } from "@/components/tools/email-diagnostics/lookup-budget"
import { Mark } from "@/components/tools/email-diagnostics/mark"
import { RunError } from "@/components/net/run-status"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { publishedTxt } from "@/lib/dns-records-build/current"
import {
  SPF_START,
  buildSpf,
  isLookup,
  joinWords,
  readSpfState,
  toSpfTerm,
  type SpfState,
} from "@/lib/dns-records-build/spf"
import { dohAsk } from "@/lib/email/dns"
import { SPF_SERVICES } from "@/lib/email/providers"
import { evaluateSpf, explainSpfTerm, parseSpfTerm } from "@/lib/email/spf"
import { useDraft, type PanelProps } from "./draft"
import { Choice, RemoveButton } from "./fields"
import { Frame } from "./frame"

const ENDINGS = [
  { id: "~", label: "~all, mark it as suspicious" },
  { id: "-", label: "-all, fail it" },
  { id: "?", label: "?all, no verdict" },
  { id: "+", label: "+all, let everyone send" },
  { id: "none", label: "Leave it out" },
] as const

interface Counted {
  // lookups inside each include, on top of the one it costs itself
  nested: Record<string, number>
  // includes that can cost more, depending on who sends
  partial: string[]
  // includes that hold no usable record, or gave no answer
  trouble: { name: string; text: string }[]
}

async function countIncludes(names: readonly string[], signal: AbortSignal): Promise<Counted> {
  const ask = dohAsk(signal)
  const reports = await Promise.all(names.map((name) => evaluateSpf(name, ask)))
  const nested: Counted["nested"] = {}
  const partial: Counted["partial"] = []
  const trouble: Counted["trouble"] = []
  reports.forEach((report, index) => {
    const name = names[index]
    const add = (text: string) => trouble.push({ name, text })
    if (report.state === "failed") return add(`${name} did not answer`)
    if (report.state === "none") add(`${name} publishes no SPF record, which breaks yours`)
    if (report.state === "permerror") add(`${name} is broken itself: ${report.errors[0]}`)
    nested[name] = report.lookups
    if (report.atLeast) partial.push(name)
  })
  return { nested, partial, trouble }
}

export default function SpfPanel(props: PanelProps) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [known, setKnown] = useState<Counted["nested"]>({})
  const [partial, setPartial] = useState<Counted["partial"]>([])
  const count = useRun<[string[]], Counted>(async ({ signal }, names) => {
    const counted = await countIncludes(names, signal)
    setKnown((prev) => ({ ...prev, ...counted.nested }))
    setPartial((prev) => [...prev, ...counted.partial])
    return counted
  })
  const { state, edit, host } = useDraft<SpfState>(props, {
    start: SPF_START,
    read: (link) => readSpfState(link.values),
    build: buildSpf,
  })
  const draft = buildSpf(state, host, known, partial)
  const listed = new Set(state.terms.map((raw) => parseSpfTerm(raw).value?.toLowerCase()))
  const trouble = count.data?.trouble.filter(({ name }) => listed.has(name)) ?? []

  const add = (input: string) => {
    const whole = readSpfState([input])
    if (whole) {
      edit(whole)
      setText("")
      return setError(null)
    }
    const terms: string[] = []
    for (const part of toSpfWords(input)) {
      const result = toSpfTerm(part)
      if ("error" in result) return setError(result.error)
      if (!state.terms.includes(result.term)) terms.push(result.term)
    }
    edit({ ...state, terms: [...state.terms, ...new Set(terms)] })
    setText("")
    setError(null)
  }

  return (
    <Frame
      noun="SPF record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name: host, type: "TXT" }}
      load={async (signal) => {
        const found = await publishedTxt(host, "spf", signal)
        const next = readSpfState(found.values)
        if (next) edit(next)
        return found
      }}
    >
      <form
        className="flex items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (text.trim()) add(text)
          else setError("Enter an address, a range or a domain, such as 192.0.2.10 or sendgrid.net")
        }}
      >
        <Field
          label="Add a sender"
          hint="An address, a range, a domain to include, or a whole record."
          error={error}
          className="flex-1"
        >
          {(control) => (
            <Input
              {...control}
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                setError(null)
              }}
              placeholder="192.0.2.10"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="font-mono md:text-sm"
            />
          )}
        </Field>
        <Button type="submit" variant="outline" className="mt-5">
          Add
        </Button>
      </form>

      <Field label="Add a mail service">
        {(control) => (
          <Select
            value=""
            onValueChange={(term) => {
              if (!state.terms.includes(term)) edit({ ...state, terms: [...state.terms, term] })
            }}
          >
            <SelectTrigger {...control}>
              <SelectValue placeholder="Pick a service" />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value="mx">The servers in this domain&apos;s MX records</SelectItem>
              <SelectItem value="a">The server this domain points to</SelectItem>
              {[...SPF_SERVICES]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((service) => (
                  <SelectItem key={service.name} value={`include:${service.spf}`}>
                    {service.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      <div>
        <p className="border-b pb-1.5 text-sm font-medium">May send mail</p>
        {state.terms.length === 0 ? (
          <p className="text-muted-foreground py-2.5 text-sm">
            Nobody. That is right for a domain that sends no mail.
          </p>
        ) : (
          <ul className="divide-y">
            {state.terms.map((raw) => (
              <li key={raw} className="flex items-center gap-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <code className="font-mono text-[0.8125rem] break-all">{raw}</code>
                  <p className="text-muted-foreground text-sm">
                    {explainSpfTerm(parseSpfTerm(raw))}
                  </p>
                </div>
                <span className="tabular text-muted-foreground shrink-0 text-sm">
                  {isLookup(raw) && costOf(raw, known, partial)}
                </span>
                <RemoveButton
                  label={raw}
                  onClick={() =>
                    edit({ ...state, terms: state.terms.filter((term) => term !== raw) })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <LookupBudget used={draft.lookups} atLeast={draft.atLeast} />
        {draft.uncounted.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={count.busy}
              onClick={() => count.run(draft.uncounted)}
            >
              {count.busy ? "Counting" : "Count the rest"}
            </Button>
            <p className="text-muted-foreground min-w-0 flex-1 basis-56 text-sm text-pretty">
              {joinWords(draft.uncounted)} may cost more lookups inside.
            </p>
          </div>
        )}
        {trouble.length > 0 && (
          <p role="status" className="flex items-start gap-2 text-sm">
            <Mark severity="broken" className="mt-0.5" />
            <span>{trouble.map(({ text }) => text).join(". ")}.</span>
          </p>
        )}
        {count.error !== null && (
          <RunError error={count.error} onRetry={() => count.run(draft.uncounted)} />
        )}
      </div>

      <Choice
        label="Mail from anyone else"
        value={state.all}
        onChange={(all) => edit({ ...state, all })}
        options={ENDINGS}
        hint="With a DMARC policy, ~all is the safer choice. -all can lose forwarded mail before DMARC is checked."
      />
    </Frame>
  )
}

// service names hold spaces, so only a list of machine words is split
function toSpfWords(input: string): string[] {
  const whole = input.trim().replace(/\b(include|a|mx|ptr|ip4|ip6|exists):\s+/gi, "$1:")
  if ("term" in toSpfTerm(whole)) return [whole]
  return whole.split(/[\s,]+/).filter(Boolean)
}

function costOf(raw: string, known: Counted["nested"], partial: Counted["partial"]): string {
  const term = parseSpfTerm(raw)
  const follows = term.name === "include" || term.name === "redirect"
  const name = follows ? term.value?.toLowerCase() : undefined
  const inside = name ? known[name] : 0
  if (inside === undefined || (name && partial.includes(name)))
    return `${1 + (inside ?? 0)} or more`
  return `${1 + inside} lookup${inside === 0 ? "" : "s"}`
}
