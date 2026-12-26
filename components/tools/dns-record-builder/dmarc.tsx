"use client"

import { publishedTxt } from "@/lib/dns-records-build/current"
import {
  DMARC_START,
  buildDmarc,
  readDmarcState,
  type DmarcState,
} from "@/lib/dns-records-build/dmarc"
import type { Policy } from "@/lib/email/dmarc"
import { useDraft, type PanelProps } from "./draft"
import { Choice, MoreOptions, TextField, Toggle, errorFor } from "./fields"
import { Frame } from "./frame"

const POLICIES: readonly { id: Policy; label: string }[] = [
  { id: "none", label: "Deliver it and send me reports (none)" },
  { id: "quarantine", label: "Put it in spam (quarantine)" },
  { id: "reject", label: "Refuse it (reject)" },
]

const ALIGNMENT = [
  { id: "r", label: "The domain or any name under it" },
  { id: "s", label: "Exactly the same name" },
] as const

const inherit = (label: string) => [{ id: "same" as const, label }, ...POLICIES]

export default function DmarcPanel(props: PanelProps) {
  const { state, edit, host } = useDraft<DmarcState>(props, {
    start: DMARC_START,
    read: (link) => readDmarcState(link.values),
    build: buildDmarc,
  })
  const draft = buildDmarc(state, host)
  const name = `_dmarc.${host}`
  const set = (part: Partial<DmarcState>) => edit({ ...state, ...part })

  return (
    <Frame
      noun="DMARC record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TXT" }}
      load={async (signal) => {
        const found = await publishedTxt(name, "dmarc", signal)
        const next = readDmarcState(found.values)
        if (next) edit(next)
        return found
      }}
    >
      <Choice
        label="When mail fails the check"
        value={state.p}
        onChange={(p) => set({ p })}
        options={POLICIES}
      />
      <TextField
        label="Send daily reports to"
        value={state.rua}
        onChange={(rua) => set({ rua })}
        placeholder={`dmarc@${host}`}
        inputMode="email"
        error={errorFor(draft, "rua")}
        hint="They show who sends as you. Separate more than one address with a comma."
      />
      <Choice
        label="Names under the domain"
        value={state.sp || "same"}
        onChange={(sp) => set({ sp: sp === "same" ? "" : sp })}
        options={inherit("The same as the domain")}
      />
      <Choice
        label="Names that do not exist"
        value={state.np || "same"}
        onChange={(np) => set({ np: np === "same" ? "" : np })}
        options={inherit("The same as names under the domain")}
        hint="No real mail comes from a made-up name, so refusing it is safe from day one."
      />
      <Toggle
        label="Testing"
        hint="Receivers that support it apply one step less than the policy."
        checked={state.testing}
        onChange={(testing) => set({ testing })}
      />
      <MoreOptions open={state.ruf !== "" || state.adkim === "s" || state.aspf === "s"}>
        <Choice
          label="The DKIM signature has to name"
          value={state.adkim}
          onChange={(adkim) => set({ adkim })}
          options={ALIGNMENT}
        />
        <Choice
          label="The SPF domain has to be"
          value={state.aspf}
          onChange={(aspf) => set({ aspf })}
          options={ALIGNMENT}
        />
        <TextField
          label="Send copies of failed mail to"
          value={state.ruf}
          onChange={(ruf) => set({ ruf })}
          placeholder={`dmarc-failures@${host}`}
          inputMode="email"
          error={errorFor(draft, "ruf")}
          hint="Few receivers send these, because they can hold private mail."
        />
        <Choice
          label="This domain is"
          value={state.psd}
          onChange={(psd) => set({ psd })}
          options={[
            { id: "u", label: "For receivers to work out" },
            { id: "n", label: "The top domain of an organization" },
            { id: "y", label: "A public suffix, such as gov.uk" },
          ]}
        />
      </MoreOptions>
    </Frame>
  )
}
