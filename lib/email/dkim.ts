import { fromBase64, parseDer, TAG } from "@/lib/x509/der"
import { readPublicKey, readRsaPublicKey } from "@/lib/x509/keys"
import type { Ask, Lookup } from "./dns"
import { hasSpecial, readTags, spoiledTags, tagValue, trim, withoutSpecial } from "./tags"

export const COMMON_SELECTORS =
  `default google selector1 selector2 s1 s2 s3 k1 k2 k3 mail dkim email smtp key1 key2 mx
   mandrill mxvault smtpapi krs m1 pm resend mailjet brevo1 brevo2 mte1 scph0316 sig1
   protonmail protonmail2 protonmail3 fm1 fm2 fm3 zoho zmail zendesk1 zendesk2 hs1 hs2 sm dk
   everlytickey1 everlytickey2 cf2024-1 amazonses mailgun mg pic ctct1 ctct2
   20210112 20221208 20230601 20251104`.split(/\s+/)

// a name nobody publishes a key under, so an answer for it means a wildcard answers for everything
const CONTROL = "no-such-selector-7f3a"

export interface DkimKey {
  selector: string
  record: string
  // more text under the same name, where the rfc allows one record
  others: string[]
  // the provider name a cname hands the key to
  alias: string | null
  type: string
  bits: number | null
  revoked: boolean
  testing: boolean
  problems: string[]
  notes: string[]
}

// dkim asks for the key in its spki wrapper, and some publish the bare pkcs#1 form
export function rsaKeyBits(der: Uint8Array): number | null {
  try {
    const node = parseDer(der)
    const key = node.children[0]?.tag === TAG.integer ? readRsaPublicKey(node) : readPublicKey(node)
    return key.type === "RSA" ? key.bits : null
  } catch {
    return null
  }
}

// why receivers find no key in a text
export function noKeyReason(text: string): string | null {
  const tags = readTags(text)
  const isOther = (tagValue(tags, "v") ?? "DKIM1") !== "DKIM1"
  if (!isOther && tagValue(tags, "p") !== undefined) return null
  if (hasSpecial(text) && noKeyReason(withoutSpecial(text)) === null) {
    return spoiledTags(tags.filter(({ name }) => /^[vp]$/.test(withoutSpecial(name))))[0]
  }
  if (isOther) return "It has to start with v=DKIM1 and a semicolon"
  return tagValue(tags, "P") === undefined
    ? "It has no p= tag, which is where the key goes"
    : "The key stands behind a capital P=, and receivers look for a small p="
}

// rfc 6376 sections 3.2 and 6.1.2: one mistake in the list, and receivers have to ignore all of it
function listFaults(record: string): string[] {
  const spoiled = spoiledTags(readTags(record))
  if (spoiled.length > 0) return spoiled
  const odd = /[^\x20-\x7e\t\r\n]/u.exec(record)?.[0]
  if (odd) {
    const what = hasSpecial(odd) ? "a special space" : odd
    return [`The record holds ${what}, and only plain ASCII characters may stand in it`]
  }
  const parts = record.split(";").map(trim)
  if (parts.at(-1) === "") parts.pop()
  const names = parts.map((part) => /^([a-z]\w*)[ \t\r\n]*=/i.exec(part)?.[1])
  const loose = parts[names.indexOf(undefined)]
  if (loose === "") return ["Two semicolons follow each other with nothing between them"]
  if (loose) {
    const [name, value] = loose.split("=")
    const fault = value === undefined ? "has no = sign, so it is no tag" : "is no name for a tag"
    return [`${trim(name).slice(0, 30)} ${fault}`]
  }
  const twice = names.find((name, at) => names.indexOf(name) !== at)
  return twice ? [`${twice}= appears more than once`] : []
}

export const isDkim = (text: string) => noKeyReason(text) === null

export function readDkim(
  selector: string,
  record: string,
  alias: string | null = null,
  others: string[] = []
): DkimKey {
  const tags = readTags(withoutSpecial(record))
  const problems = listFaults(record)
  const notes: string[] = []
  const type = (tagValue(tags, "k") ?? "rsa").toLowerCase()
  const flags = (tagValue(tags, "t") ?? "").split(":").map((flag) => flag.trim())
  const encoded = tagValue(tags, "p") ?? ""
  const revoked = encoded === ""
  // the url-safe alphabet is no base64 to a receiver
  const key = /[-_]/.test(encoded) ? null : fromBase64(encoded)
  let bits: number | null = null

  if (tagValue(tags, "v") !== undefined && tags[0].name !== "v") {
    problems.push("v=DKIM1 has to be the first tag")
  }
  if (!revoked && !key) problems.push("The key in p= is not valid base64")
  if (key && type === "rsa") {
    bits = rsaKeyBits(key)
    if (bits === null) problems.push("The key in p= cannot be read as an RSA key")
    else if (bits < 1024)
      problems.push(`The key has ${bits} bits, and receivers ignore keys under 1024`)
    else if (bits < 2048) notes.push(`The key has ${bits} bits. 2048 is the size to use now`)
  } else if (key && type === "ed25519") {
    if (key.length === 32) bits = 256
    else problems.push(`An Ed25519 key is 32 bytes, this one is ${key.length}`)
    notes.push("Many receivers cannot check Ed25519 yet, so keep an RSA key next to it")
  } else if (key) {
    problems.push(`k=${type} is not a key type receivers know`)
  }

  const testing = flags.includes("y")
  if (testing)
    notes.push("Marked as testing with t=y, so receivers may treat signed mail as unsigned")
  const services = tagValue(tags, "s")
  if (services && !services.split(":").some((part) => ["*", "email"].includes(part.trim()))) {
    problems.push(`s=${services} does not include email`)
  }
  const hashes = tagValue(tags, "h")
  if (hashes && !hashes.split(":").some((part) => part.trim() === "sha256")) {
    problems.push("Only SHA-1 signatures are allowed, and receivers no longer accept them")
  }
  return { selector, record, others, alias, type, bits, revoked, testing, problems, notes }
}

