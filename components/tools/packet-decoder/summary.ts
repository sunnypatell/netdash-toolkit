import { decodeCaptured, type Capture } from "@/lib/packet/capture"
import type { FirstLayer } from "@/lib/packet/types"

export interface Summary {
  source: string
  destination: string
  protocol: string
  info: string
  // something in it is wrong, not only worth knowing
  broken: boolean
  // false when nothing in it could be checked, because its first layer is not one we read
  decoded: boolean
}

// keeps the text and lets the decoded tree go, so a long capture stays small in memory
export function summarise(capture: Capture, index: number, first: FirstLayer | "auto"): Summary {
  const packet = decodeCaptured(capture, index, first)
  const { source, destination, protocol, info, findings, firstLayer } = packet
  const broken = findings.some((finding) => finding.severity === "broken")
  return { source, destination, protocol, info, broken, decoded: firstLayer !== "unknown" }
}

// the list scrolls and filters over the same packets again and again, so each is decoded once
export function summariser(capture: Capture, first: FirstLayer | "auto") {
  const known = new Map<number, Summary>()
  return (index: number): Summary => {
    const summary = known.get(index) ?? summarise(capture, index, first)
    known.set(index, summary)
    return summary
  }
}
