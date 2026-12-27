import { addressToBigInt, bigIntToAddress, blockAt, widthOf, type Block } from "@/lib/net/cidr"
import { isValidIPv4, isValidIPv6, parsePrefixText } from "@/lib/network-utils"
import { maskLength } from "@/lib/routing/lines"
import { formatVlanIds, isValidVLANId, readVlanIds } from "@/lib/vlan-utils"
import type { LineProblem, PortLine, PortRun, Vlan, VlanSubnet } from "./model"

const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}\u2026` : text)

const splitLines = (text: string) =>
  text.split(/\r\n|\r|\n/).map((raw, index) => {
    const [body, ...note] = raw.split(/(?:^|\s)#\s*/)
    return {
      line: index + 1,
      body: body.trim(),
      indented: /^\s/.test(body),
      note: note.join(" ").trim(),
    }
  })

// the first host, or the only choice where a subnet is too small to have one
export function firstHost(block: Block): string {
  const small = widthOf(block.version) - block.prefix <= 1
  return bigIntToAddress(small ? block.base : block.base + 1n, block.version)
}

const looksLikeAddress = (token: string) =>
  /^\d+(\.\d+){2,}(\/|$)/.test(token) || (/^[0-9a-f:.]+(\/|$)/i.test(token) && token.includes(":"))

// 10.0.10.1/24 names the gateway as well as the subnet, because .1 is a host in it
function toSubnet(address: string, prefix: number): VlanSubnet {
  const { value, version } = addressToBigInt(address)!
  const block = blockAt(value, prefix, version)
  const host = value !== block.base
  return { block, gateway: host ? address : firstHost(block), stated: host }
}

interface Fields {
  id: number | null
  idText: string | null
  name: string
  subnets: VlanSubnet[]
}

// in "show vlan brief" the status and the ports follow the name
const STATUS = /\s+(?:active|suspended|act\/\w+|sus\/\w+)(?:\s.*)?$/i

function readFields(line: string): Fields | string {
  const body = /^\d+\s/.test(line) ? line.replace(STATUS, "") : line
  // "10, Guest WiFi, 10.0.10.0/24" keeps the words of a name together, and "10 Users a, b" has none to keep
  const separated =
    /^(?:vlan[\s-]*)?\d+\s*[,;|\t]/i.test(body) || /^[^\d,;|\t]+[,;|\t]\s*\d+\b/.test(body)
  const cells = separated ? body.split(/\s*[,;|\t]\s*/) : body.split(/[\s,;|\t]+/)
  const fields: Fields = { id: null, idText: null, name: "", subnets: [] }
  const words: string[] = []
  let gatewayNext = false
  let bare: string | null = null

  for (const cell of cells.map((item) => item.replace(/^"|"$/g, "").trim()).filter(Boolean)) {
    // "10:", "10*" and "VLAN 10" in one cell are all the id
    const tagged = /^(?:vlan[\s-]*)?(\d+)[:*]?$/i.exec(cell)
    if (fields.idText === null && tagged) {
      fields.idText = tagged[1]
      fields.id = Number(fields.idText)
      continue
    }
    if (/^(gw|gateway|via)$/i.test(cell)) {
      gatewayNext = true
      continue
    }
    if (/^vlan$/i.test(cell) && words.length === 0) continue
    if (looksLikeAddress(cell)) {
      const [address, length, extra] = cell.split("/")
      const valid = isValidIPv4(address) || isValidIPv6(address)
      if (!valid || extra !== undefined) return `"${cell}" is not an address.`
      if (length !== undefined) {
        const width = isValidIPv4(address) ? 32 : 128
        const prefix = parsePrefixText(length, width) ?? maskLength(length)
        if (prefix === null) return `/${length} is not a prefix length.`
        fields.subnets.push(toSubnet(address, prefix))
        continue
      }
      const mask = bare === null ? null : maskLength(address)
      if (bare !== null && mask !== null) {
        fields.subnets.push(toSubnet(bare, mask))
        bare = null
        continue
      }
      const own = fields.subnets.findLast(
        (subnet) => subnet.block.version === addressToBigInt(address)!.version
      )
      if (own && (gatewayNext || !own.stated)) {
        own.gateway = address
        own.stated = true
        gatewayNext = false
        continue
      }
      bare = address
      continue
    }
    words.push(cell)
  }
  if (bare !== null) return `${bare} needs a prefix length, such as ${bare}/24.`
  // the dashes in "10 - Users - 10.0.10.0/24" are not part of the name
  fields.name = words.join(" ").replace(/^[-\u2013]\s+|\s+[-\u2013]$/g, "")
  return fields
}

export interface ParsedVlans {
  vlans: Vlan[]
  problems: LineProblem[]
}

const badId = (text: string): string =>
  text === "0" || text === "4095"
    ? `${text} is reserved by 802.1Q. VLAN IDs run from 1 to 4094.`
    : `${text} is not a VLAN ID. They run from 1 to 4094.`

// device lines inside a block that say nothing about the plan
const BLOCK_NOISE =
  /^(exit|end|state|no|shutdown|description|untagged|tagged|voice|mtu|ip (helper|vrf|ospf|proxy|route|dhcp)|ipv6 (nd|ospf|enable)|standby|vrrp|active|conf)/i

const TABLE = /^\s*VLAN\s+Name\s+Status\b/im
const JUNOS_VLAN = /^set vlans ("[^"]+"|\S+) (vlan-id|l3-interface) (?:irb\.|vlan\.)?(\d+)$/i
const JUNOS_ADDRESS = /^set interfaces (?:irb|vlan) unit (\d+) family inet6? address (\S+)/i

export function parseVlans(text: string): ParsedVlans {
  const vlans: Vlan[] = []
  const problems: LineProblem[] = []
  const find = (id: number) => vlans.find((vlan) => vlan.id === id)
  // the vlans the indented lines below a "vlan 10" heading belong to
  let block: Vlan[] | null = null
  // a running config and show output hold lines that are about something else
  const config = /^\s*interface\s+\S/im.test(text)
  const table = TABLE.test(text)
  let listing = false

  for (const { line, body, indented } of splitLines(text)) {
    if (!body || /^[!-]/.test(body)) continue
    if (table) {
      if (/^VLAN\s/i.test(body)) listing = TABLE.test(body)
      // wrapped port names are indented, and 1002 to 1005 come with every catalyst
      if (!listing || indented || !/^\d/.test(body) || /\sact\/unsup\b/i.test(body)) continue
    }
    const fail = (reason: string) => problems.push({ line, text: clip(body), reason })
    const ensure = (id: number): Vlan => {
      const known = find(id)
      if (known) return known
      const vlan: Vlan = { line, id, name: "", subnets: [] }
      vlans.push(vlan)
      return vlan
    }

    const junos = JUNOS_VLAN.exec(body)
    if (junos) {
      if (junos[2].toLowerCase() === "vlan-id") {
        if (isValidVLANId(Number(junos[3])))
          ensure(Number(junos[3])).name = junos[1].replace(/"/g, "")
        else fail(badId(junos[3]))
      }
      continue
    }
    const irb = JUNOS_ADDRESS.exec(body)
    if (irb && isValidVLANId(Number(irb[1]))) {
      const read = readFields(`1 ${irb[2]}`)
      if (typeof read === "string") fail(read)
      else ensure(Number(irb[1])).subnets.push(...read.subnets)
      continue
    }
    const svi = /^interface\s+vlan\s*(\d+)$/i.exec(body)
    const heading = svi ?? /^vlan\s+([\d\s,-]+)$/i.exec(body)
    if (heading) {
      const { ids, bad } = readVlanIds(heading[1])
      if (bad.length > 0) fail(badId(bad[0]))
      block = ids.map(ensure)
      continue
    }
    if (block) {
      const named = /^name\s+"?(.+?)"?$/i.exec(body)
      if (named) {
        for (const vlan of block) vlan.name = named[1]
        continue
      }
      const addressed = /^ip(?:v6)?\s+address\s+(\S+)(?:\s+(\d[\d.]+))?/i.exec(body)
      if (addressed) {
        const read = readFields(`1 ${addressed[1]} ${addressed[2] ?? ""}`)
        if (typeof read === "string") fail(read)
        else {
          const subnets = read.subnets.map((subnet) => ({ ...subnet, stated: true }))
          for (const vlan of block) vlan.subnets.push(...subnets)
        }
        continue
      }
      if (BLOCK_NOISE.test(body)) continue
    }
    if (config) {
      if (/^interface\s/i.test(body)) block = null
      continue
    }
    if (/^vlan\b[\s,;]*(id\b[\s,;]*)?(name|status|subnet)\b/i.test(body)) continue
    if (/^(id|name|subnet|network)\b[\s,;]/i.test(body) && !/\d/.test(body)) continue

    block = null
    const fields = readFields(body)
    if (typeof fields === "string") {
      fail(fields)
      continue
    }
    if (fields.id === null) {
      fail("There is no VLAN ID. Write it like 10 Users 10.0.10.0/24.")
      continue
    }
    if (!isValidVLANId(fields.id)) {
      fail(badId(fields.idText!))
      continue
    }
    const known = find(fields.id)
    if (known) {
      fail(`VLAN ${fields.id} is already on line ${known.line}. One ID can only be one VLAN.`)
      continue
    }
    vlans.push({ line, id: fields.id, name: fields.name, subnets: fields.subnets })
  }
  return { vlans: vlans.sort((a, b) => a.id - b.id), problems }
}

const RUN_MAX = 512

// Gi1/0/1-24, 1/1/1-1/1/24, ge-0/0/0-23, ether5
export function readPortRuns(text: string): PortRun[] | string {
  const parts = text
    .replace(/^(?:interface|range|port|ports)\s+/i, "")
    .replace(/^range\s+/i, "")
    .split(",")
    .map((part) => part.trim().replace(/\s*-\s*/g, "-"))
    .filter(Boolean)
  if (parts.length === 0) return "Name the port first, such as Gi1/0/1 access 20."
  const runs: PortRun[] = []
  for (const part of parts) {
    // "GigabitEthernet 1/0/1" is one name typed with a space
    const name = part.replace(/^([A-Za-z-]+)\s+(?=\d)/, "$1")
    if (!/^[\w./:-]+$/.test(name)) return `"${part}" is not a port name.`
    const match = /^(.*?)(\d+)(?:-(.*?)(\d+))?$/.exec(name)
    if (!match) {
      runs.push({ stem: name, from: null, to: 0 })
      continue
    }
    const [, stem, first, second, last] = match
    // "Gi1/0/1-4, 9" and "Gi1/0/1, 9" both mean port 9 beside the first
    const usual = stem === "" ? (runs.at(-1)?.stem ?? "") : stem
    if (second && second !== stem) return `"${part}" does not start and end on the same module.`
    const from = Number(first)
    const to = last === undefined ? from : Number(last)
    if (to < from) return `The range ${part} runs backwards.`
    if (to - from >= RUN_MAX) return `${part} is more than ${RUN_MAX} ports.`
    runs.push({ stem: usual, from, to })
  }
  return runs
}

export interface ParsedPorts {
  ports: PortLine[]
  problems: LineProblem[]
}

const KEYWORDS = /^(access|trunk|untagged|tagged)$/i

export function parsePorts(text: string): ParsedPorts {
  const ports: PortLine[] = []
  const problems: LineProblem[] = []
  let block: {
    line: number
    port: PortLine
    stated: boolean
    refused: boolean
    // from a switchport mode line, which wins over what the other lines suggest
    mode?: PortLine["mode"]
  } | null = null
  // in a pasted running config the lines between interfaces are about something else
  const config = /^\s*interface\s/im.test(text)

  const close = () => {
    if (!block) return
    const { line, port, stated, refused } = block
    // nx-os and eos leave the mode of an access port out, since that is the default
    const mode = block.mode ?? (port.access === null ? port.mode : "access")
    block = null
    // an interface with no switchport lines is somebody's routed port, not a mistake
    if (!stated || refused) return
    // a switch keeps the settings of the other mode, and does not use them
    const used: Partial<PortLine> =
      mode === "trunk"
        ? { access: null, voice: null }
        : { access: port.access ?? 1, allowed: "all", native: null }
    ports.push({ ...port, line, mode, ...used })
  }

  for (const { line, body, note } of splitLines(text)) {
    if (!body) continue
    if (/^(!|exit$|end$)/i.test(body)) {
      close()
      continue
    }
    const fail = (reason: string) => problems.push({ line, text: clip(body), reason })

    const heading = /^interface\s+(.+)$/i.exec(body)
    if (heading && !/\s(access|trunk)\b/i.test(heading[1])) {
      close()
      if (/^vlan\s*\d/i.test(heading[1])) continue
      const runs = readPortRuns(heading[1])
      if (typeof runs === "string") {
        fail(runs)
        continue
      }
      block = { line, port: emptyPort(line, heading[1], runs, note), stated: false, refused: false }
      continue
    }
    if (block) {
      const read = readSwitchport(body, block.port)
      if (read === "stated") {
        block.stated = true
        if (/^switchport\s+mode\s/i.test(body)) block.mode = block.port.mode
      } else if (read !== "ignored") {
        fail(read)
        // without its list the trunk would carry every vlan
        if (/\sallowed\s/i.test(body)) block.refused = true
      }
      continue
    }

    const words = body.split(/\s+/)
    const at = words.findIndex((word) => KEYWORDS.test(word))
    if (at <= 0) {
      if (config) continue
      fail("Say access or trunk after the port, such as Gi1/0/1 access 20.")
      continue
    }
    const named = words
      .slice(0, at)
      .join(" ")
      .replace(/^interface\s+/i, "")
      .replace(/:$/, "")
    const runs = readPortRuns(named)
    if (typeof runs === "string") {
      fail(runs)
      continue
    }
    const port = emptyPort(line, named, runs, note)
    const reason = readShort(
      words.slice(at).filter((word) => !/^vlans?$/i.test(word)),
      port
    )
    if (reason) fail(reason)
    else ports.push(port)
  }
  close()
  return { ports, problems }
}

const emptyPort = (line: number, text: string, runs: PortRun[], note: string): PortLine => ({
  line,
  text: text.replace(/^range\s+/i, ""),
  runs,
  mode: "access",
  access: null,
  voice: null,
  allowed: "all",
  native: null,
  note,
})

function oneId(text: string | undefined, what: string): number | string {
  if (text === undefined) return `Add the VLAN ID after ${what}, such as ${what} 20.`
  return /^\d+$/.test(text) && isValidVLANId(Number(text)) ? Number(text) : badId(text)
}

// "access 20 voice 40", "trunk 10,20,30-35 native 99", "trunk all"
function readShort(words: string[], port: PortLine): string | null {
  const [first, ...rest] = words
  port.mode = /^(access|untagged)$/i.test(first) ? "access" : "trunk"
  const lists: string[] = []
  if (port.mode === "access") {
    const id = oneId(rest.shift(), "access")
    if (typeof id === "string") return id
    port.access = id
  }
  while (rest.length > 0) {
    const word = rest.shift()!.toLowerCase()
    if (word === "voice" || word === "native") {
      if ((word === "voice") !== (port.mode === "access")) {
        return word === "voice"
          ? "A voice VLAN goes on an access port."
          : "A native VLAN goes on a trunk."
      }
      const id = oneId(rest.shift(), word)
      if (typeof id === "string") return id
      if (word === "voice") port.voice = id
      else port.native = id
    } else if (port.mode === "trunk") {
      if (!/^(allowed|all)$/.test(word)) lists.push(word)
    } else return `"${word}" was not understood. Put a note after #.`
  }
  if (lists.length > 0) {
    const { ids, bad } = readVlanIds(lists.join(","))
    if (bad.length > 0) return `"${bad[0]}" is not a VLAN ID or a range of them.`
    port.allowed = ids
  }
  return null
}

