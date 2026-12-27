import { EMAIL, PLACEHOLDER, findHolder, normalizeStatus, type ParsedContact } from "@/lib/rdap"

export type UnreadField = "registrar" | "holder" | "expires" | "signed" | "nameservers" | "contacts"

export interface WhoisText {
  registrar?: { name?: string; ianaId?: string; url?: string }
  contacts: ParsedContact[]
  abuse: string[]
  created?: string
  updated?: string
  expires?: string
  status: string[]
  nameservers: string[]
  signed: boolean | null
  // the text says something about these, in words this parser does not know
  unread: UnreadField[]
}

type Role = "registrant" | "administrative" | "technical" | "billing" | "contact"
type Heading = Role | "registrar" | "nameservers" | "keys" | "flags"

interface Field {
  // lower case, and empty for a line that is only a value
  label: string
  value: string
  under?: Heading
  // counts paragraphs, since some registries put each contact in one of its own
  part: number
}

const HEADING: [Heading, RegExp][] = [
  [
    "registrant",
    /^(?:(?:registrant|(?:domain )?(?:holder|owner))(?: contact(?: information)?)?|holder of domain name)$/,
  ],
  ["administrative", /^admin(?:istrative?)?(?: contacts?)?$/],
  ["technical", /^tech(?:nical)?(?: contacts?)?$/],
  ["billing", /^billing(?: contacts?)?$/],
  ["contact", /^contact information$/],
  ["registrar", /^registrar$/],
  [
    "nameservers",
    /^(?:(?:domain|primary|secondary|dns) )?(?:name ?servers?|servers)(?: information| in the listed order)?$/,
  ],
  ["keys", /^(?:dnssec(?: ds records)?|keys)$/],
  ["flags", /^flags$/],
]

const headingOf = (text: string) => HEADING.find(([, pattern]) => pattern.test(text))?.[0]

// jprs adds english labels to most lines of its japanese answer, but not to these
const JAPANESE: Record<string, string> = {
  ドメイン名: "domain name",
  登録者名: "registrant name",
  ネームサーバ: "name server",
  署名鍵: "signing key",
  登録年月日: "created",
  有効期限: "expires",
  最終更新: "last updated",
  状態: "status",
  ロック状態: "lock status",
  郵便番号: "postal code",
  電話番号: "phone",
}

