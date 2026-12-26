import { randomInt } from "crypto"
import { createSocket } from "dgram"
import { Resolver } from "dns"
import { connect, isIP } from "net"
import { decodeMessage, encodeQuery, type DnsRecord } from "@/lib/net/dns-wire"
import { reverseName } from "@/lib/net/target"
import type { DesktopOps, DnsReply } from "@/types/desktop"
import { resolveAll, resolveOne } from "./address"
import { Failure, abortable, cancelled, toFailure } from "./failure"
import { limiter } from "./limits"
import { validateDnsServer, type Endpoint } from "./validation"

const questions = limiter(64)
const OPT_LENGTH = 11

interface Question {
  name: string
  type: string
  recursive: boolean
  dnssec: boolean
}

function encode({ name, type, recursive, dnssec }: Question): Buffer {
  const message = Buffer.from(encodeQuery(name, type, { dnssec }))
  message.writeUInt16BE(randomInt(0x10000), 0)
  if (!recursive) message[2] &= ~1
  return message
}

const answersTo = (query: Buffer, reply: Buffer) =>
  reply.length >= 12 && reply.readUInt16BE(0) === query.readUInt16BE(0) && (reply[2] & 0x80) !== 0

function overUdp(
  { host, port }: Endpoint,
  query: Buffer,
  timeoutMs: number,
  signal: AbortSignal
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = createSocket(isIP(host) === 6 ? "udp6" : "udp4")
    let settled = false
    const settle = (finish: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      socket.close()
      finish()
    }
    const stop = () => settle(() => reject(cancelled()))
    const timer = setTimeout(
      () => settle(() => reject(new Failure("timeout", `${host} did not answer.`))),
      timeoutMs
    )
    signal.addEventListener("abort", stop, { once: true })
    socket.on("error", (error) => settle(() => reject(toFailure(error))))
    // connected, so the kernel drops answers from anyone else and reports a closed port
    socket.on("message", (reply) => {
      if (answersTo(query, reply)) settle(() => resolve(reply))
    })
    // given a callback, node would hand it a failed connect instead of raising the error above
    socket.on("connect", () => settled || socket.send(query))
    socket.connect(port, host)
  })
}

function overTcp(
  { host, port }: Endpoint,
  query: Buffer,
  timeoutMs: number,
  signal: AbortSignal
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port })
    const chunks: Buffer[] = []
    const settle = (finish: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      socket.destroy()
      finish()
    }
    const stop = () => settle(() => reject(cancelled()))
    const timer = setTimeout(
      () => settle(() => reject(new Failure("timeout", `${host} did not answer over TCP.`))),
      timeoutMs
    )
    signal.addEventListener("abort", stop, { once: true })
    socket.on("connect", () => {
      const length = Buffer.alloc(2)
      length.writeUInt16BE(query.length)
      socket.write(Buffer.concat([length, query]))
    })
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
      const all = Buffer.concat(chunks)
      if (all.length < 2 || all.length < 2 + all.readUInt16BE(0)) return
      const reply = all.subarray(2, 2 + all.readUInt16BE(0))
      settle(() =>
        answersTo(query, reply)
          ? resolve(reply)
          : reject(new Failure("failed", `${host} sent something that is not a DNS answer.`))
      )
    })
    socket.on("error", (error) => settle(() => reject(toFailure(error))))
    socket.on("end", () =>
      settle(() => reject(new Failure("failed", `${host} closed the connection.`)))
    )
  })
}

// the quoted form dig prints, so a value that holds quotes or bytes survives the trip
export function quoteTxt(value: string): string {
  const body = Array.from(Buffer.from(value, "utf8"), (byte) => {
    const char = String.fromCharCode(byte)
    if (byte < 0x20 || byte > 0x7e) return `\\${String(byte).padStart(3, "0")}`
    return char === '"' || char === "\\" ? `\\${char}` : char
  })
  return `"${body.join("")}"`
}

const presented = (records: DnsRecord[]) =>
  records.map((record) =>
    record.type === "TXT" ? { ...record, data: quoteTxt(record.data) } : record
  )

// the decoder keeps answers and authority apart but drops the glue, so it reads all three as one
export function additionalOf(message: Buffer): DnsRecord[] {
  const copy = Buffer.from(message)
  const [answers, authority, additional] = [6, 8, 10].map((at) => copy.readUInt16BE(at))
  copy.writeUInt16BE(answers + authority + additional, 6)
  copy.writeUInt32BE(0, 8)
  try {
    return decodeMessage(copy).answers.slice(answers + authority)
  } catch {
    return []
  }
}

