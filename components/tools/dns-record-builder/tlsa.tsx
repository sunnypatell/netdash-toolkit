"use client"

import { useRef, useState } from "react"
import { CopyButton } from "@/components/ui/copy-button"
import { publishedValues } from "@/lib/dns-records-build/current"
import {
  MATCHINGS,
  SELECTORS,
  TLSA_START,
  USAGES,
  buildTlsa,
  pickCertificate,
  readCertificates,
  readTlsaState,
  tlsaData,
  tlsaName,
  type TlsaState,
} from "@/lib/dns-records-build/tlsa"
import { useDraft, type PanelProps } from "./draft"
import { Choice, MoreOptions, TextField, errorFor } from "./fields"
import { Frame } from "./frame"

type State = TlsaState & { certificate: string }

const asOptions = <T extends number>(list: readonly { id: T; label: string }[]) =>
  list.map(({ id, label }) => ({ id: String(id), label }))

const USAGE_OPTIONS = asOptions(USAGES)
const SELECTOR_OPTIONS = asOptions(SELECTORS)
const MATCHING_OPTIONS = asOptions(MATCHINGS)

const pick = <T extends number>(list: readonly { id: T }[], id: string, current: T): T =>
  list.find((entry) => String(entry.id) === id)?.id ?? current

const STARTTLS: Record<string, string> = {
  "25": " -starttls smtp",
  "587": " -starttls smtp",
  "143": " -starttls imap",
  "110": " -starttls pop3",
  "5222": " -starttls xmpp",
}

export default function TlsaPanel(props: PanelProps) {
  const { state, edit, patch, host } = useDraft<State>(props, {
    start: { ...TLSA_START, certificate: "" },
    read: ({ name, values }) => {
      const found = readTlsaState(values, name || undefined)
      return found ? { ...found, certificate: "" } : null
    },
    build: buildTlsa,
    nameOf: (draft) => draft.port,
  })
  const [problem, setProblem] = useState<string | null>(null)
  const turn = useRef(0)
  const draft = buildTlsa(state, host)
  const name = tlsaName(state.port, host)
  const command = `openssl s_client -connect ${host}:${state.port || "25"}${STARTTLS[state.port] ?? ""} -showcerts </dev/null`

  // the hash follows the certificate and the options, and the newest change wins
  const change = async (part: Partial<State>) => {
    const next = { ...state, ...part }
    const mine = ++turn.current
    edit(next)
    if (!next.certificate.trim()) {
      setProblem(null)
      // the hash goes with its certificate, but one loaded from dns never had any
      if (part.certificate !== undefined) patch({ data: "" })
      return
    }
    const read = readCertificates(next.certificate)
    if ("error" in read) {
      setProblem(read.error)
      return patch({ data: "" })
    }
    if (!pickCertificate(read.chain, next.usage)) {
      setProblem("There is no authority in here. Paste the whole chain, or the authority's own.")
      return patch({ data: "" })
    }
    setProblem(null)
    const data = await tlsaData(read.chain, next)
    if (mine === turn.current) patch({ data })
  }

  return (
    <Frame
      noun="TLSA record"
      hostLabel="Server name"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TLSA" }}
      load={async (signal) => {
        const values = await publishedValues(name, "TLSA", signal)
        const next = readTlsaState(values, state.port)
        if (next) {
          setProblem(null)
          edit({ ...next, certificate: "" })
        }
        return { name, type: "TLSA", values, others: [] }
      }}
    >
      <TextField
        label="Certificate"
        value={state.certificate}
        onChange={(certificate) => void change({ certificate })}
        placeholder="-----BEGIN CERTIFICATE-----"
        error={problem}
        hint="PEM or base64. Paste the whole chain if you match the authority."
        long
      />
      <div className="space-y-1.5 text-sm">
        <p className="text-muted-foreground">Prints what the server sends now:</p>
        <div className="bg-muted flex items-center gap-2 rounded-md pl-3">
          <code className="min-w-0 flex-1 py-2 font-mono text-xs wrap-anywhere">{command}</code>
          <CopyButton value={command} label="command" />
        </div>
      </div>
      <TextField
        label="Port"
        value={state.port}
        onChange={(port) => void change({ port: port.trim() })}
        inputMode="numeric"
        error={errorFor(draft, "port")}
        hint="25 for a mail server, 443 for a website."
        className="max-w-60"
      />
      <Choice
        label="The server has to match"
        value={String(state.usage)}
        onChange={(usage) => void change({ usage: pick(USAGES, usage, state.usage) })}
        options={USAGE_OPTIONS}
      />
      <Choice
        label="Compare the"
        value={String(state.selector)}
        onChange={(selector) =>
          void change({ selector: pick(SELECTORS, selector, state.selector) })
        }
        options={SELECTOR_OPTIONS}
      />
      <MoreOptions open={state.data !== "" && state.certificate === ""}>
        <Choice
          label="Store it as"
          value={String(state.matching)}
          onChange={(matching) =>
            void change({ matching: pick(MATCHINGS, matching, state.matching) })
          }
          options={MATCHING_OPTIONS}
        />
        <TextField
          label="Hash or data"
          value={state.data}
          onChange={(data) => {
            turn.current++
            setProblem(null)
            edit({ ...state, certificate: "", data: data.replace(/\s+/g, "") })
          }}
          error={errorFor(draft, "data")}
          hint="Filled in from the certificate, or paste your own in hex."
          long
        />
      </MoreOptions>
    </Frame>
  )
}
