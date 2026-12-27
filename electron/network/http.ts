import { request as requestHttp, STATUS_CODES } from "http"
import { connect as connectHttp2, constants } from "http2"
import type { Socket } from "net"
import type { Readable } from "stream"
import type { TLSSocket } from "tls"
import { roundMs } from "@/lib/net/globalping/results"
import type { DesktopOps, HttpHop } from "@/types/desktop"
import { literal, whyUnknown } from "./address"
import { Failure, pause, toFailure } from "./failure"
import { limiter } from "./limits"
import { dial, handshake } from "./socket"
import { trustError, trustStore } from "./trust"

const requests = limiter(16)
const REDIRECTS = [301, 302, 303, 307, 308]
// enough to time the body without fetching somebody's disk image
const MAX_BODY = 1_000_000
const BODY_WAIT_MS = 5000

const HEADERS = {
  "user-agent": "Mozilla/5.0 (compatible; NetDash)",
  accept: "*/*",
  "accept-encoding": "gzip, deflate, br",
}

type Method = "HEAD" | "GET"
type Answer = Pick<HttpHop, "status" | "statusText" | "httpVersion" | "headers">

const pairs = (raw: readonly string[]): [string, string][] => {
  const list: [string, string][] = []
  for (let i = 0; i + 1 < raw.length; i += 2) {
    // http/2 carries its status line as headers
    if (!raw[i].startsWith(":")) list.push([raw[i], raw[i + 1]])
  }
  return list
}

interface Exchange {
  answer: Answer
  firstByteAt: number
  body: Promise<void>
}

// a body cut short does not change the headers that came before it, so any ending will do
const drained = (body: Readable) =>
  new Promise<void>((resolve) => {
    let size = 0
    body.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) resolve()
    })
    for (const ending of ["end", "error", "close"]) body.on(ending, () => resolve())
  })

const notHttp = () =>
  new Failure("failed", "The port answers, but the answer does not match the HTTP protocol.")

function overHttp1(url: URL, method: Method, socket: Socket): Promise<Exchange> {
  return new Promise((resolve, reject) => {
    const sent = socket.bytesWritten
    const request = requestHttp({
      method,
      path: url.pathname + url.search,
      headers: { host: url.host, ...HEADERS, connection: "close" },
      createConnection: () => socket,
      // servers do send broken headers, and showing them is the point
      insecureHTTPParser: true,
    })
    // node refuses a socket the server spoke on first, and calls that a hang-up
    request.on("error", (error) =>
      reject(error.message === "socket hang up" && socket.bytesWritten === sent ? notHttp() : error)
    )
    request.on("response", (response) =>
      resolve({
        firstByteAt: performance.now(),
        answer: {
          status: response.statusCode ?? 0,
          statusText: response.statusMessage ?? "",
          httpVersion: response.httpVersion,
          headers: pairs(response.rawHeaders),
        },
        body: drained(response),
      })
    )
    request.end()
  })
}

function overHttp2(url: URL, method: Method, socket: TLSSocket): Promise<Exchange> {
  return new Promise((resolve, reject) => {
    const session = connectHttp2(url.origin, { createConnection: () => socket })
    session.on("error", reject)
    const stream = session.request({
      [constants.HTTP2_HEADER_METHOD]: method,
      [constants.HTTP2_HEADER_PATH]: url.pathname + url.search,
      ...HEADERS,
    })
    stream.on("error", reject)
    stream.on("close", () =>
      reject(new Failure("failed", "The other side closed the connection without an answer."))
    )
    stream.on("response", (headers, _flags, raw: string[]) => {
      const status = Number(headers[":status"])
      resolve({
        firstByteAt: performance.now(),
        answer: {
          status,
          // http/2 dropped the reason phrase, so this is the registered one
          statusText: STATUS_CODES[status] ?? "",
          httpVersion: "2",
          headers: pairs(raw),
        },
        body: drained(stream),
      })
    })
    stream.end()
  })
}

