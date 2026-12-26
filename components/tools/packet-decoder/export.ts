import { csvFormat, jsonFormat, type ExportFormat } from "@/components/ui/export-menu"
import { toCsv } from "@/lib/csv"
import type { Capture } from "@/lib/packet/capture"
import { toHexDump } from "@/lib/packet/dump"
import { hexBytes, stampText } from "@/lib/packet/format"
import type { DecodedPacket, Field, FirstLayer } from "@/lib/packet/types"
import { summarise } from "./summary"

interface PlainField {
  label: string
  value: string
  note?: string
  bytes: [start: number, end: number]
  bits?: Field["bits"]
  problem?: true
  fields?: PlainField[]
}

const plain = ({ label, value, note, start, end, bits, bad, children }: Field): PlainField => ({
  label,
  value,
  note,
  bytes: [start, end],
  bits,
  problem: bad ? true : undefined,
  fields: children?.map(plain),
})

function fieldRows(packet: DecodedPacket): unknown[][] {
  const rows: unknown[][] = []
  const walk = (field: Field, path: string) => {
    const name = path ? `${path} > ${field.label}` : field.label
    const raw = hexBytes(packet.bytes.subarray(field.start, field.end))
    rows.push([name, field.value, field.note ?? "", field.start, field.end, raw])
    field.children?.forEach((child) => walk(child, name))
  }
  packet.layers.forEach((layer) => walk(layer, ""))
  return rows
}

const TRANSPORT = ["TCP", "UDP", "ICMP", "ICMPv6"]

// one row a header. what they carry can hold passwords, so that part stays out of a project
export function headerTable({ layers }: DecodedPacket): string {
  const last = layers.findIndex(({ label }) => TRANSPORT.includes(label))
  const headers =
    last === -1 ? layers.filter(({ label }) => label !== "Data") : layers.slice(0, last + 1)
  return toCsv(
    ["Header", "What it says"],
    headers.map(({ label, value }) => [label, value])
  )
}

export function formatsFor(
  packet: DecodedPacket,
  capture: Capture,
  first: FirstLayer | "auto"
): ExportFormat[] {
  const formats: ExportFormat[] = [
    {
      ...csvFormat(() =>
        toCsv(["Field", "Value", "Note", "First byte", "Byte after", "Hex"], fieldRows(packet))
      ),
      label: "Fields as CSV",
    },
    {
      ...jsonFormat(() => ({
        verdict: packet.verdict,
        protocol: packet.protocol,
        source: packet.source,
        destination: packet.destination,
        findings: packet.findings.map(({ severity, title, evidence }) => ({
          severity,
          title,
          evidence,
        })),
        layers: packet.layers.map(plain),
        hex: hexBytes(packet.bytes),
      })),
      label: "Fields as JSON",
    },
    {
      label: "Hex dump",
      extension: "txt",
      mime: "text/plain",
      build: () => `${toHexDump(packet.bytes)}\n`,
    },
  ]
  if (capture.packets.length > 1) {
    formats.push({
      ...csvFormat(() =>
        toCsv(
          ["No.", "Time", "Source", "Destination", "Protocol", "Length", "Info"],
          capture.packets.map(({ time, original }, i) => {
            const { source, destination, protocol, info } = summarise(capture, i, first)
            const at = time === null ? "" : stampText(time)
            return [i + 1, at, source, destination, protocol, original, info]
          })
        )
      ),
      label: "Packet list as CSV",
    })
  }
  return formats
}
