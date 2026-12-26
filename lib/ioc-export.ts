import { toCsv } from "@/lib/csv"
import { IOC_TYPES, defangValue, longHive, type Indicator, type IocType } from "@/lib/ioc"

const show = (item: Indicator, defang: boolean) =>
  defang ? defangValue(item.type, item.value) : item.value

export function indicatorsToCsv(items: readonly Indicator[], defang: boolean): string {
  return toCsv(
    ["type", "value", "count", "ports", "not_public", "likely_false_positive", "notes"],
    items.map((item) => [
      item.type,
      show(item, defang),
      item.count,
      item.ports.join(" "),
      item.scope,
      item.noise,
      item.notes.join("; "),
    ])
  )
}

export function indicatorsToJson(items: readonly Indicator[]) {
  return items.map(({ type, value, count, ports, scope, noise, notes, defanged }) => ({
    type,
    value,
    count,
    ...(ports.length ? { ports } : {}),
    ...(scope ? { notPublic: scope } : {}),
    ...(noise ? { likelyFalsePositive: noise } : {}),
    ...(defanged ? { writtenDefanged: true } : {}),
    ...(notes.length ? { notes } : {}),
  }))
}

export function indicatorsToText(items: readonly Indicator[], defang: boolean): string {
  return IOC_TYPES.map(({ type, title }) => {
    const lines = items.filter((item) => item.type === type).map((item) => show(item, defang))
    return lines.length ? [`# ${title}`, ...lines, ""].join("\n") : ""
  })
    .filter(Boolean)
    .join("\n")
}

// ---- stix 2.1

const quote = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`

const HASH_NAMES: Partial<Record<IocType, string>> = {
  md5: "MD5",
  sha1: "'SHA-1'",
  sha256: "'SHA-256'",
  sha512: "'SHA-512'",
  ssdeep: "SSDEEP",
}

function pathPattern(path: string): string {
  const slash = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"))
  const [parent, name] = [path.slice(0, slash), path.slice(slash + 1)]
  const folder = /^(?:[a-z]:)?$/i.test(parent) ? path.slice(0, slash + 1) : parent
  return `[file:name = ${quote(name)} AND file:parent_directory_ref.path = ${quote(folder)}]`
}

export function stixPattern({ type, value }: Pick<Indicator, "type" | "value">): string | null {
  switch (type) {
    case "ipv4":
    case "ipv6":
      return `[${type}-addr:value = ${quote(value)}]`
    case "cidr":
      return `[${value.includes(":") ? "ipv6" : "ipv4"}-addr:value ISSUBSET ${quote(value)}]`
    case "domain":
      return `[domain-name:value = ${quote(value)}]`
    case "url":
      return `[url:value = ${quote(value)}]`
    case "email":
      return `[email-addr:value = ${quote(value)}]`
    case "md5":
    case "sha1":
    case "sha256":
    case "sha512":
    case "ssdeep":
      return `[file:hashes.${HASH_NAMES[type]} = ${quote(value)}]`
    case "asn":
      return `[autonomous-system:number = ${value.slice(2)}]`
    case "mac":
      return `[mac-addr:value = ${quote(value)}]`
    case "registry":
      return `[windows-registry-key:key = ${quote(longHive(value))}]`
    case "path":
      return pathPattern(value)
    case "file":
      return `[file:name = ${quote(value)}]`
    default:
      return null
  }
}

type StixObject = Record<string, unknown>

function stixObject(item: Indicator, now: string, uuid: () => string): StixObject | null {
  const base = (type: string) => ({
    type,
    spec_version: "2.1",
    id: `${type}--${uuid()}`,
    created: now,
    modified: now,
    name: item.value,
  })
  const pattern = stixPattern(item)
  if (pattern) {
    return { ...base("indicator"), pattern, pattern_type: "stix", valid_from: now }
  }
  if (item.type === "cve") {
    return {
      ...base("vulnerability"),
      external_references: [{ source_name: "cve", external_id: item.value }],
    }
  }
  if (item.type === "attack" && /^[TGC]\d/.test(item.value)) {
    const kinds: Record<string, string> = { T: "attack-pattern", G: "intrusion-set", C: "campaign" }
    return {
      ...base(kinds[item.value[0]]),
      external_references: [{ source_name: "mitre-attack", external_id: item.value }],
    }
  }
  return null
}

// a private address is not an indicator to anyone else, and stix has no object for a wallet
export const fitsStix = (item: Indicator) =>
  !item.scope &&
  (stixPattern(item) !== null || item.type === "cve" || /^[TGC]\d/.test(item.value)) &&
  item.type !== "btc"

export function stixBundle(
  items: readonly Indicator[],
  now: Date = new Date(),
  uuid: () => string = randomUuid
) {
  const objects = items
    .filter(fitsStix)
    .map((item) => stixObject(item, now.toISOString(), uuid))
    .filter((object): object is StixObject => object !== null)
  return { type: "bundle", id: `bundle--${uuid()}`, objects }
}

// crypto.randomUUID needs a secure context, getRandomValues does not
function randomUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
}
