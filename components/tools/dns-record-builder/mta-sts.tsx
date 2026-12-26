"use client"

import { useState } from "react"
import { Download } from "lucide-react"
import { ProbeNote } from "@/components/net/probe-note"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { publishedTxt, publishedValues } from "@/lib/dns-records-build/current"
import {
  MAX_AGES,
  MTA_STS_START,
  buildMtaSts,
  readStsLink,
  stsLink,
  type LivePolicy,
  type MtaStsState,
  type StsMode,
} from "@/lib/dns-records-build/mta-sts"
import { downloadTextFile } from "@/lib/download"
import { readTags, tagValue } from "@/lib/email/tags"
import { fetchPolicy, policyUrl, type MtaStsPolicy } from "@/lib/email/transport"
import { useDraft, type PanelProps } from "./draft"
import { Choice, TextField, errorFor } from "./fields"
import { Frame } from "./frame"

const MODES: readonly { id: StsMode; label: string }[] = [
  { id: "testing", label: "Deliver anyway and report it (testing)" },
  { id: "enforce", label: "Do not deliver (enforce)" },
  { id: "none", label: "Switch MTA-STS off (none)" },
]

const fromPolicy = ({ mode, mx, maxAge }: MtaStsPolicy): MtaStsState => ({
  mode: MODES.find(({ id }) => id === mode)?.id ?? "testing",
  mx: mx.join("\n"),
  maxAge: String(maxAge ?? MTA_STS_START.maxAge),
})

export default function MtaStsPanel(props: PanelProps) {
  const { state, edit, patch, host } = useDraft<MtaStsState>(props, {
    start: MTA_STS_START,
    read: ({ name }) => readStsLink(name),
    build: buildMtaSts,
    nameOf: stsLink,
  })
  // the file that is live now, and why it could not be read
  const [live, setLive] = useState<{
    host: string
    policy: LivePolicy | null
    note: string
    measurementId?: string
  } | null>(null)
  const shown = live?.host === host ? live : null
  const draft = buildMtaSts(state, host, shown?.policy)
  const name = `_mta-sts.${host}`

  return (
    <Frame
      noun="MTA-STS record"
      domain={props.domain}
      onDomainChange={props.onDomainChange}
      draft={draft}
      target={{ name, type: "TXT" }}
      same={shown?.policy ? draft.same : undefined}
      load={async (signal) => {
        const [found, mx] = await Promise.all([
          publishedTxt(name, "mta-sts", signal),
          publishedValues(host, "MX", signal),
        ])
        const servers = mx
          .map((value) => value.split(/\s+/)[1]?.replace(/\.$/, ""))
          .filter(Boolean)
          .sort()
        const policy = found.values.length > 0 ? await fetchPolicy(host, signal) : null
        const measurementId = policy && "measurementId" in policy ? policy.measurementId : undefined
        if (policy?.state === "found") {
          edit(fromPolicy(policy.policy))
          const id = tagValue(readTags(found.values[0]), "id")
          setLive({ host, policy: { text: policy.text, id }, note: "", measurementId })
        } else {
          if (servers.length > 0) patch({ mx: servers.join("\n") })
          setLive({
            host,
            policy: null,
            note: policy
              ? `The file at ${policyUrl(host)} could not be read, so this starts from the MX records.`
              : servers.length > 0
                ? "The mail servers come from the MX records."
                : `${host} has no mail servers in its MX records.`,
            measurementId,
          })
        }
        return found
      }}
      extra={
        <Section
          title="File to serve"
          aside={
            <span className="flex items-center gap-1">
              <CopyButton value={draft.file} label="policy file" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadTextFile(draft.file, "mta-sts.txt")}
              >
                <Download />
                Download
              </Button>
            </span>
          }
        >
          <p className="font-mono text-xs break-all">{draft.url}</p>
          <pre className="bg-muted rounded-md p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {draft.file.trimEnd()}
          </pre>
        </Section>
      }
    >
      {shown?.note && (
        <p role="status" className="text-sm">
          {shown.note}
        </p>
      )}
      {shown?.measurementId && <ProbeNote measurementId={shown.measurementId} />}
      <Choice
        label="Without valid encryption, senders"
        value={state.mode}
        onChange={(mode) => patch({ mode })}
        options={MODES}
        hint="Start with testing. Switch once the reports have been clean for a few weeks."
      />
      <TextField
        label="Mail servers"
        value={state.mx}
        onChange={(mx) => patch({ mx })}
        placeholder={`mx1.${host}`}
        error={errorFor(draft, "mx")}
        hint="One per line, the same names as in your MX records. *.example.net covers one level."
        long
      />
      <Choice
        label="Senders remember it for"
        value={state.maxAge}
        onChange={(maxAge) => patch({ maxAge })}
        options={
          MAX_AGES.some(({ id }) => id === state.maxAge)
            ? MAX_AGES
            : [...MAX_AGES, { id: state.maxAge, label: `${state.maxAge} seconds` }]
        }
        hint="A mistake lasts this long too, so keep it short at first."
      />
    </Frame>
  )
}
