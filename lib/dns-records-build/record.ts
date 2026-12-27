import { bareName } from "@/lib/email/dns"
import { withoutSpecial, type Part } from "@/lib/email/tags"
import { parseTarget } from "@/lib/net/target"

export type { Part }

export type RecordType = "TXT" | "CAA" | "TLSA" | "SRV" | "HTTPS" | "SVCB"

export interface BuiltRecord {
  name: string
  type: RecordType
  // presentation form; txt without its quotes
  value: string
}

export interface Problem {
  // an error means the record will not work as written
  level: "error" | "warning" | "note"
  text: string
  // the input this belongs to, so it is shown there and not in the list
  field?: string
}

export interface Draft {
  records: BuiltRecord[]
  // what the record does, in one sentence
  summary: string
  parts: Part[]
  problems: Problem[]
}

export const EXAMPLE_DOMAIN = "example.com"
export const TTL = 3600

const isHost = (text: string) =>
  text.length <= 253 &&
  /^(?=.*[a-z])(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/i.test(text)

export const isHostName = (text: string) => isHost(text.replace(/\.$/, ""))
export const isMailbox = (text: string) => {
  const [local, domain, extra] = text.split("@")
  return extra === undefined && /^[^\s,;:"<>()]+$/.test(local) && !!domain && isHost(domain)
}

// the front of a record's own name, pasted along with the domain it belongs to
const OWNER =
  /^(?:_dmarc|_mta-sts|[^.]+\._bimi|(?:[^.]+\.)+_domainkey|_[^.]+\._(?:tcp|udp|tls))\.(?=[^.]+\.)/

// a domain, or a url, a mailbox or a record name that holds one
export function readHost(text: string): string {
  const target = parseTarget(text)
  return (target?.kind === "domain" ? target.host : bareName(text)).replace(OWNER, "")
}

// records are shown for example.com until there is a real name to use
export const hostOr = (text: string) => {
  const host = readHost(text)
  return isHostName(host) ? host : EXAMPLE_DOMAIN
}

const bytes = new TextEncoder()

// a txt record is a list of strings of at most 255 bytes, read back as one text
export function splitTxt(value: string, size = 255): string[] {
  const chunks: string[] = []
  let chunk = ""
  let length = 0
  for (const char of value) {
    const width = bytes.encode(char).length
    if (length + width > size) {
      chunks.push(chunk)
      chunk = ""
      length = 0
    }
    chunk += char
    length += width
  }
  if (chunk || chunks.length === 0) chunks.push(chunk)
  return chunks
}

const escapeTxt = (text: string) => text.replace(/["\\]/g, "\\$&")

const quoted = ({ type, value }: BuiltRecord, joint = " ") =>
  type === "TXT"
    ? splitTxt(value)
        .map((chunk) => `"${escapeTxt(chunk)}"`)
        .join(joint)
    : value

const absolute = (name: string) => (name.endsWith(".") ? name : `${name}.`)

function toZone(record: BuiltRecord): string {
  return `${absolute(record.name)} ${TTL} IN ${record.type} ${quoted(record)}`
}

// cloudflare takes everything but txt as separate fields
function cloudflareData({ type, value }: BuiltRecord): Record<string, string | number> | null {
  const words = value.split(/\s+/)
  const rest = (from: number) => words.slice(from).join(" ")
  switch (type) {
    case "CAA":
      return { flags: Number(words[0]), tag: words[1], value: rest(2).replace(/^"|"$/g, "") }
    case "TLSA":
      return {
        usage: Number(words[0]),
        selector: Number(words[1]),
        matching_type: Number(words[2]),
        certificate: rest(3),
      }
    case "SRV":
      return {
        priority: Number(words[0]),
        weight: Number(words[1]),
        port: Number(words[2]),
        target: words[3].replace(/(.)\.$/, "$1"),
      }
    case "HTTPS":
    case "SVCB":
      return { priority: Number(words[0]), target: words[1], value: rest(2) }
    default:
      return null
  }
}

function toCloudflare(record: BuiltRecord): string {
  const data = cloudflareData(record)
  return JSON.stringify(
    {
      type: record.type,
      name: record.name,
      ttl: 1,
      ...(data ? { data } : { content: quoted(record) }),
    },
    null,
    2
  )
}

const resourceName = (record: BuiltRecord, index: number) => {
  const slug = `${record.name}_${record.type}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
  return `${/^\d/.test(slug) ? "r_" : ""}${slug}${index > 0 ? `_${index + 1}` : ""}`
}

const hcl = (value: string | number) =>
  typeof value === "number" ? String(value) : JSON.stringify(value).replaceAll("%{", "%%{")

function toCloudflareTerraform(record: BuiltRecord, index: number): string {
  const data = cloudflareData(record)
  const body = data
    ? [
        "  data = {",
        ...Object.entries(data).map(([key, value]) => `    ${key} = ${hcl(value)}`),
        "  }",
      ]
    : [`  content = ${hcl(quoted(record))}`]
  return [
    `resource "cloudflare_dns_record" "${resourceName(record, index)}" {`,
    "  zone_id = var.zone_id",
    `  name    = ${hcl(record.name)}`,
    `  type    = "${record.type}"`,
    "  ttl     = 1",
    ...body,
    "}",
  ].join("\n")
}

function toAwsTerraform(records: readonly BuiltRecord[]): string {
  const [first] = records
  // the provider adds the outer quotes of a txt value itself
  const values = records.map((record) =>
    hcl(record.type === "TXT" ? quoted(record, "").slice(1, -1) : record.value)
  )
  return [
    `resource "aws_route53_record" "${resourceName(first, 0)}" {`,
    "  zone_id = var.zone_id",
    `  name    = ${hcl(first.name)}`,
    `  type    = "${first.type}"`,
    `  ttl     = ${TTL}`,
    "  records = [",
    ...values.map((value) => `    ${value},`),
    "  ]",
    "}",
  ].join("\n")
}

function byName(records: readonly BuiltRecord[]): BuiltRecord[][] {
  const groups = new Map<string, BuiltRecord[]>()
  for (const record of records) {
    const key = `${record.name} ${record.type}`
    groups.set(key, [...(groups.get(key) ?? []), record])
  }
  return [...groups.values()]
}

export const FORMATS = [
  { id: "fields", label: "Fields" },
  { id: "zone", label: "Zone file (BIND)" },
  { id: "route53", label: "Route 53 console" },
  { id: "cloudflare", label: "Cloudflare API" },
  { id: "terraform-cloudflare", label: "Terraform, Cloudflare" },
  { id: "terraform-aws", label: "Terraform, Route 53" },
] as const

export type FormatId = (typeof FORMATS)[number]["id"]

export function formatRecords(records: readonly BuiltRecord[], format: FormatId): string {
  switch (format) {
    case "zone":
      return records.map(toZone).join("\n")
    case "route53":
      return records.map((record) => quoted(record)).join("\n")
    case "cloudflare":
      return records.map(toCloudflare).join("\n")
    case "terraform-cloudflare":
      return records.map(toCloudflareTerraform).join("\n\n")
    case "terraform-aws":
      return byName(records).map(toAwsTerraform).join("\n\n")
    default:
      return records.map((record) => record.value).join("\n")
  }
}

// the owner name as panels want it when they add the domain themselves
export function shortName(name: string, domain: string): string {
  if (name === domain) return "@"
  return name.endsWith(`.${domain}`) ? name.slice(0, -domain.length - 1) : name
}

// takes "name ttl in type" off a line pasted from a zone file
export function stripZonePrefix(line: string, type: RecordType): string {
  const text = withoutSpecial(line)
  const match = new RegExp(`^\\S+\\s+(?:\\d+\\s+)?(?:IN\\s+)?${type}\\s+(.+)$`, "i").exec(text)
  return match ? match[1] : text
}

export interface ReportList {
  uris: string[]
  problems: Problem[]
}

// "a@x.com, https://y.com/r" into the uri list rua and ruf want
export function reportUris(text: string, field: string): ReportList {
  const uris: string[] = []
  const problems: Problem[] = []
  for (const part of text.split(/[\s,;]+/)) {
    const entry = part.replace(/^mailto:/i, "")
    if (!entry) continue
    if (/^https:\/\/[^\s/]+\.[^\s/]+/i.test(entry)) uris.push(entry)
    else if (isMailbox(entry)) uris.push(`mailto:${entry}`)
    else {
      problems.push({
        level: "error",
        text: `${entry} is not a mail address, such as reports@${EXAMPLE_DOMAIN}`,
        field,
      })
    }
  }
  return { uris, problems }
}

export const uriText = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((uri) =>
      uri
        .trim()
        .replace(/^mailto:/i, "")
        .replace(/!\d+[kmgt]?$/i, "")
    )
    .filter(Boolean)
    .join(", ")
