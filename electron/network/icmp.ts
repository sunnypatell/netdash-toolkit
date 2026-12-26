import { Resolver } from "dns/promises"
import { reverseName } from "@/lib/net/target"
import type { DesktopOps, Family, PingReply, TraceHop } from "@/types/desktop"
import { resolveOne, scopeOf, type Resolved } from "./address"
import { Failure, abortable, pause } from "./failure"
import { echoCommand, readEcho, type Echo, type EchoSpec } from "./icmp-output"
import { inParallel } from "./limits"
import { runTool } from "./system"

interface Context<Event> {
  signal: AbortSignal
  emit: (event: Event) => void
}

async function echo(spec: EchoSpec, signal: AbortSignal): Promise<Echo> {
  const { platform } = process
  const { tool, args } = echoCommand(platform, spec)
  const output = await runTool(tool, args, {
    signal,
    // starting the process eats into the wait, most of all when thirty start at once
    timeoutMs: spec.timeoutMs + 700,
    enough: (stdout) => readEcho(platform, { stdout, stderr: "" }, spec.ip) !== null,
  })
  const answer = readEcho(platform, output, spec.ip) ?? { kind: "silent" }
  if (answer.kind !== "local") return answer
  if (/not permitted|permission denied|are you root/i.test(answer.text)) {
    throw new Failure("denied", `The system does not let this account send pings: ${answer.text}`)
  }
  // "request timed out" is translated, but a refusal to send comes back at once
  return output.elapsed >= spec.timeoutMs * 0.5 ? { kind: "silent" } : answer
}

const cannotSend = (ip: string, reason: string) =>
  new Failure("unreachable", `This device cannot send to ${ip}: ${reason.replace(/\.\s*$/, "")}.`)

const PING_GAP_MS = 500

export async function ping(
  {
    host,
    count,
    timeoutMs,
    family,
  }: { host: string; count: number; timeoutMs: number; family?: Family },
  { signal, emit }: Context<PingReply>
): Promise<DesktopOps["ping"]["result"]> {
  const target = await resolveOne(host, signal, family)
  const answers: Echo[] = []
  const replies = await Promise.all(
    Array.from({ length: count }, async (_, index): Promise<PingReply> => {
      await pause(index * PING_GAP_MS, signal)
      const answer = await echo({ ...target, timeoutMs }, signal)
      answers.push(answer)
      const reply: PingReply =
        answer.kind === "reply"
          ? { seq: index + 1, ms: answer.ms, ...(answer.ttl ? { ttl: answer.ttl } : {}) }
          : { seq: index + 1, ms: null }
      emit(reply)
      return reply
    })
  )
  const local = answers.find((answer) => answer.kind === "local")
  if (local && answers.every((answer) => answer.kind === "local")) {
    throw cannotSend(target.ip, local.text)
  }
  const received = replies.filter((reply) => reply.ms !== null).length
  return { ip: target.ip, sent: count, received, replies }
}

// ---- trace: one echo per distance at the same time, instead of waiting for each router in turn

const HOP_WAIT_MS = 1000
const NAMES_WAIT_MS = 2500

interface Row {
  hop: number
  ip: string | null
  reached: boolean
  sent: number
  received: number
  times: number[]
  name?: string
  asn?: number
}

function toHop({ hop, ip, sent, received, times, name, asn }: Row): TraceHop {
  const measured = times.length > 0
  return {
    hop,
    ip,
    ...(name ? { name } : {}),
    ...(asn ? { asn } : {}),
    sent,
    received,
    best: measured ? Math.min(...times) : null,
    avg: measured ? times.reduce((sum, ms) => sum + ms, 0) / times.length : null,
    worst: measured ? Math.max(...times) : null,
  }
}

// team cymru answers "15169 | 8.8.8.0/24 | US | arin | 2023-12-28"
export function originQuery(ip: string): string {
  const zone = ip.includes(":") ? "origin6" : "origin"
  return reverseName(ip).replace(/(?:in-addr|ip6)\.arpa$/, `${zone}.asn.cymru.com`)
}

export const readOrigin = (texts: string[]): number | undefined =>
  Number(/^\s*(\d+)/.exec(texts[0] ?? "")?.[1]) || undefined

async function describe(row: Row, ip: string): Promise<void> {
  const resolver = new Resolver({ timeout: 1200, tries: 1 })
  const quiet = <T>(work: Promise<T>) => work.catch(() => null)
  const plain = ip.replace(/%.*$/, "")
  const [names, origins] = await Promise.all([
    quiet(resolver.reverse(plain)),
    scopeOf(plain) === "global" ? quiet(resolver.resolveTxt(originQuery(plain))) : null,
  ])
  if (names?.[0]) row.name = names[0].toLowerCase()
  const asn = readOrigin(origins?.[0] ?? [])
  if (asn) row.asn = asn
}

