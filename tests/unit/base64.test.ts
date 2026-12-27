import { deflateRawSync, deflateSync, gzipSync } from "node:zlib"
import fc from "fast-check"
import { describe, expect, it } from "vitest"
import {
  decodeAs,
  detect,
  hexDump,
  isReadable,
  readDataUrl,
  readText,
  sniff,
  toBase32,
  toBase58,
  toBase64,
  toHexText,
  unpack,
  utf8Bytes,
  type Encoding,
} from "@/lib/base64"

function bytesOf(text: string, encoding: Encoding): Uint8Array {
  const decoded = decodeAs(text, encoding)
  if (!decoded.ok) throw new Error(decoded.error)
  return decoded.bytes
}
const decodeText = (text: string, encoding: Encoding = "base64") => {
  const read = readText(bytesOf(text, encoding))
  if (!read.ok) throw new Error("not text")
  return read.text
}
function failure(text: string, encoding: Encoding = "base64") {
  const decoded = decodeAs(text, encoding)
  if (decoded.ok) throw new Error(`expected ${text} to be rejected`)
  return decoded
}

describe("rfc 4648 section 10 vectors", () => {
  const VECTORS: [string, string, string, string][] = [
    ["", "", "", ""],
    ["f", "Zg==", "MY======", "66"],
    ["fo", "Zm8=", "MZXQ====", "666f"],
    ["foo", "Zm9v", "MZXW6===", "666f6f"],
    ["foob", "Zm9vYg==", "MZXW6YQ=", "666f6f62"],
    ["fooba", "Zm9vYmE=", "MZXW6YTB", "666f6f6261"],
    ["foobar", "Zm9vYmFy", "MZXW6YTBOI======", "666f6f626172"],
  ]
  it.each(VECTORS)("%j", (text, base64, base32, hex) => {
    const bytes = utf8Bytes(text)
    expect([toBase64(bytes), toBase32(bytes), toHexText(bytes)]).toEqual([base64, base32, hex])
    expect(decodeText(base64)).toBe(text)
    expect(decodeText(base32, "base32")).toBe(text)
    expect(decodeText(hex, "hex")).toBe(text)
  })
})

describe("every encoding gives the same bytes back", () => {
  const bytes = fc.uint8Array({ maxLength: 200 })
  it.each<[Encoding, (value: Uint8Array) => string]>([
    ["base64", (value) => toBase64(value)],
    ["base64", (value) => toBase64(value, true)],
    ["base32", toBase32],
    ["base58", toBase58],
    ["hex", toHexText],
  ])("%s", (encoding, write) => {
    fc.assert(
      fc.property(bytes, (value) => {
        expect(Array.from(bytesOf(write(value), encoding))).toEqual(Array.from(value))
      })
    )
  })

  it("agrees with node in both alphabets", () => {
    fc.assert(
      fc.property(bytes, (value) => {
        expect(toBase64(value)).toBe(Buffer.from(value).toString("base64"))
        expect(toBase64(value, true)).toBe(Buffer.from(value).toString("base64url"))
      })
    )
  })

  it("writes the published base58 examples, leading zeros included", () => {
    expect(toBase58(utf8Bytes("Hello World!"))).toBe("2NEpo7TZRRrLZSi2U")
    expect(toBase58(Uint8Array.from([0, 0, 0x28, 0x7f, 0xb4, 0xcd]))).toBe("11233QC4")
  })
})

describe("text is utf-8, not latin-1", () => {
  it.each(["café", "😀 emoji", "日本語", "🇬🇧 flag"])("%j survives", (text) => {
    expect(decodeText(toBase64(utf8Bytes(text)))).toBe(text)
  })

  it("encodes the utf-8 bytes", () => {
    expect(toBase64(utf8Bytes("café"))).toBe("Y2Fmw6k=")
    expect(toBase64(utf8Bytes("😀"))).toBe("8J+YgA==")
  })
})

