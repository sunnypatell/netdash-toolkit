import { createHash, createHmac, randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  algorithmsOfLength,
  checksumFile,
  compareDigests,
  createHasher,
  digest,
  expectedFor,
  explainMismatch,
  formatDigest,
  HASH_ALGORITHMS,
  HASH_NAMES,
  hashBlob,
  hasHmac,
  mayListChecksums,
  namesToTry,
  parseExpected,
  parseKey,
  readChecksumFile,
  toHex,
  type HashName,
} from "@/lib/hash"

const utf8 = (text: string) => new TextEncoder().encode(text)
const hashText = (name: HashName, text: string) => toHex(digest(name, utf8(text)))

// node speaks openssl's names
const NODE: Record<Exclude<HashName, "CRC32">, string> = {
  "SHA-256": "sha256",
  "SHA-512": "sha512",
  "SHA-384": "sha384",
  "SHA-224": "sha224",
  "SHA3-256": "sha3-256",
  "SHA3-512": "sha3-512",
  "SHA3-384": "sha3-384",
  "SHA3-224": "sha3-224",
  "SHA-1": "sha1",
  MD5: "md5",
}
const KEYED = HASH_NAMES.filter(hasHmac) as Exclude<HashName, "CRC32">[]

describe("published test vectors", () => {
  // fips 180-4, fips 202, rfc 3174 and rfc 1321 for the input "abc"
  it.each<[HashName, string]>([
    ["MD5", "900150983cd24fb0d6963f7d28e17f72"],
    ["SHA-1", "a9993e364706816aba3e25717850c26c9cd0d89d"],
    ["SHA-224", "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7"],
    ["SHA-256", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "SHA-384",
      "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
    ],
    [
      "SHA-512",
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    ],
    ["SHA3-256", "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532"],
  ])("%s of abc", (name, expected) => {
    expect(hashText(name, "abc")).toBe(expected)
  })

  it("crc32 matches the check value every crc catalogue lists", () => {
    expect(hashText("CRC32", "123456789")).toBe("cbf43926")
    expect(hashText("CRC32", "")).toBe("00000000")
  })

  it("hashes the utf-8 bytes of non-ascii text", () => {
    expect(hashText("SHA-256", "café")).toBe(createHash("sha256").update("café").digest("hex"))
    expect(hashText("SHA-256", "café")).not.toBe(
      toHex(digest("SHA-256", new Uint8Array([0x63, 0x61, 0x66, 0xe9])))
    )
  })
})

describe("agreement with openssl", () => {
  // every length around the 64, 128 and sponge block boundaries, where padding goes wrong
  const lengths = [0, 1, 55, 56, 63, 64, 65, 71, 72, 103, 104, 111, 112, 119, 127, 128, 129, 135]
  const inputs = [...lengths, 136, 137, 143, 144, 145, 1000, 65_537].map((n) => randomBytes(n))

  it.each(KEYED)("%s over every block boundary", (name) => {
    for (const input of inputs) {
      expect(toHex(digest(name, input)), `${input.length} bytes`).toBe(
        createHash(NODE[name]).update(input).digest("hex")
      )
    }
  })

  it.each(KEYED)("hmac with %s, for keys shorter and longer than a block", (name) => {
    for (const size of [0, 1, 20, 64, 131, 200]) {
      const key = randomBytes(size)
      expect(toHex(digest(name, utf8("message"), key)), `${size} byte key`).toBe(
        createHmac(NODE[name], key).update("message").digest("hex")
      )
    }
  })

  it.each(HASH_NAMES)("%s gives the same digest however the input is cut up", (name) => {
    const input = randomBytes(5000)
    const whole = toHex(digest(name, input))
    for (const step of [1, 63, 64, 200, 4999]) {
      const hasher = createHasher(name)
      for (let i = 0; i < input.length; i += step) hasher.update(input.subarray(i, i + step))
      expect(toHex(hasher.digest()), `${step} bytes at a time`).toBe(whole)
    }
  })

  it("documents the right width for every algorithm", () => {
    for (const { name, bits } of HASH_ALGORITHMS) {
      expect(digest(name, utf8("x")).length * 8, name).toBe(bits)
    }
  })
})

