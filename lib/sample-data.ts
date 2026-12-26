import { type Rng, LOREM_MAX, countWords, generateLorem, type LoremMode } from "@/lib/lorem"
import { pad } from "@/lib/timezones"

export type SampleKind =
  "hostnames" | "ipv4" | "ipv6" | "mac" | "access-log" | "ssh-log" | "firewall-log"
export type TextKind = LoremMode | SampleKind

interface KindInfo {
  label: string
  one: string
  many: string
  max: number
  // how many to start with
  start: number
  // what makes the data safe to paste anywhere
  note?: string
}

const ADDRESSES = "Every address is from the ranges kept for documentation"

export const TEXT_KINDS: Record<TextKind, KindInfo> = {
  paragraphs: {
    label: "Paragraphs",
    one: "paragraph",
    many: "paragraphs",
    max: LOREM_MAX.paragraphs,
    start: 3,
  },
  sentences: {
    label: "Sentences",
    one: "sentence",
    many: "sentences",
    max: LOREM_MAX.sentences,
    start: 5,
  },
  words: { label: "Words", one: "word", many: "words", max: LOREM_MAX.words, start: 50 },
  hostnames: {
    label: "Host names",
    one: "host name",
    many: "host names",
    max: 200,
    start: 10,
    note: "example.com is kept for examples (RFC 2606), so none of these names belongs to anyone.",
  },
  ipv4: {
    label: "IPv4 addresses",
    one: "IPv4 address",
    many: "IPv4 addresses",
    max: 200,
    start: 10,
    note: `${ADDRESSES} (RFC 5737), so none of them reaches a real machine.`,
  },
  ipv6: {
    label: "IPv6 addresses",
    one: "IPv6 address",
    many: "IPv6 addresses",
    max: 200,
    start: 10,
    note: "Every address is from 2001:db8::/32, which is kept for documentation (RFC 3849).",
  },
  mac: {
    label: "MAC addresses",
    one: "MAC address",
    many: "MAC addresses",
    max: 200,
    start: 10,
    note: "Every address is from 00:00:5E:00:53:00 to FF, which is kept for documentation (RFC 7042).",
  },
  "access-log": {
    label: "Web server log",
    one: "log line",
    many: "log lines",
    max: 500,
    start: 20,
    note: `Combined log format, as Apache and nginx write it. ${ADDRESSES} (RFC 5737).`,
  },
  "ssh-log": {
    label: "SSH login log",
    one: "log line",
    many: "log lines",
    max: 500,
    start: 20,
    note: `OpenSSH lines as syslog writes them. ${ADDRESSES} (RFC 5737).`,
  },
  "firewall-log": {
    label: "Linux firewall log",
    one: "log line",
    many: "log lines",
    max: 500,
    start: 20,
    note: `Blocked packets as UFW logs them. ${ADDRESSES} (RFC 5737).`,
  },
}

export const isProse = (kind: TextKind): kind is LoremMode => kind in LOREM_MAX

/** the same seed always gives the same text, so a link can carry it */
export function seededRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const NETWORKS = ["192.0.2", "198.51.100", "203.0.113"]
const ROLES = ["web", "db", "mail", "dns", "vpn", "proxy", "cache", "app", "backup", "monitor"]
const SITES = ["", "", "lab.", "dc1.", "dc2.", "branch."]
const PATHS = ["/", "/login", "/api/v1/devices", "/api/v1/status", "/assets/app.js", "/favicon.ico"]
const AGENTS = [
  "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "curl/8.5.0",
]
const STATUSES = [200, 200, 200, 200, 200, 301, 304, 401, 404, 500]
const LOGINS = ["root", "admin", "oracle", "test", "ubuntu", "postgres"]
const STAFF = ["alice", "bob", "carol"]
const PORTS = [22, 23, 80, 443, 445, 1433, 3389, 5900, 8080]
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
// fixed, so the same link gives the same lines on any day
const FIRST_LINE = Date.UTC(2026, 0, 5, 9, 0, 0)

