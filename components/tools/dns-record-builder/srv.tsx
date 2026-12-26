"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { publishedValues } from "@/lib/dns-records-build/current"
import {
  SRV_SERVICES,
  SRV_START,
  buildSrv,
  readSrvRows,
  type SrvRow,
  type SrvState,
} from "@/lib/dns-records-build/service"
import { useDraft, type PanelProps } from "./draft"
import { RemoveButton, TextField, errorFor } from "./fields"
import { Frame } from "./frame"

const SUGGESTIONS = Object.entries(SRV_SERVICES).map(([value, { use }]) => ({ value, label: use }))

export default function SrvPanel(props: PanelProps) {
  const { state, edit, patch, host } = useDraft<SrvState>(props, {
    start: SRV_START,
    read: ({ name, values }) => {
      const rows = readSrvRows(values)
      if (!name && !rows) return null
      return { service: name || SRV_START.service, rows: rows ?? SRV_START.rows }
    },
    build: buildSrv,
    nameOf: (draft) => draft.service,
  })
  const [added, setAdded] = useState(0)
  const draft = buildSrv(state, host)
  const name = `${state.service}.${host}`

  const change = (id: string, part: Partial<SrvRow>) =>
    edit({
      ...state,
      rows: state.rows.map((row) => (row.id === id ? { ...row, ...part } : row)),
    })

  const setService = (text: string) => {
    const service = text.trim()
    const usual = SRV_SERVICES[service.toLowerCase()]?.port
    const rows = usual
      ? state.rows.map((row) => (row.target === "" ? { ...row, port: usual } : row))
      : state.rows
    edit({ service, rows })
  }

  return (
    <Frame
      noun="SRV record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "SRV" }}
      load={async (signal) => {
        const values = await publishedValues(name, "SRV", signal)
        const rows = readSrvRows(values)
        if (rows) patch({ rows })
        return { name, type: "SRV", values, others: [] }
      }}
    >
      <TextField
        label="Service"
        value={state.service}
        onChange={setService}
        placeholder="_sip._tls"
        suggestions={SUGGESTIONS}
        error={errorFor(draft, "service")}
        hint={
          SRV_SERVICES[state.service.toLowerCase()]?.use ??
          "The name your software looks for, then its protocol."
        }
      />
      <ul className="divide-y border-y">
        {state.rows.map((row, index) => {
          const of = state.rows.length > 1 ? ` ${index + 1}` : ""
          return (
            <li key={row.id} className="flex items-start gap-2 py-4">
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-3">
                <TextField
                  label={`Server${of}`}
                  value={row.target}
                  onChange={(target) => change(row.id, { target: target.trim() })}
                  placeholder={`server.${host}`}
                  error={errorFor(draft, row.id)}
                  hint={index === 0 ? "A host name, not an address." : undefined}
                  className="col-span-3"
                />
                <TextField
                  label={`Port${of}`}
                  value={row.port}
                  onChange={(port) => change(row.id, { port: port.trim() })}
                  inputMode="numeric"
                />
                <TextField
                  label={`Priority${of}`}
                  value={row.priority}
                  onChange={(priority) => change(row.id, { priority: priority.trim() })}
                  inputMode="numeric"
                />
                <TextField
                  label={`Weight${of}`}
                  value={row.weight}
                  onChange={(weight) => change(row.id, { weight: weight.trim() })}
                  inputMode="numeric"
                />
              </div>
              {state.rows.length > 1 && (
                <div className="pt-5">
                  <RemoveButton
                    label={`server ${index + 1}`}
                    onClick={() =>
                      edit({ ...state, rows: state.rows.filter(({ id }) => id !== row.id) })
                    }
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setAdded(added + 1)
          const last = state.rows.at(-1) ?? SRV_START.rows[0]
          edit({
            ...state,
            rows: [...state.rows, { ...last, id: `new${added}`, target: "", priority: "20" }],
          })
        }}
      >
        Add a backup server
      </Button>
      <p className="text-muted-foreground text-sm text-pretty">
        The lowest priority is tried first. Weight shares the load between servers with the same
        priority.
      </p>
    </Frame>
  )
}
