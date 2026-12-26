import { isIP } from "net"
import type { ListeningPort, Neighbour } from "@/types/desktop"
import { scopeOf } from "./address"

// pure readers for the system's own tables. the words in them are translated, so only shapes count

const rows = (text: string) => text.split(/\r?\n/)

// bsd arp prints unpadded octets ("8:0:27:1a:2b:3c"), windows prints hyphens
export function normalizeMac(raw: string): string {
  const hex = raw.replace(/[^0-9a-f]/gi, "")
  const octets = hex.length === 12 ? hex.match(/../g)! : raw.split(/[:-]/)
  return octets
    .map((octet) => octet.padStart(2, "0"))
    .join(":")
    .toLowerCase()
}

const MULTICAST_IP = /^(?:22[4-9]|23\d)\.|^ff/i

export function neighbourKind(ip: string, mac: string): Neighbour["kind"] {
  if (mac === "ff:ff:ff:ff:ff:ff" || ip === "255.255.255.255") return "broadcast"
  return MULTICAST_IP.test(ip) || parseInt(mac.slice(0, 2), 16) & 1 ? "multicast" : "unicast"
}

const neighbour = (ip: string, mac: string, on?: string): Neighbour => {
  const normal = normalizeMac(mac)
  return { ip, mac: normal, ...(on ? { interface: on } : {}), kind: neighbourKind(ip, normal) }
}

const WINDOWS_MAC = /^[0-9a-f]{2}(?:-[0-9a-f]{2}){5}$/i
const ARP_HEADER = /^\S[^:]*:\s*(\d+\.\d+\.\d+\.\d+)\s+---/

// `names` maps an interface's own address to its name, which arp does not print
export function readWindowsArp(text: string, names: ReadonlyMap<string, string>): Neighbour[] {
  let on: string | undefined
  return rows(text).flatMap((row) => {
    const header = ARP_HEADER.exec(row)
    if (header) {
      on = names.get(header[1]) ?? header[1]
      return []
    }
    const [ip = "", mac = ""] = row.trim().split(/\s+/)
    return isIP(ip) === 4 && WINDOWS_MAC.test(mac) ? [neighbour(ip, mac, on)] : []
  })
}

export function readWindowsNdp(text: string): Neighbour[] {
  let on: string | undefined
  return rows(text).flatMap((row) => {
    const header = /^\S[^:]*?\s\d+\s*:\s*(.+?)\s*$/.exec(row)
    if (header) {
      on = header[1]
      return []
    }
    const [ip = "", mac = ""] = row.trim().split(/\s+/)
    return isIP(ip) === 6 && WINDOWS_MAC.test(mac) && !/^(?:00-){5}00$/.test(mac)
      ? [neighbour(ip.toLowerCase(), mac, on)]
      : []
  })
}

// /proc/net/arp: address, hardware type, flags, mac, mask, device. flag 2 means the entry is filled
export function readProcArp(text: string): Neighbour[] {
  return rows(text).flatMap((row) => {
    const [ip = "", , flags = "0", mac = "", , device] = row.trim().split(/\s+/)
    return isIP(ip) === 4 && Number(flags) & 2 ? [neighbour(ip, mac, device)] : []
  })
}

// "fe80::1 dev eth0 lladdr aa:bb:cc:dd:ee:ff router REACHABLE"
export function readIpNeighbours(text: string): Neighbour[] {
  return rows(text).flatMap((row) => {
    const match = /^(\S+) dev (\S+) lladdr ([0-9a-f:]{17})/i.exec(row)
    return match && isIP(match[1]) ? [neighbour(match[1], match[3], match[2])] : []
  })
}

// "? (192.168.1.1) at 8:0:27:1a:2b:3c on en0 ifscope [ethernet]"
export function readBsdArp(text: string): Neighbour[] {
  return rows(text).flatMap((row) => {
    const match = /\((\d+\.\d+\.\d+\.\d+)\) at ((?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}) on (\S+)/i.exec(
      row
    )
    return match ? [neighbour(match[1], match[2], match[3])] : []
  })
}

// "fe80::1%en0   8:0:27:1a:2b:3c   en0 23h59m58s S R"
export function readBsdNdp(text: string): Neighbour[] {
  return rows(text).flatMap((row) => {
    const [ip = "", mac = "", device] = row.trim().split(/\s+/)
    return isIP(ip) === 6 && /^(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}$/i.test(mac)
      ? [neighbour(ip.replace(/%.*$/, ""), mac, device)]
      : []
  })
}

// ---- gateways

export interface Router {
  gateway: string
  // the interface it is reached by: a name, or on windows that interface's own address
  on?: string
}

const cheapest = (found: (Router & { metric: number })[]): Router[] =>
  found.sort((a, b) => a.metric - b.metric).map(({ gateway, on }) => ({ gateway, on }))

// destination, mask, gateway, interface, metric; "on-link" is a word, so it never parses
export function readWindowsRouters(text: string): Router[] {
  const found = rows(text).flatMap((row) => {
    const [target, mask, gateway = "", on = "", metric] = row.trim().split(/\s+/)
    return target === "0.0.0.0" && mask === "0.0.0.0" && isIP(gateway) === 4 && isIP(on) === 4
      ? [{ gateway, on, metric: Number(metric) }]
      : []
  })
  if (found.length > 0) return cheapest(found)
  // the ipv6 table puts a long address on a line of its own
  const v6 = /^\s*\d+\s+\d+\s+::\/0\s+(\S+)/m.exec(text)?.[1]
  return v6 && isIP(v6) === 6 ? [{ gateway: v6 }] : []
}

