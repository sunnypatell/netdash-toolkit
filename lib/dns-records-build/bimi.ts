import { readBimi } from "@/lib/email/transport"
import { stripZonePrefix, type Draft, type Problem } from "./record"

export interface BimiState {
  logo: string
  certificate: string
}

export const BIMI_START: BimiState = { logo: "", certificate: "" }

export function readBimiState(values: readonly string[]): BimiState | null {
  const text = values
    .map((value) => stripZonePrefix(value, "TXT").replace(/^"|"$/g, ""))
    .find((value) => /^v\s*=\s*BIMI1/i.test(value))
  if (!text) return null
  const { logo, certificate } = readBimi("", text)
  return { logo: logo ?? "", certificate: certificate ?? "" }
}

export function buildBimi({ logo, certificate }: BimiState, domain: string): Draft {
  const l = logo.trim()
  const a = certificate.trim()
  const value = `v=BIMI1; l=${l};${a ? ` a=${a};` : ""}`
  const problems: Problem[] = l
    ? readBimi(domain, value).problems.map((text) => ({ level: "error", text }))
    : []
  if (l && !a) {
    problems.push({
      level: "note",
      text: "Gmail and Apple Mail only show logos with a certificate (VMC or CMC). Yahoo and Fastmail do without",
    })
  }
  if (l) {
    problems.push(
      { level: "note", text: "DMARC has to be at quarantine or reject, or no logo is shown" },
      {
        level: "note",
        text: "The file has to be a square SVG in the Tiny PS profile, with a title",
      }
    )
  }
  return {
    records: l ? [{ name: `default._bimi.${domain}`, type: "TXT", value }] : [],
    summary: l
      ? `Mail apps that support BIMI show this logo next to mail from ${domain}.`
      : "Enter the address of the logo, and the record appears here.",
    parts: l
      ? [
          { text: "v=BIMI1", meaning: "Marks this text as a BIMI record." },
          { text: `l=${l}`, meaning: "The logo file." },
          ...(a
            ? [{ text: `a=${a}`, meaning: "The certificate that proves the logo is yours." }]
            : []),
        ]
      : [],
    problems,
  }
}