const NOTICE = /^\s*(?:[%#;*]|>>>|--|\[ )/
// "label: value", "label.....: value", "label:.....value", "[label] value" and jprs's "p. [label] value"
const LABELLED =
  /^(?:[a-z]\. )?(?:\[([^\]]+)\]|([^\s:[][^:]{0,50}?(?: \([^:)]*\))?)[\s.]*:(?!\/\/))[\s.]*(.*)$/
const UNPUNCTUATED = /^(nserver|name ?servers?)\s+(\S+\.\S+)$/i

export const BARE_HOST = /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*\.?$/i
const isBlank = (line: string | undefined) => !line?.trim()
const indentOf = (line: string) => line.length - line.trimStart().length

function split(line: string) {
  const text = line.trim().replace(/\s+/g, " ")
  const [, name, host] = UNPUNCTUATED.exec(text) ?? []
  if (name) return { text, label: name.toLowerCase(), value: host, bracketed: false }
  const [, inBrackets, plain, value = ""] = LABELLED.exec(text) ?? []
  const label = (inBrackets ?? plain)?.trim().toLowerCase()
  if (label === undefined) return { text }
  return {
    text,
    label: JAPANESE[label] ?? label,
    value: value.trim(),
    bracketed: inBrackets !== undefined,
  }
}

// a heading can hold indented lines, or everything up to the next blank line
function opens(here: string, below: string, apart: boolean): boolean {
  if (here.startsWith("\0") || indentOf(below) > indentOf(here)) return true
  const next = split(below)
  if (headingOf(next.text.replace(/:$/, "").toLowerCase())) return false
  if (!here.trimEnd().endsWith(":")) return true
  // hkirc leaves a line free below each "... Information:"
  if (apart) return /information:\s*$/i.test(here) || BARE_HOST.test(next.text)
  // an empty "Registrant Fax:" is followed by the next label, and holds nothing
  return next.label === undefined || next.bracketed || /^(?:name|organi[sz]ation)$/.test(next.label)
}

function readFields(answer: string): Field[] {
  const lines = answer
    .split(/\r?\n/)
    .map((line) => line.replace(/^\*\* (?=\S)/, "\0"))
    .filter((line) => !NOTICE.test(line))
    // the japanese answer repeats a heading in brackets
    .map((line) => (line.length < 100 ? line.replace(/:\s*\[[^\]]*\]\s*$/, ":") : line))
  // the next line with something on it, for every line
  const following: (string | undefined)[] = []
  for (let at = lines.length - 2; at >= 0; at--) {
    following[at] = isBlank(lines[at + 1]) ? following[at + 1] : lines[at + 1]
  }
  const fields: Field[] = []
  let part = 0
  let under: { heading: Heading; indent: number; nested: boolean } | undefined
  let last: { label: string; indent: number } | undefined
  let filled = false
  lines.forEach((raw, index) => {
    if (isBlank(raw)) {
      // the first blank line may only separate a heading from what it holds
      if (filled) under = undefined
      last = undefined
      part++
      return
    }
    const line = raw.replace("\0", "")
    const indent = indentOf(line)
    const { text, label, value, bracketed } = split(line)
    if (under?.nested && indent <= under.indent) under = undefined
    const below = following[index]
    // jprs gives every line its own brackets, so an empty one there heads nothing
    const empty = !value && !(bracketed && split(below ?? "").bracketed)
    const heading = empty ? headingOf((label ?? text).toLowerCase()) : undefined
    if (heading && below !== undefined && opens(raw, below, isBlank(lines[index + 1]))) {
      under = { heading, indent, nested: indentOf(below) > indent }
      last = undefined
      filled = false
      return
    }
    filled = true
    if (label !== undefined) {
      last = { label, indent }
      fields.push({ label, value: value ?? "", under: under?.heading, part })
    } else {
      // an indented line without a label goes on with the value above it
      const goesOn = last && indent > last.indent ? last.label : ""
      fields.push({ label: goesOn, value: text, under: under?.heading, part })
    }
  })
  return fields
}

const EMPTY = /^(?:n\/a|none|null|not applicable|[-.*]*)$/i
// a sentence where a name belongs, such as "please visit ..."
const PROSE = /\bplease\b|\bwww\.|https?:|.{100}/i
// a registry's own number for a contact, such as "mmr8008-171440"
export const HANDLE = /^[a-z][a-z-]*\d{4,}[\w-]*$/i

function whoisDate(text: string | undefined): string | undefined {
  // date parsers happily turn "before Aug-1996" into the first of that month
  if (!text || /^(?:before|after|n\/a)\b/i.test(text)) return undefined
  const iso = text
    .trim()
    // registro.br puts a ticket number behind the date
    .replace(/\s+#\d+$/, "")
    .replace(/^(\d{4})(\d{2})(\d{2})(?!\d)/, "$1-$2-$3")
    // registries write the day first, whatever stands between the numbers
    .replace(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/, "$3-$2-$1")
    .replace(/^(\d{4})-([a-z]{3})-(\d{1,2})\.?$/i, "$3 $2 $1")
    .replace(/^(\d{4})[./-] ?(\d{1,2})[./-] ?(\d{1,2})\.?/, (_, y: string, m: string, d: string) =>
      [y, m.padStart(2, "0"), d.padStart(2, "0")].join("-")
    )
    .replace(/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}(?::\d{2})?)\b.*|T([\d:.]+))$/, "$1T$2$3Z")
  // "Tue Dec 12 2000" would otherwise be midnight in the visitor's own zone
  const zoned = /^\d{4}-\d{2}-\d{2}(?:T|$)|:\d{2} ?[+-]\d{4}$|\b(?:GMT|UTC|Z)\b/.test(iso)
  const at = Date.parse(zoned ? iso : `${iso} UTC`)
  return Number.isNaN(at) ? undefined : new Date(at).toISOString()
}

const ROLE: [Role, RegExp][] = [
  ["registrant", /^(?:registrant|(?:domain )?(?:holder|owner))(?: contact)?\b[ -]*/],
  ["administrative", /^(?:admin(?:istrative)?(?:[ -]contact)?|ac)\b[ -]*/],
  ["technical", /^tech(?:nical)?(?: contact)?\b[ -]*/],
  ["billing", /^billing(?: contact)?\b[ -]*/],
]

