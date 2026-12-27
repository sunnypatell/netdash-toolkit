// written out because web crypto has no md5, sha-3 or crc32 and cannot hash a file piece by piece

export type HashName =
  | "SHA-256"
  | "SHA-512"
  | "SHA-384"
  | "SHA-224"
  | "SHA3-256"
  | "SHA3-512"
  | "SHA3-384"
  | "SHA3-224"
  | "SHA-1"
  | "MD5"
  | "CRC32"

export interface HashAlgorithm {
  name: HashName
  bits: number
  status: "strong" | "broken" | "checksum"
  note: string
}

const BROKEN = "Collisions can be made on purpose. Fine for spotting a damaged download."

export const HASH_ALGORITHMS: readonly HashAlgorithm[] = [
  { name: "SHA-256", bits: 256, status: "strong", note: "What most downloads publish." },
  { name: "SHA-512", bits: 512, status: "strong", note: "" },
  { name: "SHA-1", bits: 160, status: "broken", note: BROKEN },
  { name: "MD5", bits: 128, status: "broken", note: BROKEN },
  {
    name: "CRC32",
    bits: 32,
    status: "checksum",
    note: "Catches accidents, not tampering. Used by zip and png.",
  },
  { name: "SHA-384", bits: 384, status: "strong", note: "Common in script integrity tags." },
  { name: "SHA-224", bits: 224, status: "strong", note: "" },
  { name: "SHA3-256", bits: 256, status: "strong", note: "" },
  { name: "SHA3-512", bits: 512, status: "strong", note: "" },
  { name: "SHA3-384", bits: 384, status: "strong", note: "" },
  { name: "SHA3-224", bits: 224, status: "strong", note: "" },
]

export const HASH_NAMES = HASH_ALGORITHMS.map((algorithm) => algorithm.name)

export interface Hasher {
  readonly blockSize: number
  update(data: Uint8Array): void
  digest(): Uint8Array
}

abstract class BlockHasher implements Hasher {
  protected readonly buffer: Uint8Array
  protected readonly view: DataView
  protected filled = 0
  protected length = 0

  constructor(readonly blockSize: number) {
    this.buffer = new Uint8Array(blockSize)
    this.view = new DataView(this.buffer.buffer)
  }

  protected abstract compress(view: DataView, offset: number): void
  abstract digest(): Uint8Array

  update(data: Uint8Array): void {
    this.length += data.length
    let position = 0
    if (this.filled > 0) {
      const take = Math.min(this.blockSize - this.filled, data.length)
      this.buffer.set(data.subarray(0, take), this.filled)
      this.filled += take
      position = take
      if (this.filled < this.blockSize) return
      this.compress(this.view, 0)
      this.filled = 0
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    for (; position + this.blockSize <= data.length; position += this.blockSize) {
      this.compress(view, position)
    }
    this.buffer.set(data.subarray(position))
    this.filled = data.length - position
  }

  // the md5 and sha-2 ending: a one bit, zeros, then the length in bits
  protected finish(lengthBytes: number, littleEndian: boolean): void {
    this.buffer[this.filled++] = 0x80
    if (this.filled > this.blockSize - lengthBytes) {
      this.buffer.fill(0, this.filled)
      this.compress(this.view, 0)
      this.filled = 0
    }
    this.buffer.fill(0, this.filled)
    const high = Math.floor(this.length / 2 ** 29)
    const low = ((this.length % 2 ** 29) * 8) >>> 0
    this.view.setUint32(this.blockSize - (littleEndian ? 8 : 4), low, littleEndian)
    this.view.setUint32(this.blockSize - (littleEndian ? 4 : 8), high, littleEndian)
    this.compress(this.view, 0)
  }
}

function words(values: ArrayLike<number>, bytes: number, littleEndian = false): Uint8Array {
  const out = new DataView(new ArrayBuffer(values.length * 4))
  for (let i = 0; i < values.length; i++) out.setInt32(i * 4, values[i], littleEndian)
  return new Uint8Array(out.buffer, 0, bytes)
}

const MD5_SHIFT = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const MD5_ROUND = Int32Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32)
)
const MD5_ORDER = Uint8Array.from({ length: 64 }, (_, i) =>
  i < 16 ? i : i < 32 ? (5 * i + 1) % 16 : i < 48 ? (3 * i + 5) % 16 : (7 * i) % 16
)
const MD5_ROTATE = Uint8Array.from({ length: 64 }, (_, i) => MD5_SHIFT[(i >> 4) * 4 + (i % 4)])

class Md5 extends BlockHasher {
  private readonly state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476)
  private readonly words = new Int32Array(16)

  constructor() {
    super(64)
  }

  protected compress(view: DataView, offset: number): void {
    const { state, words: w } = this
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4, true)
    let a = state[0]
    let b = state[1]
    let c = state[2]
    let d = state[3]
    for (let i = 0; i < 64; i++) {
      const mix =
        i < 16
          ? (b & c) | (~b & d)
          : i < 32
            ? (d & b) | (~d & c)
            : i < 48
              ? b ^ c ^ d
              : c ^ (b | ~d)
      const sum = (a + mix + MD5_ROUND[i] + w[MD5_ORDER[i]]) | 0
      const turn = MD5_ROTATE[i]
      a = d
      d = c
      c = b
      b = (b + ((sum << turn) | (sum >>> (32 - turn)))) | 0
    }
    state[0] += a
    state[1] += b
    state[2] += c
    state[3] += d
  }

  digest(): Uint8Array {
    this.finish(8, true)
    return words(this.state, 16, true)
  }
}

