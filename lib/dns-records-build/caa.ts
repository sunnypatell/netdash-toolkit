import { isHostName, isMailbox, stripZonePrefix, type Draft, type Problem } from "./record"
import { joinWords } from "./spf"

export const CAA_TAGS = [
  { id: "issue", label: "May issue certificates" },
  { id: "issuewild", label: "May issue wildcards" },
  { id: "issuemail", label: "May issue mail certificates (S/MIME)" },
  { id: "issuevmc", label: "May issue logo certificates (BIMI)" },
  { id: "iodef", label: "Report refused requests to" },
] as const

export type CaaTag = (typeof CAA_TAGS)[number]["id"]

export const AUTHORITIES = [
  { name: "Let's Encrypt", domain: "letsencrypt.org" },
  { name: "Google Trust Services", domain: "pki.goog" },
  { name: "DigiCert", domain: "digicert.com" },
  { name: "Sectigo and ZeroSSL", domain: "sectigo.com" },
  { name: "Amazon", domain: "amazon.com" },
  { name: "GlobalSign", domain: "globalsign.com" },
  { name: "SSL.com", domain: "ssl.com" },
  { name: "GoDaddy", domain: "godaddy.com" },
  { name: "Entrust", domain: "entrust.net" },
  { name: "Certum", domain: "certum.pl" },
  { name: "Actalis", domain: "actalis.it" },
] as const

export interface CaaRow {
  id: string
  critical: boolean
  tag: string
  value: string
}

export interface CaaState {
  rows: CaaRow[]
}

export const CAA_START: CaaState = {
  rows: [{ id: "1", critical: false, tag: "issue", value: "letsencrypt.org" }],
}

export function readCaaState(values: readonly string[]): CaaState | null {
  const rows = values.flatMap((value, index) => {
    const match = /^(\d{1,3})\s+([a-z0-9]+)\s+"?([^"]*)"?$/i.exec(stripZonePrefix(value, "CAA"))
    if (!match) return []
    const critical = (Number(match[1]) & 128) !== 0
    return [{ id: `r${index}`, critical, tag: match[2].toLowerCase(), value: match[3] }]
  })
  return rows.length > 0 ? { rows } : null
}

export const authorityName = (value: string) => {
  const domain = value.split(";")[0].trim().toLowerCase()
  return AUTHORITIES.find((entry) => entry.domain === domain)?.name ?? domain
}

const forbids = (value: string) => value.split(";")[0].trim() === ""

const KIND: Record<string, string> = {
  issue: "certificates",
  issuewild: "wildcard certificates",
  issuemail: "S/MIME mail certificates",
  issuevmc: "BIMI logo certificates",
}

export function caaRowError({ tag, value }: Omit<CaaRow, "id">): string | null {
  if (tag === "iodef") {
    if (/^https?:\/\/[^\s]+$/i.test(value)) return null
    if (isMailbox(value.replace(/^mailto:/i, ""))) return null
    return "Enter a mail address or a web address for the reports"
  }
  if (!(tag in KIND)) return `${tag} is not a CAA tag browsers' certificate authorities read`
  if (forbids(value)) return null
  const domain = value.split(";")[0].trim()
  return isHostName(domain)
    ? null
    : `Enter the authority's domain, such as letsencrypt.org, or a single ; to allow nobody`
}

function meaningOf({ tag, value, critical }: CaaRow, domain: string): string {
  const strict = critical ? " Authorities that do not know this tag must refuse." : ""
  if (tag === "iodef") {
    return `Refused requests may be reported to ${value.replace(/^mailto:/i, "")}.${strict}`
  }
  const kind = KIND[tag]
  if (!kind) return `An unknown tag.${strict}`
  if (forbids(value)) return `No authority may issue ${kind} for ${domain}.${strict}`
  const limits = value.split(";").slice(1).join(";").trim()
  return `${authorityName(value)} may issue ${kind} for ${domain} and names under it${
    limits ? `, limited by ${limits}` : ""
  }.${strict}`
}

export function buildCaa({ rows }: CaaState, domain: string): Draft {
  const problems: Problem[] = []
  const values = rows.map((row) => {
    const value =
      row.tag === "iodef" && isMailbox(row.value) ? `mailto:${row.value}` : row.value.trim()
    return { row, text: `${row.critical ? 128 : 0} ${row.tag} "${value || ";"}"` }
  })
  for (const row of rows) {
    const error = caaRowError(row)
    if (error) problems.push({ level: "error", text: error, field: row.id })
  }
  const issuers = rows.filter((row) => row.tag === "issue")
  const allowed = issuers.filter((row) => !forbids(row.value))
  const wild = rows.filter((row) => row.tag === "issuewild")
  if (issuers.length === 0 && rows.length > 0) {
    problems.push({
      level: "warning",
      text: "There is no issue record, so any authority may still issue ordinary certificates",
    })
  }
  if (allowed.length > 0 && issuers.length > allowed.length) {
    problems.push({
      level: "warning",
      text: "One record allows nobody and another allows an authority. The allowed one wins, so drop the empty one",
    })
  }
  const names = [...new Set(allowed.map((row) => authorityName(row.value)))]
  const base =
    rows.length === 0
      ? `Without a CAA record, any authority may issue certificates for ${domain}.`
      : issuers.length === 0
        ? `Any authority may issue ordinary certificates for ${domain}.`
        : names.length === 0
          ? `Nobody may issue certificates for ${domain}.`
          : `Only ${joinWords(names)} may issue certificates for ${domain}.`
  const wildNames = wild.filter((row) => !forbids(row.value)).map((row) => authorityName(row.value))
  const wildText =
    wild.length === 0
      ? ""
      : wildNames.length === 0
        ? " Wildcard certificates are not allowed."
        : ` Wildcards may only come from ${joinWords([...new Set(wildNames)])}.`
  return {
    records: values.map(({ text }) => ({ name: domain, type: "CAA", value: text })),
    summary: base + wildText,
    parts: values.map(({ row, text }) => ({ text, meaning: meaningOf(row, domain) })),
    problems,
  }
}
