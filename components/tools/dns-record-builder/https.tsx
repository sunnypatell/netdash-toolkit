"use client"

import { publishedValues } from "@/lib/dns-records-build/current"
import {
  SVCB_START,
  buildSvcb,
  readSvcbState,
  type SvcbState,
} from "@/lib/dns-records-build/service"
import { useDraft, type PanelProps } from "./draft"
import { Choice, MoreOptions, TextField, errorFor } from "./fields"
import { Frame } from "./frame"

// an alias takes none
const NO_PARAMETERS = { alpn: "", port: "", ipv4: "", ipv6: "", other: "" }

export default function HttpsPanel(props: PanelProps) {
  const { state, edit, host } = useDraft<SvcbState>(props, {
    start: SVCB_START,
    read: ({ name, values }) => readSvcbState(values, name === "SVCB" ? "SVCB" : "HTTPS"),
    build: buildSvcb,
    nameOf: (draft) => (draft.type === "SVCB" ? "SVCB" : ""),
  })
  const draft = buildSvcb(state, host)
  const set = (part: Partial<SvcbState>) => edit({ ...state, ...part })
  const alias = Number(state.priority) === 0
  const web = state.type === "HTTPS"

  return (
    <Frame
      noun={`${state.type} record`}
      hostLabel="Name"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name: host, type: state.type }}
      load={async (signal) => {
        const values = await publishedValues(host, state.type, signal)
        const next = readSvcbState(values, state.type)
        if (next) edit(next)
        return { name: host, type: state.type, values, others: [] }
      }}
    >
      <Choice
        label="What it does"
        value={alias ? "alias" : "service"}
        onChange={(kind) =>
          set(
            kind === "alias"
              ? {
                  ...NO_PARAMETERS,
                  priority: "0",
                  target: state.target === "." ? "" : state.target,
                }
              : { priority: "1", target: state.target || ".", alpn: SVCB_START.alpn }
          )
        }
        options={[
          { id: "service", label: `Tells ${web ? "browsers" : "clients"} how to connect` },
          { id: "alias", label: "Points this name at another one" },
        ]}
        hint={
          alias
            ? "Unlike a CNAME, this is allowed at the top of a domain. Keep A records for older clients."
            : undefined
        }
      />
      <TextField
        label={alias ? "Points to" : "Server"}
        value={state.target}
        onChange={(target) => set({ target: target.trim() })}
        placeholder={alias ? "site.example.net" : "."}
        error={errorFor(draft, "target")}
        hint={alias ? undefined : "A single dot means this same name."}
      />
      {!alias && (
        <>
          <TextField
            label="Protocols"
            value={state.alpn}
            onChange={(alpn) => set({ alpn })}
            placeholder="h3, h2"
            hint="h3 is HTTP/3 and h2 is HTTP/2. List only what the server really speaks."
          />
          <MoreOptions
            open={state.port !== "" || state.ipv4 !== "" || state.ipv6 !== "" || state.other !== ""}
          >
            <TextField
              label="Port"
              value={state.port}
              onChange={(port) => set({ port: port.trim() })}
              inputMode="numeric"
              error={errorFor(draft, "port")}
              hint={web ? "Leave empty for 443." : "Leave empty for the usual port of the service."}
            />
            <TextField
              label="IPv4 hints"
              value={state.ipv4}
              onChange={(ipv4) => set({ ipv4 })}
              placeholder="192.0.2.10"
              error={errorFor(draft, "ipv4")}
            />
            <TextField
              label="IPv6 hints"
              value={state.ipv6}
              onChange={(ipv6) => set({ ipv6 })}
              placeholder="2001:db8::10"
              error={errorFor(draft, "ipv6")}
            />
            <TextField
              label="Priority"
              value={state.priority}
              onChange={(priority) => set({ priority: priority.trim() })}
              inputMode="numeric"
              error={errorFor(draft, "priority")}
              hint="The lowest number is tried first."
            />
            <TextField
              label="Other parameters"
              value={state.other}
              onChange={(other) => set({ other })}
              placeholder="ech=..."
              hint="Added at the end as written."
            />
            <Choice
              label="Record type"
              value={state.type}
              onChange={(type) => set({ type })}
              options={[
                { id: "HTTPS", label: "HTTPS, for websites" },
                { id: "SVCB", label: "SVCB, for other services" },
              ]}
            />
          </MoreOptions>
        </>
      )}
    </Frame>
  )
}