// receivers may take any of several records, so the best one speaks for the selector
function keyIn(selector: string, texts: string[], alias: string | null): DkimKey | undefined {
  const rank = ({ revoked, problems }: DkimKey) => (revoked ? 2 : problems.length > 0 ? 1 : 0)
  return texts
    .filter(isDkim)
    .map((text) =>
      readDkim(
        selector,
        text,
        alias,
        texts.filter((other) => other !== text)
      )
    )
    .sort((a, b) => rank(a) - rank(b) || a.record.localeCompare(b.record))[0]
}

export interface DkimReport {
  keys: DkimKey[]
  // selectors that point at a provider name with no key behind it, or hold texts that are no key
  broken: { selector: string; alias: string | null; texts: string[] }[]
  // selectors without a key at a provider that holds one under another selector
  spare: { selector: string; alias: string; beside: string }[]
  tried: number
  // selectors whose lookup did not answer
  unanswered: string[]
  // the selectors the visitor named, and those of them that hold no key, not even by wildcard
  named: string[]
  absent: string[]
  // one record that answers for every selector
  wildcard: DkimKey | null
  // whether names exist under _domainkey that nothing found here explains
  hidden: "yes" | "no" | "unknown"
}

export async function probeDkim(
  domain: string,
  ask: Ask,
  asked: readonly string[] = []
): Promise<DkimReport> {
  const selectors = [...new Set([...asked, ...COMMON_SELECTORS])]
  const base = `_domainkey.${domain}`
  const [parent, control, ...answers] = await Promise.all([
    ask(base, "TXT"),
    ask(`${CONTROL}.${base}`, "TXT"),
    ...selectors.map((selector) => ask(`${selector}.${base}`, "TXT")),
  ])

  // no key is hosted at the domain itself, so that is a wildcard, which some of its servers can miss
  const isWildcard = (answer: Lookup) =>
    answer.ok && answer.alias !== null && `.${domain}`.endsWith(`.${answer.alias}`)
  const wild = (control.ok && control.exists) || [parent, ...answers].some(isWildcard)
  const wildTexts = control.ok ? control.values : []
  const keys: DkimKey[] = []
  const broken: DkimReport["broken"] = []
  const unanswered: string[] = []
  const absent: string[] = []
  answers.forEach((answer, at) => {
    const selector = selectors[at]
    if (!answer.ok) return unanswered.push(selector)
    const { alias, values } = answer
    const key = keyIn(selector, values, alias)
    // the wildcard is listed once, not under every selector it answers for
    const isOwn = values.some((text) => !wildTexts.includes(text))
    const isWild = isWildcard(answer)
    if (key) {
      if (isOwn) keys.push(key)
    } else if (isOwn && control.ok && !isWild) {
      broken.push({ selector, alias, texts: values })
    } else if (alias && !(control.ok && control.alias) && !isWild) {
      broken.push({ selector, alias, texts: [] })
    } else if (asked.includes(selector)) absent.push(selector)
  })

  // microsoft 365 publishes the key of its second selector only when it changes keys
  const spare = broken.flatMap(({ selector, alias, texts }) => {
    if (!alias || texts.length > 0 || asked.includes(selector)) return []
    const at = (name: string | null) => name?.slice(name.indexOf("."))
    const beside = keys.find((key) => !key.revoked && at(key.alias) === at(alias))?.selector
    return beside ? { selector, alias, beside } : []
  })

  const explained = keys.length > 0 || broken.length > 0
  const own = parent.ok && parent.values.length > 0

  return {
    keys,
    broken: broken.filter(({ selector }) => !spare.some((entry) => entry.selector === selector)),
    spare,
    tried: selectors.length,
    unanswered,
    named: [...asked],
    absent,
    wildcard: keyIn("*", wildTexts, control.ok ? control.alias : null) ?? null,
    hidden:
      !parent.ok || !control.ok || wild || explained || own
        ? "unknown"
        : parent.exists
          ? "yes"
          : "no",
  }
}

// what receivers find under a selector: its own key, or the wildcard that answers for it
export function keyUnder(report: DkimReport, selector: string): DkimKey | null {
  const own = report.keys.find((key) => key.selector === selector)
  const other = [
    ...report.absent,
    ...report.unanswered,
    ...report.broken.map((entry) => entry.selector),
  ]
  return own ?? (other.includes(selector) ? null : report.wildcard)
}