class Sha1 extends BlockHasher {
  private readonly state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0)
  private readonly words = new Int32Array(80)

  constructor() {
    super(64)
  }

  protected compress(view: DataView, offset: number): void {
    const { state, words: w } = this
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4)
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = (x << 1) | (x >>> 31)
    }
    let a = state[0]
    let b = state[1]
    let c = state[2]
    let d = state[3]
    let e = state[4]
    for (let i = 0; i < 80; i++) {
      const mix =
        i < 20
          ? ((b & c) | (~b & d)) + 0x5a827999
          : i < 40
            ? (b ^ c ^ d) + 0x6ed9eba1
            : i < 60
              ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc
              : (b ^ c ^ d) + 0xca62c1d6
      const next = (((a << 5) | (a >>> 27)) + mix + e + w[i]) | 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = next
    }
    state[0] += a
    state[1] += b
    state[2] += c
    state[3] += d
    state[4] += e
  }

  digest(): Uint8Array {
    this.finish(8, false)
    return words(this.state, 20)
  }
}

// fips 180-4: every sha-2 constant is the fraction of a root of a small prime
const PRIMES: number[] = []
for (let n = 2; PRIMES.length < 80; n++) if (PRIMES.every((prime) => n % prime)) PRIMES.push(n)

const MASK64 = (1n << 64n) - 1n
function rootFraction(prime: number, power: 2n | 3n): bigint {
  const target = BigInt(prime) << (64n * power)
  let low = 0n
  let high = 1n << 72n
  while (low < high) {
    const middle = (low + high + 1n) >> 1n
    if (middle ** power <= target) low = middle
    else high = middle - 1n
  }
  return low & MASK64
}

const high32 = (value: bigint) => Number(value >> 32n)
const low32 = (value: bigint) => Number(value & 0xffffffffn)
const CUBE_ROOTS = PRIMES.map((prime) => rootFraction(prime, 3n))
const SQUARE_ROOTS = PRIMES.slice(0, 16).map((prime) => rootFraction(prime, 2n))
const K_HIGH = Int32Array.from(CUBE_ROOTS, high32)
const K_LOW = Int32Array.from(CUBE_ROOTS, low32)

class Sha256 extends BlockHasher {
  private readonly state: Int32Array
  private readonly words = new Int32Array(64)

  constructor(private readonly size: 32 | 28) {
    super(64)
    this.state =
      size === 32
        ? Int32Array.from(SQUARE_ROOTS.slice(0, 8), high32)
        : Int32Array.from(SQUARE_ROOTS.slice(8), low32)
  }

  protected compress(view: DataView, offset: number): void {
    const { state, words: w } = this
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]
      const y = w[i - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1
    }
    let a = state[0]
    let b = state[1]
    let c = state[2]
    let d = state[3]
    let e = state[4]
    let f = state[5]
    let g = state[6]
    let h = state[7]
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K_HIGH[i] + w[i]) | 0
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    state[0] += a
    state[1] += b
    state[2] += c
    state[3] += d
    state[4] += e
    state[5] += f
    state[6] += g
    state[7] += h
  }

  digest(): Uint8Array {
    this.finish(8, false)
    return words(this.state, this.size)
  }
}

const CARRY = 2 ** 32

// 64-bit words as two 32-bit halves: bigint is about fifty times slower here
class Sha512 extends BlockHasher {
  private readonly high: Int32Array
  private readonly low: Int32Array
  private readonly wordsHigh = new Int32Array(80)
  private readonly wordsLow = new Int32Array(80)

  constructor(private readonly size: 64 | 48) {
    super(128)
    const start = size === 64 ? SQUARE_ROOTS.slice(0, 8) : SQUARE_ROOTS.slice(8)
    this.high = Int32Array.from(start, high32)
    this.low = Int32Array.from(start, low32)
  }

  protected compress(view: DataView, offset: number): void {
    const { high, low, wordsHigh: wh, wordsLow: wl } = this
    for (let i = 0; i < 16; i++) {
      wh[i] = view.getInt32(offset + i * 8)
      wl[i] = view.getInt32(offset + i * 8 + 4)
    }
    for (let i = 16; i < 80; i++) {
      const xh = wh[i - 15]
      const xl = wl[i - 15]
      const yh = wh[i - 2]
      const yl = wl[i - 2]
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7)
      const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25))
      const s1h = ((yh >>> 19) | (yl << 13)) ^ ((yl >>> 29) | (yh << 3)) ^ (yh >>> 6)
      const s1l = ((yl >>> 19) | (yh << 13)) ^ ((yh >>> 29) | (yl << 3)) ^ ((yl >>> 6) | (yh << 26))
      const sum = (s0l >>> 0) + (s1l >>> 0) + (wl[i - 7] >>> 0) + (wl[i - 16] >>> 0)
      wh[i] = s0h + s1h + wh[i - 7] + wh[i - 16] + ((sum / CARRY) | 0)
      wl[i] = sum
    }

    let ah = high[0]
    let al = low[0]
    let bh = high[1]
    let bl = low[1]
    let ch = high[2]
    let cl = low[2]
    let dh = high[3]
    let dl = low[3]
    let eh = high[4]
    let el = low[4]
    let fh = high[5]
    let fl = low[5]
    let gh = high[6]
    let gl = low[6]
    let hh = high[7]
    let hl = low[7]

    for (let i = 0; i < 80; i++) {
      const s1h =
        ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23))
      const s1l =
        ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23))
      const chooseH = (eh & fh) ^ (~eh & gh)
      const chooseL = (el & fl) ^ (~el & gl)
      const t1Sum = (hl >>> 0) + (s1l >>> 0) + (chooseL >>> 0) + (K_LOW[i] >>> 0) + (wl[i] >>> 0)
      const t1h = (hh + s1h + chooseH + K_HIGH[i] + wh[i] + ((t1Sum / CARRY) | 0)) | 0
      const t1l = t1Sum | 0
      const s0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25))
      const s0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25))
      const majorH = (ah & bh) ^ (ah & ch) ^ (bh & ch)
      const majorL = (al & bl) ^ (al & cl) ^ (bl & cl)

      hh = gh
      hl = gl
      gh = fh
      gl = fl
      fh = eh
      fl = el
      const eSum = (dl >>> 0) + (t1l >>> 0)
      eh = (dh + t1h + (eSum >= CARRY ? 1 : 0)) | 0
      el = eSum | 0
      dh = ch
      dl = cl
      ch = bh
      cl = bl
      bh = ah
      bl = al
      const aSum = (t1l >>> 0) + (s0l >>> 0) + (majorL >>> 0)
      ah = (t1h + s0h + majorH + ((aSum / CARRY) | 0)) | 0
      al = aSum | 0
    }

    this.add(0, ah, al)
    this.add(1, bh, bl)
    this.add(2, ch, cl)
    this.add(3, dh, dl)
    this.add(4, eh, el)
    this.add(5, fh, fl)
    this.add(6, gh, gl)
    this.add(7, hh, hl)
  }

  private add(index: number, high: number, low: number): void {
    const sum = (this.low[index] >>> 0) + (low >>> 0)
    this.high[index] += high + (sum >= CARRY ? 1 : 0)
    this.low[index] = sum
  }

  digest(): Uint8Array {
    this.finish(16, false)
    const joined = Array.from({ length: 16 }, (_, i) =>
      i % 2 === 0 ? this.high[i >> 1] : this.low[i >> 1]
    )
    return words(joined, this.size)
  }
}