// ios, eos and nx-os interface lines
function readSwitchport(body: string, port: PortLine): string {
  const described = /^description\s+(.+)$/i.exec(body)
  if (described) {
    port.note = described[1]
    return "ignored"
  }
  const line = body.replace(/^switchport\s+/i, "")
  if (line === body) return "ignored"
  const mode = /^mode\s+(\S+)/i.exec(line)
  if (mode) {
    if (/^(access|trunk)$/i.test(mode[1])) {
      port.mode = mode[1].toLowerCase() === "trunk" ? "trunk" : "access"
      return "stated"
    }
    return `switchport mode ${mode[1]} is not read. Use access or trunk.`
  }
  const single = /^(access|voice|trunk native)\s+vlan\s+(\S+)/i.exec(line)
  if (single) {
    const kind = single[1].toLowerCase()
    const id = oneId(single[2], kind)
    if (typeof id === "string") return id
    if (kind === "access") port.access = id
    else if (kind === "voice") port.voice = id
    else {
      port.native = id
      port.mode = "trunk"
    }
    return "stated"
  }
  const allowed = /^trunk allowed vlan\s+(add\s+)?(.+)$/i.exec(line)
  if (allowed) {
    port.mode = "trunk"
    if (/^all$/i.test(allowed[2])) return "stated"
    const { ids, bad } = readVlanIds(allowed[2])
    if (bad.length > 0) {
      return `"${bad[0]}" is not a list of VLANs, so this trunk is left out. List what it carries, such as 10,20.`
    }
    port.allowed = allowed[1] && port.allowed !== "all" ? [...port.allowed, ...ids] : ids
    return "stated"
  }
  return "ignored"
}