function lineMaker(kind: SampleKind, rng: Rng): () => string {
  const upTo = (n: number) => Math.floor(rng() * n)
  const from = <T>(list: readonly T[]) => list[upTo(list.length)]
  const hex = (n: number) => (1 + upTo(n - 1)).toString(16)
  const v4 = () => `${from(NETWORKS)}.${1 + upTo(254)}`
  const mac = () => `00:00:5e:00:53:${upTo(256).toString(16).padStart(2, "0")}`
  let clock = FIRST_LINE
  const tick = () => {
    clock += (1 + upTo(45)) * 1000
    return new Date(clock)
  }
  const syslog = (host: string) => {
    const at = tick()
    const day = String(at.getUTCDate()).padStart(2)
    return `${MONTHS[at.getUTCMonth()]} ${day} ${at.toISOString().slice(11, 19)} ${host}`
  }

  switch (kind) {
    case "hostnames":
      return () => `${from(ROLES)}-${pad(1 + upTo(24))}.${from(SITES)}example.com`
    case "ipv4":
      return v4
    case "ipv6":
      return () => `2001:db8:${hex(0x1000)}:${hex(0x100)}::${hex(0x10000)}`
    case "mac":
      return () => mac().toUpperCase()
    case "access-log":
      return () => {
        const at = tick()
        const when = `${pad(at.getUTCDate())}/${MONTHS[at.getUTCMonth()]}/${at.getUTCFullYear()}:${at.toISOString().slice(11, 19)} +0000`
        const status = from(STATUSES)
        const path = from(PATHS)
        const method = path === "/login" ? "POST" : "GET"
        const size = status === 304 ? "-" : 200 + upTo(48000)
        return `${v4()} - - [${when}] "${method} ${path} HTTP/1.1" ${status} ${size} "-" "${from(AGENTS)}"`
      }
    case "ssh-log":
      return () => {
        const head = `${syslog("bastion-01")} sshd[${2000 + upTo(6000)}]:`
        const tail = `from ${v4()} port ${32768 + upTo(28000)} ssh2`
        const roll = upTo(10)
        if (roll < 3) return `${head} Accepted publickey for ${from(STAFF)} ${tail}`
        const known = roll < 5
        return `${head} Failed password for ${known ? "root" : `invalid user ${from(LOGINS.slice(1))}`} ${tail}`
      }
    case "firewall-log":
      return () => {
        const udp = upTo(5) === 0
        const frame = `IN=eth0 OUT= MAC=${mac()}:${mac()}:08:00`
        const packet = `SRC=${v4()} DST=192.0.2.10 LEN=${udp ? 76 : 60} TOS=0x00 PREC=0x00 TTL=${40 + upTo(80)} ID=${upTo(65536)}`
        const ports = `SPT=${1024 + upTo(64000)} DPT=${udp ? from([53, 123, 161, 1900]) : from(PORTS)}`
        const rest = udp
          ? `PROTO=UDP ${ports} LEN=56`
          : `DF PROTO=TCP ${ports} WINDOW=64240 RES=0x00 SYN URGP=0`
        return `${syslog("fw-01")} kernel: [UFW BLOCK] ${frame} ${packet} ${rest}`
      }
  }
}

export function sampleLines(kind: SampleKind, count: number, rng: Rng): string[] {
  const make = lineMaker(kind, rng)
  const seen = new Set<string>()
  // a list of addresses or names reads better without repeats; the ranges are bigger than the limit
  while (seen.size < count) seen.add(make())
  return [...seen]
}

export function makeText(
  kind: TextKind,
  count: number,
  seed: number,
  startWithLorem: boolean
): string {
  const rng = seededRng(seed)
  return isProse(kind)
    ? generateLorem({ mode: kind, count, startWithLorem }, rng)
    : sampleLines(kind, count, rng).join("\n")
}

export function describeText(kind: TextKind, count: number, text: string): string {
  const { one, many } = TEXT_KINDS[kind]
  const size = `${text.length.toLocaleString("en-US")} characters`
  const words =
    kind === "paragraphs" || kind === "sentences"
      ? `${countWords(text).toLocaleString("en-US")} words, `
      : ""
  return `${count} ${count === 1 ? one : many}, ${words}${size}`
}