// where the path ends: the target, or the router that keeps saying no from there on
export function pathLength(rows: readonly { ip: string | null; reached: boolean }[]): number {
  const arrived = rows.findIndex((row) => row.reached)
  if (arrived >= 0) return arrived + 1
  let end = rows.findLastIndex((row) => row.ip !== null)
  while (end > 0 && rows[end].ip === rows[end - 1].ip) end--
  return end + 1
}

export async function trace(
  {
    host,
    maxHops,
    rounds,
    family,
  }: { host: string; maxHops: number; rounds: number; family?: Family },
  { signal, emit }: Context<TraceHop>
): Promise<DesktopOps["trace"]["result"]> {
  const target = await resolveOne(host, signal, family)
  const rows: Row[] = Array.from({ length: maxHops }, (_, index) => ({
    hop: index + 1,
    ip: null,
    reached: false,
    sent: 0,
    received: 0,
    times: [],
  }))
  const lookups: Promise<void>[] = []
  let end = maxHops
  const refusals: string[] = []

  const time = async (row: Row, ip: string) => {
    // out-of-hops notices carry no time, so the router is asked directly
    const hop: Resolved = { ip, family: target.family }
    const answer = await echo({ ...hop, timeoutMs: HOP_WAIT_MS }, signal)
    if (answer.kind === "reply") row.times.push(answer.ms)
  }

  const probe = async (row: Row) => {
    if (row.hop > end) return
    const answer = await echo({ ...target, ttl: row.hop, timeoutMs: HOP_WAIT_MS }, signal)
    row.sent++
    if (answer.kind === "local") refusals.push(answer.text)
    if (answer.kind === "reply" || answer.kind === "notice") {
      row.received++
      if (row.ip === null) {
        row.ip = answer.from
        lookups.push(
          describe(row, answer.from).then(() => {
            if (!signal.aborted && row.hop <= end) emit(toHop(row))
          })
        )
      }
      if (answer.kind === "reply") {
        row.reached = true
        row.times.push(answer.ms)
        end = Math.min(end, row.hop)
      } else await time(row, answer.from)
    }
    // silence is only a hop once something further out has answered
    const beyond = rows.some((other) => other.hop > row.hop && other.ip !== null)
    if (row.hop <= end && (row.ip !== null || beyond)) emit(toHop(row))
  }

  await inParallel(rows, 16, signal, probe)
  if (refusals.length > 0 && rows.every((row) => row.ip === null)) {
    throw cannotSend(target.ip, refusals[0])
  }
  end = pathLength(rows)
  for (let round = 1; round < rounds; round++) {
    await inParallel(rows.slice(0, end), 16, signal, probe)
    // a router that skipped the first round can turn up later and shorten nothing
    end = Math.min(end, pathLength(rows))
  }
  await abortable(
    Promise.race([
      Promise.all(lookups),
      new Promise((resolve) => setTimeout(resolve, NAMES_WAIT_MS).unref()),
    ]),
    signal
  )
  return {
    ip: target.ip,
    hops: rows.slice(0, end).map(toHop),
    reached: rows.slice(0, end).some((row) => row.reached),
  }
}

// ---- path mtu: the largest echo that gets through whole

const MTU_WAIT_MS = 1000
const ETHERNET = 1500
const JUMBO = 9000

export async function mtu(
  { host }: { host: string },
  { signal, emit }: Context<{ size: number; fits: boolean }>
): Promise<DesktopOps["mtu"]["result"]> {
  let target = await resolveOne(host, signal)
  if (target.family === 6 && process.platform === "win32") {
    // windows ping can only forbid fragmentation on ipv4
    target = await resolveOne(host, signal, 4).catch(() => {
      throw new Failure("failed", `Windows can only measure this over IPv4, and ${host} has none.`)
    })
  }
  // ip header plus the 8 bytes of icmp
  const headers = target.family === 4 ? 28 : 48
  const floor = target.family === 4 ? 576 : 1280

  const fits = async (size: number): Promise<boolean> => {
    const spec = { ...target, size: size - headers, timeoutMs: MTU_WAIT_MS }
    // two at once, so a single lost packet does not read as "too big"
    const send = () => Promise.all([echo(spec, signal), echo(spec, signal)])
    let answers = await send()
    // nor do the replies a host holds back once it has sent a few
    if (answers.every((answer) => answer.kind === "silent")) answers = await send()
    const through = answers.some((answer) => answer.kind === "reply")
    emit({ size, fits: through })
    return through
  }

  if (!(await fits(floor))) {
    throw new Failure(
      "timeout",
      `${host} does not answer ping, so the size its path carries cannot be measured.`
    )
  }
  let low = floor
  let high = ETHERNET
  if (await fits(ETHERNET)) {
    if (!(await fits(ETHERNET + 1))) return { ip: target.ip, mtu: ETHERNET }
    low = ETHERNET + 1
    high = JUMBO + 1
  }
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (await fits(middle)) low = middle
    else high = middle
  }
  return { ip: target.ip, mtu: low }
}
