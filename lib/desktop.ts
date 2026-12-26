import { NetError } from "@/lib/net/request"
import type { DesktopBridge, DesktopFailure, DesktopOp, DesktopOps } from "@/types/desktop"

// the desktop app's own sockets. on the web `desktopBridge()` is null and tools use public probes
export function desktopBridge(): DesktopBridge | null {
  return typeof window === "undefined" ? null : (window.netdash ?? null)
}

// a net error, so what the app reports reads the same as any other failure on the page
export class DesktopError extends NetError {
  readonly code: DesktopFailure["code"]

  constructor(failure: DesktopFailure) {
    super("refused", "this device", failure.message)
    this.name = "DesktopError"
    this.code = failure.code
  }
}

export interface DesktopRunOptions<K extends DesktopOp> {
  signal?: AbortSignal
  onEvent?: (event: DesktopOps[K]["event"]) => void
}

export async function runDesktop<K extends DesktopOp>(
  op: K,
  args: DesktopOps[K]["args"],
  { signal, onEvent }: DesktopRunOptions<K> = {}
): Promise<DesktopOps[K]["result"]> {
  const bridge = desktopBridge()
  if (!bridge) {
    throw new DesktopError({ code: "failed", message: "This needs the desktop app." })
  }
  signal?.throwIfAborted()
  const { done, cancel } = bridge.run(op, args, onEvent)
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    const outcome = await done
    signal?.throwIfAborted()
    if (!outcome.ok) throw new DesktopError(outcome.error)
    return outcome.result
  } finally {
    signal?.removeEventListener("abort", cancel)
  }
}
