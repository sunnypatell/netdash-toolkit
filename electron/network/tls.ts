import { X509Certificate } from "crypto"
import type { Socket } from "net"
import type { SecureVersion, TLSSocket } from "tls"
import type { Certificate, StartTls, TlsReport } from "@/types/desktop"
import { literal, resolveOne } from "./address"
import { Failure, cancelled, toFailure } from "./failure"
import { limiter } from "./limits"
import { bannerText } from "./scan"
import { dial, handshake } from "./socket"
import { emptyStore, trustError, trustStore } from "./trust"

const handshakes = limiter(24)
const CONNECT_MS = 8000
const VERSIONS = ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"] as const

export const STARTTLS_PORTS: Record<number, StartTls> = {
  21: "ftp",
  25: "smtp",
  110: "pop3",
  143: "imap",
  389: "ldap",
  587: "smtp",
  2525: "smtp",
  5432: "postgres",
}

interface Step {
  send?: string | Buffer
  // true once the server is ready for the next step; throws to give up
  ready: (reply: Buffer) => boolean
}

const NO_STARTTLS = "The server does not offer STARTTLS."

// before the upgrade is asked for, a refusal is about this device and says nothing on tls
const line =
  (pattern: RegExp, refused: RegExp, asked = false) =>
  (reply: Buffer) => {
    const text = reply.toString("latin1").replaceAll("\r", "")
    const no = text.split("\n").find((entry) => refused.test(entry))
    if (no !== undefined) {
      const said = bannerText(Buffer.from(no))
      throw new Failure("refused", asked ? NO_STARTTLS : `The server turned this away: ${said}.`)
    }
    return pattern.test(text)
  }

const SMTP_REFUSED = /^[45]\d\d[ -]/m
// an ldap extended request for 1.3.6.1.4.1.1466.20037 (rfc 4511 4.14.1)
const LDAP_REQUEST = Buffer.concat([
  Buffer.from([0x30, 0x1d, 0x02, 0x01, 0x01, 0x77, 0x18, 0x80, 0x16]),
  Buffer.from("1.3.6.1.4.1.1466.20037"),
])

export const STARTTLS_STEPS: Record<StartTls, Step[]> = {
  smtp: [
    { ready: line(/^220 .*\n/m, SMTP_REFUSED) },
    { send: "EHLO netdash.invalid\r\n", ready: line(/^250 .*\n/m, SMTP_REFUSED) },
    { send: "STARTTLS\r\n", ready: line(/^220[ -].*\n/m, SMTP_REFUSED, true) },
  ],
  imap: [
    { ready: line(/^\* (?:OK|PREAUTH).*\n/m, /^\* BYE/m) },
    { send: "a1 STARTTLS\r\n", ready: line(/^a1 OK.*\n/m, /^a1 (?:NO|BAD)/m, true) },
  ],
  pop3: [
    { ready: line(/^\+OK.*\n/m, /^-ERR/m) },
    { send: "STLS\r\n", ready: line(/^\+OK.*\n/m, /^-ERR/m, true) },
  ],
  ftp: [
    { ready: line(/^220 .*\n/m, /^[45]\d\d /m) },
    { send: "AUTH TLS\r\n", ready: line(/^234[ -].*\n/m, /^[45]\d\d /m, true) },
  ],
  ldap: [
    {
      send: LDAP_REQUEST,
      ready: (reply) => {
        const at = reply.indexOf(Buffer.from([0x0a, 0x01]))
        if (at < 0 || reply.length < at + 3) return false
        if (reply[at + 2] !== 0) {
          throw new Failure("refused", NO_STARTTLS)
        }
        return true
      },
    },
  ],
  postgres: [
    {
      send: Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]),
      ready: (reply) => {
        if (reply[0] === 0x4e) throw new Failure("refused", "The server does not offer TLS.")
        return reply[0] === 0x53
      },
    },
  ],
}

function converse(socket: Socket, steps: Step[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let reply = Buffer.alloc(0)
    let at = 0
    const settle = (error?: Error) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      socket.off("data", heard)
      socket.off("error", failed)
      socket.off("close", closed)
      if (!error) return resolve()
      socket.on("error", () => {})
      socket.destroy()
      reject(error)
    }
    const stop = () => settle(cancelled())
    const failed = (error: Error) => settle(toFailure(error))
    const closed = () => settle(new Failure("failed", "The server closed the connection."))
    const timer = setTimeout(
      () => settle(new Failure("timeout", "The server did not answer the request for TLS.")),
      CONNECT_MS
    )
    const say = () => {
      const { send } = steps[at]
      if (send !== undefined) socket.write(send)
    }
    const heard = (chunk: Buffer) => {
      reply = Buffer.concat([reply, chunk])
      try {
        if (!steps[at].ready(reply)) return
      } catch (error) {
        return settle(toFailure(error))
      }
      reply = Buffer.alloc(0)
      if (++at === steps.length) settle()
      else say()
    }
    signal.addEventListener("abort", stop, { once: true })
    socket.on("data", heard)
    socket.once("error", failed)
    socket.once("close", closed)
    say()
  })
}