type Slot = "name" | "organization" | "email" | "phone" | "address" | "url" | "kind" | "handle"

const SLOT: [Slot, RegExp][] = [
  ["organization", /^(?:organi[sz]ation(?: name)?|org|company english name)$/],
  ["name", /^(?:name|person(?:name)?|contact)$/],
  ["email", /^e-?mail$/],
  ["phone", /^phone(?: number)?$/],
  [
    "address",
    /^(?:(?:postal |street )?address|street|postal|city|state|state\/province|state or province|(?:postal|zip) ?code|country)$/,
  ],
  ["url", /^url$/],
  ["kind", /^type$/],
  ["handle", /^(?:c|handle|c handle)$/],
]

// "" is a line that gives the party itself, such as "Registrant: Example Ltd"
const slotOf = (label: string): Slot | "" | undefined =>
  label === "" ? "" : SLOT.find(([, pattern]) => pattern.test(label))?.[0]

interface Part {
  slot: Slot | ""
  value: string
}

const partsOf = (slot: Slot | "", label: string, value: string): Part[] => [
  { slot, value },
  ...(label === "person" ? [{ slot: "kind" as const, value: "person" }] : []),
]

function contactFrom(role: Role, parts: readonly Part[]): ParsedContact | undefined {
  const stated = parts.filter(({ value }) => !EMPTY.test(value))
  const shown = stated.filter(({ value }) => !PLACEHOLDER.test(value))
  const all = (slot: Slot | "") => shown.filter((p) => p.slot === slot).map((p) => p.value)
  const party = (slot: Slot | "") =>
    all(slot).find((value) => !PROSE.test(value) && !HANDLE.test(value))
  const mail = all("email")
  const emails = mail.filter((value) => EMAIL.test(value))
  const links = [...all("url"), ...mail].flatMap((value) => /https?:\/\/\S+/.exec(value) ?? [])
  const named = party("name")
  const direct = party("")
  const kind = all("kind")[0] ?? ""
  const contact: ParsedContact = {
    roles: [role],
    kind: /^org/i.test(kind)
      ? "org"
      : /^(?:person|individual)/i.test(kind)
        ? "individual"
        : undefined,
    name: named ?? direct,
    organization: party("organization") ?? (named ? direct : undefined),
    emails: [...new Set(emails)],
    phones: [...new Set(all("phone"))],
    address:
      all("address")
        .filter((line) => !PROSE.test(line))
        .join(", ") || undefined,
    url: links[0],
    // some registrars write where to ask in place of the address
    withheld:
      shown.length < stated.length ||
      mail.some((value) => !EMAIL.test(value) && !/https?:/.test(value)),
    depth: 0,
  }
  const { name, organization, address, url } = contact
  return name ||
    organization ||
    address ||
    url ||
    emails.length ||
    contact.phones.length ||
    contact.withheld
    ? contact
    : undefined
}

interface Parties {
  contacts: ParsedContact[]
  // every field outside the paragraphs that describe one numbered contact
  own: Field[]
  // roles somebody is given for, readable or not
  mentioned: Set<Role>
}

