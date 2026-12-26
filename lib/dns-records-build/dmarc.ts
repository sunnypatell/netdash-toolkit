import {
  applied,
  explainDmarcTag,
  isDmarc,
  looksLikeDmarc,
  readDmarc,
  type Policy,
} from "@/lib/email/dmarc"
import { writeTags, type Tag } from "@/lib/email/tags"
import { registrableDomain } from "@/lib/net/rdap/registrable"
import { reportUris, stripZonePrefix, uriText, type Draft, type Problem } from "./record"

export interface DmarcState {
  p: Policy
  // empty means "same as the domain"
  sp: Policy | ""
  np: Policy | ""
  rua: string
  ruf: string
  fo: string
  testing: boolean
  adkim: "r" | "s"
  aspf: "r" | "s"
  psd: "u" | "y" | "n"
  // legacy tags found in the record this started from
  dropped: string[]
}

export const DMARC_START: DmarcState = {
  p: "none",
  sp: "",
  np: "",
  rua: "",
  ruf: "",
  fo: "",
  testing: false,
  adkim: "r",
  aspf: "r",
  psd: "u",
  dropped: [],
}

export function readDmarcState(values: readonly string[]): DmarcState | null {
  const text = values
    .map((value) => stripZonePrefix(value, "TXT").replace(/^"|"$/g, ""))
    .find((value) => isDmarc(value) || looksLikeDmarc(value))
  if (!text) return null
  const record = readDmarc(text)
  const raw = (name: string) => record.tags.find((tag) => tag.name === name)?.value
  return {
    p: record.p ?? "none",
    sp: record.sp ?? "",
    np: record.np ?? "",
    rua: uriText(raw("rua")),
    ruf: uriText(raw("ruf")),
    fo: raw("fo") ?? "",
    testing: record.testing,
    adkim: record.adkim,
    aspf: record.aspf,
    psd: record.psd,
    dropped: record.legacy,
  }
}

const SUMMARY: Record<Policy, string> = {
  none: "delivered as usual",
  quarantine: "put in spam",
  reject: "refused",
}

export function buildDmarc(state: DmarcState, domain: string): Draft {
  const rua = reportUris(state.rua, "rua")
  const ruf = reportUris(state.ruf, "ruf")
  const tags: Tag[] = [
    { name: "v", value: "DMARC1" },
    { name: "p", value: state.p },
    ...(state.sp ? [{ name: "sp", value: state.sp }] : []),
    ...(state.np ? [{ name: "np", value: state.np }] : []),
    ...(rua.uris.length > 0 ? [{ name: "rua", value: rua.uris.join(",") }] : []),
    ...(ruf.uris.length > 0 ? [{ name: "ruf", value: ruf.uris.join(",") }] : []),
    ...(ruf.uris.length > 0 && state.fo ? [{ name: "fo", value: state.fo }] : []),
    ...(state.adkim === "s" ? [{ name: "adkim", value: "s" }] : []),
    ...(state.aspf === "s" ? [{ name: "aspf", value: "s" }] : []),
    ...(state.psd !== "u" ? [{ name: "psd", value: state.psd }] : []),
    ...(state.testing ? [{ name: "t", value: "y" }] : []),
  ]
  const problems: Problem[] = [...rua.problems, ...ruf.problems]
  const outside = [
    ...new Set(
      [...rua.uris, ...ruf.uris].flatMap(
        (uri) => /^mailto:.+@(.+)$/.exec(uri)?.[1].toLowerCase() ?? []
      )
    ),
  ].filter((host) => registrableDomain(host) !== registrableDomain(domain))

  if (rua.uris.length === 0 && rua.problems.length === 0) {
    problems.push({
      level: "warning",
      text: "Without a report address you cannot see who sends as you, or what a stricter policy would break",
    })
  }
  if (state.p === "none") {
    problems.push({
      level: "note",
      text: "Watch the reports for a few weeks, fix your own senders, then move to quarantine and reject",
    })
  }
  for (const host of outside) {
    problems.push({
      level: "note",
      text: `${host} has to agree to receive these. It needs the TXT record ${domain}._report._dmarc.${host} with the value v=DMARC1`,
    })
  }
  if (state.dropped.length > 0) {
    problems.push({
      level: "note",
      text: `Left out ${state.dropped.join(", ")}, which DMARC no longer has (RFC 9989)`,
    })
  }
  const soft = [
    [state.sp, "Names"],
    [state.np, "Made-up names"],
  ] as const
  for (const [policy, names] of soft) {
    if (!policy || rank(policy) >= rank(state.p)) continue
    problems.push({
      level: "warning",
      text: `${names} under ${domain} get a softer policy than the domain, and attackers look for that`,
    })
  }
  const effective = applied(state.p, state.testing)
  const names = [...rua.uris].map((uri) => uri.replace(/^mailto:/, ""))
  return {
    records: [{ name: `_dmarc.${domain}`, type: "TXT", value: writeTags(tags) }],
    summary: `Mail that fakes ${domain} is ${SUMMARY[effective]}${state.testing ? " while testing" : ""}.${
      names.length > 0 ? ` Daily reports go to ${names.join(" and ")}.` : ""
    }`,
    parts: tags.map((tag) => ({
      text: `${tag.name}=${tag.value}`,
      meaning: explainDmarcTag(tag),
    })),
    problems,
  }
}

const rank = (policy: Policy) => ["none", "quarantine", "reject"].indexOf(policy)