async function fetchHop(
  url: URL,
  method: Method,
  timeoutMs: number,
  signal: AbortSignal
): Promise<HttpHop> {
  const secure = url.protocol === "https:"
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const port = Number(url.port) || (secure ? 443 : 80)
  const started = performance.now()
  const left = () => Math.max(1, timeoutMs - (performance.now() - started))

  const dialled = await dial(host, port, left(), signal).catch(async (error: unknown) => {
    throw /ENOTFOUND/.test(toFailure(error).message) ? await whyUnknown(host, signal) : error
  })
  const { socket: plain, dnsMs, tcpMs } = dialled
  let socket: Socket | TLSSocket = plain
  try {
    let tls: HttpHop["tls"]
    let tlsMs: number | undefined
    let http2 = false
    if (secure) {
      const greeted = performance.now()
      const wrapped = await handshake(
        {
          socket: plain,
          host,
          ...(literal(host) ? {} : { servername: host.replace(/\.$/, "") }),
          ALPNProtocols: ["h2", "http/1.1"],
          secureContext: trustStore(),
        },
        left(),
        signal
      )
      tlsMs = performance.now() - greeted
      socket = wrapped
      http2 = wrapped.alpnProtocol === "h2"
      const error = trustError(wrapped)
      tls = {
        protocol: wrapped.getProtocol() ?? "",
        cipher: wrapped.getCipher().name,
        authorized: wrapped.authorized,
        ...(error ? { error } : {}),
      }
    }

    const ip = socket.remoteAddress ?? plain.remoteAddress
    const asked = performance.now()
    const { answer, firstByteAt, body } = await Promise.race([
      http2 ? overHttp2(url, method, socket as TLSSocket) : overHttp1(url, method, socket),
      pause(left(), signal).then((): never => {
        throw new Failure("timeout", "No answer came back in time (ETIMEDOUT).")
      }),
    ])
    // an event stream never ends, and its headers are already here
    await Promise.race([body, pause(Math.min(BODY_WAIT_MS, left()), signal)])
    const location = REDIRECTS.includes(answer.status)
      ? answer.headers.find(([name]) => name.toLowerCase() === "location")?.[1]
      : undefined
    return {
      url: url.href,
      ...answer,
      ...(location ? { location } : {}),
      ...(ip ? { ip } : {}),
      timings: {
        ...(dnsMs === undefined ? {} : { dns: roundMs(dnsMs) }),
        tcp: roundMs(tcpMs),
        ...(tlsMs === undefined ? {} : { tls: roundMs(tlsMs) }),
        firstByte: roundMs(firstByteAt - asked),
        total: roundMs(performance.now() - started),
      },
      ...(tls ? { tls } : {}),
    }
  } catch (error) {
    if (
      error instanceof Error &&
      /^(?:HPE|ERR_HTTP2)_/.test((error as { code?: string }).code ?? "")
    )
      throw notHttp()
    throw toFailure(error)
  } finally {
    socket.on("error", () => {})
    socket.destroy()
    plain.destroy()
  }
}

export async function http(
  {
    url,
    method,
    follow,
    timeoutMs,
  }: { url: URL; method: Method; follow: number; timeoutMs: number },
  { signal, emit }: { signal: AbortSignal; emit: (hop: HttpHop) => void }
): Promise<DesktopOps["http"]["result"]> {
  const hops: HttpHop[] = []
  let next: URL | null = url
  while (next && hops.length <= follow) {
    const target: URL = next
    const hop = await requests(() => fetchHop(target, method, timeoutMs, signal), signal)
    hops.push(hop)
    emit(hop)
    const onward: string | undefined = hop.location
    next = onward && URL.canParse(onward, target) ? new URL(onward, target) : null
    if (next && !/^https?:$/.test(next.protocol)) next = null
  }
  return { hops }
}