function readParties(fields: readonly Field[]): Parties {
  // afnic, nic.at and cz.nic name a contact by its number and describe it further down
  const objects = new Map<string, Field[]>()
  const described = new Set<number>()
  const paragraphs = new Map<number, Field[]>()
  for (const field of fields) {
    const lines = paragraphs.get(field.part)
    if (lines) lines.push(field)
    else paragraphs.set(field.part, [field])
  }
  for (const [part, lines] of paragraphs) {
    const id =
      lines.find(({ label }) => /^nic-hdl(?:-br)?$/.test(label)) ??
      (lines[0].label === "contact" ? lines[0] : undefined)
    if (!id?.value || id.under) continue
    objects.set(
      id.value,
      lines.filter((field) => field !== id)
    )
    described.add(part)
  }

  const own = fields.filter(({ part }) => !described.has(part))
  const domainPart = own.find(({ label }) => /^domain(?: ?name)?$/.test(label))?.part
  const parts = new Map<Role, Part[]>()
  const handles: [Role, string][] = []
  const mentioned = new Set<Role>()
  const isRole = (heading: Heading | undefined): heading is Role =>
    ROLE.some(([role]) => role === heading) || heading === "contact"

  for (const { label: written, value, under, part } of own) {
    if (under && !isRole(under)) continue
    const label = written.replace(/\s*\(.*\)$/, "")
    const prefix = ROLE.find(([, pattern]) => pattern.test(label))
    // co.jp and .ru give the holder as a plain organisation beside the domain
    const beside = !under && part === domainPart && /^(?:organization|org|person)$/.test(label)
    const role = prefix?.[0] ?? under ?? (beside ? "registrant" : undefined)
    if (!role || EMPTY.test(value)) continue
    const rest = prefix ? label.replace(prefix[1], "") : label
    const slot = slotOf(rest)
    if (/^(?:name|organization|handle|)$/.test(slot ?? rest) || /name|company/.test(rest)) {
      mentioned.add(role)
    }
    if (slot === undefined) continue
    if (slot === "handle" || (slot === "" && (objects.has(value) || HANDLE.test(value)))) {
      handles.push([role, value])
      continue
    }
    const seen = parts.get(role) ?? []
    parts.set(role, seen)
    // under a heading the first bare line is the party, and the rest is where it lives
    const further = !prefix && seen.length > 0
    const bare: Slot | "" = EMAIL.test(value)
      ? "email"
      : /^https?:\/\/\S+$/.test(value)
        ? "url"
        : further
          ? "address"
          : ""
    seen.push(...partsOf(slot === "" ? bare : slot, label, value))
  }

  const contacts = [...parts].flatMap(([role, found]) => contactFrom(role, found) ?? [])
  for (const [role, handle] of handles) {
    if (role === "registrant" && findHolder(contacts)) continue
    const object = (objects.get(handle) ?? []).flatMap(({ label, value }) => {
      const slot = slotOf(label)
      return slot ? partsOf(slot, label, value) : []
    })
    const contact = contactFrom(role, object)
    if (contact) contacts.push(contact)
  }
  return { contacts, own, mentioned }
}

const HOST = /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*/i

export const hostName = (name: string) => name.trim().toLowerCase().replace(/\.$/, "")

function readNameservers(own: readonly Field[]): string[] {
  const names = own.flatMap(({ label, value, under }) => {
    const listed = under === "nameservers" && /^(?:|name|dns|host ?name)$/.test(label)
    const labelled =
      /^(?:nserver|(?:domain )?name ?servers?)$/.test(label) ||
      // .rs writes "DNS: host - address", and .dk repeats the domain under that label
      (label === "dns" && /^\S+ -/.test(value))
    return listed || labelled ? (HOST.exec(value) ?? []) : []
  })
  return [...new Set(names.map(hostName))]
}