const oneLine = (name: string) => name.replaceAll("\n", ", ")

export function describeCertificate(der: Buffer): Certificate {
  const parsed = new X509Certificate(der)
  const { asymmetricKeyType = "unknown", asymmetricKeyDetails } = parsed.publicKey
  const curveBits = /(\d{3})/.exec(asymmetricKeyDetails?.namedCurve ?? "")?.[1]
  return {
    subject: oneLine(parsed.subject ?? ""),
    issuer: oneLine(parsed.issuer),
    names: [...(parsed.subjectAltName ?? "").matchAll(/(?:DNS|IP Address):([^,\s"]+)/g)].map(
      ([, name]) => name
    ),
    validFrom: new Date(parsed.validFrom).toISOString(),
    validTo: new Date(parsed.validTo).toISOString(),
    serial: parsed.serialNumber,
    fingerprint256: parsed.fingerprint256,
    keyType: asymmetricKeyType,
    keyBits: asymmetricKeyDetails?.modulusLength ?? (curveBits ? Number(curveBits) : null),
    pem: parsed.toString(),
  }
}

function sentChain(socket: TLSSocket): Certificate[] {
  const chain: Certificate[] = []
  const seen = new Set<string>()
  let next = socket.getPeerCertificate(true)
  // a self-signed certificate is its own issuer
  while (next?.raw && !seen.has(next.fingerprint256)) {
    seen.add(next.fingerprint256)
    chain.push(describeCertificate(next.raw))
    next = next.issuerCertificate
  }
  return chain
}

const refusedVersion = (error: unknown) =>
  !["timeout", "unreachable", "unresolved", "refused", "denied", "cancelled"].includes(
    toFailure(error).code
  )

export async function tls(
  args: { host: string; port: number; servername?: string; starttls?: StartTls | "none" },
  { signal }: { signal: AbortSignal }
): Promise<TlsReport> {
  const { host, port } = args
  const { ip } = await resolveOne(host, signal)
  const name = args.servername ?? (literal(host) ? undefined : host.replace(/\.$/, ""))
  const chosen = args.starttls ?? STARTTLS_PORTS[port]
  const starttls = chosen === "none" ? undefined : chosen

  // without a version this is an ordinary connection, judged by what the device trusts
  const open = (version?: SecureVersion) =>
    handshakes(async () => {
      const { socket } = await dial(ip, port, CONNECT_MS, signal)
      if (starttls) await converse(socket, STARTTLS_STEPS[starttls], signal)
      return handshake(
        {
          socket,
          host: name ?? ip,
          ...(name ? { servername: name } : {}),
          ...(starttls ? {} : { ALPNProtocols: ["h2", "http/1.1"] }),
          secureContext: version ? emptyStore(version) : trustStore(),
        },
        CONNECT_MS,
        signal
      )
    }, signal)

  const main = await open()
  const protocol = main.getProtocol() ?? ""
  const error = trustError(main)
  const report = {
    ip,
    protocol,
    cipher: main.getCipher().name,
    authorized: main.authorized,
    ...(error ? { error } : {}),
    ...(main.alpnProtocol ? { alpn: main.alpnProtocol } : {}),
    ...(starttls ? { starttls } : {}),
  }
  const fallback = sentChain(main)
  main.destroy()

  let chain: Certificate[] = []
  const protocols: TlsReport["protocols"] = []
  await Promise.all(
    VERSIONS.map(async (version) => {
      try {
        const socket = await open(version)
        if (version === protocol) chain = sentChain(socket)
        socket.destroy()
        protocols.push({ name: version, supported: true })
      } catch (failure) {
        if (signal.aborted) throw cancelled()
        if (refusedVersion(failure)) protocols.push({ name: version, supported: false })
      }
    })
  )
  protocols.sort((a, b) => a.name.localeCompare(b.name))
  return { ...report, chain: chain.length > 0 ? chain : fallback, protocols }
}
