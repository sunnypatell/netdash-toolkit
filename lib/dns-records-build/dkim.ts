import { readDkim } from "@/lib/email/dkim"
import { readTags, tagValue, withoutSpecial } from "@/lib/email/tags"
import { decodeText, toPem } from "@/lib/x509/decode"
import { fromBase64, parseDer, readBitString, toBase64 } from "@/lib/x509/der"
import type { Draft, Problem } from "./record"

export type DkimAlgorithm = "rsa" | "ed25519"

export interface DkimState {
  selector: string
  algorithm: DkimAlgorithm
  // base64, as it goes into p=
  publicKey: string
  testing: boolean
  strict: boolean
}

export const DKIM_START: DkimState = {
  selector: "mail",
  algorithm: "rsa",
  publicKey: "",
  testing: false,
  strict: false,
}

export interface KeyPair {
  algorithm: DkimAlgorithm
  publicKey: string
  // pkcs#8 pem, what opendkim, rspamd and openssl read
  privateKey: string
}

// made by the browser's own web crypto, so the private key exists only on this page
export async function createKeyPair(algorithm: DkimAlgorithm): Promise<KeyPair> {
  const params =
    algorithm === "rsa"
      ? {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        }
      : { name: "Ed25519" }
  const pair = (await crypto.subtle.generateKey(params, true, ["sign", "verify"])) as CryptoKeyPair
  const [spki, pkcs8, raw] = await Promise.all([
    crypto.subtle.exportKey("spki", pair.publicKey),
    crypto.subtle.exportKey("pkcs8", pair.privateKey),
    // dkim wants the bare 32 bytes of an ed25519 key (rfc 8463)
    algorithm === "ed25519" ? crypto.subtle.exportKey("raw", pair.publicKey) : null,
  ])
  return {
    algorithm,
    publicKey: toBase64(new Uint8Array(raw ?? spki)),
    privateKey: toPem("PRIVATE KEY", new Uint8Array(pkcs8)),
  }
}

// a public key file, bare base64, or the text of an existing record
export function readKeyText(
  text: string
): { algorithm: DkimAlgorithm; publicKey: string } | { error: string } {
  const joined = withoutSpecial(text.replace(/"\s*"/g, "").replace(/"/g, ""))
  if (/(?:^|[;\s])p\s*=/.test(joined)) {
    const tags = readTags(joined.slice(joined.search(/\b[vkp]\s*=/)))
    const publicKey = (tagValue(tags, "p") ?? "").replace(/\s+/g, "")
    if (!fromBase64(publicKey)) return { error: "The p= part of that record is not valid base64" }
    return { algorithm: tagValue(tags, "k") === "ed25519" ? "ed25519" : "rsa", publicKey }
  }
  const bare = fromBase64(text)
  if (bare?.length === 32) return { algorithm: "ed25519", publicKey: toBase64(bare) }
  const [found] = decodeText(text)
  if (found?.kind === "private-key") {
    return { error: "That is a private key. Keep it secret, and paste the public one" }
  }
  if (found?.kind === "public-key") {
    const { type, spki } = found.key
    if (type === "RSA") return { algorithm: "rsa", publicKey: toBase64(spki) }
    if (type === "Ed25519") {
      const { bytes } = readBitString(parseDer(spki).children[1])
      return { algorithm: "ed25519", publicKey: toBase64(bytes) }
    }
    return { error: `DKIM uses RSA and Ed25519 keys, and this is ${found.key.label}` }
  }
  return { error: "Paste the block that starts with BEGIN PUBLIC KEY, or an existing DKIM record" }
}

// a published record holds its flags beside the key, and both come along
export function readDkimRecord(
  text: string
): Pick<DkimState, "algorithm" | "publicKey" | "testing" | "strict"> | null {
  const key = readKeyText(text)
  if ("error" in key) return null
  const flags = (tagValue(readTags(withoutSpecial(text)), "t") ?? "")
    .split(":")
    .map((flag) => flag.trim())
  return { ...key, testing: flags.includes("y"), strict: flags.includes("s") }
}

export function buildDkim(state: DkimState, domain: string): Draft {
  const { selector, algorithm, publicKey } = state
  const problems: Problem[] = []
  if (!/^(?!-)[a-z0-9_-]{1,63}(?:\.[a-z0-9_-]{1,63})*$/i.test(selector)) {
    problems.push({
      level: "error",
      text: "The selector is one short name of letters, digits and hyphens, such as mail or s2026",
      field: "selector",
    })
  }
  const flags = [...(state.testing ? ["y"] : []), ...(state.strict ? ["s"] : [])].join(":")
  const parts = [
    { text: "v=DKIM1", meaning: "Marks this text as a DKIM key. It has to come first." },
    {
      text: `k=${algorithm}`,
      meaning:
        algorithm === "rsa" ? "An RSA key, which every receiver can check." : "An Ed25519 key.",
    },
    ...(flags
      ? [
          {
            text: `t=${flags}`,
            meaning: [
              state.testing ? "Testing: receivers may treat signed mail as unsigned." : "",
              state.strict ? "The signature must name this exact domain, not one under it." : "",
            ]
              .filter(Boolean)
              .join(" "),
          },
        ]
      : []),
    {
      text: publicKey ? `p=${publicKey.slice(0, 16)}...` : "p=",
      meaning: publicKey
        ? "The public key. Receivers check signatures with it, and it is safe to publish."
        : "The public key goes here.",
    },
  ]
  const value = `v=DKIM1; k=${algorithm}; ${flags ? `t=${flags}; ` : ""}p=${publicKey}`
  if (publicKey) {
    const key = readDkim(selector, value)
    problems.push(...key.problems.map((text) => ({ level: "error" as const, text })))
    problems.push(...key.notes.map((text) => ({ level: "note" as const, text })))
  }
  const name = `${selector || "selector"}._domainkey.${domain}`
  return {
    records: publicKey ? [{ name, type: "TXT", value }] : [],
    summary: publicKey
      ? `Receivers use this key to check mail that ${domain} signs with the selector ${selector}.`
      : `Create a key pair, and the record for ${name} appears here.`,
    parts: publicKey ? parts : [],
    problems,
  }
}
