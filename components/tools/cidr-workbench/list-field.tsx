"use client"

import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import type { ParsedList } from "@/lib/cidr-list"
import { counted } from "@/lib/cidr-workbench"

const PROBLEMS_SHOWN = 100

interface ListFieldProps {
  label: string
  value: string
  list: ParsedList
  // the text did not fit in the address bar, so a copied link opens without it
  unlinked: boolean
  onChange: (value: string) => void
}

export function ListField({ label, value, list, unlinked, onChange }: ListFieldProps) {
  const { entries, problems } = list
  const unusable = entries.length === 0 && problems.length > 0
  return (
    <div className="min-w-0 space-y-2">
      <Field
        label={label}
        hint={summary(list, unlinked)}
        error={unusable ? `No line could be read. ${problems[0].reason}` : null}
      >
        {(control) => (
          <Textarea
            {...control}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={"10.0.0.0/24\n10.0.1.0 255.255.255.0\n192.0.2.10 - 192.0.2.40"}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            wrap="off"
            className="max-h-96 min-h-44 overflow-auto font-mono md:text-[0.8125rem]"
          />
        )}
      </Field>
      {problems.length > 0 && (
        <details open className="border-warning border-l-2 pl-3 text-sm">
          <summary className="focus-visible:ring-ring min-h-6 cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2">
            {counted(problems.length, "line")} not used
          </summary>
          <ul className="scrollbar-slim mt-1 max-h-48 space-y-1 overflow-y-auto">
            {problems.slice(0, PROBLEMS_SHOWN).map((problem, index) => (
              <li key={index} className="text-muted-foreground break-words">
                <span className="text-foreground">Line {problem.line}</span>{" "}
                <span className="text-foreground font-mono break-all">{problem.text}</span>:{" "}
                {problem.reason}
              </li>
            ))}
          </ul>
          {problems.length > PROBLEMS_SHOWN && (
            <p className="text-muted-foreground mt-1">
              And {counted(problems.length - PROBLEMS_SHOWN, "more line")}.
            </p>
          )}
        </details>
      )}
      {value && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto min-h-6 px-0"
          onClick={() => onChange("")}
        >
          Clear {label.toLowerCase().replace(/ (a|b)$/, (letter) => letter.toUpperCase())}
        </Button>
      )}
    </div>
  )
}

function summary({ entries, hostBits, anyLines, asides }: ParsedList, unlinked: boolean): string {
  if (entries.length === 0) {
    return "Prefixes, ranges, single addresses, masks or whole config lines, IPv4 and IPv6."
  }
  return [
    `${counted(entries.length, "entry", "entries")} read.`,
    hostBits > 0 &&
      `${formatHostBits(hostBits)} a host address, so the network around it was used.`,
    anyLines > 0 && `"any" was left out on ${counted(anyLines, "line")}.`,
    asides > 0 &&
      `${counted(asides, "next hop, gateway or broadcast address was", "next hop, gateway or broadcast addresses were")} left out.`,
    unlinked && "This list is too long for the link, so a shared link opens without it.",
  ]
    .filter(Boolean)
    .join(" ")
}

const formatHostBits = (count: number) =>
  `${counted(count, "entry", "entries")} ${count === 1 ? "has" : "have"}`
