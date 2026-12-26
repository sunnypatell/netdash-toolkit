import type { DesktopFailure } from "@/types/desktop"

type Code = DesktopFailure["code"]

export class Failure extends Error {
  readonly code: Code

  constructor(code: Code, message: string) {
    super(message)
    this.name = "Failure"
    this.code = code
  }
}

// most telling first: one refusal proves the host is there, whatever the other family did
const ERRNO: [string, Code, string][] = [
  ["ECONNREFUSED", "refused", "The connection was refused"],
  ["ENOTFOUND", "unresolved", "The name does not resolve"],
  ["ENODATA", "unresolved", "The name has no address"],
  ["EAI_AGAIN", "unresolved", "The DNS server did not answer"],
  ["EAI_FAIL", "unresolved", "The DNS server could not answer"],
  ["ETIMEDOUT", "timeout", "Nothing answered in time"],
  ["ECONNRESET", "failed", "The other side closed the connection"],
  ["EPIPE", "failed", "The other side closed the connection"],
  ["EHOSTUNREACH", "unreachable", "There is no route to it from this device"],
  ["ENETUNREACH", "unreachable", "There is no route to it from this device"],
  ["EHOSTDOWN", "unreachable", "The host is down"],
  ["EADDRNOTAVAIL", "unreachable", "This device has no address to reach it from"],
  ["EACCES", "denied", "The system or a firewall refused the request"],
  ["EPERM", "denied", "The system or a firewall refused the request"],
]

// a dual-stack connect reports one error per address and only repeats the first one's code
export function errnosOf(error: unknown): string[] {
  if (typeof error !== "object" || error === null) return []
  const { code, errors } = error as { code?: unknown; errors?: unknown }
  const inner = Array.isArray(errors) ? errors.flatMap(errnosOf) : []
  return inner.length > 0 ? inner : typeof code === "string" ? [code] : []
}

export function toFailure(error: unknown): Failure {
  if (error instanceof Failure) return error
  const codes = errnosOf(error)
  const known = ERRNO.find(([errno]) => codes.includes(errno))
  // the errno stays in the text: it is what people search for
  if (known) return new Failure(known[1], `${known[2]} (${known[0]}).`)
  const tls = codes.find((code) => code.startsWith("ERR_SSL_"))
  if (tls) {
    const reason = tls.slice("ERR_SSL_".length).toLowerCase().replaceAll("_", " ")
    return new Failure("failed", `The TLS handshake failed: ${reason}.`)
  }
  return new Failure("failed", error instanceof Error ? error.message : String(error))
}

export const cancelled = () => new Failure("cancelled", "Stopped.")

// settles the moment the signal fires, even when the work underneath cannot be interrupted
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(cancelled())
    if (signal.aborted) return stop()
    signal.addEventListener("abort", stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop))
  })
}

export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return abortable(new Promise((resolve) => setTimeout(resolve, ms).unref()), signal)
}