const KECCAK_LANE = new Uint8Array(24)
const KECCAK_TURN = new Uint8Array(24)
const KECCAK_LOW = new Int32Array(24)
const KECCAK_HIGH = new Int32Array(24)
{
  let [x, y] = [1, 0]
  let feedback = 1
  for (let round = 0; round < 24; round++) {
    KECCAK_TURN[round] = (((round + 1) * (round + 2)) / 2) % 64
    ;[x, y] = [y, (2 * x + 3 * y) % 5]
    KECCAK_LANE[round] = (x + 5 * y) * 2
    for (let j = 0; j < 7; j++) {
      const bit = 2 ** j - 1
      if (feedback & 1) {
        if (bit < 32) KECCAK_LOW[round] ^= 1 << bit
        else KECCAK_HIGH[round] ^= 1 << (bit - 32)
      }
      feedback = feedback & 0x80 ? ((feedback << 1) ^ 0x171) & 0xff : feedback << 1
    }
  }
}

class Sha3 extends BlockHasher {
  // lanes are little-endian pairs: low word, then high word
  private readonly state = new Int32Array(50)
  private readonly column = new Int32Array(10)

  constructor(private readonly size: number) {
    super(200 - size * 2)
  }

  protected compress(view: DataView, offset: number): void {
    const { state: s, column: c } = this
    for (let i = 0; i < this.blockSize / 4; i++) s[i] ^= view.getInt32(offset + i * 4, true)
    for (let round = 0; round < 24; round++) {
      for (let x = 0; x < 10; x++) c[x] = s[x] ^ s[x + 10] ^ s[x + 20] ^ s[x + 30] ^ s[x + 40]
      for (let x = 0; x < 10; x += 2) {
        const left = x === 0 ? 8 : x - 2
        const right = x === 8 ? 0 : x + 2
        const low = c[left] ^ ((c[right] << 1) | (c[right + 1] >>> 31))
        const high = c[left + 1] ^ ((c[right + 1] << 1) | (c[right] >>> 31))
        for (let at = x; at < 50; at += 10) {
          s[at] ^= low
          s[at + 1] ^= high
        }
      }
      let low = s[2]
      let high = s[3]
      for (let step = 0; step < 24; step++) {
        const turn = KECCAK_TURN[step]
        const lane = KECCAK_LANE[step]
        const by = turn & 31
        const first = turn < 32 ? low : high
        const second = turn < 32 ? high : low
        low = s[lane]
        high = s[lane + 1]
        s[lane] = (first << by) | (second >>> (32 - by))
        s[lane + 1] = (second << by) | (first >>> (32 - by))
      }
      for (let y = 0; y < 50; y += 10) {
        const a0 = s[y]
        const b0 = s[y + 1]
        const a1 = s[y + 2]
        const b1 = s[y + 3]
        const a2 = s[y + 4]
        const b2 = s[y + 5]
        const a3 = s[y + 6]
        const b3 = s[y + 7]
        const a4 = s[y + 8]
        const b4 = s[y + 9]
        s[y] = a0 ^ (~a1 & a2)
        s[y + 1] = b0 ^ (~b1 & b2)
        s[y + 2] = a1 ^ (~a2 & a3)
        s[y + 3] = b1 ^ (~b2 & b3)
        s[y + 4] = a2 ^ (~a3 & a4)
        s[y + 5] = b2 ^ (~b3 & b4)
        s[y + 6] = a3 ^ (~a4 & a0)
        s[y + 7] = b3 ^ (~b4 & b0)
        s[y + 8] = a4 ^ (~a0 & a1)
        s[y + 9] = b4 ^ (~b0 & b1)
      }
      s[0] ^= KECCAK_LOW[round]
      s[1] ^= KECCAK_HIGH[round]
    }
  }

  digest(): Uint8Array {
    this.buffer.fill(0, this.filled)
    this.buffer[this.filled] = 0x06
    this.buffer[this.blockSize - 1] |= 0x80
    this.compress(this.view, 0)
    return words(this.state, this.size, true)
  }
}

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1
  return value
})

