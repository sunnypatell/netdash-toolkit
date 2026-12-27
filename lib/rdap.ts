// rfc 9083 for the json, rfc 7095 for contacts, rfc 8056 for epp status values, rfc 9537 for redaction

export type JCardField = [
  name: string,
  params: Record<string, unknown>,
  type: string,
  value: unknown,
  ...more: unknown[],
]

export interface RDAPLink {
  rel?: string
  href?: string
  value?: string | null
  type?: string
}

export interface RDAPEvent {
  eventAction: string
  eventDate?: string
}

export interface RDAPRemark {
  title?: string
  description?: string[]
}

export interface RDAPEntity {
  handle?: string
  roles?: string[]
  vcardArray?: [string, JCardField[]]
  entities?: RDAPEntity[]
  remarks?: RDAPRemark[]
  publicIds?: { type?: string; identifier?: string }[]
  links?: RDAPLink[]
}

export interface RDAPNameserver {
  ldhName?: string
  ipAddresses?: { v4?: string[]; v6?: string[] }
}

export interface RDAPRedaction {
  name?: { type?: string; description?: string }
  reason?: { description?: string }
}

interface RDAPObject {
  objectClassName?: string
  handle?: string
  status?: string[]
  events?: RDAPEvent[]
  entities?: RDAPEntity[]
  links?: RDAPLink[]
  remarks?: RDAPRemark[]
  redacted?: RDAPRedaction[]
  port43?: string
}

export interface RDAPDomainResponse extends RDAPObject {
  ldhName?: string
  unicodeName?: string
  nameservers?: RDAPNameserver[]
  secureDNS?: { delegationSigned?: boolean; zoneSigned?: boolean }
}

export interface RDAPIPResponse extends RDAPObject {
  startAddress?: string
  endAddress?: string
  ipVersion?: string
  name?: string
  type?: string
  country?: string
  parentHandle?: string
  cidr0_cidrs?: { v4prefix?: string; v6prefix?: string; length: number }[]
}

export interface RDAPASNResponse extends RDAPObject {
  startAutnum?: number
  endAutnum?: number
  name?: string
  type?: string
  country?: string
}

export interface ParsedContact {
  handle?: string
  // "org", "group" or "individual"
  kind?: string
  name?: string
  organization?: string
  emails: string[]
  phones: string[]
  address?: string
  // a contact form, which many registrars publish in place of an address
  url?: string
  roles: string[]
  // the server sent a placeholder where a value should be
  withheld: boolean
  // how deep in the entity tree this contact was found (rfc 9083 5.1)
  depth: number
}

export const PLACEHOLDER =
  /\bredacted|not disclosed|withheld for privacy|^statutory masking|^not shown\b|^hidden(?: upon\b|$)|^private person$|^ano nymous$|^data protected\b|^gdpr masked/i

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// some registries write a contact form's address, or only asterisks, where the email belongs
export function addEmail(contact: ParsedContact, text: string): void {
  const value = text.trim().replace(/^mailto:([^?]*).*$/i, "$1")
  // "Visit https://..." is still a link
  const [link] = /https?:\/\/\S*[^\s.,;)]/i.exec(value) ?? []
  if (EMAIL.test(value)) contact.emails = union(contact.emails, [value])
  else if (link) contact.url ??= link
  else contact.withheld = true
}

// adr components can be arrays of street lines, and some servers only fill the label parameter
function textOf(value: unknown): string[] {
  const flat: unknown[] = Array.isArray(value) ? value.flat(2) : [value]
  return flat.filter((part): part is string => typeof part === "string" && part.trim() !== "")
}

// rfc 7095 3: keep every tel and email, since a single-slot parse let a fax overwrite the voice
export function parseJCard(entity: RDAPEntity, depth = 0): ParsedContact {
  const contact: ParsedContact = {
    handle: entity.handle,
    roles: entity.roles ?? [],
    emails: [],
    phones: [],
    withheld: false,
    depth,
  }

  for (const [property, params, , value] of entity.vcardArray?.[1] ?? []) {
    const all = textOf(value)
    const shown = all.filter((part) => !PLACEHOLDER.test(part))
    if (shown.length < all.length) contact.withheld = true
    if (property === "adr") {
      // rfc 6350 6.3.1: adr is a 7-component structured value, in order
      const label = textOf(params?.label).flatMap((text) => text.split(/\s*\n\s*/))
      const parts = shown.length > 0 ? shown : label.filter((part) => !PLACEHOLDER.test(part))
      if (parts.length > 0) contact.address ??= parts.join(", ")
      continue
    }
    if (shown.length === 0) continue
    switch (property) {
      case "kind":
        contact.kind ??= shown[0]
        break
      case "fn":
        contact.name ??= shown.join(" ")
        break
      case "org":
        contact.organization ??= shown.join(" ")
        break
      case "email":
        shown.forEach((text) => addEmail(contact, text))
        break
      case "tel":
        contact.phones.push(...shown.map((phone) => phone.replace(/^tel:/i, "")))
        break
      // rfc 8605 2.1: a mailbox or a web page
      case "contact-uri":
        shown.forEach((text) => addEmail(contact, text))
        break
    }
  }
  contact.emails = [...new Set(contact.emails)]
  contact.phones = [...new Set(contact.phones)]
  return contact
}