function readRegistrar(own: readonly Field[]): WhoisText["registrar"] {
  const section = own.filter(({ under }) => under === "registrar")
  const first = (from: readonly Field[], label: RegExp) =>
    from.find((field) => label.test(field.label) && !EMPTY.test(field.value))?.value
  const name =
    first(own, /^(?:(?:sponsoring )?registrar(?: name)?|authorized agency)$/) ??
    first(section, /^organi[sz]ation(?: name)?$/) ??
    first(section, /^name$/) ??
    first(section, /^$/)
  const url = first(own, /^registrar url$/) ?? first(section, /^(?:web(?:site)?|www|url)$/)
  if (!name && !url) return undefined
  return {
    // nic.at and krnic put a link behind the name, and nominet its own tag
    name: name?.split(/\( ?https?:|\[tag = /i)[0].trim(),
    ianaId: first(own, /^registrar iana id$/)?.match(/^\d+$/)?.[0],
    url,
  }
}

function readStatus(own: readonly Field[]): string[] {
  const domainPart = own.find(({ label }) => /^domain(?: ?name)?$/.test(label))?.part
  const codes = own.flatMap(({ label, value, under, part }) => {
    if (under === "flags" && label === "") return [value]
    if (under) return []
    // "state" is also a part of an address
    if (label === "state" && part !== domainPart) return []
    if (/^registry-?lock$/.test(label)) return value === "locked" ? [value] : []
    if (!/^(?:(?:domain |lock |registration |epp)?status|state)$/.test(label)) return []
    return value.split(/https?:|\(/)[0].split(",")
  })
  return [
    ...new Set(
      codes
        .map((code) => normalizeStatus(code).replace(/\.$/, ""))
        .filter((code) => !EMPTY.test(code))
    ),
  ]
}

function readSigned(own: readonly Field[]): boolean | null | undefined {
  const stated = own.filter(
    ({ label, under, value }) =>
      under !== "registrar" &&
      (/^(?:dnssec|signed|dnssec signed)$/.test(label) || (under === "keys" && label === "")) &&
      value !== ""
  )
  for (const { value } of stated) {
    if (/^(?:unsigned|not signed|no|n|inactive)\b/i.test(value)) return false
    if (/^(?:signed|(?:yes|y|active)\b)/i.test(value)) return true
  }
  const keys = own.filter(
    ({ label, under }) =>
      (under === "keys" && label !== "dnssec") ||
      /^(?:signing key|dnskey|keys|dnssec ds records)$/.test(label)
  )
  // a key or ds record always holds numbers
  if (keys.some(({ value }) => /\d/.test(value))) return true
  const unknown = own.some(
    ({ label, value }) => /^(?:dnssec|ds |key-?set)/.test(label) && value !== ""
  )
  if (stated.length > 0 || unknown || keys.some(({ value }) => value !== "")) return undefined
  // the field is there and the registry has nothing to put in it
  return keys.length > 0 ? false : null
}

const CREATED =
  /^(?:(?:record |domain )?created(?: on)?|creation date|registered(?: on| date)?|registration (?:date|time)|domain name commencement date)$/
const UPDATED =
  /^(?:changed|modified|updated? date|modification date|(?:record )?last[ -]?(?:modified|updated?)(?: on| date)?)$/
const EXPIRES =
  /^(?:(?:record )?expires?(?: on| date)?|(?:registry )?expiry date|(?:registrar registration )?expiration(?: date| time)?|paid-till|renewal date|valid until)$/

// no two registries lay whois out alike, so whatever is stated but not understood is reported as such
export function readWhois(text: string): WhoisText {
  const { contacts, own, mentioned } = readParties(readFields(text))
  const outside = own.filter(({ under }) => !under)
  const date = (label: RegExp, from = outside) =>
    from.flatMap((field) => (label.test(field.label) ? (whoisDate(field.value) ?? []) : []))[0]
  // jprs puts the expiry date of a co.jp name behind its state
  const inState = own.flatMap(({ value }) =>
    [/^(?:connected|registered) \((\d{4}\/\d{2}\/\d{2})\)$/i.exec(value)?.[1]].filter(Boolean)
  )[0]
  const registrar = readRegistrar(own)
  const nameservers = readNameservers(own)
  // nic.im writes the domain's expiry below its last contact, and no contact expires
  const expires = date(EXPIRES) ?? date(EXPIRES, own) ?? whoisDate(inState)
  const signed = readSigned(own)
  const states = (label: RegExp) =>
    own.some((field) => label.test(field.label) && !EMPTY.test(field.value))

  const holderHidden = contacts.some((c) => c.roles.includes("registrant") && c.withheld)
  const holderStated =
    mentioned.has("registrant") || states(/(?:registrant|holder|owner|titular|등록인)$/)
  const heads = (heading: Heading) => own.some(({ under }) => under === heading)
  const missing: Record<UnreadField, boolean> = {
    registrar: !registrar?.name && (states(/^registrar(?: handle)?$/) || heads("registrar")),
    holder: !findHolder(contacts) && !holderHidden && holderStated,
    expires:
      !expires &&
      own.some(({ label, value }) =>
        /^(?=.*\d{4}).*(?:expir|paid|renew|\bvalid(?!at))/i.test(`${label} ${value}`)
      ),
    signed: signed === undefined,
    nameservers:
      nameservers.length === 0 &&
      (states(/^(?:nserver|name ?servers?(?: handle)?)$/) || heads("nameservers")),
    contacts: contacts.length === 0 && (holderStated || mentioned.size > 0),
  }

  return {
    registrar,
    contacts,
    abuse: [
      ...new Set(
        own
          .filter(
            ({ label, value }) => label === "registrar abuse contact email" && EMAIL.test(value)
          )
          .map(({ value }) => value)
      ),
    ],
    created: date(CREATED),
    updated: date(UPDATED),
    expires,
    status: readStatus(own),
    nameservers,
    signed: signed ?? null,
    unread: (Object.keys(missing) as UnreadField[]).filter((field) => missing[field]),
  }
}
