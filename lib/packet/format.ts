import { compressIPv6 } from "@/lib/network-utils"

export const hex = (value: number | bigint, digits = 4) =>
  `0x${value.toString(16).padStart(digits, "0")}`

export const hexBytes = (bytes: Uint8Array, separator = "") =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(separator)

export const macText = (bytes: Uint8Array) => hexBytes(bytes, ":")

export const ipv4Text = (bytes: Uint8Array) => bytes.join(".")

export function ipv6Text(bytes: Uint8Array): string {
  const groups: string[] = []
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16))
  return compressIPv6(groups.join(":"))
}

export const ipText = (bytes: Uint8Array) =>
  bytes.length === 4 ? ipv4Text(bytes) : bytes.length === 16 ? ipv6Text(bytes) : hexBytes(bytes)

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`

export const sizeText = (count: number) => plural(count, "byte")

const isPrintable = (byte: number) => byte >= 0x20 && byte < 0x7f

export const asciiChar = (byte: number) => (isPrintable(byte) ? String.fromCharCode(byte) : ".")

// utf-8 when it is valid, dots for anything that would not print
export function textOf(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8").decode(bytes)
  const clean = text.replace(/[\p{Cc}\p{Cf}]/gu, ".")
  return clean.includes("\ufffd") ? Array.from(bytes, asciiChar).join("") : clean
}

export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false
  const sample = bytes.subarray(0, 256)
  return sample.every((byte) => isPrintable(byte) || byte === 9 || byte === 10 || byte === 13)
}

export const clip = (text: string, max = 80) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

// bytes as text when they read as text, otherwise as hex
export const preview = (bytes: Uint8Array, max = 24): string =>
  bytes.length === 0
    ? "empty"
    : looksLikeText(bytes)
      ? clip(textOf(bytes), max * 3)
      : hexBytes(bytes.subarray(0, max), " ") + (bytes.length > max ? " …" : "")

const UNITS: Array<[number, string]> = [
  [86400, "day"],
  [3600, "hour"],
  [60, "minute"],
]

export function secondsText(seconds: number): string {
  if (seconds === 0xffffffff) return "infinite"
  const unit = UNITS.find(([size]) => seconds >= size && seconds % size === 0)
  const plain = plural(seconds, "second")
  return unit ? `${plain} (${plural(seconds / unit[0], unit[1])})` : plain
}

// a capture clock ticks in microseconds, which Date cannot hold
export function stampText(seconds: number): string {
  const micros = Math.round(seconds * 1e6)
  const date = new Date(Math.floor(micros / 1e6) * 1000)
  if (Number.isNaN(date.getTime())) return `${seconds} seconds after 1970`
  const fraction = String(micros % 1e6).padStart(6, "0")
  return `${date.toISOString().slice(0, 19).replace("T", " ")}.${fraction} UTC`
}

export const endpointText = (address: string, port?: number) =>
  port === undefined
    ? address
    : address.includes(":")
      ? `[${address}]:${port}`
      : `${address}:${port}`

export const listText = (items: readonly string[]) =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