// rfc 9083 5.1: an entity may embed entities, and the registrar's abuse contact usually sits one level down
export function flattenEntities(entities: RDAPEntity[] | undefined, depth = 0): ParsedContact[] {
  if (!entities || depth > 4) return []
  return entities.flatMap((entity) => [
    parseJCard(entity, depth),
    ...flattenEntities(entity.entities, depth + 1),
  ])
}

export const contactName = (contact: ParsedContact | undefined): string | undefined =>
  contact?.organization ?? contact?.name

const reachable = (contact: ParsedContact) =>
  Boolean(contact.emails.length || contact.phones.length || contact.url || contact.address)

const overlap = (a: readonly string[], b: readonly string[]) => a.some((item) => b.includes(item))

const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])]

function sameParty(a: ParsedContact, b: ParsedContact): boolean {
  if (overlap(a.roles, b.roles)) {
    return overlap(a.emails, b.emails) || overlap(a.phones, b.phones)
  }
  return (
    a.name === b.name &&
    a.organization === b.organization &&
    a.emails.join() === b.emails.join() &&
    a.phones.join() === b.phones.join() &&
    // each contact can have a form of its own, and nothing else to tell them apart
    (a.emails.length > 0 || !a.url || !b.url || a.url === b.url)
  )
}

// one entry per party: a record repeats the same one under several roles and at several depths,
// and names people it gives no way to reach
export function distinctContacts(contacts: readonly ParsedContact[]): ParsedContact[] {
  const parties: ParsedContact[] = []
  for (const contact of contacts) {
    const named = contactName(contact) && contact.kind !== "individual" && contact.depth === 0
    if (!reachable(contact) && !(named && overlap(contact.roles, ["registrant", "registrar"]))) {
      continue
    }
    const at = parties.findIndex((party) => sameParty(party, contact))
    if (at < 0) {
      parties.push(contact)
      continue
    }
    const seen = parties[at]
    parties[at] = {
      ...contact,
      ...seen,
      name: seen.name ?? contact.name,
      organization: seen.organization ?? contact.organization,
      url: seen.url ?? contact.url,
      address: seen.address ?? contact.address,
      emails: union(seen.emails, contact.emails),
      phones: union(seen.phones, contact.phones),
      roles: union(seen.roles, contact.roles),
    }
  }
  return parties
}

// ripe lists the maintainer object as a registrant too, so a real organisation goes first
export function findHolder(contacts: readonly ParsedContact[]): ParsedContact | undefined {
  const holders = contacts.filter(
    (contact) => contact.roles.includes("registrant") && contactName(contact)
  )
  return holders.find((contact) => contact.kind === "org") ?? holders[0]
}

export function abuseEmails(contacts: readonly ParsedContact[]): string[] {
  const abuse = contacts.filter((contact) => contact.roles.includes("abuse"))
  return [...new Set(abuse.flatMap((contact) => contact.emails))]
}

// an empty contact list beside a redaction block means "not published", not "does not exist"
export function redactedFieldNames(response: { redacted?: RDAPRedaction[] }): string[] {
  const names = (response.redacted ?? [])
    .map((entry) => entry.name?.description ?? entry.name?.type ?? "")
    // a withheld registry id tells nobody anything
    .filter((name) => name && !/\bID$/.test(name))
  return [...new Set(names)]
}

// servers without rfc 9537 leave a placeholder in the contact instead of a list of names
export function withheldFields(
  response: { redacted?: RDAPRedaction[] },
  contacts: readonly ParsedContact[]
): string[] {
  const declared = redactedFieldNames(response)
  if (declared.length > 0) return declared
  const roles = contacts.filter((contact) => contact.withheld).flatMap((contact) => contact.roles)
  return [...new Set(roles)].map(
    (role) => `${role.charAt(0).toUpperCase()}${role.slice(1)} contact details`
  )
}

export function eventDate(events: RDAPEvent[] | undefined, ...actions: string[]) {
  for (const action of actions) {
    const found = events?.find((event) => event.eventAction.toLowerCase() === action)?.eventDate
    if (found && !Number.isNaN(Date.parse(found))) return found
  }
  return undefined
}

