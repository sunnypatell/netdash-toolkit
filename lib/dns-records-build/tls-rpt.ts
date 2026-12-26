import { readTags, tagValue } from "@/lib/email/tags"
import { reportUris, stripZonePrefix, uriText, type Draft } from "./record"

export interface TlsRptState {
  rua: string
}

export function readTlsRptState(values: readonly string[]): TlsRptState | null {
  const text = values
    .map((value) => stripZonePrefix(value, "TXT").replace(/^"|"$/g, ""))
    .find((value) => /^v\s*=\s*TLSRPTv1/i.test(value))
  return text ? { rua: uriText(tagValue(readTags(text), "rua")) } : null
}

export function buildTlsRpt({ rua }: TlsRptState, domain: string): Draft {
  const { uris, problems } = reportUris(rua, "rua")
  const value = `v=TLSRPTv1; rua=${uris.join(",")}`
  const places = uris.map((uri) => uri.replace(/^mailto:/, ""))
  return {
    records: uris.length > 0 ? [{ name: `_smtp._tls.${domain}`, type: "TXT", value }] : [],
    summary:
      uris.length > 0
        ? `Senders report daily to ${places.join(" and ")} when they cannot deliver to ${domain} over TLS.`
        : "Enter the address that should get the reports, and the record appears here.",
    parts:
      uris.length > 0
        ? [
            { text: "v=TLSRPTv1", meaning: "Marks this text as a TLS report record." },
            {
              text: `rua=${uris.join(",")}`,
              meaning: "Where reports go: a mailbox, or an https address that accepts them.",
            },
          ]
        : [],
    problems,
  }
}
