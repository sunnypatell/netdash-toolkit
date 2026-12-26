"use client"

import { Suspense, lazy } from "react"
import { Shield } from "lucide-react"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { ToolHeader } from "@/components/ui/tool-header"
import { findingsToMarkdown } from "@/lib/findings"
import type { ResponseBlock } from "@/lib/http-header-parse"
import { traceFromPaste } from "@/lib/redirect-chain"
import { HttpForm, HttpTrouble } from "../http-headers/http-form"
import { useHttpTool, type AskContext } from "../http-headers/use-http-tool"
import { reviewSecurity, type SecurityCheck } from "./review"

const SecurityReport = lazy(() => import("./report"))

async function ask(
  url: string,
  { from, fresh, signal }: AskContext<SecurityCheck>
): Promise<SecurityCheck> {
  const { checkHttpEntry, traceUrl } = await import("@/lib/net/providers/http")
  const trace = await traceUrl(url, { method: "GET", from, fresh, signal })
  const last = trace.hops.at(-1)
  // a relay stands in when the free tests are gone, so there is none left to spend here
  if (!last?.url || last.via === "relay" || !last.url.startsWith("https:")) return { trace }
  const { hostname, port } = new URL(last.url)
  if (port) return { trace }
  return { trace, httpEntry: (await checkHttpEntry(hostname, { from, signal })) ?? undefined }
}

const read = (blocks: ResponseBlock[], url: string | null): SecurityCheck => ({
  trace: traceFromPaste(blocks, url),
})

export function SecurityHeaders() {
  const tool = useHttpTool({ scheme: "https", ask, read })
  const { data: check, busy } = tool
  const review = check && check.trace.hops.length > 0 ? reviewSecurity(check) : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Shield}
        title="Security Headers"
        description="Grades the headers that protect visitors, on the scale MDN Observatory uses, with the exact lines to add"
        actions={
          <ExportMenu
            name="security-headers"
            disabled={!review}
            formats={[
              jsonFormat(() => review),
              {
                label: "Markdown",
                extension: "md",
                mime: "text/plain",
                build: () =>
                  review
                    ? findingsToMarkdown(
                        `${review.host ?? "Pasted headers"}: ${review.grade.grade}, ${review.grade.score} points`,
                        review.findings
                      )
                    : "",
              },
            ]}
          />
        }
      />
      <HttpForm
        tool={tool}
        label="Address or raw headers"
        runLabel="Grade"
        examples={["github.com", "https://developer.mozilla.org"]}
      />
      <HttpTrouble tool={tool} />
      {busy && <LoadingRows rows={8} label="Asking the server" />}
      {!busy && review && (
        <Suspense fallback={<LoadingRows rows={8} />}>
          <SecurityReport key={tool.at ?? "paste"} review={review} at={tool.at} />
        </Suspense>
      )}
      {!busy && !review && !tool.failure && !tool.hidden && (
        <EmptyResult>Enter an address to grade the headers it sends.</EmptyResult>
      )}
    </div>
  )
}
