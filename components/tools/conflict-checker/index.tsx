"use client"

import { useDeferredValue, useMemo, useRef, useState } from "react"
import { AlertTriangle, FileUp, Laptop } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { EmptyResult, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { useIsElectron } from "@/components/use-is-electron"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  conflictFindings,
  conflictVerdict,
  findConflicts,
  involvedDevices,
  type ConflictReport,
} from "@/lib/conflict-utils"
import { runDesktop } from "@/lib/desktop"
import { findingsToMarkdown, sortFindings } from "@/lib/findings"
import { readListing, type Listing } from "@/lib/oui/listing"
import { useVendors } from "@/lib/oui/use-vendors"
import { Entries, entriesToCsv, entryRecord } from "./entries"
import { SAMPLES } from "./samples"

const clock = () => new Date().toLocaleTimeString("en-GB")

export function ConflictChecker() {
  const desktop = useIsElectron()
  // never in the url: this is somebody's device list
  const [text, setText] = useState("")
  const settled = useDeferredValue(text)
  const listing = useMemo(() => readListing(settled), [settled])
  const report = useMemo(() => findConflicts(listing), [listing])
  const vendors = useVendors(involvedDevices(report))

  const append = (block: string) =>
    setText((before) => (before.trim() ? `${before.trimEnd()}\n\n${block}\n` : `${block}\n`))

  const local = useRun<[], number>(async ({ signal }) => {
    const { entries } = await runDesktop("neighbours", {}, { signal })
    const seen = entries.filter(({ kind }) => kind === "unicast")
    if (seen.length > 0) {
      append(
        [
          `# this machine at ${clock()}`,
          ...seen.map(
            (entry) =>
              `${entry.ip} dev ${(entry.interface ?? "unknown").replace(/\s+/g, "_")} lladdr ${entry.mac}`
          ),
        ].join("\n")
      )
    }
    return seen.length
  })

  const found = report.entries.length > 0 || listing.refused.length > 0
  const findings = sortFindings(
    conflictFindings(report, {
      vendorOf: (hex) => {
        const owner = vendors.found.get(hex)
        return owner?.status === "assigned" ? owner.name : undefined
      },
    })
  )
  const verdict = conflictVerdict(report)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={AlertTriangle}
        title="IP Conflict Checker"
        description="Find two devices on one address in ARP tables, DHCP leases and switch tables"
        actions={
          <>
            <LoadFromProject
              itemType="conflict"
              size="sm"
              onLoad={(data) => {
                const input = data.input as { tables?: unknown } | undefined
                if (typeof input?.tables !== "string") return false
                setText(input.tables)
              }}
            />
            <ExportMenu
              name="address-conflicts"
              disabled={!found}
              formats={[
                {
                  label: "Report (Markdown)",
                  extension: "md",
                  mime: "text/plain",
                  build: () => findingsToMarkdown(verdict.sentence, findings),
                },
                csvFormat(() => entriesToCsv(report.entries)),
                jsonFormat(() => ({
                  summary: verdict.sentence,
                  findings,
                  entries: report.entries.map(entryRecord),
                })),
              ]}
            />
            {found && (
              <SaveToProject
                itemType="conflict"
                itemName={verdict.sentence.replace(/\.$/, "")}
                itemData={{
                  input: { tables: text },
                  result: {
                    summary: verdict.sentence,
                    caution: verdict.caution,
                    findings: findings.map(({ severity, title, evidence }) => ({
                      severity,
                      title,
                      evidence,
                    })),
                  },
                }}
                toolSource="IP Conflict Checker"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="space-y-2">
        <Field
          label="ARP, neighbour, lease or switch tables"
          hint="Output of arp -a, ip neigh, show ip arp or show mac address-table, a DHCP lease file, or a CSV. Put tables from several devices under each other, with a line such as # router-1 above each."
          error={
            settled.trim() && !found
              ? "No address pairs in this text. A usable line has an IP and a MAC address, such as 192.168.1.10 00:1a:2b:3c:4d:5e."
              : null
          }
          className="max-w-4xl"
        >
          {(control) => (
            <Textarea
              {...control}
              rows={6}
              wrap="off"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={"192.168.1.1    00-1a-2b-3c-4d-5e    dynamic"}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="max-h-96 min-h-36 font-mono md:text-sm"
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {desktop && (
            <Button type="button" onClick={() => local.run()} disabled={local.busy}>
              <Laptop aria-hidden="true" />
              {text.trim() ? "Add this machine's table" : "Read this machine's table"}
            </Button>
          )}
          <OpenFile onText={append} />
          <Examples values={Object.keys(SAMPLES)} onPick={(name) => setText(SAMPLES[name])} />
        </div>
        <p role="status" className={local.data === 0 ? "text-muted-foreground text-sm" : "sr-only"}>
          {local.data === 0 &&
            "This machine has not talked to any neighbour yet, so its table is empty. Open a page or ping the router, then read it again."}
        </p>
      </div>

      {local.error !== null && <RunError error={local.error} onRetry={() => local.run()} />}

      {!settled.trim() && (
        <EmptyResult>
          Duplicate addresses, devices that ignore their DHCP lease and hardware addresses that
          answer for several IPs appear here, with the switch port when the paste has it.
        </EmptyResult>
      )}

      {found && (
        <div className="space-y-8">
          <div className="space-y-2">
            <Answer spoken={verdict.sentence}>{verdict.sentence}</Answer>
            {verdict.caution && <p className="max-w-3xl text-sm text-pretty">{verdict.caution}</p>}
            <LeftOut listing={listing} report={report} />
          </div>

          {vendors.error !== null && <RunError error={vendors.error} onRetry={vendors.retry} />}

          {findings.length > 0 && (
            <Section title="What stands out">
              <FindingList findings={findings} />
            </Section>
          )}

          <Entries report={report} unread={listing.unread} />
        </div>
      )}
    </div>
  )
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// says what was not used, so a quiet result is never mistaken for a complete one
function LeftOut({ listing, report }: { listing: Listing; report: ConflictReport }) {
  const parts = [
    listing.silent.length > 0 &&
      `${count(listing.silent.length, "address", "addresses")} with no answer`,
    report.skipped > 0 &&
      `${count(report.skipped, "broadcast or multicast row", "broadcast or multicast rows")}`,
    listing.expired > 0 && `${count(listing.expired, "past lease", "past leases")}`,
    listing.unread.length > 0 &&
      `${count(listing.unread.length, "line", "lines")} without a MAC address`,
  ].filter(Boolean)
  if (parts.length === 0) return null
  return <p className="text-muted-foreground text-sm">Left out: {parts.join(", ")}.</p>
}

function OpenFile({ onText }: { onText: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => input.current?.click()}>
        <FileUp aria-hidden="true" />
        Open a file
      </Button>
      <input
        ref={input}
        type="file"
        accept=".txt,.csv,.log,.leases,text/*"
        multiple
        hidden
        aria-label="Table file"
        onChange={async (event) => {
          const files = [...(event.target.files ?? [])]
          event.target.value = ""
          for (const file of files) onText(`# ${file.name}\n${(await file.text()).trimEnd()}`)
        }}
      />
    </>
  )
}
