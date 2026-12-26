"use client"

import { Suspense, lazy } from "react"
import { FileText } from "lucide-react"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
import { ExportMenu, jsonFormat } from "@/components/ui/export-menu"
import { ToolHeader } from "@/components/ui/tool-header"
import { traceFromPaste, type HttpTrace } from "@/lib/redirect-chain"
import { HttpForm, HttpTrouble } from "./http-form"
import { useHttpTool, type AskContext } from "./use-http-tool"

const HeadersReport = lazy(() => import("./report"))

async function ask(url: string, { from, fresh, signal }: AskContext<HttpTrace>) {
  const { traceUrl } = await import("@/lib/net/providers/http")
  return traceUrl(url, { method: "GET", from, fresh, signal })
}

export function HTTPHeaders() {
  const tool = useHttpTool({ scheme: "https", ask, read: traceFromPaste })
  const { data: trace, busy } = tool
  const last = trace?.hops.at(-1)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileText}
        title="HTTP Headers"
        description="What a server says about a page before sending it: who answered, how it is cached, and what each header means"
        actions={
          <ExportMenu
            name="http-headers"
            disabled={!last}
            formats={[
              jsonFormat(() => trace),
              {
                label: "Text",
                extension: "txt",
                mime: "text/plain",
                build: () => (trace?.hops ?? []).map((hop) => hop.raw).join("\n\n"),
              },
            ]}
          />
        }
      />
      <HttpForm
        tool={tool}
        label="Address or raw headers"
        runLabel="Check"
        examples={["wikipedia.org", "https://github.com/about"]}
      />
      <HttpTrouble tool={tool} />
      {busy && <LoadingRows rows={8} label="Asking the server" />}
      {!busy && last && trace && (
        <Suspense fallback={<LoadingRows rows={8} />}>
          <HeadersReport key={tool.at ?? "paste"} trace={trace} at={tool.at} />
        </Suspense>
      )}
      {!busy && !last && !tool.failure && !tool.hidden && (
        <EmptyResult>Enter an address to see the headers a server sends for it.</EmptyResult>
      )}
    </div>
  )
}