class Crc32 implements Hasher {
  readonly blockSize = 1
  private value = -1

  update(data: Uint8Array): void {
    let value = this.value
    for (let i = 0; i < data.length; i++) {
      value = CRC_TABLE[(value ^ data[i]) & 0xff] ^ (value >>> 8)
    }
    this.value = value
  }

  digest(): Uint8Array {
    return words([~this.value], 4)
  }
}

function plainHasher(name: HashName): Hasher {
  switch (name) {
    case "MD5":
      return new Md5()
    case "SHA-1":
      return new Sha1()
    case "SHA-224":
      return new Sha256(28)
    case "SHA-256":
      return new Sha256(32)
    case "SHA-384":
      return new Sha512(48)
    case "SHA-512":
      return new Sha512(64)
    case "SHA3-224":
      return new Sha3(28)
    case "SHA3-256":
      return new Sha3(32)
    case "SHA3-384":
      return new Sha3(48)
    case "SHA3-512":
      return new Sha3(64)
    case "CRC32":
      return new Crc32()
  }
}

// rfc 2104
class Hmac implements Hasher {
  readonly blockSize: number
  private readonly inner: Hasher
  private readonly outerKey: Uint8Array

  constructor(
    private readonly name: HashName,
    key: Uint8Array
  ) {
    this.inner = plainHasher(name)
    this.blockSize = this.inner.blockSize
    const block = new Uint8Array(this.blockSize)
    block.set(key.length > this.blockSize ? digest(name, key) : key)
    this.inner.update(block.map((byte) => byte ^ 0x36))
    this.outerKey = block.map((byte) => byte ^ 0x5c)
  }

  update(data: Uint8Array): void {
    this.inner.update(data)
  }

  digest(): Uint8Array {
    const outer = plainHasher(this.name)
    outer.update(this.outerKey)
    outer.update(this.inner.digest())
    return outer.digest()
  }
}

// a crc has no keyed form
export const hasHmac = (name: HashName) => name !== "CRC32"

export function createHasher(name: HashName, key?: Uint8Array | null): Hasher {
  return key && hasHmac(name) ? new Hmac(name, key) : plainHasher(name)
}

export function digest(name: HashName, data: Uint8Array, key?: Uint8Array | null): Uint8Array {
  const hasher = createHasher(name, key)
  hasher.update(data)
  return hasher.digest()
}

export function toHex(bytes: Uint8Array): string {
  let out = ""
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0")
  return out
}

export type DigestFormat = "hex" | "upper" | "base64"

export function formatDigest(hex: string, format: DigestFormat): string {
  if (format === "hex") return hex
  if (format === "upper") return hex.toUpperCase()
  return btoa(String.fromCharCode(...fromHex(hex)))
}

function fromHex(hex: string): number[] {
  return (hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16))
}

const CHUNK = 4 * 1024 * 1024

// one slice in memory at a time, so size is limited by patience and not by ram
export async function hashBlob(
  blob: Blob,
  name: HashName,
  options: {
    key?: Uint8Array | null
    onProgress?: (bytes: number) => void
    signal?: AbortSignal
  } = {}
): Promise<string> {
  const hasher = createHasher(name, options.key)
  for (let position = 0; position < blob.size; position += CHUNK) {
    options.signal?.throwIfAborted()
    const part = await blob.slice(position, position + CHUNK).arrayBuffer()
    hasher.update(new Uint8Array(part))
    options.onProgress?.(Math.min(position + CHUNK, blob.size))
  }
  options.signal?.throwIfAborted()
  return toHex(hasher.digest())
}

export type KeyFormat = "text" | "hex" | "base64"

export function parseKey(text: string, format: KeyFormat): Uint8Array | { error: string } {
  if (format === "text") return new TextEncoder().encode(text)
  if (format === "hex") {
    const hex = text.replace(/^0x/i, "").replace(/[\s:]/g, "")
    if (hex.length % 2 || /[^0-9a-f]/i.test(hex)) {
      return { error: "Not hex. Use pairs of 0-9 and a-f, for example 0b0b0b0b." }
    }
    return Uint8Array.from(fromHex(hex))
  }
  const bytes = base64Bytes(text.replace(/\s/g, ""))
  return bytes ? Uint8Array.from(bytes) : { error: "Not Base64, for example c2VjcmV0." }
}

function base64Bytes(text: string): number[] | null {
  const standard = text.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "")
  if (!/^[A-Za-z0-9+/]+$/.test(standard) || standard.length % 4 === 1) return null
  return Array.from(atob(standard), (char) => char.charCodeAt(0))
}

export interface ExpectedHash {
  hex: string
  // null when nothing but the length says which it is
  algorithm: HashName | null
  file: string | null
}

export interface ExpectedList {
  entries: ExpectedHash[]
  // the first line that is not a checksum
  problem: string | null
}

const LABELS: Record<string, HashName> = {
  md5: "MD5",
  crc32: "CRC32",
  crc: "CRC32",
  sha1: "SHA-1",
  sha: "SHA-1",
  sha224: "SHA-224",
  sha256: "SHA-256",
  sha2256: "SHA-256",
  sha384: "SHA-384",
  sha2384: "SHA-384",
  sha512: "SHA-512",
  sha2512: "SHA-512",
  sha3224: "SHA3-224",
  sha3256: "SHA3-256",
  sha3384: "SHA3-384",
  sha3512: "SHA3-512",
}
const LABEL = "(?:md5|crc-?32|sha-?[123](?:[-_ ]?\\d{3})?|sha-?(?:224|256|384|512)(?:sum)?)"

function algorithmOf(label: string): HashName | null {
  return LABELS[label.toLowerCase().replace(/sum$/, "").replace(/[-_ ]/g, "")] ?? null
}

