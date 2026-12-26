import { describeCron, isCronMacro } from "@/lib/cron"
import { statusWords } from "@/lib/http-response"
import { bigIntToAddress } from "@/lib/net/cidr"
import { portEntry, portsNamed, searchPorts } from "@/lib/reference/service-ports"
import { nsToMs, parseTimestampInput } from "@/lib/timestamp"
import { isValidVLANId, parseVLANList } from "@/lib/vlan-utils"
import { portFacts } from "./host"
import {
  count,
  link,
  many,
  open,
  paste,
  sentence,
  type QuickAnswer,
  type QuickFact,
} from "./shared"

function status(code: number): QuickAnswer | null {
  const { name, meaning } = statusWords(code)
  if (!name) return null
  return {
    kind: "http-status",
    title: `HTTP ${code} ${name}`,
    facts: [{ label: "Means", value: sentence(meaning) }],
    actions: [
      {
        slug: "http-headers",
        label: "Read the headers a site sends",
        href: link("http-headers"),
      },
    ],
  }
}

function port(n: number): QuickAnswer {
  const alsoStatus = n >= 200 && n < 600 ? status(n) : null
  const known = portEntry(n)
  const facts: QuickFact[] = portFacts(n)
  // nobody types 404 to ask about a port
  if (alsoStatus && !known) {
    return {
      ...alsoStatus,
      actions: [...alsoStatus.actions, open("port-reference", String(n), { label: `Port ${n}` })],
    }
  }
  if (alsoStatus)
    facts.push({
      label: "As HTTP status",
      value: `${alsoStatus.title.slice(5)}, ${alsoStatus.facts[0].value}`,
    })
  return {
    kind: "port",
    title: known ? `Port ${n}, ${known.service}` : `Port ${n}`,
    facts,
    actions: [
      open("port-reference", String(n)),
      {
        slug: "port-scanner",
        label: `Test if port ${n} is open somewhere`,
        href: link("port-scanner", { ports: String(n) }),
      },
    ],
  }
}

const SPANS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_557_600_000],
  ["month", 2_629_800_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
  ["second", 1000],
]

function relative(ms: number): string {
  const [unit, size] = SPANS.find(([, span]) => Math.abs(ms) >= span) ?? ["second", 1000]
  return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(Math.round(ms / size), unit)
}

const UNIT_NAME = { s: "seconds", ms: "milliseconds", us: "microseconds", ns: "nanoseconds" }

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function instant(ms: number, title: string, text: string) {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return {
    kind: "timestamp",
    title,
    facts: [
      { label: "UTC", value: date.toISOString().replace(".000Z", "Z") },
      {
        label: "Your time",
        value: date.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "long" }),
      },
      { label: "Relative", value: relative(ms - Date.now()) },
    ],
    actions: [open("timestamp-converter", text)],
  } satisfies QuickAnswer
}

// read by the converter itself, so the page it opens gives the same answer
function timestamp(text: string): QuickAnswer | null {
  const read = parseTimestampInput(text, { timeZone: browserZone() })
  if (!read.ok) return null
  const ms = nsToMs(read.ns)
  const number = read.kind === "numeric" || read.kind === "id"
  const unix = read.unit && read.unit in UNIT_NAME ? read.unit : null
  const title = unix
    ? `Unix time in ${UNIT_NAME[unix as keyof typeof UNIT_NAME]}`
    : number
      ? `${read.label}, holds a time`
      : "Date and time"
  const answer = instant(ms, title, text)
  if (!unix)
    answer?.facts.splice(1, 0, { label: "Unix time", value: String(Math.floor(ms / 1000)) })
  if (read.note) answer?.facts.push({ label: "Note", value: read.note })
  return answer
}

function integerAddress(value: bigint, typed: string): QuickAnswer {
  const ip = bigIntToAddress(value, 4)
  return {
    kind: "ipv4-address",
    title: `IPv4 address ${ip}`,
    facts: [{ label: "Written as", value: typed }],
    actions: [open("ip-converter", typed), open("lookup", ip, { label: `Look up ${ip}` })],
  }
}

const TIME_DIGITS = new Set([10, 13, 16, 17, 18, 19])
const SOON_S = 10 * 31_557_600

