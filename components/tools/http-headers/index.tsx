"use client"

import { Suspense, lazy } from "react"
import { FileText } from "lucide-react"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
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
  const tool = useHttpTool({
    slug: "http-headers",
    scheme: "https",
    ask,
    read: traceFromPaste,
    traceOf: (trace) => trace,
  })
  const { data: trace, busy } = tool
  const last = trace?.hops.at(-1)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={FileText}
        title="HTTP Headers"
        description="What a server says about a page before sending it: who answered, how it is cached, and what each header means"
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
