// crypto.getRandomValues only. draws are rejected, never folded: a modulo would favour some characters

export interface PasswordOptions {
  length: number
  uppercase: boolean
  lowercase: boolean
  numbers: boolean
  symbols: boolean
  // the symbols to draw from, for sites that only take some
  symbolSet?: string
  excludeAmbiguous: boolean
  excludeSimilar: boolean
}

export const CHARS = {
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  numbers: "0123456789",
  symbols: "!@#$%^&*()_+-=[]{}|;:,.<>?",
  ambiguous: "{}[]()/\\'\"`~,;:.<>",
  similar: "il1Lo0O",
} as const

export type RandomFill = (buffer: Uint32Array) => void

const defaultFill: RandomFill = (buffer) => {
  crypto.getRandomValues(buffer)
}

// what is left of each ticked class after the exclusions, without repeats
export function characterClasses(options: PasswordOptions): string[] {
  const symbols = (options.symbolSet ?? CHARS.symbols).replace(/[^!-/:-@[-`{-~]/g, "")
  const excluded = new Set<string>([
    ...(options.excludeAmbiguous ? CHARS.ambiguous : ""),
    ...(options.excludeSimilar ? CHARS.similar : ""),
  ])
  return [
    options.uppercase ? CHARS.uppercase : "",
    options.lowercase ? CHARS.lowercase : "",
    options.numbers ? CHARS.numbers : "",
    options.symbols ? symbols : "",
  ]
    .map((set) => [...new Set(set)].filter((char) => !excluded.has(char)).join(""))
    .filter((set) => set.length > 0)
}

// the characters actually drawn from. may be empty.
export function buildCharset(options: PasswordOptions): string {
  return characterClasses(options).join("")
}

// draws at or above the largest multiple of size under 2^32 are discarded
export function uniformIndex(size: number, fill: RandomFill = defaultFill): number {
  if (size <= 0) throw new Error("size must be positive")
  if (size === 1) return 0
  const limit = Math.floor(0x100000000 / size) * size
  const buffer = new Uint32Array(1)
  for (;;) {
    fill(buffer)
    if (buffer[0] < limit) return buffer[0] % size
  }
}

export class EmptyCharsetError extends Error {
  constructor() {
    super("No characters are left to choose from. Tick a character type or allow look-alikes.")
    this.name = "EmptyCharsetError"
  }
}

// redrawn whole until every class is in it, so each allowed password stays equally likely
export function generatePassword(options: PasswordOptions, fill: RandomFill = defaultFill): string {
  const classes = characterClasses(options)
  const charset = classes.join("")
  if (charset.length === 0) throw new EmptyCharsetError()
  const length = Math.max(classes.length, Math.floor(options.length))
  for (;;) {
    let password = ""
    for (let i = 0; i < length; i++) password += charset[uniformIndex(charset.length, fill)]
    if (classes.every((set) => [...password].some((char) => set.includes(char)))) return password
  }
}

function log2(value: bigint): number {
  if (value <= 0n) return 0
  const digits = value.toString(2)
  return digits.length - 53 > 0
    ? digits.length - 53 + Math.log2(Number(value >> BigInt(digits.length - 53)))
    : Math.log2(Number(value))
}

// how many passwords hold at least one of every class, by inclusion and exclusion
export function passwordBits(options: PasswordOptions): number {
  const sizes = characterClasses(options).map((set) => set.length)
  if (sizes.length === 0) return 0
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const length = BigInt(Math.max(sizes.length, Math.floor(options.length)))
  let count = 0n
  for (let mask = 0; mask < 1 << sizes.length; mask++) {
    const missing = sizes.filter((_, i) => mask & (1 << i))
    const left = BigInt(total - missing.reduce((sum, size) => sum + size, 0))
    count += (missing.length % 2 ? -1n : 1n) * left ** length
  }
  return log2(count)
}

export interface PassphraseOptions {
  words: number
  separator: string
  capitalize: boolean
  // a digit after one of the words, for sites that insist
  digit: boolean
}

export function generatePassphrase(
  list: readonly string[],
  options: PassphraseOptions,
  fill: RandomFill = defaultFill
): string {
  const words = Array.from({ length: options.words }, () => {
    const word = list[uniformIndex(list.length, fill)]
    return options.capitalize ? word[0].toUpperCase() + word.slice(1) : word
  })
  if (options.digit) words[uniformIndex(words.length, fill)] += String(uniformIndex(10, fill))
  return words.join(options.separator)
}

export function passphraseBits(listSize: number, options: PassphraseOptions): number {
  const digit = options.digit ? Math.log2(options.words * 10) : 0
  return options.words * Math.log2(listSize) + digit
}

// what a search meets first: everyone's birthday, year, and the keys in a row
export function isCommonPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin) || /^(\d\d)\1+$/.test(pin) || /^(?:19|20)\d\d$/.test(pin)) return true
  if (pin === "2580" || pin === "1004") return true
  const steps = [...pin].slice(1).map((digit, i) => Number(digit) - Number(pin[i]))
  return steps.every((step) => step === 1) || steps.every((step) => step === -1)
}

export function generatePin(length: number, fill: RandomFill = defaultFill): string {
  for (;;) {
    const pin = Array.from({ length }, () => uniformIndex(10, fill)).join("")
    if (!isCommonPin(pin)) return pin
  }
}

export interface Attack {
  label: string
  // guesses a second
  rate: number
}

// round figures for about eight high-end graphics cards running hashcat
export const ATTACKS: readonly Attack[] = [
  { label: "A sign-in page that allows ten tries a second", rate: 10 },
  { label: "A stolen bcrypt hash (cost 10), 50 thousand guesses a second", rate: 5e4 },
  { label: "A captured WPA2 Wi-Fi handshake, 20 million guesses a second", rate: 2e7 },
  { label: "A stolen NTLM or MD5 hash, 2 trillion guesses a second", rate: 2e12 },
]

const SPANS: Array<[seconds: number, name: string]> = [
  [1, "second"],
  [60, "minute"],
  [3600, "hour"],
  [86400, "day"],
  [31557600, "year"],
]

const POWERS: Array<[power: number, name: string]> = [
  [12, "trillion"],
  [9, "billion"],
  [6, "million"],
]

// the average search ends halfway through
export function crackTime(bits: number, rate: number): string {
  const seconds = 2 ** (bits - 1) / rate
  if (seconds < 1) return "less than a second"
  const [size, name] = SPANS.findLast(([span]) => seconds >= span)!
  const amount = seconds / size
  if (amount >= 1e15) return "longer than the universe has existed, many times over"
  const power = POWERS.find(([exponent]) => amount >= 10 ** exponent)
  if (power)
    return `${Math.round(amount / 10 ** power[0]).toLocaleString("en-US")} ${power[1]} years`
  const rounded = amount >= 10 ? Number(amount.toPrecision(2)) : Math.round(amount)
  return `${rounded.toLocaleString("en-US")} ${name}${rounded === 1 ? "" : "s"}`
}

export interface Strength {
  label: string
  tone: "weak" | "fair" | "strong"
  advice: string
}

export function strengthOf(bits: number): Strength {
  if (bits < 45) {
    return {
      label: "Weak",
      tone: "weak",
      advice: "Only safe where wrong guesses lock the account.",
    }
  }
  if (bits < 64) {
    return {
      label: "Fair",
      tone: "fair",
      advice: "Fine for a site with rate limits, but not if its password database leaks.",
    }
  }
  if (bits < 80) {
    return { label: "Good", tone: "strong", advice: "Holds up unless the site stored it badly." }
  }
  return {
    label: "Strong",
    tone: "strong",
    advice: "Holds up even if the site stored it badly and lost it.",
  }
}
