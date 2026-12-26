import { macFromEui64 } from "@/lib/mac-format"
import { readListing, type ListingEntry } from "./listing"

export type Query =
  | { kind: "empty" }
  // hex is a whole address, or the first 6 to 11 digits of one
  | { kind: "addresses"; entries: ListingEntry[]; other: number }
  // digits typed so far
  | { kind: "partial"; digits: number }
  | { kind: "vendor"; name: string }
  | { kind: "nothing" }

const PREFIX =
  /^(?:[0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){2,4}|[0-9a-f]{6,11}|[0-9a-f]{2}(?:[:-][0-9a-f]{2}){2,4}[:-][0-9a-f]|[0-9a-f]{4}\.[0-9a-f]{2,4}(?:\.[0-9a-f]{1,3})?)$/i

// a block on its own: 00:50:56, 8C-1F-64-AF-A or 0050.56
export function readPrefix(line: string): string | null {
  const text = line.trim().replace(/[/,;]+(?:24|28|36)?$/, "")
  if (!PREFIX.test(text)) return null
  const groups = text.split(/[:-]/)
  const last = groups.length - 1
  // a lone digit at the end of 8c:1f:64:a is half an octet, anywhere else it lost its zero
  const digits = groups
    .map((group, index) => (index < last || last === 2 ? group.padStart(2, "0") : group))
    .join("")
    .replaceAll(".", "")
  return digits.length >= 6 && digits.length < 12 ? digits.toUpperCase() : null
}

export function readQuery(text: string): Query {
  const trimmed = text.trim()
  if (!trimmed) return { kind: "empty" }
  const lines = text.split(/\r\n|\r|\n/)

  const { entries } = readListing(text)
  const taken = new Set(entries.map(({ line }) => line))
  const extra = lines.flatMap((line, index): ListingEntry[] => {
    if (taken.has(index + 1)) return []
    const hex = readPrefix(line) ?? macFromEui64(line)
    return hex ? [{ line: index + 1, hex, text: line.trim(), source: "table" }] : []
  })
  const all = [...entries, ...extra].sort((a, b) => a.line - b.line)
  if (all.length > 0) {
    const used = new Set(all.map(({ line }) => line))
    const other = lines.filter((line, index) => line.trim() && !used.has(index + 1)).length
    return { kind: "addresses", entries: all, other }
  }

  if (/^[0-9a-f:.\-\s]+$/i.test(trimmed) && /[\d:]/.test(trimmed) && lines.length === 1) {
    const digits = trimmed.replace(/[^0-9a-f]/gi, "").length
    return digits < 12 ? { kind: "partial", digits } : { kind: "nothing" }
  }
  return lines.length === 1 && /[\p{L}]/u.test(trimmed)
    ? { kind: "vendor", name: trimmed }
    : { kind: "nothing" }
}
