import { forgottenFast, policyUrl, readPolicy } from "@/lib/email/transport"
import { isHostName, type Draft, type Problem } from "./record"

export type StsMode = "testing" | "enforce" | "none"

export interface MtaStsState {
  mode: StsMode
  // one host or *.host per line
  mx: string
  maxAge: string
}

export const MTA_STS_START: MtaStsState = { mode: "testing", mx: "", maxAge: "604800" }

export const MAX_AGES = [
  { id: "86400", label: "1 day" },
  { id: "604800", label: "1 week" },
  { id: "2592000", label: "30 days" },
  { id: "15552000", label: "180 days" },
  { id: "31536000", label: "1 year" },
] as const

export const mxPatterns = (text: string) => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((entry) => entry.replace(/^mx:/i, "").replace(/\.$/, "").toLowerCase())
      .filter(Boolean)
  ),
]

// the record holds only a fingerprint of the file, so a link carries the file's own parts
export const stsLink = ({ mode, mx, maxAge }: MtaStsState) =>
  [mode, maxAge, ...mxPatterns(mx)].join(",")

export function readStsLink(text: string): MtaStsState | null {
  const match = /^(testing|enforce|none),(\d{1,8})(?:,(.*))?$/.exec(text)
  return match
    ? { mode: match[1] as StsMode, maxAge: match[2], mx: (match[3] ?? "").split(",").join("\n") }
    : null
}

// the id only has to change when the file does, so it is worked out from the file
export function policyId(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  return [a, b].map((part) => (part >>> 0).toString(16).padStart(8, "0")).join("")
}

export interface MtaStsDraft extends Draft {
  file: string
  url: string
  // the file is the one that is live now
  same: boolean
}

export interface LivePolicy {
  text: string
  id?: string
}

const linesOf = (text: string) => text.trim().split(/\r?\n/).join("\n").toLowerCase()

export function buildMtaSts(
  state: MtaStsState,
  domain: string,
  live?: LivePolicy | null
): MtaStsDraft {
  const patterns = mxPatterns(state.mx)
  // rfc 8461 lines end in crlf
  const file = [
    "version: STSv1",
    `mode: ${state.mode}`,
    ...patterns.map((pattern) => `mx: ${pattern}`),
    `max_age: ${state.maxAge}`,
    "",
  ].join("\r\n")
  const url = policyUrl(domain)
  const same = Boolean(live) && linesOf(live?.text ?? "") === linesOf(file)
  // a new id for the same file would only make senders fetch it again
  const id = (same && live?.id) || policyId(file)
  const problems: Problem[] = []
  for (const pattern of patterns) {
    if (!isHostName(pattern.replace(/^\*\./, ""))) {
      problems.push({
        level: "error",
        text: `${pattern} is not a mail server name, such as mx1.${domain} or *.mail.${domain}`,
        field: "mx",
      })
    }
  }
  if (patterns.length === 0 && state.mode !== "none") {
    problems.push({
      level: "error",
      text: "List the mail servers from your MX records. The button next to the domain loads them",
      field: "mx",
    })
  }
  const policy = readPolicy(file)
  problems.push(
    ...policy.problems
      .filter((text) => !text.startsWith("No mx line"))
      .map((text) => ({ level: "error" as const, text }))
  )
  if (forgottenFast(policy)) {
    problems.push({ level: "warning", text: "Senders forget this policy within a day" })
  }
  problems.push({
    level: "note",
    text: `Serve the file at mta-sts.${domain} over HTTPS with a valid certificate and no redirect. Publish it before the record`,
  })
  if (state.mode === "testing") {
    problems.push({
      level: "note",
      text: "Add a TLS report record too, so you hear about failures before you switch to enforce",
    })
  }
  const MODE: Record<StsMode, string> = {
    testing: `Senders check that mail to ${domain} travels encrypted and report problems, but still deliver.`,
    enforce: `Senders refuse to deliver mail to ${domain} without valid encryption to the servers listed.`,
    none: `Senders forget the policy they had for ${domain}. Use this to switch MTA-STS off.`,
  }
  return {
    records: [{ name: `_mta-sts.${domain}`, type: "TXT", value: `v=STSv1; id=${id}` }],
    summary: MODE[state.mode],
    parts: [
      { text: "v=STSv1", meaning: "Says a policy file exists." },
      {
        text: `id=${id}`,
        meaning:
          "Tells senders when to read the file again. It changes here whenever the file does.",
      },
      { text: `mode: ${state.mode}`, meaning: MODE[state.mode] },
      ...patterns.map((pattern) => ({
        text: `mx: ${pattern}`,
        meaning: pattern.startsWith("*.")
          ? `Any server one level under ${pattern.slice(2)} may receive mail.`
          : `${pattern} may receive mail.`,
      })),
      {
        text: `max_age: ${state.maxAge}`,
        meaning: `Senders remember the policy for ${
          MAX_AGES.find((entry) => entry.id === state.maxAge)?.label ?? `${state.maxAge} seconds`
        }.`,
      },
    ],
    problems,
    file,
    url,
    same,
  }
}
