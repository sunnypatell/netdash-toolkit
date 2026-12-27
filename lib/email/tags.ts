import { bareName } from "./dns"

export interface Tag {
  name: string
  value: string
}

// the only white space the standards allow here, and String.trim() takes more
export const trim = (text: string) => text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "")

// looks like a normal space or like nothing, and receivers take it for a part of the word beside it
const SPECIAL = /[^\S \t\r\n]|\p{Cf}/u
export const hasSpecial = (text: string) => SPECIAL.test(text)
// an invisible character joins what stands around it, and a special space parts it
export const withoutSpecial = (text: string) =>
  trim(text.replace(/\p{Cf}/gu, "").replace(/[^\S \t\r\n]/g, " "))

// "k=v; k=v" as dkim, dmarc, mta-sts, tls-rpt and bimi write it; base64 padding keeps its "="
export function readTags(record: string): Tag[] {
  return record.split(";").flatMap((part) => {
    const at = part.indexOf("=")
    const name = trim(part.slice(0, at))
    return at === -1 || !name ? [] : [{ name, value: trim(part.slice(at + 1)) }]
  })
}

// nobody sees a special space in a quoted record, so this names the tags it spoils
export const spoiledTags = (tags: readonly Tag[]): string[] =>
  tags
    .filter(({ name, value }) => hasSpecial(name + value))
    .map(
      ({ name }) =>
        `There is a special space next to ${withoutSpecial(name)}=, so that tag is not read`
    )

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

// a mail address and the header fields a mailto uri may set (rfc 6068)
const MAILTO = /^mailto:([\w.!$%&'*+=^`{|}~-]+@((?:[a-z0-9_-]+\.)+[a-z0-9-]+\.?))(?:\?\S*)?$/i

// rua and ruf lists; an "!10m" size limit after the address is obsolete and dropped
export function readReportAddresses(value: string | undefined): {
  addresses: ReportAddress[]
  invalid: string[]
} {
  const addresses: ReportAddress[] = []
  const invalid: string[] = []
  for (const part of (value ?? "").split(",")) {
    const uri = trim(part).replace(/!\d+[kmgt]?$/i, "")
    if (!uri) continue
    const mailbox = MAILTO.exec(uri)
    if (mailbox) {
      addresses.push({ uri, address: mailbox[1], host: bareName(mailbox[2]) })
      continue
    }
    const host = /^https:\/\/([^/:\s]+)\S*$/i.exec(uri)?.[1]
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
