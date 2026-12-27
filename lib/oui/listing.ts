import { findMacs, type MacMatch } from "@/lib/mac-format"
import { compressIPv6, isValidIPv4, isValidIPv6 } from "@/lib/network-utils"

export interface ListingEntry {
  // 1-based, as an editor counts
  line: number
  hex: string
  // the address the way it was pasted
  text: string
  ip?: string
  // lease: what a dhcp server handed out. port: what a switch learned. table: anything else
  source: "table" | "lease" | "port"
  where?: string
  vlan?: string
  host?: string
  // which device the table came from, when the paste says so
  from?: string
}

export interface Listing {
  entries: ListingEntry[]
  // addresses nobody answered for
  silent: { ip: string; line: number }[]
  // lines that hold an address but could not be used
  unread: { text: string; line: number }[]
  // addresses a dhcp server set aside because something else already used them
  refused: { ip: string; line: number }[]
  // leases that ended or were replaced by a newer one
  expired: number
}

const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g

function findIps(line: string, macs: readonly MacMatch[]): string[] {
  let rest = line
  for (const mac of macs) {
    rest =
      rest.slice(0, mac.index) +
      " ".repeat(mac.text.length) +
      rest.slice(mac.index + mac.text.length)
  }
  const found = [...rest.matchAll(IPV4)]
    .filter(([text]) => isValidIPv4(text))
    .map((match) => ({ index: match.index, ip: match[0] }))
  for (const match of rest.matchAll(
    /(?<![0-9a-z])[0-9a-f:]*:[0-9a-f:.]*:[0-9a-f:.]*(?![0-9a-z])/gi
  )) {
    if (match[0] !== "::" && isValidIPv6(match[0])) {
      found.push({ index: match.index, ip: compressIPv6(match[0]) })
    }
  }
  return found.sort((a, b) => a.index - b.index).map(({ ip }) => ip)
}

const PORT =
  /^(?:(?:gi|te|fa|fo|hu|twe|eth|en|wl|vl|po|lo|br|tun|bond|ether|sfp|port|vm|veth|docker|ge-|xe-|et-|ae|irb|reth|lan|wan|internal|dmz|inside|outside|mgmt|management|trk|bridge)[\w./:-]*|\d+(?:\/\d+)+)$/i

