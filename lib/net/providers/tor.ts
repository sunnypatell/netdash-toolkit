import { cached } from "@/lib/net/cache"
import { resolveDns } from "@/lib/net/doh"
import { NetError, getJson } from "@/lib/net/request"
import { compressIPv6, isValidIPv4 } from "@/lib/network-utils"

const ONIONOO_ENDPOINT = "https://onionoo.torproject.org/details"

export interface TorRelay {
  nickname: string
  fingerprint: string
  running: boolean
  firstSeen: string | null
  lastSeen: string | null
}

export interface TorStatus {
  // "not-exit": the backup source rules out an exit but cannot see other relays
  role: "exit" | "relay" | "none" | "not-exit"
  relays: TorRelay[]
}

export interface OnionooRelay {
  nickname?: string
  fingerprint?: string
  or_addresses?: string[]
  exit_addresses?: string[]
  flags?: string[]
  running?: boolean
  first_seen?: string
  last_seen?: string
}

const plain = (address: string) => {
  const bare = address.replace(/^\[(.*)\](?::\d+)?$/, "$1").replace(/^([\d.]+):\d+$/, "$1")
  return bare.includes(":") ? compressIPv6(bare) : bare
}

// onionoo matches by the start of the text, so a search for .4 also returns .41 and .42
export function readRelays(ip: string, relays: readonly OnionooRelay[]): TorStatus {
  const exits = (relay: OnionooRelay) => relay.exit_addresses?.map(plain) ?? []
  const own = relays.filter(
    (relay) => exits(relay).includes(ip) || relay.or_addresses?.some((entry) => plain(entry) === ip)
  )
  // onionoo keeps a relay for a week after it stops, so the ones that still run decide
  const running = own.filter((relay) => relay.running)
  const isExit = (running.length > 0 ? running : own).some(
    (relay) =>
      exits(relay).includes(ip) || (relay.flags?.includes("Exit") && exits(relay).length === 0)
  )
  return {
    role: own.length === 0 ? "none" : isExit ? "exit" : "relay",
    relays: own.map((relay) => ({
      nickname: relay.nickname ?? "Unnamed",
      fingerprint: relay.fingerprint ?? "",
      running: relay.running ?? false,
      firstSeen: relay.first_seen?.slice(0, 10) ?? null,
      lastSeen: relay.last_seen?.slice(0, 10) ?? null,
    })),
  }
}

// the dns list names no relays, and only holds exits that run
export const hasStopped = ({ relays }: TorStatus) =>
  relays.length > 0 && !relays.some((relay) => relay.running)

// tor's own dns list: exits only, ipv4 only
export async function exitByDns(ip: string, signal?: AbortSignal): Promise<TorStatus> {
  const name = `${ip.split(".").reverse().join(".")}.dnsel.torproject.org`
  const answer = await resolveDns(name, "A", { signal })
  if (answer.records.some((record) => record.data === "127.0.0.2")) {
    return { role: "exit", relays: [] }
  }
  if (answer.status === "NXDOMAIN") return { role: "not-exit", relays: [] }
  throw new NetError("bad-response", answer.resolver, `The Tor exit list answered ${answer.status}`)
}

const FIELDS = "nickname,fingerprint,or_addresses,exit_addresses,flags,running,first_seen,last_seen"

export function torStatus(ip: string, signal?: AbortSignal): Promise<TorStatus> {
  const url = `${ONIONOO_ENDPOINT}?search=${encodeURIComponent(ip)}&fields=${FIELDS}`
  return cached(
    url,
    { ttlMs: 1_800_000 },
    async (inner) => {
      try {
        const { relays } = await getJson<{ relays: OnionooRelay[] }>(url, {
          signal: inner,
          timeoutMs: 8000,
        })
        return readRelays(ip, relays)
      } catch (error) {
        if (inner.aborted || !isValidIPv4(ip)) throw error
        return exitByDns(ip, inner)
      }
    },
    signal
  )
}
