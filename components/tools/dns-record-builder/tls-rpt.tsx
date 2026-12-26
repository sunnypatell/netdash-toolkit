"use client"

import { publishedTxt } from "@/lib/dns-records-build/current"
import { buildTlsRpt, readTlsRptState, type TlsRptState } from "@/lib/dns-records-build/tls-rpt"
import { useDraft, type PanelProps } from "./draft"
import { TextField, errorFor } from "./fields"
import { Frame } from "./frame"

export default function TlsRptPanel(props: PanelProps) {
  const { state, edit, host } = useDraft<TlsRptState>(props, {
    start: { rua: "" },
    read: (link) => readTlsRptState(link.values),
    build: buildTlsRpt,
  })
  const draft = buildTlsRpt(state, host)
  const name = `_smtp._tls.${host}`
  return (
    <Frame
      noun="TLS report record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TXT" }}
      load={async (signal) => {
        const found = await publishedTxt(name, "tls-rpt", signal)
        const next = readTlsRptState(found.values)
        if (next) edit(next)
        return found
      }}
    >
      <TextField
        label="Send reports to"
        value={state.rua}
        onChange={(rua) => edit({ rua })}
        placeholder={`tls-reports@${host}`}
        error={errorFor(draft, "rua")}
        hint="A mail address, or an https address of a report service. Separate more than one with a comma."
      />
      <p className="text-muted-foreground text-sm text-pretty">
        Google, Microsoft and others send one small JSON file a day. It says how many deliveries
        used TLS and why the others did not. It is most useful next to MTA-STS or DANE.
      </p>
    </Frame>
  )
}