interface Asked {
  reply: DnsReply
  bytes: Buffer
}

async function ask(
  server: Endpoint,
  question: Question,
  {
    label,
    timeoutMs,
    tcp = false,
    signal,
  }: { label: string; timeoutMs: number; tcp?: boolean; signal: AbortSignal }
): Promise<Asked> {
  return questions(async () => {
    let query = encode(question)
    let started = performance.now()
    let bytes = await (tcp ? overTcp : overUdp)(server, query, timeoutMs, signal)
    if ((bytes[3] & 0xf) === 1) {
      // a server from before edns; ask again without it
      query = query.subarray(0, query.length - OPT_LENGTH)
      query.writeUInt16BE(0, 10)
      bytes = await (tcp ? overTcp : overUdp)(server, query, timeoutMs, signal)
    }
    if (!tcp && bytes[2] & 0x02) {
      started = performance.now()
      bytes = await overTcp(server, query, timeoutMs, signal)
    }
    const ms = performance.now() - started
    const message = decodeMessage(bytes)
    return {
      bytes,
      reply: {
        server: label,
        status: message.status,
        authoritative: message.authoritative,
        authenticated: message.authenticated,
        ms,
        answers: presented(message.answers),
        authority: presented(message.authority),
        ...(message.errors.length > 0 ? { errors: message.errors } : {}),
      },
    }
  }, signal)
}