const text = (value: unknown): string =>
  typeof value === "string" ? value.replace(/[\r\n#]+/g, " ").trim() : ""

export interface SavedPlan {
  vlans: string
  ports: string
}

// projects saved before the lists became text hold rows, so they are written out as lines
export function readSavedPlan(data: Record<string, unknown>): SavedPlan | null {
  if (typeof data.vlanList === "string") {
    return {
      vlans: data.vlanList,
      ports: typeof data.portList === "string" ? data.portList : "",
    }
  }
  if (!Array.isArray(data.vlans)) return null
  const record = (value: unknown) =>
    typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null
  const vlans = data.vlans.flatMap((item: unknown) => {
    const row = record(item)
    if (!row) return []
    const subnets = Array.isArray(row.subnets) ? row.subnets.map(text) : []
    const line = [String(row.id ?? ""), text(row.name), ...subnets].filter(Boolean).join(" ")
    return [text(row.description) ? `${line} # ${text(row.description)}` : line]
  })
  const ports = (Array.isArray(data.ports) ? data.ports : []).flatMap((item: unknown) => {
    const row = record(item)
    if (!row) return []
    const list = Array.isArray(row.allowedVlans)
      ? formatVlanIds(row.allowedVlans.map(Number))
      : text(row.allowedVlans).replace(/\s+/g, "")
    const line =
      row.mode === "trunk"
        ? `${text(row.name)} trunk ${list || "all"}${row.nativeVlan ? ` native ${String(row.nativeVlan)}` : ""}`
        : `${text(row.name)} access ${String(row.accessVlan ?? "")}`
    return [text(row.description) ? `${line.trim()} # ${text(row.description)}` : line.trim()]
  })
  return { vlans: vlans.join("\n"), ports: ports.join("\n") }
}