function digits(text: string): QuickAnswer | null {
  if (text.length > 1 && text.startsWith("0")) return null
  if (text.length <= 5) {
    const n = Number(text)
    return n >= 1 && n <= 65535 ? port(n) : null
  }
  const value = BigInt(text)
  // 20260105 is a day before it is a number, and so is 20260105093000
  if (text.length === 8 || text.length === 14) {
    const day = timestamp(text)
    if (day?.title === "Date and time") return day
  }
  // below 1.0.0.0 it is just a number, and past 2038 it is an address before it is a time
  const isAddress = value >= 2n ** 24n && value < 2n ** 32n
  if (isAddress && (text.length < 10 || value > 2n ** 31n)) return integerAddress(value, text)
  if (!TIME_DIGITS.has(text.length)) return null
  const answer = timestamp(text)
  if (answer && isAddress && Number(value) > Date.now() / 1000 + SOON_S)
    answer.facts.push({ label: "As an address", value: bigIntToAddress(value, 4) })
  return answer
}

const MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i
const DATED =
  /^(?:\d{10}\.\d{1,9}|\d{4}[-/]\d{2}[-/]\d{2}(?:[T ].*)?|\d{1,2}[/.]\d{1,2}[/.]\d{4}(?:[, ].*)?|(?:19|20)\d{6}T\d{4,6}(?:\.\d+)?(?:Z|[+-]\d{4})?|\d{14}(?:\.\d+)?Z|\{?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?|[0-7][0-9A-HJKMNP-TV-Z]{25}|(?=.*[a-f])[0-9a-f]{24})$/i

// dates out of logs, mail and headers, and the ids that carry a time
export function readDate(text: string): QuickAnswer | null {
  const written = text.length < 60 && MONTH.test(text) && /\d{4}/.test(text) && /\d:|\s/.test(text)
  if (written || DATED.test(text)) return timestamp(text) ?? uuid(text)
  return null
}

// a random uuid holds nothing, and saying so is the answer
function uuid(text: string): QuickAnswer | null {
  const version = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-([1-8])[0-9a-f]{3}-/i.exec(text)?.[1]
  if (!version) return null
  return {
    kind: "text",
    title: `UUID version ${version}`,
    facts: [
      { label: "Holds", value: version === "4" ? "Random bits, no time or place" : "No time" },
    ],
    actions: [
      {
        slug: "random-generator",
        label: "Make new ones",
        href: link("random-generator", { tab: "uuid" }),
      },
    ],
  }
}

const NAMED_PORT = /^(?:(?:tcp|udp)?\s*ports?\s*[:#]?\s*|:|(?:tcp|udp)[\s/:]+)(\d{1,5})$/i
const QUESTION = /^what(?:\s+is|\s+uses|\s+runs\s+on|'?s)\s+(?:on\s+)?/i
const PORT_THEN = /^(\d{1,5})\s*\/\s*(?:tcp|udp)$/i
const NAMED_STATUS = /^(?:(?:http|status|error)(?:\s*(?:status|code|error))*\s*:?\s*)([2-5]\d\d)\b/i

export function readNumber(text: string): QuickAnswer | null {
  if (/^\d+$/.test(text)) return digits(text)
  const asked = text
    .replace(/^(?:what|which)\s+port\s+is\s+(?=\d)/i, "port ")
    .replace(QUESTION, "")
    .replace(/\s+(?:used\s+)?for$/i, "")
  const named = NAMED_PORT.exec(asked) ?? PORT_THEN.exec(asked)
  if (named && Number(named[1]) >= 1 && Number(named[1]) <= 65535) return port(Number(named[1]))
  const code = NAMED_STATUS.exec(text)
  if (code) return status(Number(code[1]))
  // "502 bad gateway", copied out of a browser
  const worded = /^([2-5]\d\d)\s+([a-z' ]+)$/i.exec(text)
  if (worded) {
    const answer = status(Number(worded[1]))
    if (answer?.title.slice(9).toLowerCase() === worded[2].toLowerCase()) return answer
  }
  const hexAddress = /^0x([0-9a-f]{8})$/i.exec(text)
  if (hexAddress) return integerAddress(BigInt(text), text)
  return serviceNamed(text)
}

const PORT_OF =
  /^(?:(?:what|which)\s+(?:is\s+the\s+)?)?(?:default\s+)?ports?\s+(?:is|are|does|do|for|of|number\s+for)\s+(.+?)(?:\s+(?:use|uses|run\s+on|on))?$/i
const SERVICE_PORT = /^(?:default\s+)?(\S+(?:\s\S+)?)\s+(?:default\s+)?ports?(?:\s+numbers?)?$/i

// "ssh port", "what port does rdp use"
function serviceNamed(text: string): QuickAnswer | null {
  const name = (PORT_OF.exec(text) ?? SERVICE_PORT.exec(text))?.[1]
  const ports = name ? portsNamed(name) : []
  if (ports.length === 0) return null
  if (ports.length === 1) return port(ports[0])
  return {
    kind: "numbers",
    title: `Ports for ${name}`,
    facts: ports.map((n) => ({ label: `Port ${n}`, value: portEntry(n)!.service })),
    actions: [open("port-reference", ports.join(","), { label: "See what uses these ports" })],
  }
}

const LIST = /^\d{1,5}(?:\s*-\s*\d{1,5})?(?:\s*,\s*\d{1,5}(?:\s*-\s*\d{1,5})?)*$/
const PORT_LIST = /^(?:tcp|udp)?\s*ports?\s*:?\s+(.+)$/i
const VLAN_LIST =
  /^(?:int(?:erface)?\s+)?(?:switchport trunk (?:allowed|native) )?vlans?\s*(?:add|id)?\s*:?\s*(.+)$/i

const vlanKind = (id: number) =>
  id === 1
    ? "The default VLAN on most switches, best left unused"
    : id >= 1002 && id <= 1005
      ? "Reserved on Cisco switches for Token Ring and FDDI"
      : id > 1005
        ? "Extended range"
        : "Normal range"

// said plainly for a number no switch takes
export function whyNotVlan(text: string): string | null {
  const id = /^vlan\s*(?:id\s*)?:?\s*(\d+)$/i.exec(text)?.[1]
  return id && !isValidVLANId(Number(id))
    ? `VLAN IDs go from 1 to 4094, so ${id} is not one.`
    : null
}

// 1-1024 is a port range; nobody plans that many vlans at once
const MANY_VLANS = 500

// "10,20,30-40" could be vlans or ports, so both readings are offered unless a word settles it
export function readNumberList(text: string): QuickAnswer | null {
  const asPorts = PORT_LIST.exec(text)?.[1]
  const asVlans = VLAN_LIST.exec(text)?.[1]
  const list = (asPorts ?? asVlans ?? text)
    .trim()
    .replace(/(\d)(?:\s*(?:,|&|\band\b)\s*|\s+)(?=\d)/g, (gap, digit: string) =>
      asPorts || asVlans || gap.includes(",") ? `${digit},` : gap
    )
  if (!LIST.test(list)) return null
  // one bare number was read already, and 2021-44228 is a cve without its prefix
  if (!asPorts && !asVlans && /^(?:\d+|(?:19|20)\d\d-\d{4,5})$/.test(list)) return null
  const parts = list.split(",").map((part) => part.trim())
  const numbers = parts.flatMap((part) => part.split("-").map(Number))
  if (numbers.some((n) => n < 1 || n > 65535)) return null

  const names = parts.map((part) =>
    part.includes("-") ? undefined : portEntry(Number(part))?.service
  )
  const known = names.filter(Boolean)
  const ranges = parts
    .filter((part) => part.includes("-"))
    .map((part) => part.split("-").map(Number) as [number, number])
  const inRanges = searchPorts({ kind: "ports", ranges }).map((entry) => entry.service)
  const services = [...known, ...inRanges]
  const asPortsText =
    ranges.length === 0
      ? parts.map((part, i) => names[i] ?? part).join(", ")
      : `${services.slice(0, 5).join(", ")}${services.length > 5 ? ` and ${services.length - 5} more` : ""}`
  const vlans = numbers.every(isValidVLANId) ? parseVLANList(list) : []
  const portsFirst =
    asPorts !== undefined ||
    (asVlans === undefined &&
      (known.length * 2 > parts.length || vlans.length === 0 || vlans.length > MANY_VLANS))
  const reference = open("port-reference", list, { label: "See what uses these ports" })
  const manager = {
    slug: "vlan-manager",
    label: "Plan VLANs and trunks",
    href: link("vlan-manager", { vlans: `vlan ${list}` }),
  }
  const showVlans = asPorts === undefined && vlans.length > 0
  const showPorts = asVlans === undefined
  const oneVlan = asVlans !== undefined && vlans.length === 1
  if (!showVlans && !showPorts) return null
  return {
    kind: "numbers",
    title: oneVlan
      ? `VLAN ${vlans[0]}`
      : portsFirst
        ? "List of ports"
        : asVlans
          ? "List of VLANs"
          : "List of numbers",
    facts: [
      ...(showPorts && services.length > 0 ? [{ label: "As ports", value: asPortsText }] : []),
      ...(oneVlan ? [{ label: "Kind", value: vlanKind(vlans[0]) }] : []),
      ...(showVlans && !oneVlan
        ? [
            {
              label: portsFirst || asVlans === undefined ? "As VLANs" : "VLANs",
              value: `${count(vlans.length)}, from ${vlans[0]} to ${vlans[vlans.length - 1]}`,
            },
          ]
        : []),
    ],
    actions: !showVlans
      ? [reference]
      : !showPorts
        ? [manager]
        : portsFirst
          ? [reference, manager]
          : [manager, reference],
  }
}

const CRON_FIELD = /^[\d*/,\-?LW#a-z]+$/i

export function readCron(text: string): QuickAnswer | null {
  const fields = text.split(/\s+/)
  const shaped =
    (fields.length === 5 || fields.length === 6) &&
    fields.every((field) => CRON_FIELD.test(field)) &&
    fields.some((field) => /^[\d*]/.test(field))
  if (!isCronMacro(text) && !shaped) return null
  const { description } = describeCron(text)
  if (!description) return null
  return {
    kind: "cron",
    title: "Cron schedule",
    facts: [{ label: "Runs", value: description }],
    actions: [open("cron-parser", text)],
  }
}

const CVE = /\bcve[-\s:]*(\d{4})[-\s](\d{4,})\b/gi

export function readCve(text: string): QuickAnswer | null {
  if (text.replace(CVE, "").replace(/[\s,;.]+/g, "")) return null
  const ids = [
    ...new Set([...text.matchAll(CVE)].map(([, year, number]) => `CVE-${year}-${number}`)),
  ]
  if (ids.length === 0) return null
  const one = ids.length === 1
  return {
    kind: "cve",
    title: one ? ids[0] : `List of ${many(ids.length, "vulnerability", "vulnerabilities")}`,
    facts: one ? [{ label: "Reserved in", value: ids[0].slice(4, 8) }] : [],
    actions: [
      open("cve-lookup", ids.join(" "), {
        label: one ? "See how bad it is and whether it is exploited" : "See which matter most",
      }),
    ],
  }
}

const HASHES: Record<number, string> = {
  32: "MD5, or NTLM",
  40: "SHA-1, or a Git commit",
  56: "SHA-224",
  64: "SHA-256",
  96: "SHA-384",
  128: "SHA-512",
}

// "<hash>  file.iso" from sha256sum, and "SHA256 (file.iso) = <hash>" from bsd and fedora
const SUM_LINE = /^(?:(?:md5|sha-?\d{1,3})\s*[:=]\s*)?([0-9a-f]{32,128})(?:\s+\*?(\S.*))?$/i
const TAGGED_LINE = /^(?:md5|sha-?\d{1,3}(?:[-/]\d{3})?)\s*\((.+)\)\s*=\s*([0-9a-f]{32,128})$/i

export function readHash(text: string): QuickAnswer | null {
  const tagged = TAGGED_LINE.exec(text)
  const [, sum, file] = tagged ? [text, tagged[2], tagged[1]] : (SUM_LINE.exec(text) ?? [])
  const type = sum && HASHES[sum.length]
  if (!type) return null
  const hash = sum.toLowerCase()
  return {
    kind: "hash",
    title: `Hash, ${type}`,
    facts: [
      { label: "Length", value: many(hash.length * 4, "bit") },
      ...(file ? [{ label: "File", value: file }] : []),
    ],
    actions: [
      open("ioc-extractor", hash, { label: "Find it on VirusTotal and other services" }),
      // in file mode the only text field is the checksum to compare with
      paste("hash-generator", hash, { label: "Compare it with a file", params: { mode: "file" } }),
    ],
  }
}

export function readColor(text: string): QuickAnswer | null {
  const hex = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text)
  if (!hex && !/^(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\([^()]+\)$/i.test(text)) return null
  return {
    kind: "color",
    title: `Colour ${text}`,
    facts: [],
    actions: [open("color-converter", text, { label: "See it in every notation" })],
  }
}
