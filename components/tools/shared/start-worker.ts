import type { ToolCall } from "./tool.worker"

export interface ToolWorker extends Worker {
  postMessage(call: ToolCall): void
}

// one for every tool: a static build starts them all from one url, and chrome mixes up a second kind
export const startWorker = (): ToolWorker =>
  new Worker(new URL("./tool.worker.ts", import.meta.url), { type: "module" })
