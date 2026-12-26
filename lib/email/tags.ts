import { bareName } from "./dns"

export interface Tag {
  name: string
  value: string
}

// "k=v; k=v" as dkim, dmarc, mta-sts, tls-rpt and bimi write it; base64 padding keeps its "="
export function readTags(record: string): Tag[] {
  return record.split(";").flatMap((part) => {
    const at = part.indexOf("=")
    const name = part.slice(0, at).trim().toLowerCase()
    return at === -1 || !name ? [] : [{ name, value: part.slice(at + 1).trim() }]
  })
}

export const writeTags = (tags: readonly Tag[]) =>
  tags.map((tag) => `${tag.name}=${tag.value}`).join("; ")

export const tagValue = (tags: readonly Tag[], name: string) =>
  tags.find((tag) => tag.name === name)?.value

export interface ReportAddress {
  uri: string
  // the mailbox for mailto, the whole url for https
  address: string
  host: string | null
}

// rua and ruf lists; an "!10m" size limit after the address is obsolete and dropped
export function readReportAddresses(value: string | undefined): {
  addresses: ReportAddress[]
  invalid: string[]
} {
  const addresses: ReportAddress[] = []
  const invalid: string[] = []
  for (const part of (value ?? "").split(",")) {
    const uri = part.trim().replace(/!\d+[kmgt]?$/i, "")
    if (!uri) continue
    const mailbox = /^mailto:([^\s@]+@([^\s@?]+\.[^\s@?]+))$/i.exec(uri)
    if (mailbox) {
      addresses.push({ uri, address: mailbox[1], host: bareName(mailbox[2]) })
      continue
    }
    const host = /^https:\/\/([^/:\s]+)/i.exec(uri)?.[1]
    if (host) addresses.push({ uri, address: uri, host: bareName(host) })
    else invalid.push(uri)
  }
  return { addresses, invalid }
}

// one piece of a record and what it tells a receiver
export interface Part {
  text: string
  meaning: string
}
