// address checksums for the wallet formats that define one, sync because a scan checks thousands

const rotr = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits))

function primes(count: number): number[] {
  const found: number[] = []
  for (let n = 2; found.length < count; n++) {
    if (found.every((prime) => n % prime !== 0)) found.push(n)
  }
  return found
}

// fips 180-4: the constants are the fractional bits of the square and cube roots of the first primes
const fraction = (value: number) => ((value - Math.floor(value)) * 2 ** 32) >>> 0
const SHA_INIT = primes(8).map((prime) => fraction(Math.sqrt(prime)))
const SHA_ROUND = primes(64).map((prime) => fraction(Math.cbrt(prime)))

export function sha256(message: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil((message.length + 9) / 64) * 64)
  padded.set(message)
  padded[message.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor((message.length * 8) / 2 ** 32))
  view.setUint32(padded.length - 4, (message.length * 8) >>> 0)

  const hash = [...SHA_INIT]
  const w = new Uint32Array(64)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1
    }
    let [a, b, c, d, e, f, g, h] = hash
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + SHA_ROUND[i] + w[i]) | 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      ;[h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0]
    }
    ;[a, b, c, d, e, f, g, h].forEach((word, i) => (hash[i] = (hash[i] + word) >>> 0))
  }
  const out = new DataView(new ArrayBuffer(32))
  hash.forEach((word, i) => out.setUint32(i * 4, word))
  return new Uint8Array(out.buffer)
}

const LANE = (1n << 64n) - 1n
const rotl64 = (value: bigint, bits: bigint) =>
  bits === 0n ? value : ((value << bits) | (value >> (64n - bits))) & LANE

function keccakTables() {
  const rotation = Array<bigint>(25).fill(0n)
  let [x, y] = [1, 0]
  for (let t = 0; t < 24; t++) {
    rotation[x + 5 * y] = BigInt((((t + 1) * (t + 2)) / 2) % 64)
    ;[x, y] = [y, (2 * x + 3 * y) % 5]
  }
  const round: bigint[] = []
  let register = 1
  for (let r = 0; r < 24; r++) {
    let constant = 0n
    for (let j = 0; j < 7; j++) {
      if (register & 1) constant |= 1n << BigInt(2 ** j - 1)
      register = register & 0x80 ? ((register << 1) ^ 0x171) & 0xff : register << 1
    }
    round.push(constant)
  }
  return { rotation, round }
}

let tables: ReturnType<typeof keccakTables> | null = null

// the original keccak padding, which ethereum and monero kept; sha3-256 pads differently
export function keccak256(message: Uint8Array): Uint8Array {
  const { rotation, round } = (tables ??= keccakTables())
  const rate = 136
  const padded = new Uint8Array((Math.floor(message.length / rate) + 1) * rate)
  padded.set(message)
  padded[message.length] ^= 0x01
  padded[padded.length - 1] ^= 0x80
  const view = new DataView(padded.buffer)
  const state = Array<bigint>(25).fill(0n)

  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let i = 0; i < rate / 8; i++) state[i] ^= view.getBigUint64(offset + i * 8, true)
    for (const constant of round) {
      const column = [0, 1, 2, 3, 4].map(
        (x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20]
      )
      for (let x = 0; x < 5; x++) {
        const mix = column[(x + 4) % 5] ^ rotl64(column[(x + 1) % 5], 1n)
        for (let y = 0; y < 25; y += 5) state[x + y] ^= mix
      }
      const moved = Array<bigint>(25).fill(0n)
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(state[x + 5 * y], rotation[x + 5 * y])
        }
      }
      for (let y = 0; y < 25; y += 5) {
        for (let x = 0; x < 5; x++) {
          state[x + y] =
            moved[x + y] ^ (~moved[((x + 1) % 5) + y] & LANE & moved[((x + 2) % 5) + y])
        }
      }
      state[0] ^= constant
    }
  }
  const out = new DataView(new ArrayBuffer(32))
  for (let i = 0; i < 4; i++) out.setBigUint64(i * 8, state[i], true)
  return new Uint8Array(out.buffer)
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

function base58Value(text: string): bigint | null {
  let value = 0n
  for (const char of text) {
    const digit = BASE58.indexOf(char)
    if (digit < 0) return null
    value = value * 58n + BigInt(digit)
  }
  return value
}

function toBytes(value: bigint, length: number): Uint8Array | null {
  const bytes = new Uint8Array(length)
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = Number(value & 0xffn)
    value >>= 8n
  }
  return value === 0n ? bytes : null
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.every((byte, i) => byte === b[i])

// p2pkh starts with 1 (version 0), p2sh with 3 (version 5)
function isBase58Bitcoin(text: string): boolean {
  const value = base58Value(text)
  const bytes = value === null ? null : toBytes(value, 25)
  if (!bytes || (bytes[0] !== 0 && bytes[0] !== 5)) return false
  return sameBytes(bytes.slice(21), sha256(sha256(bytes.slice(0, 21))))
}

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
const BECH32_CONST = 1
const BECH32M_CONST = 0x2bc830a3

function isSegwitBitcoin(text: string): boolean {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return false
  const data = [...text.toLowerCase().slice(3)].map((char) => BECH32.indexOf(char))
  if (data.includes(-1) || data.length < 8) return false
  const size = Math.floor(((data.length - 7) * 5) / 8)
  if (data[0] === 0 ? size !== 20 && size !== 32 : data[0] > 16 || size < 2 || size > 40)
    return false
  let checksum = 1
  // the "bc" prefix expanded: high bits, a zero, low bits
  for (const value of [3, 3, 0, 2, 3, ...data]) {
    const top = checksum >>> 25
    checksum = ((checksum & 0x1ffffff) << 5) ^ value
    ;[0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((generator, i) => {
      if ((top >>> i) & 1) checksum ^= generator
    })
  }
  return checksum === (data[0] === 0 ? BECH32_CONST : BECH32M_CONST)
}

export function isBitcoinAddress(text: string): boolean {
  return /^bc1/i.test(text) ? isSegwitBitcoin(text) : isBase58Bitcoin(text)
}

// eip-55 hides the checksum in the letter case, so an all-lower address has none to check
export function ethereumChecksum(text: string): "valid" | "invalid" | "none" {
  const hex = text.slice(2)
  const lower = hex.toLowerCase()
  if (hex === lower || hex === hex.toUpperCase()) return "none"
  const hash = keccak256(new TextEncoder().encode(lower))
  const ok = [...hex].every((char, i) => {
    if (/\d/.test(char)) return true
    const nibble = i % 2 === 0 ? hash[i >> 1] >> 4 : hash[i >> 1] & 15
    return nibble >= 8 === (char === char.toUpperCase())
  })
  return ok ? "valid" : "invalid"
}

// monero encodes base58 in blocks of 11 characters for 8 bytes, the last 7 for 5
export function isMoneroAddress(text: string): boolean {
  const bytes: number[] = []
  for (let i = 0; i < text.length; i += 11) {
    const block = text.slice(i, i + 11)
    const value = base58Value(block)
    const decoded = value === null ? null : toBytes(value, block.length === 11 ? 8 : 5)
    if (!decoded) return false
    bytes.push(...decoded)
  }
  const body = Uint8Array.from(bytes.slice(0, -4))
  return sameBytes(Uint8Array.from(bytes.slice(-4)), keccak256(body))
}