describe("what base64 input is accepted", () => {
  it("takes either alphabet, padded or not, wrapped or not", () => {
    expect(decodeText("8J-YgD_Dvw")).toBe("😀?ÿ")
    expect(decodeText("8J+YgD/Dvw==")).toBe("😀?ÿ")
    expect(decodeText("Zm9v\r\n  YmFy")).toBe("foobar")
  })

  it("encodes past the argument-stack limit without overflowing", () => {
    const big = "x".repeat(300_000)
    expect(decodeText(toBase64(utf8Bytes(big)))).toBe(big)
  })
})

describe("errors name the character and its place", () => {
  it.each<[string, Encoding, number | null, RegExp]>([
    ["Zm9v!mFy", "base64", 4, /"!" is not a Base64 character/],
    ["Zm=9v", "base64", 2, /only come at the end/],
    ["Zm9vY", "base64", null, /5 characters cannot be Base64/],
    ["Zg=", "base64", 2, /needs 2 equals signs at the end and has 1/],
    ["Zm9v=", "base64", 4, /does not belong/],
    ["MZXW1YTB", "base32", 4, /"1" is not in Base32/],
    ["MZX", "base32", null, /3 characters cannot be Base32/],
    ["2NEpo0", "base58", 5, /leaves out 0, O, I and l/],
    ["0x41 4g", "hex", 6, /"g" is not a hex digit/],
    ["414", "hex", null, /odd number/],
    ["48 6 6c 6", "hex", 3, /"6" is one hex digit/],
  ])("%s as %s", (text, encoding, offset, message) => {
    const found = failure(text, encoding)
    expect(found.offset).toBe(offset)
    expect(found.error).toMatch(message)
  })
})

describe("working out what was pasted", () => {
  it.each([
    ["SGVsbG8sIFdvcmxkIQ==", "base64"],
    ["8J-YgD_Dvw", "base64"],
    ["iVBORw0KGgoAAAANSUhEUg", "base64"],
    ["48656c6c6f2c20576f726c6421", "hex"],
    ["0x48 0x69", "hex"],
    ["48:65:6c:6c:6f", "hex"],
    ["e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "hex"],
    ["JBSWY3DPFQQFO33SNRSCC===", "base32"],
    ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "base58"],
    ["data:text/plain;base64,SGk=", "data-url"],
    ["0x1, 0x2, 0xA", "hex"],
    ["Authorization: Basic YWRtaW46cGFzc3dvcmQ=", "base64"],
    ["AGFkbWluAHBhc3N3b3Jk", "base64"],
    ["-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----", "base64"],
    ["basic training", "text"],
    ["Data: first, second", "text"],
    ["Reminder", "text"],
    ["HARDCORE", "text"],
    ["AKIAIOSFODNN7EXAMPLE", "text"],
    ["ThisIsAPassword1", "text"],
    ["Hello, World!", "text"],
    ["Hello World", "text"],
    ["test", "text"],
    ["area", "text"],
    ["decade", "text"],
    ["5551234567", "text"],
    ["correcthorsebatterystaple", "text"],
    ["https://example.com/path", "text"],
    ['{"name":"Ada"}', "text"],
    ["", "text"],
  ])("%s is %s", (input, as) => {
    expect(detect(input).as).toBe(as)
  })
})

it("pads one digit bytes that carry their own 0x", () => {
  expect([...bytesOf("0x1, 0x2, 0xA", "hex")]).toEqual([1, 2, 10])
})

