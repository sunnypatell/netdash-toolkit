import { fromBase64, parseDer, TAG } from "@/lib/x509/der"
import { readPublicKey, readRsaPublicKey } from "@/lib/x509/keys"
import type { Ask } from "./dns"
import { readTags, tagValue } from "./tags"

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

export function isDkim(text: string): boolean {
  const tags = readTags(text)
  const version = tagValue(tags, "v")
  return tagValue(tags, "p") !== undefined && (version === undefined || version === "DKIM1")
}

export function readDkim(selector: string, record: string, alias: string | null = null): DkimKey {
  const tags = readTags(record)
  const problems: string[] = []
  const notes: string[] = []
  const type = (tagValue(tags, "k") ?? "rsa").toLowerCase()
  const flags = (tagValue(tags, "t") ?? "").split(":").map((flag) => flag.trim())
  const revoked = tagValue(tags, "p") === ""
  const key = fromBase64(tagValue(tags, "p") ?? "")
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
  return { selector, record, alias, type, bits, revoked, testing, problems, notes }
}

export interface DkimReport {
  keys: DkimKey[]
  // selectors that point at a provider name with no key behind it
  broken: { selector: string; alias: string }[]
  tried: number
  // selectors whose lookup did not answer
  unanswered: string[]
  // the selectors the visitor named, and those of them that have no key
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

  const wild = control.ok && control.exists
  const wildText = control.ok ? control.values.find(isDkim) : undefined
  const keys: DkimKey[] = []
  const broken: DkimReport["broken"] = []
  const unanswered: string[] = []
  answers.forEach((answer, at) => {
    const selector = selectors[at]
    if (!answer.ok) return unanswered.push(selector)
    const record = answer.values.find(isDkim)
    if (record && record !== wildText) return keys.push(readDkim(selector, record, answer.alias))
    if (!record && answer.alias && !(control.ok && control.alias)) {
      broken.push({ selector, alias: answer.alias })
    }
  })

  const explained = keys.length > 0 || broken.length > 0
  const own = parent.ok && parent.values.length > 0

  return {
    keys,
    broken,
    tried: selectors.length,
    unanswered,
    named: [...asked],
    absent: asked.filter(
      (selector) =>
        !unanswered.includes(selector) &&
        !keys.some((key) => key.selector === selector) &&
        !broken.some((entry) => entry.selector === selector)
    ),
    wildcard: wildText ? readDkim("*", wildText, control.ok ? control.alias : null) : null,
    hidden:
      !parent.ok || !control.ok || wild
        ? "unknown"
        : !parent.exists
          ? "no"
          : explained || own
            ? "unknown"
            : "yes",
  }
}