describe("hashing a file in pieces", () => {
  it("reads more than one slice and reports how far it got", async () => {
    const data = randomBytes(9 * 1024 * 1024 + 7)
    const seen: number[] = []
    const hex = await hashBlob(new Blob([data]), "SHA-1", { onProgress: (n) => seen.push(n) })
    expect(hex).toBe(createHash("sha1").update(data).digest("hex"))
    expect(seen).toEqual([4194304, 8388608, data.length])
  })

  it("hashes an empty file", async () => {
    expect(await hashBlob(new Blob([]), "MD5")).toBe("d41d8cd98f00b204e9800998ecf8427e")
  })

  it("stops when told to", async () => {
    const signal = AbortSignal.abort()
    await expect(hashBlob(new Blob(["abc"]), "MD5", { signal })).rejects.toThrow()
  })
})

describe("reading an expected checksum", () => {
  const sha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  const md5 = "900150983cd24fb0d6963f7d28e17f72"
  const one = (text: string) => {
    const { entries, problem } = parseExpected(text)
    expect(problem).toBeNull()
    expect(entries).toHaveLength(1)
    return entries[0]
  }

  it.each([
    ["bare hex", sha256],
    ["upper case with space around it", `  ${sha256.toUpperCase()} `],
    ["0x", `0x${sha256}`],
    ["colons between bytes", sha256.replace(/(..)(?=.)/g, "$1:")],
    ["spaces between bytes, as old certutil prints", sha256.replace(/(..)(?=.)/g, "$1 ")],
    ["base64", Buffer.from(sha256, "hex").toString("base64")],
  ])("%s", (_label, text) => {
    expect(one(text)).toEqual({ hex: sha256, algorithm: null, file: null })
  })

  it.each([
    ["an image digest", `sha256:${sha256}`],
    ["an integrity attribute", `sha256-${Buffer.from(sha256, "hex").toString("base64")}`],
    ["a label", `SHA-256: ${sha256}`],
    ["a label with a space", `SHA256 ${sha256}`],
  ])("%s names its algorithm", (_label, text) => {
    expect(one(text)).toEqual({ hex: sha256, algorithm: "SHA-256", file: null })
  })

  it.each([
    ["sha256sum", `${sha256}  notes.txt`, null],
    ["sha256sum in binary mode", `${sha256} *notes.txt`, null],
    ["a path", `${sha256}  ./dist/notes.txt`, null],
    ["bsd", `SHA256 (notes.txt) = ${sha256}`, "SHA-256"],
    ["openssl", `SHA2-256(notes.txt)= ${sha256}`, "SHA-256"],
    [
      "certutil",
      `SHA256 hash of C:\\iso\\notes.txt:\r\n${sha256}\r\nCertUtil: -hashfile command completed successfully.`,
      "SHA-256",
    ],
    [
      "get-filehash as a list",
      `Algorithm : SHA256\r\nHash      : ${sha256.toUpperCase()}\r\nPath      : C:\\iso\\notes.txt`,
      "SHA-256",
    ],
    [
      "get-filehash as a table",
      `Algorithm       Hash                      Path\n---------       ----                      ----\nSHA256          ${sha256.toUpperCase()}       C:\\iso\\notes.txt`,
      "SHA-256",
    ],
  ])("%s output names the file", (_label, text, algorithm) => {
    expect(one(text)).toEqual({ hex: sha256, algorithm, file: "notes.txt" })
  })

  it("reads an sfv line as a crc32", () => {
    expect(one("; made by a tool\nnotes.txt CBF43926")).toEqual({
      hex: "cbf43926",
      algorithm: "CRC32",
      file: "notes.txt",
    })
  })

  it("reads a signed checksum file and skips the signature", () => {
    const list = parseExpected(
      `-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\n${sha256}  a.iso\n${md5}  b.iso\n-----BEGIN PGP SIGNATURE-----\n\niQIzBAEBCgAdFiEE\n=abcd\n-----END PGP SIGNATURE-----\n`
    )
    expect(list.problem).toBeNull()
    expect(list.entries.map((entry) => entry.file)).toEqual(["a.iso", "b.iso"])
  })

  it.each([
    ["a heading on a download page", `SHA256 Checksum: ${sha256}`, "SHA-256", null],
    ["the word hash", `MD5 hash: ${md5}`, "MD5", null],
    ["a pip pin", `--hash=sha256:${sha256}`, "SHA-256", null],
    ["an image reference", `nginx@sha256:${sha256}`, "SHA-256", null],
    ["quotes", `"${sha256}"`, null, null],
    ["a name, then the digest", `notes.txt: ${sha256}`, null, "notes.txt"],
    ["a table row", `notes.tar.xz\tSource release\t26.1 MB\t${md5}\tSIG`, null, "notes.tar.xz"],
  ])("finds the digest among other words: %s", (_label, text, algorithm, file) => {
    expect(one(text)).toEqual({ hex: text.includes(md5) ? md5 : sha256, algorithm, file })
  })

  it("does not take a digest for an algorithm it is the wrong length for", () => {
    const { entries, problem } = parseExpected(`SHA-512 checksum: ${sha256}`)
    expect(entries).toEqual([])
    expect(problem).toMatch(/says SHA-512 but holds 64 hex characters/)
  })

  it("ties a bare digest to the file its checksum file is named after", () => {
    const names = ["a.iso", "b.iso", "b.iso.sha256"]
    expect(readChecksumFile(`${sha256}\n`, "b.iso.sha256", names)).toBe(`${sha256}  b.iso`)
    expect(readChecksumFile(`${sha256}\n`, "release.sha256", names)).toBe(sha256)
    expect(readChecksumFile("example.com/mod v1.0.0 h1:abc=", "go.sum", names)).toBeNull()
    expect(mayListChecksums({ name: "SHA256SUMS", size: 100 })).toBe(true)
    expect(mayListChecksums({ name: "image.iso", size: 100 })).toBe(false)
  })

  it("says how long a cut off digest is instead of calling it a mismatch", () => {
    expect(parseExpected(sha256.slice(0, 60)).problem).toMatch(/60 hex characters/)
    expect(parseExpected("not a hash at all").problem).toMatch(/is not a checksum/)
    expect(parseExpected("   ")).toEqual({ entries: [], problem: null })
  })

  it("knows which algorithms a length can be", () => {
    expect(algorithmsOfLength(64)).toEqual(["SHA-256", "SHA3-256"])
    expect(algorithmsOfLength(32)).toEqual(["MD5"])
    expect(algorithmsOfLength(33)).toEqual([])
  })
})

