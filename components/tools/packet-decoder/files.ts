import {
  gunzip,
  isCapture,
  MAX_FILE,
  readCapture,
  writePcap,
  type Capture,
  type SavedPacket,
} from "@/lib/packet/capture"
import { looksLikeText } from "@/lib/packet/format"
import type { FirstLayer } from "@/lib/packet/types"
import { dateStamp, downloadBlob } from "@/lib/download"

export type Opened = { capture: Capture } | { text: string } | { error: string }

const TOO_LARGE =
  "This page reads captures up to 100 MB. Cut the file into pieces first, for example with editcap -c 100000 in.pcapng out.pcapng."

// windows powershell writes utf-16 when it redirects a dump to a file
function encodingOf(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le"
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be"
  const hasMark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  return looksLikeText(hasMark ? bytes.subarray(3) : bytes) ? "utf-8" : null
}

export async function openFile(file: File): Promise<Opened> {
  if (file.size > MAX_FILE) return { error: TOO_LARGE }
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    // a folder, or a file that moved after it was picked
    return { error: `${file.name} could not be read. Choose the capture file again.` }
  }
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = await gunzip(bytes)
    } catch (error) {
      return {
        error: error instanceof RangeError ? TOO_LARGE : `${file.name} is a damaged gzip file.`,
      }
    }
  }
  const encoding = isCapture(bytes) ? null : encodingOf(bytes)
  if (encoding) return { text: new TextDecoder(encoding).decode(bytes) }
  const read = readCapture(bytes)
  if (!read.ok) return { error: read.error }
  if (read.packets.length === 0) return { error: `${file.name} holds no packets.` }
  return { capture: read }
}

export function savePcap(packet: SavedPacket, first: FirstLayer): void {
  const blob = new Blob([writePcap([packet], first)], { type: "application/vnd.tcpdump.pcap" })
  downloadBlob(blob, `packet-${dateStamp()}.pcap`)
}