// a new resolver reads the settings again; node's own keeps those from when the app started
export const systemServers = (): string[] =>
  new Resolver()
    .getServers()
    // windows invents these for adapters that have no ipv6 dns
    .filter((server) => !server.replace(/^\[/, "").startsWith("fec0:"))

export interface DnsArgs {
  name: string
  type: string
  server: Endpoint | null
  tcp: boolean
  dnssec: boolean
}

export async function dns(
  { name, type, server, tcp, dnssec }: DnsArgs,
  { signal }: { signal: AbortSignal }
): Promise<DnsReply> {
  // an address asked for by itself means the name it points back to
  const question = {
    name: isIP(name) ? reverseName(name) : name,
    type,
    recursive: true,
    dnssec,
  }
  const show = ({ host, port }: Endpoint) =>
    port === 53 ? host : host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`

  if (server) {
    const { ip } = await resolveOne(server.host, signal)
    const options = { label: show(server), tcp, signal }
    const target = { host: ip, port: server.port }
    try {
      return (await ask(target, question, { ...options, timeoutMs: 2000 })).reply
    } catch (error) {
      if (signal.aborted || toFailure(error).code !== "timeout") throw error
      return (await ask(target, question, { ...options, timeoutMs: 3500 })).reply
    }
  }

  const servers = systemServers().flatMap((text) => {
    const parsed = validateDnsServer(text)
    return parsed.valid && parsed.sanitized ? [parsed.sanitized] : []
  })
  if (servers.length === 0) throw new Failure("failed", "This device has no DNS server set.")
  let last: unknown
  for (const timeoutMs of [1500, 3000]) {
    for (const own of servers.slice(0, 3)) {
      try {
        return (await ask(own, question, { label: show(own), timeoutMs, tcp, signal })).reply
      } catch (error) {
        if (signal.aborted) throw error
        last = error
      }
    }
  }
  throw last
}

// ---- delegation, from the root down

const ROOTS: [name: string, v4: string, v6: string][] = [
  ["a.root-servers.net", "198.41.0.4", "2001:503:ba3e::2:30"],
  ["b.root-servers.net", "170.247.170.2", "2801:1b8:10::b"],
  ["c.root-servers.net", "192.33.4.12", "2001:500:2::c"],
  ["d.root-servers.net", "199.7.91.13", "2001:500:2d::d"],
  ["e.root-servers.net", "192.203.230.10", "2001:500:a8::e"],
  ["f.root-servers.net", "192.5.5.241", "2001:500:2f::f"],
  ["g.root-servers.net", "192.112.36.4", "2001:500:12::d0d"],
  ["h.root-servers.net", "198.97.190.53", "2001:500:1::53"],
  ["i.root-servers.net", "192.36.148.17", "2001:7fe::53"],
  ["j.root-servers.net", "192.58.128.30", "2001:503:c27::2:30"],
  ["k.root-servers.net", "193.0.14.129", "2001:7fd::1"],
  ["l.root-servers.net", "199.7.83.42", "2001:500:9f::42"],
  ["m.root-servers.net", "202.12.27.33", "2001:dc3::35"],
]

interface NameServer {
  name: string
  ips: string[]
}

const bare = (name: string) => (name === "." ? name : name.replace(/\.$/, "").toLowerCase())
const within = (name: string, zone: string) =>
  zone === "." || name === zone || name.endsWith(`.${zone}`)
const depth = (zone: string) => (zone === "." ? 0 : zone.split(".").length)
const ipv4First = (a: string, b: string) => Number(a.includes(":")) - Number(b.includes(":"))

const shuffled = <T>(items: readonly T[]): T[] =>
  items
    .map((item) => ({ item, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item)

async function askAny(
  servers: NameServer[],
  question: Question,
  signal: AbortSignal
): Promise<Asked> {
  let last: unknown = new Failure("failed", "No name server was left to ask.")
  let unhelpful: Asked | null = null
  // servers with a known address first, so a lookup is only made when there is no glue
  const ordered = shuffled(servers).sort(
    (a, b) => Number(a.ips.length === 0) - Number(b.ips.length === 0)
  )
  for (const { name, ips } of ordered.slice(0, 5)) {
    try {
      const known = ips.length > 0 ? ips : (await resolveAll(name, signal)).map((entry) => entry.ip)
      for (const ip of known.sort(ipv4First).slice(0, 2)) {
        try {
          const options = { label: name, timeoutMs: 2000, signal }
          const asked = await ask({ host: ip, port: 53 }, question, options)
          if (["NOERROR", "NXDOMAIN"].includes(asked.reply.status)) return asked
          // one server that no longer holds the zone does not break the delegation
          unhelpful ??= asked
          break
        } catch (error) {
          if (signal.aborted) throw error
          last = error
        }
      }
    } catch (error) {
      if (signal.aborted) throw error
      last = error
    }
  }
  if (unhelpful) return unhelpful
  throw last
}

// no root server offers recursion or answers for anything but the root
const impostor = ({ reply, bytes }: Asked, asked: string) =>
  (bytes[3] & 0x80) !== 0 || (depth(asked) > 1 && reply.answers.length > 0 && !reply.authoritative)

export async function dnsTrace(
  { name, type }: { name: string; type: string },
  { signal, emit }: { signal: AbortSignal; emit: (step: DnsReply) => void }
): Promise<DesktopOps["dnsTrace"]["result"]> {
  const asked = isIP(name) ? reverseName(name) : name
  const question = { name: asked, type, recursive: false, dnssec: true }
  const steps: DnsReply[] = []
  let zone = "."
  let servers: NameServer[] = ROOTS.map(([root, v4, v6]) => ({ name: root, ips: [v4, v6] }))

  while (steps.length < 20) {
    const found = await abortable(askAny(servers, question, signal), signal)
    const { reply, bytes } = found
    // signatures are not part of the path and would bury it
    const plain = (records: DnsReply["answers"]) =>
      records.filter((record) => !["RRSIG", "NSEC", "NSEC3"].includes(record.type))
    const step = { ...reply, answers: plain(reply.answers), authority: plain(reply.authority) }
    if (zone === "." && impostor(found, asked)) {
      throw new Failure(
        "failed",
        "Something on this network answers in place of the root servers, so the delegation cannot be followed from here."
      )
    }
    steps.push(step)
    emit(step)

    if (step.answers.length > 0 || step.status !== "NOERROR") break
    // only a zone below this one, and above the name, is a way forward
    const down = step.authority.filter(
      (record) =>
        record.type === "NS" &&
        depth(bare(record.name)) > depth(zone) &&
        within(asked, bare(record.name))
    )
    if (down.length === 0) break
    zone = bare(down[0].name)
    const glue = additionalOf(bytes)
    servers = down.map((record) => {
      const host = bare(record.data)
      return {
        name: host,
        ips: glue
          .filter((extra) => /^A(?:AAA)?$/.test(extra.type) && bare(extra.name) === host)
          .map((extra) => extra.data),
      }
    })
  }
  return { steps }
}