describe("comparing", () => {
  const listed = (text: string) => parseExpected(text).entries
  const all = (text: string) =>
    Object.fromEntries(HASH_NAMES.map((name) => [name, hashText(name, text)]))

  it("names the algorithm that matched, sha-3 included", () => {
    expect(compareDigests(listed(hashText("SHA-1", "abc")), all("abc"))).toEqual({
      state: "match",
      algorithms: ["SHA-1"],
    })
    expect(compareDigests(listed(hashText("SHA3-256", "abc")), all("abc"))).toEqual({
      state: "match",
      algorithms: ["SHA3-256"],
    })
  })

  it("says what failed on a mismatch", () => {
    expect(compareDigests(listed(hashText("SHA-256", "abd")), all("abc"))).toMatchObject({
      state: "mismatch",
      failed: ["SHA-256"],
      matched: [],
    })
  })

  it("wants every algorithm a page lists to agree, not just one", () => {
    const md5 = `MD5: ${hashText("MD5", "abc")}`
    const good = listed(`${md5}\nSHA-256: ${hashText("SHA-256", "abc")}`)
    expect(compareDigests(good, all("abc"))).toEqual({
      state: "match",
      algorithms: ["MD5", "SHA-256"],
    })
    const bad = listed(`${md5}\nSHA-256: ${hashText("SHA-256", "abd")}`)
    expect(compareDigests(bad, all("abc"))).toMatchObject({
      state: "mismatch",
      failed: ["SHA-256"],
      matched: ["MD5"],
    })
  })

  it("wants one of many checksums of the same kind", () => {
    const feed = ["x", "y", "abc"].map((text) => hashText("SHA-256", text)).join("\n")
    expect(compareDigests(listed(feed), all("abc"))).toMatchObject({ state: "match" })
    expect(compareDigests(listed(feed), all("z"))).toMatchObject({ state: "mismatch" })
  })

  it("never calls it a mismatch before every candidate is computed", () => {
    const partial = { "SHA-256": hashText("SHA-256", "abc") }
    const wanted = listed(hashText("SHA-256", "abd"))
    expect(compareDigests(wanted, partial)).toEqual({ state: "waiting", missing: ["SHA3-256"] })
    expect(namesToTry(wanted, {})).toEqual(["SHA-256"])
    expect(namesToTry(wanted, partial)).toEqual(["SHA-256", "SHA3-256"])
    expect(namesToTry(listed(partial["SHA-256"]), partial)).toEqual(["SHA-256"])
  })

  it("spots a trailing newline as the reason", () => {
    const found = explainMismatch("hello", listed(hashText("SHA-256", "hello\n")))
    expect(found?.label).toMatch(/newline/)
    expect(found?.text).toBe("hello\n")
    expect(explainMismatch("hello", listed(hashText("SHA-256", "other")))).toBeNull()
  })

  it("matches a list to files by name, and a nameless list to anything", () => {
    const [a, b, c] = ["a", "b", "c"].map((char) => char.repeat(64))
    const list = parseExpected(`${a}  a.iso\n${b}  B.iso\n${c.slice(32)}  b.iso`)
    expect(expectedFor(list, "b.iso").map(({ hex }) => hex)).toEqual([b, c.slice(32)])
    expect(expectedFor(list, "c.iso")).toEqual([])
    expect(expectedFor(parseExpected(`${a}\n${b}`), "anything.bin")).toHaveLength(2)
    // a line for another file says nothing about this one
    expect(expectedFor(parseExpected(`${a}  a.iso`), "b.iso")).toEqual([])
  })
})

describe("keys and output forms", () => {
  it("reads text, hex and base64 keys", () => {
    expect(parseKey("key", "text")).toEqual(utf8("key"))
    expect(parseKey("0x6b:65 79", "hex")).toEqual(utf8("key"))
    expect(parseKey("a2V5", "base64")).toEqual(utf8("key"))
    expect(parseKey("xyz", "hex")).toHaveProperty("error")
    expect(parseKey("!!", "base64")).toHaveProperty("error")
  })

  it("prints hex, upper case and base64", () => {
    const hex = hashText("SHA-256", "abc")
    expect(formatDigest(hex, "upper")).toBe(hex.toUpperCase())
    expect(formatDigest(hex, "base64")).toBe(Buffer.from(hex, "hex").toString("base64"))
  })

  it("writes a file sha256sum can check", () => {
    expect(checksumFile([{ name: "a.txt", hex: "ab" }])).toBe("ab  a.txt\n")
    const written = parseExpected(checksumFile([{ name: "a b.txt", hex: hashText("MD5", "x") }]))
    expect(written.entries[0]).toMatchObject({ file: "a b.txt" })
  })
})
