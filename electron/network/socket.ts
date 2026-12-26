import { connect, isIP, type Socket } from "net"
import { connect as connectTls, type ConnectionOptions, type TLSSocket } from "tls"
import { Failure, cancelled, toFailure } from "./failure"

export interface Dialled {
  socket: Socket
  dnsMs?: number
  tcpMs: number
}

// resolves on `event`, and otherwise ends the socket with the reason
function waitFor<S extends Socket>(
  socket: S,
  event: string,
  { timeoutMs, signal, late }: { timeoutMs: number; signal: AbortSignal; late: string }
): Promise<S> {
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      socket.off(event, done)
      socket.off("error", failed)
      socket.off("close", closed)
      // a late error, while it closes or changes hands, would end the whole app if nothing heard it
      socket.on("error", () => {})
      if (!error) return resolve(socket)
      socket.destroy()
      reject(error)
    }
    const done = () => settle()
    const failed = (error: Error) => settle(toFailure(error))
    const closed = () => settle(new Failure("failed", "The other side closed the connection."))
    const stop = () => settle(cancelled())
    const timer = setTimeout(() => settle(new Failure("timeout", late)), timeoutMs)
    signal.addEventListener("abort", stop, { once: true })
    socket.once(event, done)
    socket.once("error", failed)
    socket.once("close", closed)
    if (signal.aborted) stop()
  })
}

// node gives up on an address after 250 ms, which a host on the far side of the world can take
const ATTEMPT_MS = 1000

export async function dial(
  host: string,
  port: number,
  timeoutMs: number,
  signal: AbortSignal
): Promise<Dialled> {
  const started = performance.now()
  const socket = connect({ host, port, autoSelectFamilyAttemptTimeout: ATTEMPT_MS })
  let resolvedAt: number | undefined
  let triedAt = started
  // the last one is the one that connects
  socket.on("connectionAttempt", () => {
    triedAt = performance.now()
  })
  if (isIP(host) === 0) {
    socket.once("lookup", () => {
      resolvedAt = performance.now()
    })
  }
  await waitFor(socket, "connect", {
    timeoutMs,
    signal,
    late: `Nothing answered on port ${port} in time (ETIMEDOUT).`,
  })
  return {
    socket,
    ...(resolvedAt === undefined ? {} : { dnsMs: resolvedAt - started }),
    tcpMs: performance.now() - triedAt,
  }
}

export function handshake(
  options: ConnectionOptions,
  timeoutMs: number,
  signal: AbortSignal
): Promise<TLSSocket> {
  // trust is reported, not enforced: a broken certificate is what people come here to look at
  const socket = connectTls({ ...options, rejectUnauthorized: false })
  return waitFor(socket, "secureConnect", {
    timeoutMs,
    signal,
    late: "The TLS handshake did not finish in time (ETIMEDOUT).",
  })
}
