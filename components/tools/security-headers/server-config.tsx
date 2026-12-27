"use client"

import { useState } from "react"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { configFor, SERVER_KINDS, type HeaderLine, type ServerKind } from "@/lib/server-config"

const names = new Intl.ListFormat("en", { type: "conjunction" })

export function ServerConfig({
  headers,
  likely,
}: {
  headers: readonly HeaderLine[]
  likely: ServerKind
}) {
  const [kind, setKind] = useState(likely)
  const config = configFor(kind, headers)
  const trial = headers.some(({ name }) => name === "Content-Security-Policy-Report-Only")
  const strict = headers.some(({ name }) => name === "Strict-Transport-Security")
  const sent = headers.filter(({ replaces }) => replaces).map(({ name }) => name)
  return (
    <Section
      title={sent.length > 0 ? "Headers to add or change" : "Headers to add"}
      aside={
        <Select value={kind} onValueChange={(next) => setKind(next as ServerKind)}>
          <SelectTrigger size="sm" aria-label="Server" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SERVER_KINDS.map(({ id, label }) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      description={SERVER_KINDS.find(({ id }) => id === kind)?.where}
    >
      <div className="bg-muted flex items-start rounded-lg">
        <pre
          tabIndex={0}
          aria-label="Configuration"
          className="focus-visible:ring-ring scrollbar-slim min-w-0 flex-1 overflow-x-auto rounded-lg p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
        >
          {config}
        </pre>
        <CopyButton value={config} label="configuration" className="m-1" />
      </div>
      {(trial || strict || sent.length > 0) && (
        <ul className="text-muted-foreground max-w-3xl space-y-1 text-sm text-pretty">
          {sent.length > 0 && (
            <li>
              {names.format(sent)}{" "}
              {sent.length === 1
                ? "is sent already. Change that line, do not add a second one."
                : "are sent already. Change those lines, do not add second ones."}
            </li>
          )}
          {trial && (
            <li>
              The content policy is on trial: it reports what it would block in the browser console
              and blocks nothing. Allow what your pages need, then rename it to
              Content-Security-Policy.
            </li>
          )}
          {strict && (
            <li>
              Strict-Transport-Security covers subdomains here. Drop includeSubDomains if any of
              them still needs plain http, since browsers remember it for a year.
            </li>
          )}
        </ul>
      )}
    </Section>
  )
}
