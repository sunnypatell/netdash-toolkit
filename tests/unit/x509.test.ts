import { X509Certificate, createPublicKey, generateKeyPairSync, sign } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { rootCertificates } from "node:tls"
import { describe, expect, it } from "vitest"
import { serverNames, type Certificate, type SigningRequest } from "@/lib/x509/certificate"
import { buildChains, chainFindings, isInOrder, matchFindings, signsItself } from "@/lib/x509/chain"
import { certificatePem, decodeText, fileToText, toPem, type Decoded } from "@/lib/x509/decode"
import { encodeDer, encodeOid, fromBase64, parseDer, readTime } from "@/lib/x509/der"
import {
  certificateFindings,
  certificateSentence,
  lifetimeFinding,
  lifetimeLimit,
  requestFindings,
} from "@/lib/x509/inspect"
import { publicKeyOf, type PrivateKey } from "@/lib/x509/keys"
import { coversHost, listNames } from "@/lib/x509/names"
import { fingerprintsOf, verifySignature } from "@/lib/x509/verify"
import { analyse } from "@/components/tools/certificate-decoder/analysis"

// made with openssl 3.5; github.pem is the certificate github.com served in december 2026
const pem = (name: string) =>
  readFileSync(join(process.cwd(), "tests/fixtures/x509", name), "utf8").replaceAll("\r\n", "\n")

const one = <T extends Decoded>(text: string) => {
  const items = decodeText(text)
  expect(items).toHaveLength(1)
  return items[0] as T
}
const cert = (name: string) => one<Certificate>(pem(name))
const NOW = Date.UTC(2026, 11, 24)
const ids = (findings: { id: string }[]) => findings.map(({ id }) => id)

describe("der", () => {
  const bytes = (...values: number[]) => Uint8Array.from(values)

  it("refuses what der forbids instead of guessing", () => {
    expect(() => parseDer(bytes(0x30, 0x80, 0, 0))).toThrow(/open-ended/)
    expect(() => parseDer(bytes(0x04, 0x81, 0x01, 0xff))).toThrow(/long way/)
    expect(() => parseDer(bytes(0x04, 0x82, 0x00, 0x90))).toThrow(/long way/)
    expect(() => parseDer(bytes(0x30, 0x05, 0x02, 0x01))).toThrow(/ends early/)
    expect(() => parseDer(bytes(0x02, 0x01, 0x01, 0x00))).toThrow(/extra data/)
    expect(() => parseDer(bytes(0x1f, 0x81, 0x01, 0x00))).toThrow(/tag/)
  })

  it("stops at a nesting bomb", () => {
    let nested: Uint8Array = bytes(0x05, 0x00)
    for (let i = 0; i < 60; i++) nested = encodeDer(0x30, nested)
    expect(() => parseDer(nested)).toThrow(/nested/)
  })

  it("reads both date forms and refuses impossible ones", () => {
    const time = (tag: number, text: string) =>
      readTime(parseDer(encodeDer(tag, new TextEncoder().encode(text))))
    expect(time(0x17, "491231235959Z")).toBe(Date.UTC(2049, 11, 31, 23, 59, 59))
    expect(time(0x17, "500101000000Z")).toBe(Date.UTC(1950, 0, 1))
    expect(time(0x18, "20500101000000Z")).toBe(Date.UTC(2050, 0, 1))
    expect(() => time(0x17, "260230000000Z")).toThrow(/real date/)
    expect(() => time(0x17, "2601010000Z")).toThrow(/not a date/)
  })
})

