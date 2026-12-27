import { decodePacket } from "./decode"
import { sizeText } from "./format"
import type { DecodedPacket, FirstLayer } from "./types"

export interface CapturedPacket {
  start: number
  end: number
  // bytes on the wire, more than we have when a snap length cut it
  original: number
  // seconds since 1970, null when the format has none
  time: number | null
  link: number
}

export interface Capture {
  format: "pcap" | "pcapng" | "paste"
  bytes: Uint8Array
  packets: CapturedPacket[]
  // the reader stopped at MAX_PACKETS with more to come
  more: boolean
  // why the reader stopped early, when the file is damaged
  problem: string | null
}

export type ReadCapture = ({ ok: true } & Capture) | { ok: false; error: string }

export const MAX_FILE = 100_000_000
export const MAX_PACKETS = 100_000

// the link-layer numbers that show up in practice (tcpdump.org/linktypes.html)
const LINKS: Record<number, [name: string, first?: FirstLayer]> = {
  0: ["BSD loopback", "loopback"],
  1: ["Ethernet", "ethernet"],
  9: ["PPP", "ppp"],
  12: ["raw IP", "ip"],
  14: ["raw IP", "ip"],
  50: ["PPP over serial", "ppp"],
  101: ["raw IP", "ip"],
  105: ["802.11 Wi-Fi"],
  108: ["OpenBSD loopback", "loopback"],
  113: ["Linux cooked", "sll"],
  127: ["802.11 Wi-Fi with radiotap"],
  187: ["Bluetooth"],
  189: ["USB"],
  195: ["802.15.4"],
  220: ["USB"],
  228: ["raw IPv4", "ip"],
  229: ["raw IPv6", "ip"],
  249: ["USB"],
  253: ["netlink"],
  276: ["Linux cooked v2", "sll2"],
}

// pasted packets say nothing about their first layer
const NO_LINK = -1

const linkLayer = (link: number): FirstLayer | "auto" =>
  link === NO_LINK ? "auto" : (LINKS[link]?.[1] ?? "unknown")

const MAGIC: Record<number, { little: boolean; nano: boolean }> = {
  0xa1b2c3d4: { little: false, nano: false },
  0xd4c3b2a1: { little: true, nano: false },
  0xa1b23c4d: { little: false, nano: true },
  0x4d3cb2a1: { little: true, nano: true },
}
const SECTION = 0x0a0d0d0a

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

export function isCapture(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false
  const magic = viewOf(bytes).getUint32(0)
  return magic === SECTION || magic in MAGIC
}

export function readCapture(bytes: Uint8Array): ReadCapture {
  if (bytes.length === 0) return { ok: false, error: "That file is empty." }
  if (!isCapture(bytes)) {
    return {
      ok: false,
      error:
        "That is not a pcap or pcapng file. Save the capture as .pcapng in Wireshark, or with tcpdump -w.",
    }
  }
  const view = viewOf(bytes)
  return view.getUint32(0) === SECTION ? readPcapng(bytes, view) : readPcap(bytes, view)
}

const cutMessage = (count: number) =>
  `The file ends in the middle of packet ${(count + 1).toLocaleString("en-US")}. Everything before it is here.`

function readPcap(bytes: Uint8Array, view: DataView): ReadCapture {
  const { little, nano } = MAGIC[view.getUint32(0)]
  const link = view.getUint32(20, little) & 0xffff
  const packets: CapturedPacket[] = []
  let problem: string | null = null
  let at = 24
  while (at < bytes.length && packets.length < MAX_PACKETS) {
    if (at + 16 > bytes.length) {
      problem = cutMessage(packets.length)
      break
    }
    const size = view.getUint32(at + 8, little)
    const start = at + 16
    const end = Math.min(start + size, bytes.length)
    const time = view.getUint32(at, little) + view.getUint32(at + 4, little) / (nano ? 1e9 : 1e6)
    packets.push({ start, end, original: view.getUint32(at + 12, little), time, link })
    at = start + size
    if (at > bytes.length) {
      problem = cutMessage(packets.length - 1)
      break
    }
  }
  return {
    ok: true,
    format: "pcap",
    bytes,
    packets,
    more: problem === null && at < bytes.length,
    problem,
  }
}

interface Interface {
  link: number
  // ticks in a second
  rate: number
  offset: number
}

function readInterface(view: DataView, at: number, end: number, little: boolean): Interface {
  const found: Interface = { link: view.getUint16(at, little), rate: 1e6, offset: 0 }
  let next = at + 8
  while (next + 4 <= end) {
    const code = view.getUint16(next, little)
    const size = view.getUint16(next + 2, little)
    if (code === 0 || next + 4 + size > end) break
    if (code === 9 && size === 1) {
      const power = view.getUint8(next + 4)
      found.rate = power & 0x80 ? 2 ** (power & 0x7f) : 10 ** power
    }
    if (code === 14 && size === 8) found.offset = Number(view.getBigInt64(next + 4, little))
    next += 4 + size + ((4 - (size % 4)) % 4)
  }
  return found
}

