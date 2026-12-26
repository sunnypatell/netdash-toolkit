import { isIP } from "net"
import type { Family } from "@/types/desktop"

// what one echo request led to
export type Echo =
  // the target answered
  | { kind: "reply"; from: string; ms: number; ttl?: number }
  // something on the way answered instead: out of hops, no route, or too big
  | { kind: "notice"; from: string; mtu?: number }
  // this device would not send it
  | { kind: "local"; text: string; mtu?: number }
  | { kind: "silent" }

export interface EchoSpec {
  ip: string
  family: Family
  timeoutMs: number
  ttl?: number
  // icmp payload bytes, sent with fragmentation off
  size?: number
}

export function echoCommand(
  platform: string,
  { ip, family, timeoutMs, ttl, size }: EchoSpec
): { tool: "ping" | "ping6"; args: string[] } {
  const args = (...parts: (string | number)[]) => parts.map(String)
  if (platform === "win32") {
    return {
      tool: "ping",
      args: args(
        // it gives up as much as half a second early
        ...["-n", 1, "-w", Math.round(timeoutMs) + 500],
        ...(ttl ? ["-i", ttl] : []),
        ...(size === undefined ? [] : ["-f", "-l", size]),
        ip
      ),
    }
  }
  if (platform === "darwin") {
    // ping there is ipv4 only, and ping6 stays quiet about anything but replies without -v
    return family === 6
      ? {
          tool: "ping6",
          args: args(
            ...["-n", "-v", "-c", 1],
            ...(ttl ? ["-h", ttl] : []),
            ...(size === undefined ? [] : ["-D", "-s", size]),
            ip
          ),
        }
      : {
          tool: "ping",
          args: args(
            ...["-n", "-c", 1, "-W", Math.round(timeoutMs)],
            ...(ttl ? ["-m", ttl] : []),
            ...(size === undefined ? [] : ["-D", "-s", size]),
            ip
          ),
        }
  }
  return {
    tool: "ping",
    args: args(
      // whole seconds, because older builds reject a fraction; the caller's timer is exact
      ...["-n", "-c", 1, "-W", Math.max(1, Math.ceil(timeoutMs / 1000))],
      ...(ttl ? ["-t", ttl] : []),
      ...(size === undefined ? [] : ["-M", "do", "-s", size]),
      ip
    ),
  }
}

// every word is translated on windows, but "TTL=" and the shape of a round-trip time are not
const WINDOWS_V4 = /([=<])\s?(\d+)\s?[^\d\s=]{1,6}\s+TTL=(\d+)/i
// ipv6 replies carry no ttl, so the time has to end the line
const WINDOWS_V6 = /([=<])(\d+)\s?[^\d\s=]{1,6}\s*$/

function addressIn(line: string): string | null {
  for (const [token] of line.matchAll(/[0-9a-f.:]{3,}(?:%[0-9a-z]+)?/gi)) {
    const address = token.replace(/[.:]$/, "")
    if (isIP(address)) return address
    if (isIP(token)) return token
  }
  return null
}

function windowsEcho(stdout: string, ip: string): Echo | null {
  // a blank line, the banner, then one line for the one probe, then a blank line and the summary
  const lines = stdout.split(/\r?\n/)
  const banner = lines.findIndex((line) => line.trim() !== "")
  const line = lines[banner + 1]
  if (banner < 0 || line === undefined || lines[banner + 2] === undefined) {
    // a refused name or a bad address is a single line with nothing after it
    return null
  }
  if (line.trim() === "") return { kind: "local", text: lines[banner].trim() }
  const reply = WINDOWS_V4.exec(line) ?? WINDOWS_V6.exec(line)
  if (reply) {
    const [, sign, time, hops] = reply
    // "<1ms" counts as 0, as it does in the summary ping prints itself
    const ms = sign === "<" ? 0 : Number(time)
    return { kind: "reply", from: ip, ms, ...(hops ? { ttl: Number(hops) } : {}) }
  }
  const from = addressIn(line)
  if (from) return { kind: "notice", from }
  return { kind: "local", text: line.trim() }
}

const UNIX_NOTICE =
  /time to live exceeded|time exceeded|hop limit|unreachable|prohibited|frag(?:mentation)? needed|packet too big|filtered|redirect/i
const UNIX_LOCAL = /^ping6?: (?!.*warning)(.+)$/im

function unixEcho(stdout: string, stderr: string, ip: string): Echo | null {
  for (const line of stdout.split("\n")) {
    const time = /time[=<]([\d.]+)\s*ms/.exec(line)
    if (time) {
      const ttl = /(?:ttl|hlim)=(\d+)/.exec(line)?.[1]
      return {
        kind: "reply",
        from: ip,
        ms: Number(time[1]),
        ...(ttl ? { ttl: Number(ttl) } : {}),
      }
    }
    if (!UNIX_NOTICE.test(line)) continue
    const mtu = /mtu\s*=?\s*(\d+)/i.exec(line)?.[1]
    const from = addressIn(line)
    if (from) return { kind: "notice", from, ...(mtu ? { mtu: Number(mtu) } : {}) }
  }
  const local = UNIX_LOCAL.exec(stderr) ?? UNIX_LOCAL.exec(stdout)
  if (!local) return null
  const mtu = /mtu\s*=?\s*(\d+)/i.exec(local[1])?.[1]
  return { kind: "local", text: local[1].trim(), ...(mtu ? { mtu: Number(mtu) } : {}) }
}

// null while the output does not say anything yet
export function readEcho(
  platform: string,
  output: { stdout: string; stderr: string },
  ip: string
): Echo | null {
  return platform === "win32"
    ? windowsEcho(output.stdout, ip)
    : unixEcho(output.stdout, output.stderr, ip)
}
