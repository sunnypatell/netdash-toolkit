"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  AUTHORITIES,
  CAA_START,
  CAA_TAGS,
  buildCaa,
  readCaaState,
  type CaaRow,
  type CaaState,
} from "@/lib/dns-records-build/caa"
import { publishedValues } from "@/lib/dns-records-build/current"
import { useDraft, type PanelProps } from "./draft"
import { Choice, RemoveButton, TextField, errorFor } from "./fields"
import { Frame } from "./frame"

const SUGGESTIONS = AUTHORITIES.map(({ domain, name }) => ({ value: domain, label: name }))

export default function CaaPanel(props: PanelProps) {
  const { state, edit, host } = useDraft<CaaState>(props, {
    start: CAA_START,
    read: (link) => readCaaState(link.values),
    build: buildCaa,
  })
  const [added, setAdded] = useState(0)
  const draft = buildCaa(state, host)

  const change = (id: string, part: Partial<CaaRow>) =>
    edit({ rows: state.rows.map((row) => (row.id === id ? { ...row, ...part } : row)) })
  const add = (row: Omit<CaaRow, "id" | "critical">) => {
    setAdded(added + 1)
    edit({ rows: [...state.rows, { ...row, critical: false, id: `new${added}` }] })
  }

  return (
    <Frame
      noun="CAA record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name: host, type: "CAA" }}
      load={async (signal) => {
        const values = await publishedValues(host, "CAA", signal)
        const next = readCaaState(values)
        if (next) edit(next)
        return { name: host, type: "CAA", values, others: [] }
      }}
    >
      <ul className="divide-y border-b">
        {state.rows.map((row, index) => {
          const reports = row.tag === "iodef"
          return (
            <li key={row.id} className="flex items-start gap-2 py-4 first:pt-0">
              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                <Choice
                  label={`Rule ${index + 1}`}
                  value={row.tag}
                  onChange={(tag) => change(row.id, { tag })}
                  options={
                    CAA_TAGS.some(({ id }) => id === row.tag)
                      ? CAA_TAGS
                      : [...CAA_TAGS, { id: row.tag, label: row.tag }]
                  }
                />
                <TextField
                  label={reports ? "Address" : "Authority"}
                  value={row.value}
                  onChange={(value) => change(row.id, { value })}
                  placeholder={reports ? `security@${host}` : "letsencrypt.org"}
                  suggestions={reports ? undefined : SUGGESTIONS}
                  error={errorFor(draft, row.id)}
                  hint={reports ? undefined : "Empty means nobody."}
                />
              </div>
              <div className="pt-5">
                <RemoveButton
                  label={`rule ${index + 1}`}
                  onClick={() => edit({ rows: state.rows.filter(({ id }) => id !== row.id) })}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => add({ tag: "issue", value: "pki.goog" })}
        >
          Add an authority
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => add({ tag: "issuewild", value: ";" })}
        >
          Forbid wildcards
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => add({ tag: "iodef", value: `security@${host}` })}
        >
          Add a report address
        </Button>
      </div>
      <p className="text-muted-foreground text-sm text-pretty">
        The rules cover every name under the domain too, unless that name has CAA records of its
        own. Check who renews your certificates today before you publish.
      </p>
    </Frame>
  )
}