// the algorithms whose digest has this many hex digits, most likely first
export function algorithmsOfLength(hexLength: number): HashName[] {
  return HASH_ALGORITHMS.filter((algorithm) => algorithm.bits === hexLength * 4).map(
    (algorithm) => algorithm.name
  )
}

// made by other tools, mostly at the lengths used here, so length alone would call a good file wrong
const FOREIGN =
  /(?<![a-z0-9])(?:blake-?[23][a-z]*|b[23]sums?|ripe?md-?\d{3}|rmd-?\d{3}|sm3|md[24]|ntlm|whirlpool|streebog|gost\w*|keccak|shake-?\d{3}|xxh\w+|skein)(?:-\d{3})?(?![a-z0-9])/i
// sha-512/256 is its own hash and not a short sha-512
const CUT_SHA512 = /(?<![a-z0-9])sha-?(?:2-?)?512(?:[-_/]|t)(?:224|256)(?![a-z0-9])/i
const BSD = /^([\w-]+)\s*\((.+)\)\s*=\s*(\S+)$/

// a name this page does make wins
function foreignIn(text: string): string | null {
  if (LABEL_INSIDE.test(text.replace(CUT_SHA512, " "))) return null
  return CUT_SHA512.exec(text)?.[0] ?? FOREIGN.exec(text)?.[0] ?? null
}

// what a line says besides its digests and its file name. after a leading digest comes only a file name
const wordsOf = (line: string) =>
  /^\\?[0-9a-f]{8,128}\s/i.test(line) ? "" : line.replace(HEX_RUN, " ").replace(FILE_NAME, " ")

// the hash a line with a digest names when this page does not make it
function readForeign(line: string): string | null {
  // cksum prints a crc of its own in decimal, then the size and the name, and no other checksum
  if (/^\d{8,10} \d+ (?!(?:.* )?[0-9a-f]{8,}(?: |$))\S/i.test(line)) return "cksum"
  const bsd = BSD.exec(line)
  if (bsd) {
    const [, name, , value] = bsd
    const known =
      algorithmOf(name.replace(/^hmac-/i, "")) || /^(?:hash|checksum|digest)$/i.test(name)
    return known || !readDigest(value, null) ? null : name
  }
  // B2SUM=..., where the = could also belong to base64
  const text = line.replace(/=(?=[0-9a-f]{32})/i, "= ")
  return text.search(HEX_RUN) === -1 ? null : foreignIn(wordsOf(text))
}

const cellsOf = (line: string) =>
  line.split(line.includes("|") ? "|" : /\t+|\s{2,}/).map((cell) => cell.trim())

const hashIn = (text: string) => foreignIn(text) ?? LABEL_INSIDE.exec(text)?.[0] ?? ""

// a title or the header of a table, which names the hash for the lines below it
function readTitle(line: string): { foreign: string | null; columns: string[] } | null {
  if (/[0-9a-f]{12}/i.test(line)) return null
  const text = wordsOf(line).replace(/^[\W_]+/, "")
  const foreign = foreignIn(text)
  const name = hashIn(text)
  if (!name) return null
  const cells = cellsOf(line)
  if (cells.length > 1) return { foreign, columns: cells.map(hashIn) }
  const at = text.indexOf(name)
  const rest = text.slice(at + name.length)
  // a sentence can mention a hash, and "blake3 1.5.0" is a program
  const leads = at === 0 && !/^[\s_-]+v?\d+\.\d/.test(rest)
  const ends = /^[\W_]*(?:(?:hash(?:es)?|check ?sums?|sums?|digests?)[\W_]*)?$/i.test(rest)
  return leads || ends || line.endsWith(":") ? { foreign, columns: [] } : null
}

function candidates(entry: ExpectedHash): HashName[] {
  return entry.algorithm ? [entry.algorithm] : algorithmsOfLength(entry.hex.length)
}

// hex in any case, 0x, colons or spaces between bytes, or base64
function readDigest(value: string, algorithm: HashName | null): string | null {
  const wanted = HASH_ALGORITHMS.find((item) => item.name === algorithm)?.bits
  const fits = (hex: string) =>
    wanted ? hex.length * 4 === wanted : algorithmsOfLength(hex.length).length > 0
  const hex = value.replace(/^0x/i, "").replace(/[\s:-]/g, "")
  if (/^[0-9a-f]+$/i.test(hex) && fits(hex)) return hex.toLowerCase()
  const bytes = base64Bytes(value.trim())
  const decoded = bytes ? toHex(Uint8Array.from(bytes)) : ""
  // 32 characters of base64 are more likely a sentence than a 24 byte digest
  return decoded.length >= 32 && fits(decoded) ? decoded : null
}

const GROUP = "(?:[0-9a-f]{2}){1,4}"
const PRINTED = new RegExp(
  `^(\\s*)(?:(\\S.*):\\s+)?(?:([\\w-]+)\\s*=\\s*)?(${GROUP}(?:\\s+${GROUP})+)\\s*$`,
  "i"
)
const WRAPPED = new RegExp(`^(\\s*)(${GROUP})(?:\\s+${GROUP})*\\s*$`, "i")

