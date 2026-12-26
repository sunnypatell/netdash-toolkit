"use client"

import { Suspense, lazy, useMemo } from "react"
import { Globe } from "lucide-react"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
import { CopyButton } from "@/components/ui/copy-button"
import { csvFormat, ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { describeStatus } from "@/lib/http-header-parse"
import { readUrl } from "@/lib/http-input"
import { traceFromPaste, type HttpTrace } from "@/lib/redirect-chain"
import { unwrapLink } from "@/lib/url-links"
import { HttpForm, HttpTrouble } from "../http-headers/http-form"
import { useHttpTool, type AskContext } from "../http-headers/use-http-tool"

const Chain = lazy(() => import("./chain"))

const openWrapper = (url: string) => unwrapLink(url)?.url ?? url

async function ask(url: string, { from, fresh, signal, update }: AskContext<HttpTrace>) {
  const { traceUrl } = await import("@/lib/net/providers/http")
  return traceUrl(openWrapper(url), {
    method: "HEAD",
    from,
    fresh,
    signal,
    followPages: true,
    onUpdate: update,
  })
}

export function RedirectChecker() {
  const tool = useHttpTool({ scheme: "http", ask, read: traceFromPaste })
  const { data: trace, busy, text, isPaste } = tool
  const wrapped = useMemo(() => {
    const input = isPaste ? null : readUrl(text, "http")
    return input?.kind === "url" ? unwrapLink(input.url) : null
  }, [text, isPaste])
  const hasHops = trace !== null && trace.hops.length > 0

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Globe}
        title="Redirect Checker"
        description="Where a link really ends and every step on the way, without opening it on your device"
        actions={
          <ExportMenu
            name="redirects"
            disabled={!hasHops || busy}
            formats={[
              csvFormat(() =>
                toCsv(
                  ["step", "url", "status", "location", "ms", "ip"],
                  (trace?.hops ?? []).map((hop, index) => [
                    index + 1,
                    hop.url ?? "",
                    describeStatus(hop.block),
                    hop.block.fields.find(({ name }) => /^location$/i.test(name))?.value ?? "",
                    hop.timings?.total ?? "",
                    hop.ip ?? "",
                  ])
                )
              ),
              jsonFormat(() => trace),
            ]}
          />
        }
      />
      <HttpForm
        tool={tool}
        label="Link or raw headers"
        runLabel="Follow"
        examples={["http://github.com", "youtu.be/jNQXAC9IVRw"]}
      />
      {wrapped && (
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">
            {wrapped.by.join(" and ")} wrapped this link. The real address is written inside it, so
            nothing had to be sent to read it:
          </p>
          <p className="flex items-start gap-1">
            <span className="min-w-0 py-1.5 font-mono break-all">{wrapped.url}</span>
            <CopyButton value={wrapped.url} label="real address" />
          </p>
        </div>
      )}
      <HttpTrouble tool={tool} />
      {trace && hasHops && (
        <Suspense fallback={<LoadingRows rows={5} />}>
          <Chain trace={trace} busy={busy} at={tool.at} />
        </Suspense>
      )}
      {busy && <LoadingRows rows={2} label="Following the link" />}
      {!busy && !hasHops && !tool.failure && !tool.hidden && !wrapped && (
        <EmptyResult>Enter a link to see each step it takes and where it ends.</EmptyResult>
      )}
    </div>
  )
}
