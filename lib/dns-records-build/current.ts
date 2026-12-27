import { isDkim } from "@/lib/email/dkim"
import { isDmarc, looksLikeDmarc } from "@/lib/email/dmarc"
import { isSpf } from "@/lib/email/spf"
import { withoutSpecial } from "@/lib/email/tags"
import { resolveDns } from "@/lib/net/doh"
import { NetError } from "@/lib/net/request"
import type { RecordType } from "./record"

// which of the txt records at a name belongs to which builder
export const TXT_FILTER = {
  spf: isSpf,
  dkim: (text: string) => isDkim(withoutSpecial(text)),
  dmarc: (text: string) => isDmarc(text) || looksLikeDmarc(text),
  "mta-sts": (text: string) => /^v\s*=\s*STSv1/i.test(text),
  "tls-rpt": (text: string) => /^v\s*=\s*TLSRPTv1/i.test(text),
  bimi: (text: string) => /^v\s*=\s*BIMI1/i.test(text),
}

export type TxtKind = keyof typeof TXT_FILTER

export interface Published {
  name: string
  type: RecordType
  values: string[]
  // unrelated txt records at the same name
  others: string[]
}

// what the zone holds now; throws when nobody answered, so silence never reads as "no record"
export async function publishedValues(
  name: string,
  type: RecordType | "MX",
  signal?: AbortSignal
): Promise<string[]> {
  const answer = await resolveDns(name, type, { signal })
  if (answer.status !== "NOERROR" && answer.status !== "NXDOMAIN") {
    throw new NetError(
      "bad-response",
      answer.resolver,
      `The name servers for ${name} answered ${answer.status}`
    )
  }
  return answer.records.map((record) => record.data)
}

export async function publishedTxt(
  name: string,
  kind: TxtKind,
  signal?: AbortSignal
): Promise<Published> {
  const all = await publishedValues(name, "TXT", signal)
  const mine = TXT_FILTER[kind]
  return {
    name,
    type: "TXT",
    values: all.filter(mine),
    others: all.filter((value) => !mine(value)),
  }
}

// the same record can be written several ways, so case, quotes and the spaces it allows do not count
export const sameValue = (a: string, b: string) => {
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/["()]/g, "")
      .replace(/\.(?=\s|$)/g, "")
      .replace(/;\s*$/, "")
      .replace(isSpf(text) ? / +/g : /[ \t\r\n]+/g, "")
  return plain(a) === plain(b)
}

export const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.some((other) => sameValue(value, other)))
