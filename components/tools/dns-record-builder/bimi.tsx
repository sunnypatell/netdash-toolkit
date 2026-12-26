"use client"

import { publishedTxt } from "@/lib/dns-records-build/current"
import { BIMI_START, buildBimi, readBimiState, type BimiState } from "@/lib/dns-records-build/bimi"
import { useDraft, type PanelProps } from "./draft"
import { TextField } from "./fields"
import { Frame } from "./frame"

export default function BimiPanel(props: PanelProps) {
  const { state, edit, host } = useDraft<BimiState>(props, {
    start: BIMI_START,
    read: (link) => readBimiState(link.values),
    build: buildBimi,
  })
  const draft = buildBimi(state, host)
  const name = `default._bimi.${host}`
  return (
    <Frame
      noun="BIMI record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TXT" }}
      load={async (signal) => {
        const found = await publishedTxt(name, "bimi", signal)
        const next = readBimiState(found.values)
        if (next) edit(next)
        return found
      }}
    >
      <TextField
        label="Logo address"
        value={state.logo}
        onChange={(logo) => edit({ ...state, logo })}
        placeholder={`https://${host}/logo.svg`}
        inputMode="url"
        hint="A square SVG, served over HTTPS."
      />
      <TextField
        label="Certificate address, optional"
        value={state.certificate}
        onChange={(certificate) => edit({ ...state, certificate })}
        placeholder={`https://${host}/logo.pem`}
        inputMode="url"
        hint="The PEM file of a mark certificate, from DigiCert, GlobalSign or SSL.com."
      />
    </Frame>
  )
}