// a thin registry points at the registrar's own server for the rest of the record
export function registrarLink(response: RDAPDomainResponse): string | undefined {
  return response.links?.find(
    (link) => link.rel === "related" && /^https:\/\/.+\/domain\//i.test(link.href ?? "")
  )?.href
}

// rfc 9083 6: an error body is { errorCode, title, description[] }
export function rdapErrorText(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined
  const { title, description } = body as { title?: unknown; description?: unknown }
  const parts = [title, ...(Array.isArray(description) ? description : [])]
  return parts.filter((part) => typeof part === "string" && part).join(": ") || undefined
}

// some servers send the epp camelCase spelling instead of the rdap value
export function normalizeStatus(status: string): string {
  return status
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
}

// problem: the name does not work or is about to be lost. watch: something is under way
export type StatusTone = "ok" | "lock" | "watch" | "problem" | "neutral"

export interface StatusMeaning {
  code: string
  tone: StatusTone
  meaning: string
}

const STATUS: Record<string, [StatusTone, string]> = {
  active: ["ok", "Registered, with no holds."],
  ok: ["ok", "Registered, with no holds or locks."],
  // the words single registries use for the same thing
  connect: ["ok", "Registered and set up in DNS."],
  connected: ["ok", "Registered and set up in DNS."],
  delegated: ["ok", "Registered and set up in DNS."],
  published: ["ok", "Registered and set up in DNS."],
  registered: ["ok", "Registered."],
  "not available": ["ok", "Registered, so nobody else can take it."],
  verified: ["ok", "The registrant's identity has been checked."],
  "agent change locked": [
    "lock",
    "It cannot be moved to another registrar until this lock is lifted.",
  ],
  "domain transfer locked": ["lock", "It cannot get a new holder until this lock is lifted."],
  validated: ["ok", "The registrant's identity has been checked."],
  inactive: ["problem", "Registered, but no name servers are set, so nothing on it resolves."],
  "client hold": [
    "problem",
    "The registrar has taken it out of DNS, usually over payment, a failed contact check or a dispute.",
  ],
  "server hold": ["problem", "The registry has taken it out of DNS, often for legal reasons."],
  "redemption period": [
    "problem",
    "Deleted, but the last owner can still get it back for a fee, usually for 30 days.",
  ],
  "pending delete": [
    "problem",
    "Deleted, and can no longer be renewed. It is released within about 5 days, unless a redemption or restore status stands beside it.",
  ],
  "pending restore": ["watch", "The last owner has asked for it back after deletion."],
  removed: ["problem", "The registration has been removed."],
  revoked: ["problem", "The registration has been revoked."],
  "add period": ["neutral", "Registered in the last few days."],
  "auto renew period": [
    "watch",
    "Renewed automatically at expiry. The registrar can still undo that for up to 45 days.",
  ],
  "renew period": ["neutral", "Renewed in the last few days."],
  "transfer period": ["neutral", "Moved to another registrar in the last few days."],
  "pending create": ["watch", "The registration is still being processed."],
  "pending renew": ["watch", "A renewal is being processed."],
  "pending transfer": ["watch", "A move to another registrar is under way."],
  "pending update": ["watch", "A change is being processed."],
  locked: ["lock", "Changes are blocked until it is unlocked."],
  obscured: ["neutral", "Some of the registration data has been altered for privacy."],
  private: ["neutral", "The registration data is not public."],
  proxy: ["neutral", "Registered through a privacy or proxy service."],
  associated: ["neutral", "In use by another registry object."],
  administrative: ["neutral", "Held by the registry for its own use."],
  reserved: ["neutral", "Held back by the registry."],
}

const LOCKS: Record<string, string> = {
  transfer: "It cannot be moved to another registrar until this lock is lifted.",
  delete: "It cannot be deleted until this lock is lifted.",
  update: "Its records cannot be changed until this lock is lifted.",
  renew: "It cannot be renewed until this lock is lifted.",
}

export function explainStatus(status: string): StatusMeaning {
  const code = normalizeStatus(status)
  const known = STATUS[code]
  if (known) return { code, tone: known[0], meaning: known[1] }
  const lock = /^(?:(client|server) )?(transfer|delete|update|renew) prohibited$/.exec(code)
  if (lock) {
    const by = lock[1] && `Set by the ${lock[1] === "client" ? "registrar" : "registry"}. `
    // the one lock that hurts the owner
    const tone = lock[2] === "renew" ? "watch" : "lock"
    return { code, tone, meaning: `${by ?? ""}${LOCKS[lock[2]]}` }
  }
  return { code, tone: "neutral", meaning: "No standard meaning is defined for this code." }
}