describe("what the bytes are", () => {
  it("reads powershell's utf-16 instead of showing nulls", () => {
    const command = Buffer.from("Get-Process | Out-File x", "utf16le").toString("base64")
    expect(detect(command).as).toBe("base64")
    expect(readText(bytesOf(command, "base64"))).toEqual({
      ok: true,
      text: "Get-Process | Out-File x",
      charset: "UTF-16LE",
    })
  })

  it("says which byte stops it being text", () => {
    expect(readText(Uint8Array.from([0x41, 0x42, 0xff, 0x43, 0x44]))).toEqual({
      ok: false,
      offset: 2,
    })
    expect(readText(Uint8Array.from([0xc3]))).toMatchObject({ ok: false })
    expect(isReadable(Uint8Array.from([0x41, 0x00, 0x42]))).toBe(false)
  })

  it("recognises files by their first bytes and nothing by two letters", () => {
    expect(sniff(bytesOf("iVBORw0KGgoAAAANSUhEUg", "base64"))?.label).toBe("PNG image")
    expect(sniff(utf8Bytes("%PDF-1.7"))?.extension).toBe("pdf")
    expect(sniff(utf8Bytes("MZ is how this sentence starts"))).toBeNull()
    expect(sniff(utf8Bytes("plain"))).toBeNull()
  })

  it("prints a hex dump with offsets", () => {
    expect(hexDump(utf8Bytes("0123456789abcdefg"))).toBe(
      "00000000  30 31 32 33 34 35 36 37 38 39 61 62 63 64 65 66  0123456789abcdef\n00000010  67                                               g"
    )
  })
})

describe("data urls", () => {
  it("reads base64 and percent encoded ones, bare or from a stylesheet", () => {
    const png = readDataUrl('url("data:image/png;base64,iVBORw0KGgo=");')
    expect(png).toMatchObject({ mime: "image/png", decoded: { ok: true } })
    const svg = readDataUrl("data:image/svg+xml,%3Csvg%2F%3E")
    expect(svg?.decoded.ok && readText(svg.decoded.bytes)).toMatchObject({ text: "<svg/>" })
    expect(readDataUrl("not a data url")).toBeNull()
  })

  // each checked against what fetch() makes of the same text
  it.each([
    ["data:text/plain,100%", "100%"],
    ["data:text/plain,%zz%20x", "%zz x"],
    ["data:text/plain,don't\")", "don't\")"],
    ["data:text/plain;charset=windows-1252,caf%E9", "café"],
    ["data:text/plain;charset=utf-8; base64 ,SGk", "Hi"],
  ])("reads %s the way a browser does", (url, text) => {
    const { decoded, charset } = readDataUrl(url)!
    expect(decoded.ok && readText(decoded.bytes, charset)).toMatchObject({ ok: true, text })
  })

  it("says when a # cut the rest off", () => {
    const { decoded } = readDataUrl('data:image/svg+xml,<svg fill="#fff"/>')!
    expect(decoded.ok && decoded.note).toMatch(/first #.*%23/)
  })

  it("counts the position of an error from the start of what was pasted", () => {
    expect(readDataUrl("data:,;base64,Zm9v!")?.mime).toBe("text/plain")
    const text = "data:text/plain;base64,Zm9v!"
    expect(readDataUrl(text)?.decoded).toMatchObject({ ok: false, offset: text.indexOf("!") })
  })
})

describe("compressed payloads", () => {
  const text = "<samlp:AuthnRequest ID='_1' Version='2.0'></samlp:AuthnRequest>"
  it.each([
    ["gzip", gzipSync(text)],
    ["zlib", deflateSync(text)],
    ["raw deflate", deflateRawSync(text)],
  ])("%s is unpacked", async (label, packed) => {
    const found = await unpack(new Uint8Array(packed))
    expect(found?.label).toBe(label)
    expect(new TextDecoder().decode(found?.bytes)).toBe(text)
  })

  it("leaves everything else alone, and refuses a bomb", async () => {
    expect(await unpack(utf8Bytes("just some text"))).toBeNull()
    expect(await unpack(Uint8Array.from([1, 2, 3, 200, 201, 202, 0, 0, 9]))).toBeNull()
    expect(await unpack(new Uint8Array(gzipSync(Buffer.alloc(20_000_000))))).toBeNull()
  })
})