function readPcapng(bytes: Uint8Array, view: DataView): ReadCapture {
  const packets: CapturedPacket[] = []
  let interfaces: Interface[] = []
  let problem: string | null = null
  let little = true
  let at = 0
  while (at + 12 <= bytes.length && packets.length < MAX_PACKETS) {
    if (view.getUint32(at) === SECTION) {
      little = view.getUint32(at + 8, true) === 0x1a2b3c4d
      interfaces = []
    }
    const type = view.getUint32(at, little)
    const size = view.getUint32(at + 4, little)
    if (size < 12 || size % 4 !== 0) {
      problem = `The file is damaged after packet ${packets.length.toLocaleString("en-US")}.`
      break
    }
    if (at + size > bytes.length) {
      problem = cutMessage(packets.length)
      break
    }
    const body = at + 8
    const end = at + size - 4
    if (type === 1 && end - body >= 8) {
      interfaces.push(readInterface(view, body, end, little))
    } else if ((type === 6 || type === 2) && end - body >= 20) {
      const id = type === 6 ? view.getUint32(body, little) : view.getUint16(body, little)
      const from = interfaces[id]
      const ticks = view.getUint32(body + 4, little) * 2 ** 32 + view.getUint32(body + 8, little)
      const start = body + 20
      packets.push({
        start,
        end: Math.min(start + view.getUint32(body + 12, little), end),
        original: view.getUint32(body + 16, little),
        time: from ? ticks / from.rate + from.offset : null,
        link: from?.link ?? NO_LINK,
      })
    } else if (type === 3 && end - body >= 4) {
      const original = view.getUint32(body, little)
      packets.push({
        start: body + 4,
        end: Math.min(body + 4 + original, end),
        original,
        time: null,
        link: interfaces[0]?.link ?? NO_LINK,
      })
    }
    at += size
  }
  if (!problem && at < bytes.length && at + 12 > bytes.length) problem = cutMessage(packets.length)
  return {
    ok: true,
    format: "pcapng",
    bytes,
    packets,
    more: problem === null && at < bytes.length,
    problem,
  }
}

// several pasted packets, in the same shape a file has
export function captureOf(packets: readonly Uint8Array[]): Capture {
  const bytes = new Uint8Array(packets.reduce((sum, packet) => sum + packet.length, 0))
  let at = 0
  const list = packets.map((packet) => {
    bytes.set(packet, at)
    const start = at
    at += packet.length
    return { start, end: at, original: packet.length, time: null, link: NO_LINK }
  })
  return { format: "paste", bytes, packets: list, more: false, problem: null }
}

export function decodeCaptured(
  { bytes, packets }: Capture,
  index: number,
  first: FirstLayer | "auto" = "auto"
): DecodedPacket {
  const { start, end, original, link } = packets[index]
  const size = end - start
  const packet = decodePacket(
    bytes.subarray(start, end),
    first === "auto" ? linkLayer(link) : first,
    Math.max(0, original - size)
  )
  if (first === "auto" && packet.firstLayer === "unknown" && link !== NO_LINK) {
    packet.protocol = LINKS[link]?.[0] ?? `Link type ${link}`
    packet.info = sizeText(size)
    packet.verdict = `${sizeText(size)} of ${packet.protocol}, which this page does not decode.`
  }
  if (original > size) {
    packet.findings.unshift({
      id: "snap-length",
      severity: "info",
      title: `The capture kept ${sizeText(size)} of the ${sizeText(original)} this packet had.`,
      why: "It was taken with a snap length. tcpdump -s 0 keeps whole packets.",
    })
  }
  return packet
}

const LINK_NUMBERS: Partial<Record<FirstLayer, number>> = {
  ethernet: 1,
  sll: 113,
  sll2: 276,
  ip: 101,
  ppp: 9,
  loopback: 0,
}

export const canSave = (first: FirstLayer) => LINK_NUMBERS[first] !== undefined

export interface SavedPacket {
  bytes: Uint8Array
  time?: number | null
  original?: number
}

// a classic pcap holding these packets, for anyone who pasted hex and wants it in wireshark
export function writePcap(
  packets: readonly SavedPacket[],
  first: FirstLayer
): Uint8Array<ArrayBuffer> {
  const size = packets.reduce((sum, packet) => sum + 16 + packet.bytes.length, 24)
  const bytes = new Uint8Array(size)
  const view = viewOf(bytes)
  view.setUint32(0, 0xd4c3b2a1)
  view.setUint16(4, 2, true)
  view.setUint16(6, 4, true)
  view.setUint32(16, 262144, true)
  view.setUint32(20, LINK_NUMBERS[first] ?? 101, true)
  let at = 24
  for (const { bytes: packet, time, original = packet.length } of packets) {
    const micros = Math.round((time ?? 0) * 1e6)
    view.setUint32(at, Math.floor(micros / 1e6), true)
    view.setUint32(at + 4, micros % 1e6, true)
    view.setUint32(at + 8, packet.length, true)
    view.setUint32(at + 12, original, true)
    bytes.set(packet, at + 16)
    at += 16 + packet.length
  }
  return bytes
}

// a .pcap.gz is common enough that asking someone to unpack it first would be rude
export async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_FILE) {
      await reader.cancel()
      throw new RangeError("too large")
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.length
  }
  return all
}