// /proc/net/route holds little-endian hex
export function readProcRouters(text: string): Router[] {
  const address = (hex: string) =>
    hex
      .match(/../g)!
      .reverse()
      .map((byte) => parseInt(byte, 16))
      .join(".")
  return cheapest(
    rows(text).flatMap((row) => {
      const [on, target, gateway = "", flags, , , metric, mask] = row.trim().split(/\s+/)
      return target === "00000000" && mask === "00000000" && parseInt(flags, 16) & 2
        ? [{ gateway: address(gateway), on, metric: Number(metric) }]
        : []
    })
  )
}

// "default via fe80::1 dev eth0 proto ra metric 100"
export const readIpRouters = (text: string): Router[] =>
  Array.from(text.matchAll(/^default via (\S+)(?: dev (\S+))?/gm), ([, gateway, on]) => ({
    gateway,
    on,
  }))

export function readBsdRouters(text: string): Router[] {
  const field = (name: string) => new RegExp(`^\\s*${name}:\\s*(\\S+)`, "m").exec(text)?.[1]
  const gateway = field("gateway")
  // a tunnel names its own link here instead of an address
  return gateway && isIP(gateway.replace(/%.*$/, "")) ? [{ gateway, on: field("interface") }] : []
}

// ---- listening ports

const splitEndpoint = (text: string): { address: string; port: number } | null => {
  const match = /^(.*):(\d+)$/.exec(text)
  return match && { address: match[1].replace(/^\[|\]$/g, ""), port: Number(match[2]) }
}

// a tcp row is listening when its far end is port 0, whatever the state column calls it
export function readNetstat(text: string): ListeningPort[] {
  return rows(text).flatMap((row): ListeningPort[] => {
    const cells = row.trim().split(/\s+/)
    const [kind, local = "", far = ""] = cells
    const at = splitEndpoint(local)
    const pid = Number(cells.at(-1))
    if (!at || !Number.isInteger(pid)) return []
    if (kind === "TCP" && /:0$/.test(far)) return [{ protocol: "tcp", ...at, pid }]
    return kind === "UDP" && far === "*:*" ? [{ protocol: "udp", ...at, pid }] : []
  })
}

export function readTasklist(csv: string): Map<number, string> {
  return new Map(
    rows(csv).flatMap((row): [number, string][] => {
      const match = /^"((?:[^"]|"")*)","(\d+)"/.exec(row)
      return match ? [[Number(match[2]), match[1].replaceAll('""', '"')]] : []
    })
  )
}

function procAddress(hex: string): string {
  // each 32-bit word is stored in host order, which is little-endian everywhere electron runs
  const bytes = (hex.match(/.{8}/g) ?? []).flatMap((word) =>
    word
      .match(/../g)!
      .reverse()
      .map((byte) => parseInt(byte, 16))
  )
  if (bytes.length === 4) return bytes.join(".")
  const groups = Array.from({ length: 8 }, (_, i) =>
    ((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16)
  )
  const text = `:${groups.join(":")}:`
  const longest = text.match(/(?::0)+(?=:)/g)?.sort((a, b) => b.length - a.length)[0]
  const short = longest && longest.length > 2 ? text.replace(longest, ":") : text
  return short.replace(/^:(?!:)|(?<!:):$/g, "")
}

// state 0A is listening for tcp; 07 is an unconnected udp socket
export function readProcSockets(
  text: string,
  protocol: "tcp" | "udp"
): (ListeningPort & { inode: string })[] {
  const wanted = protocol === "tcp" ? "0A" : "07"
  return rows(text).flatMap((row) => {
    const [, local = "", , state, , , , , , inode] = row.trim().split(/\s+/)
    const [address, port] = local.split(":")
    return state === wanted && port
      ? [{ protocol, address: procAddress(address), port: parseInt(port, 16), inode }]
      : []
  })
}

// lsof -F: a letter names each line, and a process line covers the files after it
export function readLsof(text: string): ListeningPort[] {
  const ports: ListeningPort[] = []
  let pid = 0
  let process = ""
  let protocol: ListeningPort["protocol"] = "tcp"
  for (const row of rows(text)) {
    const value = row.slice(1)
    if (row[0] === "p") pid = Number(value)
    else if (row[0] === "c") process = value
    else if (row[0] === "P") protocol = value === "UDP" ? "udp" : "tcp"
    else if (row[0] === "n" && !value.includes("->")) {
      const at = splitEndpoint(value)
      if (at) ports.push({ protocol, ...at, pid, process })
    }
  }
  return ports
}

// the same socket shows up once per file handle, and in service order it is easier to read
export function tidyPorts(ports: readonly ListeningPort[]): ListeningPort[] {
  const unique = new Map(
    ports.map((port) => [`${port.protocol} ${port.address} ${port.port} ${port.pid ?? ""}`, port])
  )
  return [...unique.values()].sort(
    (a, b) =>
      a.port - b.port ||
      a.protocol.localeCompare(b.protocol) ||
      Number(scopeOf(a.address) === "loopback") - Number(scopeOf(b.address) === "loopback") ||
      a.address.localeCompare(b.address)
  )
}