// gpg --print-md: "name: SHA512 = 03986126 0399FECD ...", over as many lines as it takes
function joinPrinted(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const joined: string[] = []
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    // a long name has a line to itself
    if (/:\s*$/.test(line) && FILE_NAME.test(line) && !hashIn(wordsOf(line))) {
      const below = PRINTED.exec(lines[i + 1] ?? "")
      if (below && !below[2]) line = `${line.trimEnd()} ${lines[++i].trim()}`
    }
    const printed = PRINTED.exec(line)
    if (!printed) {
      joined.push(line)
      continue
    }
    const [, indent, name, algorithm, groups] = printed
    const named = algorithm ? hashIn(algorithm) : name && (FILE_NAME.test(name) || hashIn(name))
    // 64 digits with more below them are half a sha-512, and not a sha-256
    const full = /^(?:[0-9a-f]{8}\s+){7,}[0-9a-f]{8}$/i.test(groups)
    let hex = groups
    for (; i + 1 < lines.length; i++) {
      const more = WRAPPED.exec(lines[i + 1])
      const goesOn = named || (full && more?.[2].length === 8)
      if (!more || !(goesOn || more[1].length > indent.length)) break
      line += ` ${more[0].trim()}`
      hex += more[0]
    }
    hex = hex.replace(/\s/g, "")
    if (!named || hex.length < 32) joined.push(line)
    else if (algorithm) joined.push(`${algorithm} ${name ? `(${name}) ` : ""}= ${hex}`)
    else joined.push(hashIn(wordsOf(name)) ? `${name}: ${hex}` : `${hex}  ${name}`)
  }
  return joined
}

