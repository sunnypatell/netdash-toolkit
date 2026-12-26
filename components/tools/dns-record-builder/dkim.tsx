"use client"

import { useState } from "react"
import { Download } from "lucide-react"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { publishedTxt } from "@/lib/dns-records-build/current"
import {
  DKIM_START,
  buildDkim,
  createKeyPair,
  readDkimRecord,
  readKeyText,
  type DkimAlgorithm,
  type DkimState,
} from "@/lib/dns-records-build/dkim"
import { downloadTextFile } from "@/lib/download"
import { useDraft, type PanelProps } from "./draft"
import { Choice, TextField, Toggle, errorFor } from "./fields"
import { Frame } from "./frame"

// the private half stays in this state, never in the link
type State = DkimState & { privateKey?: string }

const ALGORITHMS: readonly { id: DkimAlgorithm; label: string }[] = [
  { id: "rsa", label: "RSA 2048" },
  { id: "ed25519", label: "Ed25519" },
]

export default function DkimPanel(props: PanelProps) {
  const { state, patch, host } = useDraft<State>(props, {
    start: DKIM_START,
    read: ({ name, values }) => ({
      ...DKIM_START,
      ...(name && { selector: name }),
      ...(values.length > 0 && readDkimRecord(values[0])),
    }),
    build: buildDkim,
    nameOf: (draft) => draft.selector,
  })
  const [pasted, setPasted] = useState("")
  const [pasteError, setPasteError] = useState<string | null>(null)
  const draft = buildDkim(state, host)
  const name = `${state.selector}._domainkey.${host}`

  const make = useRun<[DkimAlgorithm], null>(async ({ signal }, algorithm) => {
    const pair = await createKeyPair(algorithm)
    if (signal.aborted) return null
    patch(pair)
    setPasted("")
    setPasteError(null)
    return null
  })

  const paste = (text: string) => {
    setPasted(text)
    if (!text.trim()) return setPasteError(null)
    const key = readKeyText(text)
    if ("error" in key) return setPasteError(key.error)
    setPasteError(null)
    patch({ ...key, privateKey: undefined })
  }

  return (
    <Frame
      noun="DKIM key"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TXT" }}
      load={async (signal) => {
        const found = await publishedTxt(name, "dkim", signal)
        const record = found.values.length > 0 ? readDkimRecord(found.values[0]) : null
        if (record) patch({ ...record, privateKey: undefined })
        return found
      }}
    >
      <TextField
        label="Selector"
        value={state.selector}
        onChange={(selector) => patch({ selector: selector.trim() })}
        placeholder="mail"
        error={errorFor(draft, "selector")}
        hint="A name for this key. Use a new one for each key, so old mail can still be checked."
      />
      <Choice
        label="Key type"
        value={state.algorithm}
        onChange={(algorithm) => {
          make.reset()
          patch({ algorithm, publicKey: "", privateKey: undefined })
        }}
        options={ALGORITHMS}
        error={
          make.error === null
            ? null
            : state.algorithm === "ed25519"
              ? "This browser cannot create Ed25519 keys. Pick RSA, or paste a public key made elsewhere."
              : "This browser could not create the key. Paste a public key made elsewhere."
        }
        hint={
          state.algorithm === "rsa"
            ? "Every receiver can check it."
            : state.publicKey
              ? undefined
              : "Many receivers skip Ed25519, so sign with an RSA key as well."
        }
      />
      <div className="space-y-3">
        <Button type="button" disabled={make.busy} onClick={() => make.run(state.algorithm)}>
          {make.busy
            ? "Creating the key pair"
            : state.privateKey
              ? "Create another key pair"
              : "Create a key pair"}
        </Button>
        {state.privateKey ? (
          <div className="bg-muted space-y-2 rounded-lg px-4 py-3 text-sm">
            <p className="font-medium">Save the private key now</p>
            <p className="text-muted-foreground text-pretty">
              It was made in this browser and exists only on this page. Your mail server signs with
              it. Anyone who has it can sign as you.
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadTextFile(state.privateKey ?? "", `${state.selector}.${host}.key.pem`)
                }
              >
                <Download />
                Download the private key
              </Button>
              <CopyButton value={state.privateKey} label="private key" />
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            It is made in your browser, and the private key is never sent anywhere.
          </p>
        )}
      </div>
      <TextField
        label="Or paste a public key"
        value={pasted}
        onChange={paste}
        placeholder="-----BEGIN PUBLIC KEY-----"
        error={pasteError}
        hint="From your mail server or provider, as PEM, base64 or a whole record."
        long
      />
      <Toggle
        label="Testing"
        hint="Receivers may treat signed mail as if it had no signature."
        checked={state.testing}
        onChange={(testing) => patch({ testing })}
      />
      <Toggle
        label="This exact domain only"
        hint="Signatures for names under the domain do not count."
        checked={state.strict}
        onChange={(strict) => patch({ strict })}
      />
    </Frame>
  )
}