function findWhere(line: string): string | undefined {
  const said = /\b(?:dev|on)\s+(\S+)/.exec(line)
  if (said) return said[1]
  return line
    .split(/[\s,;"()]+/)
    .filter((word) => PORT.test(word))
    .at(-1)
}

function findVlan(line: string, mac: MacMatch, where: string | undefined): string | undefined {
  const said =
    /\bvlan[\s-]?(\d{1,4})\b/i.exec(line) ?? /^(?:vl|vlan|irb\.)(\d{1,4})$/i.exec(where ?? "")
  if (said) return said[1]
  // switches put the number right before the address, aruba and hp right after it
  const before = /(?:^|[\s*+])(\d{1,4})\s+$/.exec(line.slice(0, mac.index))
  const after = /^\s+(\d{1,4})(?=\s)/.exec(line.slice(mac.index + mac.text.length))
  return (before ?? after)?.[1]
}

const HEADINGS = {
  mac: /^(?:mac|mac[ _-]?addr(?:ess)?|hw[ _-]?addr(?:ess)?|hardware[ _-]?addr(?:ess)?|physical[ _-]?address|link[ _-]?layer[ _-]?address|client[ _-]?id|clientidentifier|ethernet[ _-]?address)$/i,
  ip: /^(?:ip|ipv4|ip[ _-]?addr(?:ess)?|address|internet[ _-]?address|leased[ _-]?ip)$/i,
  host: /^(?:host|host[ _-]?name|name|device|client[ _-]?name|computer)$/i,
  where: /^(?:interface|if[ _-]?name|interface[ _-]?alias|port|switch[ _-]?port)$/i,
  vlan: /^vlan(?:[ _-]?id)?$/i,
  start: /^(?:lease[ _-]?)?(?:start|starts|from|issued)(?:[ _-]?time)?$/i,
  end: /^(?:lease[ _-]?)?(?:end|ends|expires?|expiry|expiration)(?:[ _-]?(?:time|date))?$/i,
  state: /^(?:address[ _-]?)?(?:state|status)$/i,
  // only kea has this one
  lifetime: /^valid_lifetime$/i,
}
type Column = keyof typeof HEADINGS

interface Csv {
  separator: string
  columns: Partial<Record<Column, number>>
  lease: boolean
}

function splitRow(line: string, separator: string): string[] {
  const cells: string[] = []
  let cell = ""
  let quoted = false
  for (const char of line) {
    if (char === '"') quoted = !quoted
    else if (char === separator && !quoted) {
      cells.push(cell.trim())
      cell = ""
    } else cell += char
  }
  return [...cells, cell.trim()]
}

function readHeadings(line: string): Csv | null {
  for (const separator of [",", ";", "\t"]) {
    const cells = splitRow(line, separator)
    if (cells.length < 2) continue
    const columns: Csv["columns"] = {}
    for (const column of Object.keys(HEADINGS) as Column[]) {
      const index = cells.findIndex((cell) => HEADINGS[column].test(cell))
      if (index >= 0) columns[column] = index
    }
    if (columns.mac === undefined) continue
    return { separator, columns, lease: /lease|expir|scope|client[ _-]?id/i.test(line) }
  }
  return null
}

const COMMAND =
  "(?:sh|show|display|get|diag|diagnose|arp|ip|cat|run|execute|exec|netsh|get-netneighbor)"
const PROMPT = new RegExp(`^\\s*(\\S*?)\\s*[#>$%]\\s*${COMMAND}(?:\\s|$)`, "i")
const LABEL = /^\s*(?:#+|=+|!+|\/\/|--+)\s*([^=#-].*?)\s*[=#-]*$/

// names in front of a prompt or in a comment line say whose table follows
function readLabel(line: string): { from: string | undefined } | null {
  const prompt = PROMPT.exec(line)
  if (prompt) {
    const name = prompt[1].replace(/^.*@/, "").replace(/[:(~].*$/, "")
    // a windows prompt is a folder, not a device
    const device = /^[a-z][\w.-]*$/i.test(name) && !prompt[1].includes("\\")
    return { from: device ? name : undefined }
  }
  const label = LABEL.exec(line)
  return label ? { from: label[1] } : null
}

const STAMP = /\d[/-]\d{1,2}[/-]\d+[ T]\d/
const NOTHING_THERE = /incomplete|failed|unreachable|no entry|,\s*(?:,|$)|""/i
// dnsmasq writes the end of the lease, the device, the address, its name and its client id
const DNSMASQ =
  /^\s*\d+\s+(?:[\da-f]{2}:){5}[\da-f]{2}\s+\S+\s+(\S+)\s+(?:\*|(?:[\da-f]{2}:)+[\da-f]{2})\s*$/i
// tables without separators: cisco dhcp snooping, and windows with address, scope, client id and state
const LEASE_ROW =
  /\sdhcp-snooping\s|^\s*[\d.]+\s+[\d.]+\s+[\da-f-]{17}\s(?:.*\s)?(?:(?:in)?active|offered|expired|declined|\w+reservation)\b/i
// how net-snmp prints an arp table: ipNetToMediaPhysAddress.<interface>.<address> = ...
const SNMP = /\bipNetTo\w+\.(\d+)\.((?:\d{1,3}\.){3}\d{1,3})\s*=/

function toTime(text: string | undefined): number {
  if (!text) return NaN
  return /^\d{9,11}$/.test(text) ? Number(text) * 1000 : Date.parse(text)
}

const vlanOf = (where: string | undefined) => /^(?:vl|vlan|irb\.)(\d{1,4})$/i.exec(where ?? "")?.[1]

interface Lease {
  entry: ListingEntry
  start: number
  csv?: Csv | null
}

// kea numbers its states: 1 is declined, 2 expired, 3 released. a lifetime of 0 deletes the lease
const KEA_DECLINED = "1"
const isPast = (state: string, lifetime: string | undefined) =>
  /^(?:expired|free|released|inactive|declined)$/i.test(state) ||
  (lifetime !== undefined && (/^[23]$/.test(state) || lifetime === "0"))

class Reader {
  readonly entries: ListingEntry[] = []
  readonly silent: Listing["silent"] = []
  readonly unread: Listing["unread"] = []
  private readonly leases = new Map<string, Lease[]>()
  private readonly refused = new Map<string, number>()
  private expired = 0
  private csv: Csv | null = null
  private from: string | undefined
  private section: string | undefined
  private scanned: string | undefined

  finish(): Listing {
    for (const held of this.leases.values()) {
      const newest = Math.max(...held.map(({ start }) => (Number.isNaN(start) ? -Infinity : start)))
      // only a readable, older start says a lease is history
      const current = held.filter(({ start }) => Number.isNaN(start) || start === newest)
      this.expired += held.length - current.length
      this.entries.push(...current.map(({ entry }) => entry))
    }
    return {
      entries: this.entries.sort((a, b) => a.line - b.line),
      silent: this.silent,
      unread: this.unread,
      refused: [...this.refused].map(([ip, line]) => ({ ip, line })),
      expired: this.expired,
    }
  }

  gap() {
    this.csv = null
  }

  private cells(line: string) {
    const cells = this.csv ? splitRow(line, this.csv.separator) : []
    return (column: Column) => cells[this.csv?.columns[column] ?? -1] || undefined
  }

  // kea appends every change to its file, so a row replaces the ones above it
  private replaced(ip: string, kea: boolean): Lease[] {
    const held = this.leases.get(ip) ?? []
    const left = kea ? held.filter(({ csv }) => csv !== this.csv) : held
    this.expired += held.length - left.length
    this.leases.set(ip, left)
    return left
  }

  // isc keeps every past lease in the file and appends the newest, so the last one standing counts
  block(kind: string, name: string, body: string, line: number) {
    const reserved = kind === "host"
    const ip = reserved ? /fixed-address\s+([\d.]+)/i.exec(body)?.[1] : name
    const state = /(?<!next |rewind )binding state (\w+)/i.exec(body)?.[1].toLowerCase() ?? "active"
    const mac = findMacs(/hardware\s+ethernet\s+([^;]+)/i.exec(body)?.[1] ?? "")[0]
    if (ip && state === "abandoned") {
      this.leases.delete(ip)
      this.refused.set(ip, line)
    } else if (ip && state !== "active") {
      this.leases.delete(ip)
      this.expired++
    } else if (ip && mac && isValidIPv4(ip)) {
      const host = reserved ? name : /client-hostname\s+"([^"]+)"/i.exec(body)?.[1]
      const entry: ListingEntry = { line, hex: mac.hex, text: mac.text, ip, source: "lease", host }
      this.expired += this.leases.get(ip)?.length ?? 0
      this.leases.set(ip, [{ entry: { ...entry, from: this.from }, start: NaN }])
      this.refused.delete(ip)
    } else {
      this.unread.push({ text: `${kind} ${name}`, line })
    }
  }

  plain(line: string, number: number) {
    const section = /^\s*Interface:\s+(\S+)/i.exec(line)
    const scan = /^Nmap scan report for .*?([\d.]+)\)?\s*$/.exec(line)
    if (section) {
      this.section = section[1]
      return
    }
    if (scan) {
      this.scanned = scan[1]
      return
    }
    const label = readLabel(line)
    if (label) {
      // the dashes under a heading name no device
      if (/[\p{L}\p{N}]/u.test(line)) this.from = label.from
      this.section = undefined
      this.csv = null
      return
    }
    this.csv = readHeadings(line) ?? this.csv
    const [ip] = findIps(line, [])
    if (!ip) return
    const cell = this.cells(line)
    const lifetime = cell("lifetime")
    const kea = lifetime !== undefined
    if (kea) this.replaced(ip, true)
    // a declined lease keeps its state when kea deletes it
    if (kea && isPast(cell("state") ?? "", lifetime)) {
      this.refused.delete(ip)
      this.expired++
    } else if ((kea && cell("state") === KEA_DECLINED) || /BAD_ADDRESS/.test(line)) {
      this.refused.set(ip, number)
    } else if (!kea && NOTHING_THERE.test(line)) this.silent.push({ ip, line: number })
    else this.unread.push({ text: line.trim(), line: number })
  }

  row(line: string, number: number, macs: readonly MacMatch[]) {
    const cell = this.cells(line)
    const dnsmasq = DNSMASQ.exec(line)
    const snmp = SNMP.exec(line)
    const ips = snmp ? [snmp[2]] : findIps(cell("ip") ?? line, cell("ip") ? [] : macs)

    // windows dhcp files a clash under this name, with a made-up client id
    if (/BAD_ADDRESS/.test(line) && ips[0]) {
      this.refused.set(ips[0], number)
      return
    }

    const found = snmp ? `interface ${snmp[1]}` : dnsmasq ? undefined : findWhere(line)
    const where = cell("where") ?? found ?? this.section
    const listed = dnsmasq ? macs.slice(0, 1) : findMacs(cell("mac") ?? "")
    const wanted = listed.length > 0 ? listed : macs
    for (const [position, mac] of wanted.entries()) {
      const paired =
        ips.length === wanted.length ? ips[position] : position === 0 ? ips[0] : undefined
      const ip = paired ?? (/^\s*MAC Address:/.test(line) ? this.scanned : undefined)
      if (/^0{12}$/.test(mac.hex) && ip) {
        this.silent.push({ ip, line: number })
        continue
      }
      const vlan = cell("vlan") ?? (ip ? vlanOf(where) : findVlan(line, mac, where))
      const leased =
        this.csv?.lease ||
        dnsmasq ||
        mac.clientId ||
        LEASE_ROW.test(line) ||
        (/,.*,/.test(line) && STAMP.test(line))
      const entry: ListingEntry = {
        line: number,
        hex: mac.hex,
        text: mac.text,
        source: ip ? (leased ? "lease" : "table") : where || vlan ? "port" : "table",
        ip,
        where,
        vlan,
        host: cell("host") ?? (dnsmasq && dnsmasq[1] !== "*" ? dnsmasq[1] : undefined),
        from: this.from,
      }
      if (!ip || entry.source !== "lease") {
        this.entries.push(entry)
      } else {
        const lifetime = cell("lifetime")
        const held = this.replaced(ip, lifetime !== undefined)
        if (isPast(cell("state") ?? "", lifetime)) this.expired++
        else held.push({ entry, start: toTime(cell("start") ?? cell("end")), csv: this.csv })
        if (lifetime !== undefined) this.refused.delete(ip)
      }
    }
  }
}

// reads any mix of arp, neighbour, lease and switch tables, csv or not, one line at a time
export function readListing(text: string): Listing {
  const lines = text.split(/\r\n|\r|\n/)
  const reader = new Reader()
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const block = /^\s*(lease|host)\s+(\S+)\s*\{/i.exec(line)
    if (block) {
      const start = index + 1
      let body = line.slice(block[0].length)
      while (!body.includes("}") && index + 1 < lines.length) body += `\n${lines[++index]}`
      reader.block(block[1].toLowerCase(), block[2], body, start)
    } else if (!line.trim()) {
      reader.gap()
    } else {
      const macs = findMacs(line)
      if (macs.length > 0) reader.row(line, index + 1, macs)
      else reader.plain(line, index + 1)
    }
  }
  return reader.finish()
}