const SKIP =
  /^(?:[#;]|size\s*\(|timestamp\s*=|-----|hash:\s*sha|certutil:|algorithm\s+hash|[|:=+*\s-]+$)/i

export function parseExpected(text: string, keyed = true): ExpectedList {
  const entries: ExpectedHash[] = []
  let problem: string | null = null
  let pending: { algorithm: HashName | null; file: string | null } = { algorithm: null, file: null }
  let signature = false
  // named above the digests it is for, and the length they have
  let foreign: { name: string; size?: number } | null = null
  // the hash each column of a table holds
  let columns: string[] = []
  let notCompared: string | null = null
  let onlyTitle: string | null = null

  for (const raw of joinPrinted(text)) {
    let line = raw.trim()
    if (line.startsWith("-----BEGIN PGP SIGNATURE")) signature = true
    if (line.startsWith("-----END PGP SIGNATURE")) signature = false
    if (!line || signature) continue
    if (SKIP.test(line)) {
      const title = readTitle(line)
      if (title) foreign = title.foreign ? { name: title.foreign } : null
      continue
    }
    // openssl names it, and without the key every good file would look wrong
    if (!keyed && /^hmac-/i.test(line)) {
      problem ??= "This is an HMAC. Open Secret key below and enter its key to compare it."
      continue
    }

    // certutil and get-filehash | format-list name the algorithm on a line of its own
    const heading = new RegExp(`^(${LABEL})(?: hash of (?:file )?(.+?))?:?$`, "i").exec(line)
    if (heading) {
      const file = heading[2] ? baseName(heading[2]) : null
      pending = { algorithm: algorithmOf(heading[1]), file }
      foreign = null
      columns = []
      continue
    }
    const field = /^(algorithm|hash|path)\s*:\s*(.+)$/i.exec(line)
    if (field) {
      const name = field[1].toLowerCase()
      if (name === "algorithm") {
        pending = { algorithm: algorithmOf(field[2]), file: null }
        const other = foreignIn(field[2])
        foreign = other ? { name: other } : null
      } else if (foreign) notCompared ??= notMade(foreign.name)
      else if (name === "path" && entries.length > 0) {
        entries[entries.length - 1].file = baseName(field[2])
      } else {
        const hex = readDigest(field[2], pending.algorithm)
        if (hex) entries.push({ hex, ...pending })
      }
      continue
    }

    const cells = cellsOf(line)
    if (cells.length === columns.length) {
      const holds = cells.map((cell, i) => columns[i] !== "" && cell.search(HEX_RUN) !== -1)
      if (holds.includes(true)) {
        line = cells.map((cell, i) => (holds[i] ? `${columns[i]} ${cell}` : cell)).join(" ")
      }
      line = line.trim()
    }

    const other = readForeign(line)
    if (other) {
      notCompared ??= notMade(other)
      // b2sums=('..' in a PKGBUILD goes on over the next lines
      if (/\([^()]*$/.test(line)) foreign = { name: other }
      continue
    }

    const found = readLine(line, pending)
    const title = found.length > 0 ? null : readTitle(line)
    if (LABEL_INSIDE.test(wordsOf(line)) && found.length > 0) foreign = null
    if (foreign && found.length > 0) {
      foreign.size ??= found[0].hex.length
      // another length is the start of another list
      if (foreign.size !== found[0].hex.length) foreign = null
    }
    if (title) {
      foreign = title.foreign ? { name: title.foreign } : null
      columns = title.columns
      onlyTitle ??= title.foreign ? notMade(title.foreign) : describeUnknown(line)
    } else if (foreign && (found.length > 0 || /^[0-9a-f]{8,}\b/i.test(line))) {
      notCompared ??= notMade(foreign.name)
    } else if (found.length > 0) entries.push(...found)
    else problem ??= describeUnknown(line)
    pending = { algorithm: null, file: null }
  }
  return { entries, problem: notCompared ?? problem ?? (entries.length > 0 ? null : onlyTitle) }
}

function readLine(
  line: string,
  pending: { algorithm: HashName | null; file: string | null }
): ExpectedHash[] {
  const bsd = BSD.exec(line)
  if (bsd) {
    const algorithm = algorithmOf(bsd[1])
    const hex = readDigest(bsd[3], algorithm)
    return hex ? [{ hex, algorithm, file: baseName(bsd[2]) }] : []
  }

  // subresource integrity: one or more algorithm-base64 pairs
  const integrity = line.replace(/^integrity=/, "").replace(/^["']|["']$/g, "")
  if (/^sha(?:256|384|512)-[\w+/=-]+(?:\s+sha\d+-[\w+/=-]+)*$/.test(integrity)) {
    return integrity.split(/\s+/).flatMap((part) => {
      const algorithm = algorithmOf(part.slice(0, 6))
      const hex = readDigest(part.slice(7), algorithm)
      return hex ? [{ hex, algorithm, file: null }] : []
    })
  }

  const labelled = new RegExp(`^(${LABEL})\\s*(?:[:=]\\s*|\\s)(\\S+)(?:\\s+(.+))?$`, "i").exec(line)
  if (labelled && (line.match(HEX_RUN) ?? []).length < 2) {
    const algorithm = algorithmOf(labelled[1])
    const hex = readDigest(labelled[2], algorithm)
    if (hex) return [{ hex, algorithm, file: labelled[3] ? baseName(labelled[3]) : null }]
  }

  // sha256sum and friends: digest, a space, a space or an asterisk, the name
  // debian's .dsc and .changes put the size in between, after one space
  const gnu = /^\\?([0-9a-f]{8,128})(?: \d+ (?=\S+$)|\s+\*?)(.+)$/i.exec(line)
  if (gnu && algorithmsOfLength(gnu[1].length).length > 0 && !/^[0-9a-f\s:]+$/i.test(gnu[2])) {
    return [{ hex: gnu[1].toLowerCase(), algorithm: null, file: baseName(gnu[2]) }]
  }
  const sfv = /^(.+\S)\s+([0-9a-f]{8})$/i.exec(line)
  if (sfv && /\.\w+$/.test(sfv[1])) {
    return [{ hex: sfv[2].toLowerCase(), algorithm: "CRC32", file: baseName(sfv[1]) }]
  }

  const hex = readDigest(line, pending.algorithm)
  return hex ? [{ hex, ...pending }] : findDigests(line)
}

const baseName = (path: string) => path.trim().replace(/^.*[\\/]/, "")

const HEX_RUN = /(?<![\w+/=])[0-9a-f]{32,128}(?![\w+/=])/gi
const LABEL_INSIDE = new RegExp(`(?<![a-z0-9])${LABEL}(?:sum)?(?![a-z0-9])`, "i")
const FILE_NAME = /(?<![^\s:=,()"'@])[^\s:=,()"'@]+\.(?=\w*[a-z])\w{1,8}(?=[\s:=,)"']|$)/i

// a row of a download table, "SHA256 checksum: ...", an image reference: a digest among other words
function findDigests(line: string): ExpectedHash[] {
  const rest = line.replace(FILE_NAME, " ")
  // main.0123abcd.js: a digest in the name counts only when there is no other
  const apart = rest.search(HEX_RUN) !== -1
  const found = [...(apart ? rest : line).matchAll(HEX_RUN)].map(([hex]) => hex.toLowerCase())
  const name = FILE_NAME.exec(apart ? line : line.replace(HEX_RUN, " "))?.[0]
  const file = name ? baseName(name) : null
  // several on one line each have their name in front, as in a gentoo manifest
  const words = rest.split(HEX_RUN)
  const near = apart && found.length > 1 ? words : found.map(() => words.join(" "))
  const alone = new Set(found.map((hex) => hex.length)).size === found.length
  const named = found.every((_, i) => LABEL_INSIDE.test(near[i]) || foreignIn(near[i]))
  if (!alone && !named) return []
  return found.flatMap((hex, i) => {
    const fits = algorithmsOfLength(hex.length)
    if (fits.length === 0 || foreignIn(near[i])) return []
    const algorithm = algorithmOf(LABEL_INSIDE.exec(near[i])?.[0] ?? "")
    if (!algorithm || fits.includes(algorithm)) return [{ hex, algorithm, file }]
    return found.length === 1 ? [] : [{ hex, algorithm: null, file }]
  })
}

const notMade = (name: string) =>
  `This page does not make ${name.replace(/^b([23])sums?$/i, "BLAKE$1")} hashes, so that one was not compared. Use a SHA-256 or SHA-512 checksum if there is one.`

function describeUnknown(line: string): string {
  const [run] = line.match(HEX_RUN) ?? []
  const label = LABEL_INSIDE.exec(line)?.[0]
  if (run && label && !algorithmsOfLength(run.length).includes(algorithmOf(label)!)) {
    return `That line says ${label} but holds ${run.length} hex characters, which is another length. Part of it may be missing.`
  }
  const cut = run && algorithmsOfLength(run.length).length === 0
  const hex = (cut ? run : line).replace(/^0x/i, "").replace(/[\s:-]/g, "")
  if (/^[0-9a-f]+$/i.test(hex)) {
    return `That is ${hex.length} hex characters, which fits no hash here. An MD5 has 32, a SHA-1 40 and a SHA-256 64, so part of it may be missing.`
  }
  const start = line.length > 40 ? `${line.slice(0, 40)}...` : line
  return `"${start}" is not a checksum. Paste hex, Base64, or a line from a checksum file.`
}

export type Digests = Partial<Record<HashName, string>>

export type Verdict =
  | { state: "match"; algorithms: HashName[] }
  // expected is what the file should have had, for the algorithms that failed
  | { state: "mismatch"; failed: HashName[]; matched: HashName[]; expected: ExpectedHash[] }
  | { state: "waiting"; missing: HashName[] }

// a page lists one file under several algorithms, a feed lists many files under one
function byAlgorithm(entries: readonly ExpectedHash[]): Map<HashName, ExpectedHash[]> {
  const groups = new Map<HashName, ExpectedHash[]>()
  for (const entry of entries) {
    const [name] = candidates(entry)
    groups.set(name, [...(groups.get(name) ?? []), entry])
  }
  return groups
}

const hits = (group: readonly ExpectedHash[], name: HashName, digests: Digests) =>
  group.some((entry) => digests[name] === entry.hex && candidates(entry).includes(name))

const namesOf = (group: readonly ExpectedHash[]) => [...new Set(group.flatMap(candidates))]

// every algorithm in the list has to agree, each with any one of its checksums
export function compareDigests(entries: readonly ExpectedHash[], digests: Digests): Verdict {
  const matched: HashName[] = []
  const failed: HashName[] = []
  const missing: HashName[] = []
  const expected: ExpectedHash[] = []
  for (const [first, group] of byAlgorithm(entries)) {
    const names = namesOf(group)
    const hit = names.find((name) => hits(group, name, digests))
    const left = names.filter((name) => digests[name] === undefined)
    if (hit) matched.push(hit)
    else if (left.length > 0) missing.push(...left)
    else {
      failed.push(first)
      expected.push(...group)
    }
  }
  if (failed.length > 0) return { state: "mismatch", failed, matched, expected }
  return missing.length > 0
    ? { state: "waiting", missing }
    : { state: "match", algorithms: matched }
}

const AS_LONG: Partial<Record<number, string>> = {
  40: "A RIPEMD-160 hash",
  64: "A BLAKE2s, BLAKE3 or SM3 hash",
  128: "A BLAKE2b hash",
}

// a digest with no name is only known by its length, which other hashes share
export function unnamedNote(expected: readonly ExpectedHash[]): string | null {
  const entry = expected.find(({ algorithm, hex }) => !algorithm && AS_LONG[hex.length])
  return entry
    ? `The checksum does not say which hash it is, so it was compared as ${candidates(entry).join(" and ")}. ${AS_LONG[entry.hex.length]} is just as long and would not match here.`
    : null
}

// the likely algorithm first: sha-3 is slow and only needed when sha-2 did not match
export function namesToTry(entries: readonly ExpectedHash[], digests: Digests): HashName[] {
  return [...byAlgorithm(entries).values()].flatMap((group) => {
    const names = namesOf(group)
    const last = names.findIndex(
      (name) => digests[name] === undefined || hits(group, name, digests)
    )
    return last === -1 ? names : names.slice(0, last + 1)
  })
}

// the lines that name a file, or the whole of a list that names none
export function expectedFor(list: ExpectedList, fileName: string): ExpectedHash[] {
  const wanted = fileName.toLowerCase()
  const named = list.entries.filter((entry) => entry.file?.toLowerCase() === wanted)
  if (named.length > 0) return named
  return namesNoFile(list) ? list.entries : []
}

export const namesNoFile = ({ entries }: ExpectedList) =>
  entries.every((entry) => entry.file === null)

const CHECKSUM_FILE =
  /(\.(sha\d*|md5|mds|crc|sfv|asc|sum|checksum)|sums?(\.txt)?|checksums?(\.txt)?)$/i
const MAX_CHECKSUM_FILE = 1024 * 1024

export const mayListChecksums = ({ name, size }: { name: string; size: number }) =>
  CHECKSUM_FILE.test(name) && size <= MAX_CHECKSUM_FILE

// lists that say which hash they hold only in their own name, such as b2sums.txt
const FOREIGN_LIST =
  /(?:^|[-_.])(b[23]|blake-?[23][a-z]*?(?:[-_]\d{3})?|rmd-?160|ripemd-?160|sm3|sha-?512[-_](?:224|256))[-_.]?(?:check)?sums?(?:\.txt|\.asc)*$/i

// null when it holds no checksum after all, as go.sum does. a lone digest in a.iso.sha256 is for a.iso
export function readChecksumFile(
  text: string,
  name: string,
  others: readonly string[]
): string | null {
  const hash = FOREIGN_LIST.exec(name)?.[1].replace(/^b(?=[23]$)/i, "BLAKE")
  if (hash) {
    text = text.replace(
      /^\\?([0-9a-f]{40,128})(?:[^\S\n]+\*?(.+))?$/gim,
      (_, hex: string, file?: string) => `${hash}${file ? ` (${file.trim()}) =` : ":"} ${hex}`
    )
  }
  const list = parseExpected(text)
  if (list.entries.length === 0) {
    return text.search(HEX_RUN) === -1 ? null : text.trimEnd()
  }
  const stem = name.replace(/\.\w+$/, "").toLowerCase()
  const target = namesNoFile(list) && others.find((other) => other.toLowerCase() === stem)
  return target ? list.entries.map(({ hex }) => `${hex}  ${target}`).join("\n") : text.trimEnd()
}

const ENDINGS = [
  { label: "with a newline at the end, which is what echo adds", edit: (t: string) => `${t}\n` },
  { label: "with a Windows line ending at the end", edit: (t: string) => `${t}\r\n` },
  { label: "without the space around it", edit: (t: string) => t.trim() },
  { label: "with Windows line endings", edit: (t: string) => t.replace(/\r?\n/g, "\r\n") },
]

// most "wrong" text hashes are the right text with another line ending
export function explainMismatch(
  text: string,
  entries: readonly ExpectedHash[],
  key?: Uint8Array | null
): { label: string; text: string } | null {
  const names = namesOf(entries).filter((name) => !key || hasHmac(name))
  for (const { label, edit } of ENDINGS) {
    const other = edit(text)
    if (other === text) continue
    const bytes = new TextEncoder().encode(other)
    const digests = Object.fromEntries(names.map((name) => [name, toHex(digest(name, bytes, key))]))
    if (compareDigests(entries, digests).state === "match") return { label, text: other }
  }
  return null
}

// the two space form sha256sum -c reads back
export function checksumFile(rows: ReadonlyArray<{ name: string; hex: string }>): string {
  return rows.map((row) => `${row.hex}  ${row.name}\n`).join("")
}
