import { onesSum } from "./checksum"
import { ETHERTYPES, IP_PROTOCOLS } from "./names"
import { isClientHelloStart } from "./tls"
import type { FirstLayer } from "./types"

export const FIRST_LAYER_LABELS: Record<FirstLayer, string> = {
  ethernet: "Ethernet",
  ip: "IP",
  sll: "Linux cooked",
  sll2: "Linux cooked v2",
  ppp: "PPP",
  loopback: "BSD loopback",
  tcp: "TCP",
  udp: "UDP",
  dns: "DNS message",
  tls: "TLS record",
  unknown: "Unknown",
}

const u16 = (b: Uint8Array, at: number) => (at + 1 < b.length ? (b[at] << 8) | b[at + 1] : -1)

// how sure the bytes at `at` start an ip header, 0 to 10
function ipScore(b: Uint8Array, at: number): number {
  const version = b[at] >> 4
  if (version === 4) {
    const size = (b[at] & 15) * 4
    if (size < 20) return 0
    if (at + size > b.length) return b.length - at < 20 ? 3 : 0
    if (onesSum(b, at, at + size) === 0xffff) return 10
    const total = u16(b, at + 2)
    if (total !== 0 && total < size) return 0
    return (IP_PROTOCOLS[b[at + 9]] ? 3 : 0) + (total === b.length - at ? 4 : 0) + 1
  }
  if (version === 6) {
    if (b.length - at < 40) return b.length - at < 8 ? 2 : 0
    const total = u16(b, at + 4) + 40
    return (IP_PROTOCOLS[b[at + 6]] ? 4 : 0) + (total === b.length - at ? 5 : 0) + 1
  }
  return 0
}

function afterType(b: Uint8Array, type: number, at: number): number {
  const known = ETHERTYPES[type]
  if (!known) return 0
  if (type === 0x0800 || type === 0x86dd) {
    if (at >= b.length) return 4
    return b[at] >> 4 === (type === 0x0800 ? 4 : 6) ? 5 + ipScore(b, at) : 3
  }
  return 7
}

// broadcast, or one of the multicast ranges real protocols send to
function isGroup(b: Uint8Array): boolean {
  const start = (b[0] << 16) | (b[1] << 8) | b[2]
  return b.subarray(0, 6).every((byte) => byte === 0xff) || [0x01005e, 0x0180c2].includes(start)
}

function ethernetScore(b: Uint8Array): number {
  if (b.length < 14) return 0
  const type = u16(b, 12)
  if (type >= 0x600) return Math.max(afterType(b, type, 14), isGroup(b) ? 4 : 0)
  // 802.3: a length that fits and an llc header we know
  const known = b[14] === b[15] && [0x42, 0xaa, 0xe0, 0xf0, 0xfe].includes(b[14])
  return known && type <= b.length - 14 ? 7 : 0
}

function cookedScore(b: Uint8Array): number {
  if (b.length < 16 || u16(b, 0) > 4 || u16(b, 4) > 8) return 0
  return afterType(b, u16(b, 14), 16)
}

function cooked2Score(b: Uint8Array): number {
  if (b.length < 20 || u16(b, 2) !== 0 || b[10] > 4 || b[11] > 8) return 0
  return afterType(b, u16(b, 0), 20)
}

function pppScore(b: Uint8Array): number {
  const at = u16(b, 0) === 0xff03 ? 2 : 0
  const protocol = u16(b, at)
  if (protocol === 0x0021 || protocol === 0x0057) return 4 + ipScore(b, at + 2)
  // every ppp protocol number is odd, and ff 03 in front of one is hard to hit by chance
  return at > 0 && protocol & 1 ? 6 : 0
}

function loopbackScore(b: Uint8Array): number {
  const [a, , , d] = b
  const family = a || d
  if (b.length < 5 || b[1] !== 0 || b[2] !== 0 || (a !== 0 && d !== 0)) return 0
  return [2, 24, 28, 30].includes(family) ? 3 + ipScore(b, 4) : 0
}

// the best match wins; anything weak is left for the person to name
export function detectFirstLayer(bytes: Uint8Array): FirstLayer {
  const scores: Array<[FirstLayer, number]> = [
    ["ethernet", ethernetScore(bytes)],
    ["ip", ipScore(bytes, 0)],
    ["sll", cookedScore(bytes)],
    ["sll2", cooked2Score(bytes)],
    ["ppp", pppScore(bytes)],
    ["loopback", loopbackScore(bytes)],
    ["tls", isClientHelloStart(bytes) ? 9 : 0],
    ["dns", dnsScore(bytes)],
  ]
  const [best, score] = scores.reduce((a, b) => (b[1] > a[1] ? b : a))
  return score >= 2 ? best : "unknown"
}

// a bare dns message: one question whose name and type end inside the bytes
function dnsScore(b: Uint8Array): number {
  if (b.length < 17 || u16(b, 4) !== 1 || (b[2] & 0x78) !== 0 || u16(b, 6) > 64) return 0
  let at = 12
  while (b[at] > 0 && b[at] <= 63) at += b[at] + 1
  const isName = b[at] === 0 && at > 12 && at + 5 <= b.length
  return isName && u16(b, at + 1) <= 260 && [1, 3, 255].includes(u16(b, at + 3)) ? 6 : 0
}
