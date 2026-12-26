"use client"

import { useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import {
  Activity,
  CheckCircle2,
  CircleDashed,
  CircleHelp,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react"
import { AppLink } from "@/components/app-link"
import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader, ToolHeaderNote } from "@/components/ui/tool-header"
import { useIsElectron } from "@/components/use-is-electron"
import {
  checkRows,
  diagnose,
  reportText,
  runCheckup,
  siteText,
  unsuitableSite,
  type CheckupTarget,
  type Diagnosis,
  type Evidence,
} from "@/lib/net/checkup"
import { parseHost, targetText } from "@/lib/net/target"
import { getToolBySlug } from "@/lib/tool-registry"
import { cn } from "@/lib/utils"
import { CheckList } from "./check-list"
import { Details } from "./details"
import { NextSteps } from "./next-steps"

// the panels this page used to hold, and where each one lives now
const MOVED: Record<string, { job: string; slug: string }> = {
  rtt: { job: "Round-trip time", slug: "ping-traceroute" },
  throughput: { job: "Throughput", slug: "speed-test" },
  dns: { job: "DNS lookup", slug: "dns-tools" },
  mtu: { job: "MTU calculation", slug: "mtu-calculator" },
  oui: { job: "MAC vendor lookup", slug: "oui-lookup" },
  ipv6: { job: "IPv6 address generation", slug: "ipv6-tools" },
}

const CHECKS = [
  ["Internet", "Do servers answer by address alone, with no name lookup?"],
  ["DNS", "Do names turn into addresses?"],
  ["IPv4 and IPv6", "Does each one work, is it missing, or is it set up and broken?"],
  ["Interference", "Does a sign-in page, filter, proxy or VPN sit in between?"],
  ["Response time", "How fast and how steadily do four unrelated networks answer?"],
  [
    "Your site",
    "Is it down for everyone, or only for you? Three probes elsewhere try it too, and a fourth if one hears nothing.",
  ],
] as const

const TONE: Record<Diagnosis["tone"], { icon: typeof Activity; className: string }> = {
  ok: { icon: CheckCircle2, className: "text-success" },
  warning: { icon: TriangleAlert, className: "text-warning" },
  problem: { icon: OctagonAlert, className: "text-destructive" },
  unknown: { icon: CircleHelp, className: "text-muted-foreground" },
}
const NO_VERDICT = { icon: CircleDashed, className: "text-muted-foreground" }

const EXAMPLES = ["example.com", "wikipedia.org"]

function readSite(text: string): CheckupTarget | null {
  const target = parseHost(text)
  return target && { host: targetText(target), port: target.port, scheme: target.scheme }
}

// a pasted address can hold a login or a token, so only the site goes into the page's own address
function shareable(text: string): string {
  const site = readSite(text)
  return site ? siteText(site) : ""
}

export function NetworkTester() {
  const [query, setQuery] = useQueryStates(
    { site: parseAsString.withDefault(""), tab: parseAsString },
    { history: "replace" }
  )
  const [typed, setTyped] = useState<string | null>(null)
  const value = typed !== null && shareable(typed) === shareable(query.site) ? typed : query.site
  const desktop = useIsElectron()
  const [invalid, setInvalid] = useState<string | null>(null)
  const asIs = readSite(value)
  const checkup = useRun<[CheckupTarget | null], Evidence>(
    ({ signal, update }, target) => runCheckup(target, { signal, update, desktop }),
    {
      name: "network-tester/checkup",
      input: asIs || !value.trim() ? [asIs] : null,
      // how the connection does is about now, and only what probes say of a site keeps a while
      by: (site) => (site ? siteText(site) : null),
      worth: ({ site }) => Boolean(site?.places?.length),
    }
  )

  const start = (text: string) => {
    const site = readSite(text)
    const problem = site
      ? unsuitableSite(site.host)
      : text.trim()
        ? "Enter a site such as example.com, or leave this empty."
        : null
    setInvalid(problem)
    if (!problem) checkup.run(site)
  }

  const { data, busy, error, at } = checkup
  const finished = !busy && at !== null
  const diagnosis = data && finished ? diagnose(data) : null
  const headline =
    diagnosis?.headline ?? (busy ? "Checking your connection" : "Stopped before it finished")
  const mark = diagnosis ? TONE[diagnosis.tone] : NO_VERDICT
  const moved = query.tab ? MOVED[query.tab] : undefined

  return (
    <div className="tool-container">
      <ToolHeaderNote.Provider
        value={
          <p className="text-muted-foreground max-w-3xl text-xs text-pretty">
            Nothing is sent until you press the button. Then small test requests go to Cloudflare,
            Google, Fastly, Wikipedia, ipify and icanhazip. A site you enter is also looked up in
            Cloudflare or Google DNS and tested by Globalping probes, whose results are public.
          </p>
        }
      >
        <ToolHeader
          icon={Activity}
          title="Is It Me or the Network?"
          description="One check-up of your connection, step by step, with a plain answer at the end"
          actions={
            <>
              <ExportMenu
                name="connection-check"
                disabled={!diagnosis}
                formats={[
                  {
                    label: "Text",
                    extension: "txt",
                    mime: "text/plain",
                    build: () => reportText(data!, desktop),
                  },
                  jsonFormat(() => ({ diagnosis, ...data })),
                ]}
              />
              {data && diagnosis && (
                <SaveReport
                  name={data.site ? siteText(data.site) : "Connection check"}
                  summary={`${diagnosis.headline} ${diagnosis.detail}`}
                  // its first paragraph is the summary
                  text={() => reportText(data, desktop).split("\n\n").slice(1).join("\n\n")}
                  query={{ site: data.site ? siteText(data.site) : "", tab: "" }}
                />
              )}
            </>
          }
        />
      </ToolHeaderNote.Provider>

      {moved && (
        <p className="text-sm">
          {moved.job} has a page of its own now:{" "}
          <AppLink
            href={`/tools/${moved.slug}/`}
            className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
          >
            {getToolBySlug(moved.slug)?.title}
          </AppLink>
          .
        </p>
      )}

      <TargetForm
        label="A site that gives you trouble (optional)"
        value={value}
        onChange={(text) => {
          setTyped(text)
          void setQuery({ site: shareable(text) || null, tab: null })
          setInvalid(null)
        }}
        onRun={start}
        onStop={checkup.stop}
        busy={busy}
        runLabel="Run check"
        placeholder="example.com"
        error={invalid}
        examples={EXAMPLES}
        className="max-w-3xl"
      />

      {error !== null && <RunError error={error} onRetry={() => start(value)} />}

      <p role="status" className="sr-only">
        {data && [headline, diagnosis?.detail].join(" ")}
      </p>

      <div aria-busy={busy} className="space-y-8">
        {!data && error === null && (
          <Section title="What gets checked">
            <ul className="divide-y text-sm">
              {CHECKS.map(([name, question]) => (
                <li key={name} className="grid gap-x-6 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)]">
                  <span className="font-medium">{name}</span>
                  <span className="text-muted-foreground text-pretty">{question}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {data && (
          <>
            <div className="flex items-start gap-3">
              <mark.icon
                className={cn("mt-0.5 size-6 shrink-0", mark.className)}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xl font-semibold text-balance">{headline}</p>
                {diagnosis && (
                  <p className="text-muted-foreground max-w-prose text-pretty">
                    {diagnosis.detail}
                  </p>
                )}
              </div>
              {diagnosis && <CopyButton value={reportText(data, desktop)} label="report" />}
            </div>
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[3fr_2fr]">
              <CheckList rows={checkRows(data, busy, desktop)} />
              {diagnosis && <NextSteps steps={diagnosis.steps} />}
            </div>
            {!busy && <Details evidence={data} />}
          </>
        )}
      </div>
    </div>
  )
}