describe("certificates agree with node's own parser", () => {
  it.each([
    "leaf.pem",
    "inter.pem",
    "root.pem",
    "expired.pem",
    "weak.pem",
    "ed25519.pem",
    "pss.pem",
    "p521.pem",
    "github.pem",
  ])("%s", async (name) => {
    const mine = cert(name)
    const node = new X509Certificate(pem(name))
    expect(mine.serial.replaceAll(":", "").replace(/^0+/, "")).toBe(
      node.serialNumber.replace(/^0+/, "")
    )
    expect(mine.validFrom).toBe(node.validFromDate.getTime())
    expect(mine.validTo).toBe(node.validToDate.getTime())
    const prints = await fingerprintsOf(mine)
    expect(prints.sha256).toBe(node.fingerprint256)
    expect(prints.sha1).toBe(node.fingerprint)
    expect(Buffer.from(mine.key.spki)).toEqual(
      node.publicKey.export({ type: "spki", format: "der" })
    )
    expect(mine.extensions.ca?.isCa ?? false).toBe(node.ca)
    expect(certificatePem(mine)).toBe(pem(name))
  })

  it("reads every kind of name and extension", () => {
    const leaf = cert("leaf.pem")
    expect(leaf.version).toBe(3)
    expect(leaf.subject.text).toBe("CN=www.example.com")
    expect(leaf.issuer.text).toBe("C=CA, O=Example Trust, CN=Example Issuing CA")
    expect(leaf.key.label).toBe("EC P-256")
    expect(leaf.signatureAlgorithm.name).toBe("SHA-384 with ECDSA")
    expect(leaf.extensions.names).toEqual([
      { kind: "dns", value: "www.example.com" },
      { kind: "dns", value: "*.example.com" },
      { kind: "ip", value: "192.0.2.7" },
      { kind: "ip", value: "2001:db8::7" },
      { kind: "email", value: "ops@example.com" },
      { kind: "uri", value: "https://example.com/id" },
    ])
    expect(leaf.extensions).toMatchObject({
      ca: { isCa: false },
      keyUsage: ["Digital signature"],
      purposes: ["TLS server"],
      policies: [
        { oid: "2.23.140.1.2.1", name: "Domain validated" },
        { oid: "1.2.3.4", name: undefined },
      ],
      ocsp: ["http://ocsp.example.com"],
      issuerUrls: ["http://ca.example.com/issuing.cer"],
      crl: ["http://crl.example.com/issuing.crl"],
      mustStaple: true,
    })
    expect(leaf.extensions.list.every(({ readable }) => readable)).toBe(true)
    const inter = cert("inter.pem")
    expect(leaf.extensions.authorityKeyId).toBe(inter.extensions.subjectKeyId)
    expect(inter.extensions).toMatchObject({
      ca: { isCa: true, pathLength: 0 },
      keyUsage: ["Digital signature", "Certificate signing", "CRL signing"],
      permitted: [
        { kind: "dns", value: "example.com" },
        { kind: "ip", value: "192.0.2.0/24" },
        { kind: "ip", value: "2001:db8::/32" },
      ],
    })
  })

  it("keeps utf-8 names intact", () => {
    const { subject } = cert("ed25519.pem")
    expect(subject.text).toBe("C=DE, O=株式会社例, CN=Müller & Söhne")
  })

  it("reads the timestamps a public ca embeds", () => {
    const { extensions } = cert("github.pem")
    expect(extensions.timestamps).toHaveLength(2)
    for (const { at, log } of extensions.timestamps ?? []) {
      expect(new Date(at).toISOString()).toMatch(/^2026-10-30T/)
      expect(log).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe("signatures", () => {
  it("verifies rsa, pss, ecdsa on three curves and ed25519", async () => {
    const root = cert("root.pem")
    const inter = cert("inter.pem")
    expect(await verifySignature(cert("leaf.pem"), inter.key)).toBe("valid")
    expect(await verifySignature(inter, root.key)).toBe("valid")
    expect(await verifySignature(cert("weak.pem"), root.key)).toBe("valid")
    for (const name of ["root.pem", "pss.pem", "p521.pem", "ed25519.pem"]) {
      const self = cert(name)
      expect(await verifySignature(self, self.key), name).toBe("valid")
    }
    const request = one<SigningRequest>(pem("request.pem"))
    expect(await verifySignature(request, request.key)).toBe("valid")
  })

  it("catches a changed byte and the wrong issuer", async () => {
    const leaf = cert("leaf.pem")
    const tbs = leaf.tbs.slice()
    tbs[tbs.length - 1] ^= 1
    expect(await verifySignature({ ...leaf, tbs }, cert("inter.pem").key)).toBe("invalid")
    expect(await verifySignature(cert("inter.pem"), cert("pss.pem").key)).toBe("invalid")
  })

  it("says unchecked, not invalid, for an algorithm it cannot run", async () => {
    const leaf = cert("leaf.pem")
    const signatureAlgorithm = { oid: "1.3.101.113", name: "Ed448", scheme: "other" as const }
    expect(await verifySignature({ ...leaf, signatureAlgorithm }, leaf.key)).toBe("unchecked")
    // openssl accepts it: sha-256 for the message and sha-1 inside the padding
    const mixed = cert("pss-mixed.pem")
    expect(mixed.signatureAlgorithm.name).toBe("SHA-256 with RSA-PSS")
    expect(await verifySignature(mixed, mixed.key)).toBe("unchecked")
  })

  it("says invalid when the key is of a kind that cannot have made it", async () => {
    const keys = [cert("p521.pem").key, cert("ed25519.pem").key]
    for (const key of keys) expect(await verifySignature(cert("leaf.pem"), key)).toBe("invalid")
    const [smallCurve] = decodeText(pem("same-name.pem")) as Certificate[]
    expect(await verifySignature(cert("p521.pem"), smallCurve.key)).toBe("invalid")
  })
})

describe("whatever people paste", () => {
  it("finds every certificate in a noisy log", () => {
    const text = `Certificate chain\n 0 s:CN=www.example.com\n${pem("leaf.pem")}\n 1 s:x\n${pem("inter.pem")}---\nServer certificate`
    expect(decodeText(text).map(({ kind }) => kind)).toEqual(["certificate", "certificate"])
  })

  it("accepts bare base64, hex, json, xml, yaml and kubernetes secrets", () => {
    const body = pem("leaf.pem")
      .replace(/-----.*-----/g, "")
      .trim()
    const flat = body.replace(/\s/g, "")
    const hex = Buffer.from(flat, "base64").toString("hex")
    for (const text of [
      body,
      flat,
      hex,
      hex.toUpperCase().match(/../g)!.join(":"),
      `{"x5c":["${flat}"]}`,
      `<ds:X509Certificate>${body}</ds:X509Certificate>`,
      pem("leaf.pem").replace(/^/gm, "    "),
      JSON.stringify({ cert: pem("leaf.pem") }),
      `data:\n  tls.crt: ${Buffer.from(pem("leaf.pem")).toString("base64")}`,
    ]) {
      expect(one<Certificate>(text).kind, text.slice(0, 40)).toBe("certificate")
    }
  })

  it("reads a list of bare certificates, and one with a word after it", () => {
    // base64 without padding runs into the next line, which used to hide all but one
    const flat = rootCertificates
      .map((text) => text.replace(/-----.*-----|\s/g, ""))
      .filter((text) => !text.endsWith("="))
      .slice(0, 3)
    expect(decodeText(flat.join("\n")).map(({ kind }) => kind)).toEqual(
      flat.map(() => "certificate")
    )
    expect(one(`${flat[0]}\nthank`).kind).toBe("certificate")
  })

  it("reads a quoted mail and a utf-16 file, and gives up quickly on blank lines", () => {
    expect(one(pem("leaf.pem").replace(/^/gm, "> > ")).kind).toBe("certificate")
    const wide = Buffer.from(`\ufeff${pem("leaf.pem")}`, "utf16le")
    expect(one(fileToText(new Uint8Array(wide))).kind).toBe("certificate")
    expect(one("M".repeat(50) + "\n".repeat(300_000) + "!").kind).toBe("unreadable")
  })

  it("opens a pkcs#7 bundle and a dropped der file", () => {
    expect(decodeText(pem("chain.p7b")).map(({ kind }) => kind)).toEqual([
      "certificate",
      "certificate",
      "certificate",
    ])
    const der = fromBase64(pem("leaf.pem").replace(/-----.*-----/g, ""))!
    expect(fileToText(der)).toBe(pem("leaf.pem"))
    expect(fileToText(new TextEncoder().encode(pem("leaf.pem")))).toBe(pem("leaf.pem"))
  })

  it.each([
    ["hello", /BEGIN line/],
    [pem("leaf.pem").slice(0, 300), /END line is missing/],
    ["-----BEGIN CERTIFICATE-----\n!!!!\n-----END CERTIFICATE-----", /not base64/],
    ["-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----", /not a certificate/],
    ["-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n-----END OPENSSH PRIVATE KEY-----", /ssh-keygen/],
    ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIB", /SSH public key/],
  ])("explains %j", (text, reason) => {
    const item = one<Extract<Decoded, { kind: "unreadable" }>>(text)
    expect(item.kind).toBe("unreadable")
    expect(item.reason).toMatch(reason)
  })
})

describe("private keys", () => {
  const pairs = {
    "rsa 2048": generateKeyPairSync("rsa", { modulusLength: 2048 }),
    "p-256": generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
    "p-384": generateKeyPairSync("ec", { namedCurve: "secp384r1" }),
    ed25519: generateKeyPairSync("ed25519"),
  }
  const spkiId = async (text: string) => {
    const item = one<Extract<Decoded, { kind: "public-key" }>>(text)
    return item.key.id
  }

  it.each(Object.entries(pairs))("%s: pkcs#8 leads to its public key", async (_, pair) => {
    const secret = one<PrivateKey>(String(pair.privateKey.export({ type: "pkcs8", format: "pem" })))
    expect(secret).toMatchObject({ kind: "private-key", format: "PKCS#8", encrypted: false })
    expect((await publicKeyOf(secret))?.id).toBe(
      await spkiId(String(pair.publicKey.export({ type: "spki", format: "pem" })))
    )
  })

  it("reads the older pkcs#1 and sec1 forms", async () => {
    const rsa = pairs["rsa 2048"]
    const old = one<PrivateKey>(String(rsa.privateKey.export({ type: "pkcs1", format: "pem" })))
    expect(old).toMatchObject({ format: "PKCS#1", label: "RSA 2048" })
    expect((await publicKeyOf(old))?.id).toBe(
      await spkiId(String(rsa.publicKey.export({ type: "pkcs1", format: "pem" })))
    )
    const ec = one<PrivateKey>(
      String(pairs["p-256"].privateKey.export({ type: "sec1", format: "pem" }))
    )
    expect(ec).toMatchObject({ format: "SEC1", label: "EC P-256" })
  })

  it("works out the public half when the file leaves it out", async () => {
    const pair = pairs["p-256"]
    const full = parseDer(
      new Uint8Array(pair.privateKey.export({ type: "sec1", format: "der" }))
    ).children
    const bare = encodeDer(0x30, full[0].raw, full[1].raw, full[2].raw)
    const secret = one<PrivateKey>(toPem("EC PRIVATE KEY", bare))
    expect(secret.publicKey).toBeNull()
    expect((await publicKeyOf(secret))?.id).toBe(
      await spkiId(String(pair.publicKey.export({ type: "spki", format: "pem" })))
    )
  })

  it("recognises an encrypted key without pretending to read it", async () => {
    const locked = { cipher: "aes-256-cbc", passphrase: "x" }
    const pair = pairs["rsa 2048"].privateKey
    for (const type of ["pkcs8", "pkcs1"] as const) {
      const secret = one<PrivateKey>(String(pair.export({ type, format: "pem", ...locked })))
      expect(secret.encrypted).toBe(true)
      expect(await publicKeyOf(secret)).toBeNull()
    }
  })

  // the smallest certificate node accepts, around a key made for this run
  function issue(
    name: string,
    pair: { publicKey: Parameters<typeof createPublicKey>[0] },
    signer = pairs["p-256"].privateKey
  ) {
    const text = (tag: number, value: string) => encodeDer(tag, new TextEncoder().encode(value))
    const dn = encodeDer(
      0x30,
      encodeDer(0x31, encodeDer(0x30, encodeOid("2.5.4.3"), text(0x0c, name)))
    )
    const algorithm = encodeDer(0x30, encodeOid("1.2.840.10045.4.3.2"))
    const spki = (pair.publicKey as ReturnType<typeof createPublicKey>).export({
      type: "spki",
      format: "der",
    })
    const tbs = encodeDer(
      0x30,
      encodeDer(0x02, Uint8Array.of(5)),
      algorithm,
      dn,
      encodeDer(0x30, text(0x17, "261201000000Z"), text(0x17, "270201000000Z")),
      dn,
      new Uint8Array(spki)
    )
    const signature = sign("sha256", tbs, signer)
    const der = encodeDer(0x30, tbs, algorithm, encodeDer(0x03, Uint8Array.of(0), signature))
    return toPem("CERTIFICATE", der)
  }

  it("matches a key with its certificate and names the odd one out", async () => {
    const mine = issue("mine.example", pairs["p-256"])
    expect(new X509Certificate(mine).subject).toBe("CN=mine.example")
    const key = (name: keyof typeof pairs) =>
      String(pairs[name].privateKey.export({ type: "pkcs8", format: "pem" }))

    const [good] = await matchFindings(decodeText(mine + key("p-256")))
    expect(good).toMatchObject({
      severity: "ok",
      title: "The private key belongs to the certificate for mine.example",
    })
    const [bad] = await matchFindings(decodeText(mine + key("rsa 2048")))
    expect(bad).toMatchObject({ severity: "broken" })
    expect(bad.evidence).toContain("RSA 2048")
    const [other] = await matchFindings(decodeText(mine + pem("request.pem")))
    expect(other.title).toBe(
      "The signing request for shop.example.com does not belong to the certificate for mine.example"
    )
    expect(await matchFindings(decodeText(mine))).toEqual([])
  })

  it("looks for the key's owner everywhere before calling it a stranger", async () => {
    const [old, renewed] = [pairs["p-256"], pairs["p-384"]]
    const key = String(renewed.privateKey.export({ type: "pkcs8", format: "pem" }))
    const items = decodeText(issue("mine.example", old) + key)
    const request = { ...one<SigningRequest>(pem("request.pem")) }
    const secret = items[1] as PrivateKey
    const [found] = await matchFindings([
      secret,
      items[0],
      { ...request, key: (await publicKeyOf(secret))! },
    ])
    expect(found.title).toBe("The private key belongs to the signing request for shop.example.com")
  })
})

describe("the answer for several at once", () => {
  const sentence = async (...names: string[]) =>
    (await analyse(decodeText(names.map(pem).join("\n")), NOW)).sentence

  it("leads with the site, not with whatever was pasted first", async () => {
    expect(await sentence("root.pem", "leaf.pem")).toMatch(
      /^This is a certificate for www.example.com/
    )
    expect(await sentence("inter.pem", "root.pem")).toMatch(/^This is a CA certificate for/)
  })

  it("does not describe one certificate when there are several unrelated ones", async () => {
    expect(await sentence("github.pem", "expired.pem", "p521.pem")).toMatch(
      /^These are 3 certificates with no link between them. The first to end is .*: expired 2,183 days ago/
    )
  })
})

describe("chains", () => {
  const chain = () => [cert("leaf.pem"), cert("inter.pem"), cert("root.pem")]

  it("links leaf to root and accepts the right order", async () => {
    const input = chain()
    const [found, ...rest] = await buildChains(input)
    expect(rest).toEqual([])
    expect(found.complete).toBe(true)
    expect(found.links.map((link) => link.signedByNext)).toEqual(["valid", "valid", undefined])
    expect(isInOrder(found, input)).toBe(true)
    expect(chainFindings([found], input)).toEqual([])
  })

  it("reports a wrong order and still builds the right path", async () => {
    const input = [cert("root.pem"), cert("leaf.pem"), cert("inter.pem")]
    const chains = await buildChains(input)
    expect(chains).toHaveLength(1)
    expect(chains[0].links[0].certificate.subject.text).toBe("CN=www.example.com")
    expect(ids(chainFindings(chains, input))).toEqual(["order"])
  })

  it("names the missing issuer and where to get it", async () => {
    const input = [cert("leaf.pem")]
    const [finding] = chainFindings(await buildChains(input), input)
    expect(finding.title).toContain("Example Trust (Example Issuing CA)")
    expect(finding.evidence).toBe("http://ca.example.com/issuing.cer")
  })

  it("does not accept an issuer that only shares the name", async () => {
    const real = cert("inter.pem")
    const impostor = { ...real, key: cert("p521.pem").key, raw: cert("p521.pem").raw }
    const input = [cert("leaf.pem"), impostor]
    expect(ids(chainFindings(await buildChains(input), input))).toContain("signature-0-0")
  })

  it("tells a server from the ca that shares its name", async () => {
    const [leaf, ca] = decodeText(pem("same-name.pem")) as Certificate[]
    const bare = (item: Certificate) => ({
      ...item,
      extensions: { ...item.extensions, subjectKeyId: undefined, authorityKeyId: undefined },
    })
    for (const input of [
      [leaf, ca],
      [bare(leaf), bare(ca)],
    ]) {
      const [found, ...rest] = await buildChains(input)
      expect(rest).toEqual([])
      expect(found.complete).toBe(true)
      expect(found.links.map((link) => link.signedByNext)).toEqual(["valid", undefined])
    }
    const both = await analyse([leaf, ca], NOW)
    expect(both.sentence).toMatch(/^This is a certificate for localhost, issued by localhost\./)
    expect(ids(both.findings)).toEqual(["chain-ok"])
    const alone = await analyse([leaf], NOW)
    expect(alone.findings.map(({ title }) => title)).toEqual([
      "The issuer of localhost is not here: another certificate with the same name",
    ])
    // a damaged root is still the root
    const root = cert("root.pem")
    expect(await signsItself({ ...root, signature: root.signature.slice().fill(1) })).toBe(true)
  })
})

describe("what is wrong with it", () => {
  it("finds nothing serious in a healthy certificate", () => {
    const severities = certificateFindings(cert("github.pem"), NOW).map(({ severity }) => severity)
    expect(severities).not.toContain("broken")
    expect(severities).not.toContain("risk")
  })

  it("flags expiry, short keys, sha-1, missing names and long lifetimes", () => {
    expect(ids(certificateFindings(cert("expired.pem"), NOW))).toEqual(["dates"])
    const weak = certificateFindings(cert("weak.pem"), NOW)
    expect(ids(weak)).toEqual(["weak-key", "lifetime", "signature", "names"])
    expect(weak.find(({ id }) => id === "lifetime")?.severity).toBe("risk")
    // a root signs itself, so neither its hash nor its lifetime is a problem
    expect(certificateFindings(cert("root.pem"), NOW)).toEqual([])
    const early = certificateFindings(cert("leaf.pem"), Date.UTC(2026, 10, 1))
    expect(early[0].title).toMatch(/^Not valid until 1 Dec 2026/)
  })

  it("applies the lifetime ceiling of the day it was issued", () => {
    expect(lifetimeLimit(Date.UTC(2025, 0, 1))).toBe(398)
    expect(lifetimeLimit(Date.UTC(2026, 11, 1))).toBe(200)
    expect(lifetimeLimit(Date.UTC(2027, 3, 1))).toBe(100)
    expect(lifetimeLimit(Date.UTC(2029, 3, 1))).toBe(47)
    expect(lifetimeLimit(Date.UTC(2015, 0, 1))).toBeNull()
    const validFrom = Date.UTC(2026, 11, 1)
    const until = (days: number) => ({ validFrom, validTo: validFrom + days * 86_400_000 })
    expect(lifetimeFinding(until(200))).toBeNull()
    expect(lifetimeFinding(until(300))?.severity).toBe("improve")
    // apple counts from 1 july 2019, so ten years from january 2019 are still fine there
    const decade = (validFrom: number) =>
      lifetimeFinding({ validFrom, validTo: validFrom + 3650 * 86_400_000 })?.severity
    expect(decade(Date.UTC(2019, 0, 1))).toBe("improve")
    expect(decade(Date.UTC(2020, 0, 1))).toBe("risk")
  })

  it("says when the signature of a request was not checked", async () => {
    const request = one<SigningRequest>(pem("request.pem"))
    const signatureAlgorithm = { ...request.signatureAlgorithm, scheme: "other" as const }
    const { findings } = await analyse([{ ...request, signatureAlgorithm }], NOW)
    expect(findings.find(({ id }) => id === "r0-proof")?.severity).toBe("unknown")
  })

  it("reads a signing request", () => {
    const request = one<SigningRequest>(pem("request.pem"))
    expect(request.subject.text).toBe("O=Example Shop, CN=shop.example.com")
    expect(serverNames(request)).toEqual(["shop.example.com", "www.shop.example.com"])
    expect(ids(requestFindings(request))).toEqual(["challenge"])
  })

  it("offers a command only when it would make the same request with the right name", () => {
    const request = one<SigningRequest>(pem("request.pem"))
    const asking = (subject: Record<string, string>, extensions = {}) => {
      const attributes = Object.entries(subject).map(([label, value]) => ({ label, value }))
      return requestFindings({
        ...request,
        challengePassword: false,
        subject: { ...request.subject, attributes },
        extensions: { ...request.extensions, names: [], ...extensions },
      })
    }
    const command = (subject: Record<string, string>) => asking(subject)[0].fix
    expect(command({ C: "US", O: "Acme Inc", CN: "www.example.com" })).toBe(
      'openssl req -new -key private.key -subj "/C=US/O=Acme Inc/CN=www.example.com" -addext "subjectAltName=DNS:www.example.com" -out request.csr'
    )
    expect(command({ CN: "192.168.1.10" })).toContain('"subjectAltName=IP:192.168.1.10"')
    expect(command({ CN: "2001:db8::10" })).toContain('"subjectAltName=IP:2001:db8::10"')
    expect(command({ CN: "*.example.com" })).toContain('"subjectAltName=DNS:*.example.com"')
    for (const subject of [
      { CN: "Alice Example" },
      { O: "example.com" },
      { CN: "$(whoami)" },
      { O: "a`id`b", CN: "www.example.com" },
      { O: "A/B", CN: "www.example.com" },
    ])
      expect(command(subject as Record<string, string>)).toBeUndefined()
    const mail = [{ kind: "email", value: "alice@example.com" }]
    expect(asking({ CN: "Alice" }, { names: mail })).toEqual([])
    expect(asking({ CN: "a.example" }, { names: mail, purposes: ["TLS server"] })).toMatchObject([
      { title: "It asks for no host name or address" },
    ])
    expect(asking({ CN: "My CA" }, { ca: { isCa: true } })).toEqual([])
    expect(asking({ CN: "laptop" }, { purposes: ["TLS client"] })).toEqual([])
  })

  it("does not call other kinds of name missing", () => {
    const github = cert("github.pem")
    const named = (names: Certificate["extensions"]["names"], purposes?: string[]) =>
      certificateFindings(
        { ...github, extensions: { ...github.extensions, names, purposes } },
        NOW
      ).find(({ id }) => id === "names")
    const mail = [{ kind: "email" as const, value: "alice@example.com" }]
    const title = "It lists no host name or address"
    expect(named([])?.severity).toBe("broken")
    expect(named(mail)).toMatchObject({ severity: "info", title })
    expect(named(mail, ["TLS server"])).toMatchObject({ severity: "broken", title })
    expect(named(mail, ["Email protection"])).toBeUndefined()
    const workload = [{ kind: "uri" as const, value: "spiffe://example.org/web" }]
    expect(named(workload, ["TLS server", "TLS client"])).toMatchObject({ severity: "info", title })
  })

  it("warns of an address that is written as a dns name", () => {
    const github = cert("github.pem")
    const request = one<SigningRequest>(pem("request.pem"))
    const named = (...written: string[]) => {
      const names = written.map((entry) => {
        const [, kind, value] = /^(dns|ip):(.+)$/.exec(entry)!
        return { kind: kind as "dns" | "ip", value }
      })
      const certificate = { ...github, extensions: { ...github.extensions, names } }
      const asked = { ...request, extensions: { ...request.extensions, names } }
      return {
        sentence: certificateSentence(certificate, NOW),
        found: certificateFindings(certificate, NOW).find(({ id }) => id === "address-names"),
        asked: requestFindings(asked).find(({ id }) => id === "address-names"),
      }
    }
    const alone = named("dns:10.1.2.3")
    expect(alone.sentence).toContain("lists 10.1.2.3 as a DNS name, not as an IP address, issued")
    expect(alone.found).toMatchObject({
      severity: "broken",
      title: "It lists 10.1.2.3 as a DNS name, not as an IP address",
    })
    const mixed = named("dns:a.example", "dns:2001:db8::1")
    expect(mixed.sentence).toContain("This is a certificate for a.example, issued")
    expect(mixed.found?.severity).toBe("risk")
    expect(mixed.asked?.fix).toContain('"subjectAltName=DNS:a.example,IP:2001:db8::1"')
    const both = named("dns:10.1.2.3", "ip:10.1.2.3")
    expect(both.sentence).toContain("This is a certificate for 10.1.2.3, issued")
    expect([both.found, both.asked]).toEqual([undefined, undefined])
  })

  it("does not pass over a server certificate because it is a ca too", () => {
    // what openssl req -x509 makes when nothing else is asked for
    const github = cert("github.pem")
    const made = (extensions: Partial<Certificate["extensions"]>, days = 90) =>
      certificateFindings(
        {
          ...github,
          selfIssued: true,
          validTo: github.validFrom + days * 86_400_000,
          extensions: {
            ...github.extensions,
            purposes: undefined,
            ca: { isCa: true },
            ...extensions,
          },
        },
        github.validFrom
      )
    const address = [{ kind: "dns" as const, value: "10.1.2.3" }]
    const found = made({ names: address })
    expect(ids(found)).toEqual(["address-names", "self-signed"])
    expect(found[0].severity).toBe("broken")
    expect(made({ names: address, purposes: ["TLS client"] })).toEqual([])
    expect(made({ names: [] }, 3650)).toEqual([])
    const host = [{ kind: "dns" as const, value: "nas.example" }]
    expect(made({ names: host })).toMatchObject([{ id: "self-signed", severity: "info" }])
    expect(made({ names: host }, 3650)[0].why).toContain("this one is valid for 3,650 days")

    const request = one<SigningRequest>(pem("request.pem"))
    const asked = requestFindings({
      ...request,
      extensions: { ...request.extensions, names: address, ca: { isCa: true } },
    }).find(({ id }) => id === "address-names")
    expect(asked?.severity).toBe("risk")
    expect(asked?.fix).toBeUndefined()
  })

  it("puts who, by whom and how long in one sentence", () => {
    expect(certificateSentence(cert("github.pem"), NOW)).toBe(
      "This is a certificate for github.com and www.github.com, issued by Sectigo Limited (Sectigo Public Server Authentication CA DV E36). Valid for 34 more days, until 27 Jan 2027."
    )
    expect(certificateSentence(cert("expired.pem"), NOW)).toContain(
      "Expired 2,183 days ago, on 1 Jan 2021"
    )
  })
})

describe("host names", () => {
  it("lets a wildcard stand for one label only", () => {
    expect(coversHost(["*.example.com"], "www.example.com")).toBe(true)
    expect(coversHost(["*.example.com"], "WWW.example.com.")).toBe(true)
    expect(coversHost(["*.example.com"], "a.b.example.com")).toBe(false)
    expect(coversHost(["*.example.com"], "example.com")).toBe(false)
    expect(coversHost(["other.com"], "example.com")).toBe(false)
    expect(coversHost([], "example.com")).toBe(false)
  })

  it("compares addresses by value and never with a wildcard", () => {
    expect(coversHost(["2606:4700:4700:0:0:0:0:1111"], "2606:4700:4700::1111")).toBe(true)
    expect(coversHost(["*.0.0.1"], "10.0.0.1")).toBe(false)
  })

  it("lists names the way people say them", () => {
    expect(listNames(["a.com"])).toBe("a.com")
    expect(listNames(["a.com", "b.com"])).toBe("a.com and b.com")
    expect(listNames(["a.com", "b.com", "c.com", "d.com"])).toBe("a.com, b.com and 2 more")
  })
})
