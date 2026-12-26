import { connect, type Socket } from "net"
import type { DesktopOps, PortReport, PortState } from "@/types/desktop"
import { resolveAll, resolveOne } from "./address"
import { errnosOf } from "./failure"
import { inParallel, limiter } from "./limits"

const sockets = limiter(256)
const BANNER_WAIT_MS = 900

// windows takes two seconds to admit a refusal, so a shorter wait would call every closed port filtered
export const connectTimeout = (platform: string, asked: number): number =>
  platform === "win32" ? Math.max(asked, 3000) : asked

export function stateOf(error: unknown): PortState {
  const codes = errnosOf(error)
  // a refusal is always ECONNREFUSED; linux reports a reset here when the port took the connection first
  if (codes.includes("ECONNRESET")) return "open"
  if (codes.includes("ECONNREFUSED")) return "closed"
  if (codes.some((code) => /^E(?:HOST|NET)(?:UNREACH|DOWN)$|^EADDRNOTAVAIL$/.test(code))) {
    return "unreachable"
  }
  return "filtered"
}

// the first readable line; binary greetings such as mysql's are not worth showing raw
export function bannerText(bytes: Buffer): string | undefined {
  const line = bytes
    .toString("utf8")
    .split(/\r?\n/, 1)[0]
    .replace(/[^\x20-\x7e]+/g, " ")
    .trim()
  return line.length >= 3 ? line.slice(0, 200) : undefined
}

function greeting(socket: Socket, signal: AbortSignal): Promise<string | undefined> {
  return new Promise((resolve) => {
    const finish = (bytes?: Buffer) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      resolve(bytes && bannerText(bytes))
    }
    const stop = () => finish()
    const timer = setTimeout(stop, BANNER_WAIT_MS)
    signal.addEventListener("abort", stop, { once: true })
    socket.once("data", finish)
    socket.once("error", stop)
    socket.once("close", stop)
  })
}

export function tryPort(
  {
    ip,
    port,
    timeoutMs,
    banners,
  }: { ip: string; port: number; timeoutMs: number; banners: boolean },
  signal: AbortSignal
): Promise<PortReport> {
  return new Promise((resolve) => {
    const started = performance.now()
    const socket = connect({ host: ip, port })
    const finish = (report: PortReport) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      resolve(report)
      socket.destroy()
    }
    const stop = () => finish({ port, state: "filtered" })
    const timer = setTimeout(stop, timeoutMs)
    signal.addEventListener("abort", stop, { once: true })
    const elapsed = () => performance.now() - started
    const failed = (error: Error) => {
      const state = stateOf(error)
      finish({ port, state, ...(state === "open" ? { ms: elapsed() } : {}) })
    }
    socket.on("error", failed)
    socket.on("connect", () => {
      clearTimeout(timer)
      // a service that accepts and then hangs up is still an open port
      socket.off("error", failed).on("error", () => {})
      const ms = elapsed()
      const open = (banner?: string) =>
        finish({ port, state: "open", ms, ...(banner ? { banner } : {}) })
      if (!banners) return open()
      void greeting(socket, signal).then(open)
    })
  })
}

const RANK: PortState[] = ["open", "closed", "filtered", "unreachable"]

export async function scan(
  args: { host: string; ports: number[]; timeoutMs: number; concurrency: number; banners: boolean },
  { signal, emit }: { signal: AbortSignal; emit: (event: PortReport) => void }
): Promise<DesktopOps["scan"]["result"]> {
  const { host, ports, concurrency, banners } = args
  const timeoutMs = connectTimeout(process.platform, args.timeoutMs)
  const first = await resolveOne(host, signal)
  // a service here may listen on only one of the two loopback addresses
  const targets =
    host === "localhost" ? (await resolveAll(host, signal)).map(({ ip }) => ip) : [first.ip]

  const reports = new Map<number, PortReport>()
  await inParallel(ports, concurrency, signal, async (port) => {
    const found = await Promise.all(
      targets.map((ip) => sockets(() => tryPort({ ip, port, timeoutMs, banners }, signal), signal))
    )
    if (signal.aborted) return
    const report = found.sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state))[0]
    reports.set(port, report)
    emit(report)
  })
  return { ip: first.ip, ports: ports.map((port) => reports.get(port)!) }
}
