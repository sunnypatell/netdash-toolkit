import type { Block } from "@/lib/net/cidr"
import { ipv4ToInt, isValidIPv4 } from "@/lib/network-utils"
import {
  isInterfaceWord,
  joinInterfaceNames,
  maskLength,
  readCidr,
  toPrefix,
  wildcardLength,
  type LineProblem,
  type ReadPrefix,
} from "./lines"

export interface NetworkLine {
  kind: "network"
  line: number
  text: string
  block: Block
  hostBits: boolean
  area: string | null
}

export type InterfaceKey =
  { type: "md5"; id: number; key: string } | { type: "password"; key: string }

export interface InterfaceLine {
  kind: "interface"
  line: number
  text: string
  // "default" stands for every interface
  name: string
  area: string | null
  cost: number | null
  passive: boolean
  pointToPoint: boolean
  key: InterfaceKey | null
}

export type IgpLine = NetworkLine | InterfaceLine

export interface IgpList {
  lines: IgpLine[]
  problems: LineProblem[]
}

export interface IgpOutput {
  text: string
  problems: LineProblem[]
  notes: string[]
}

// a 32-bit number, written plainly or like an address
export function areaNumber(text: string): number | null {
  if (/^\d{1,10}$/.test(text)) return Number(text) <= 0xffffffff ? Number(text) : null
  return isValidIPv4(text) ? ipv4ToInt(text) : null
}

export function routerIdError(value: string): string | null {
  const id = value.trim()
  if (!id) return null
  if (!isValidIPv4(id)) return `"${id}" is not a router ID. It looks like an address: 192.0.2.1.`
  return id === "0.0.0.0" || id === "255.255.255.255"
    ? `${id} is reserved. Use one of the router's own addresses.`
    : null
}

const CONTEXT =
  /^(?:router (?:ospf|eigrp)\b.*|address-family\b.*|topology base|exit(?:-\S+)?|end|interface\b.*|no auto-summary|auto-summary)$/i
const KEY = /^[\x21\x23-\x3e\x40-\x5b\x5d-\x7e]+$/

// "10.0.10.0/24 area 0", "Gi0/1 area 0 cost 10 passive", or lines from a running config
export function parseIgpLines(text: string, protocol: "ospf" | "eigrp"): IgpList {
  const lines: IgpLine[] = []
  const problems: LineProblem[] = []
  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = raw.replace(/\s#.*$|^\s*[#!].*$/, "").trim()
    if (!line || CONTEXT.test(line)) return
    const read = readLine(line, index + 1, protocol)
    if ("reason" in read) problems.push({ line: index + 1, text: line, reason: read.reason })
    else lines.push(...read.lines)
  })
  if (allPassive(lines)) return { lines, problems }
  const idle = (item: IgpLine) =>
    item.kind === "interface" &&
    !item.passive &&
    !item.pointToPoint &&
    item.area === null &&
    item.cost === null &&
    item.key === null
  for (const { line, text: written } of lines.filter(idle)) {
    problems.push({
      line,
      text: written,
      reason:
        protocol === "ospf"
          ? "Nothing is asked of this interface. Add area 0, or passive."
          : "An interface inside your networks already speaks EIGRP. Add passive to stop it.",
    })
  }
  return { lines: lines.filter((item) => !idle(item)), problems }
}

function readLine(
  line: string,
  number: number,
  protocol: "ospf" | "eigrp"
): { lines: IgpLine[] } | { reason: string } {
  let tokens = joinInterfaceNames(line.split(/[\s,]+/).filter(Boolean))
  let passive = false
  let active = false
  if (/^no$/i.test(tokens[0]) && /^passive-interface$/i.test(tokens[1] ?? "")) {
    active = true
    tokens = tokens.slice(2)
  } else if (/^passive-interface$/i.test(tokens[0])) {
    passive = true
    tokens = tokens.slice(1)
  } else if (/^network$/i.test(tokens[0])) tokens = tokens.slice(1)
  else if (/^(?:eigrp|ospf)?-?router-id$/i.test(tokens[0]) || /router-id/i.test(tokens[1] ?? "")) {
    return { reason: "The router ID has its own field above." }
  }
  const [first] = tokens
  if (first === undefined) return { reason: "Nothing to turn on here. Try 10.0.10.0/24 area 0." }

  if (/^[\d.]+(?:\/|$)/.test(first)) {
    const read = readNetwork(tokens)
    if ("reason" in read) return read
    const rest = tokens.slice(read.used)
    let area: string | null = null
    if (/^area$/i.test(rest[0] ?? "")) {
      if (areaNumber(rest[1] ?? "") === null) return { reason: badArea(rest[1]) }
      area = rest[1]
      rest.splice(0, 2)
    }
    if (rest.length > 0) {
      return { reason: `"${rest[0]}" belongs on an interface line, such as Gi0/1 area 0 cost 10.` }
    }
    if (protocol === "ospf" && area === null) {
      return { reason: `This network needs an area: ${first} area 0.` }
    }
    return {
      lines: [{ kind: "network", line: number, text: line, ...read.prefix, area }],
    }
  }
  if (first.includes(":"))
    return { reason: "IPv6 is turned on per interface. Write the interface." }

  const base: Omit<InterfaceLine, "name"> = {
    kind: "interface",
    line: number,
    text: line,
    area: null,
    cost: null,
    passive,
    pointToPoint: false,
    key: null,
  }
  const names = [first]
  for (let i = 1; i < tokens.length; i++) {
    const low = tokens[i].toLowerCase()
    const next = tokens[i + 1]
    if (low === "passive") base.passive = true
    else if (low === "active") active = true
    else if (passive || active) names.push(tokens[i])
    else if (protocol === "eigrp") {
      return { reason: `"${tokens[i]}" is not understood. Only passive can follow an interface.` }
    } else if (low === "area") {
      if (areaNumber(next ?? "") === null) return { reason: badArea(next) }
      base.area = next
      i++
    } else if (low === "cost") {
      if (!/^\d{1,5}$/.test(next ?? "") || Number(next) < 1 || Number(next) > 65535) {
        return { reason: `"${next ?? ""}" is not a cost. Use a whole number from 1 to 65535.` }
      }
      base.cost = Number(next)
      i++
    } else if (low === "p2p" || low === "point-to-point") base.pointToPoint = true
    else if (low === "md5") {
      const id = Number(next)
      const key = tokens[i + 2]
      if (!/^\d{1,3}$/.test(next ?? "") || id < 1 || id > 255 || key === undefined) {
        return { reason: "md5 takes a key number from 1 to 255 and the key: md5 1 s3cret." }
      }
      if (key.length > 16 || !KEY.test(key)) return { reason: badKey("MD5 key", 16) }
      base.key = { type: "md5", id, key }
      i += 2
    } else if (low === "password") {
      if (next === undefined || next.length > 8 || !KEY.test(next)) {
        return { reason: badKey("simple password", 8) }
      }
      base.key = { type: "password", key: next }
      i++
    } else {
      return { reason: `"${tokens[i]}" is not understood. Try area 0, cost 10, passive or p2p.` }
    }
  }
  const wrong = names.find((name) => !isInterfaceWord(name) && !/^\d+(?:\/\d+)+$/.test(name))
  if (wrong !== undefined) {
    return { reason: `"${wrong}" is not a network or an interface. Try 10.0.10.0/24 or Gi0/1.` }
  }
  if (names.some((name) => /^default$/i.test(name)) && !base.passive) {
    return { reason: "default stands for every interface, so it needs a word after it: passive." }
  }
  return {
    lines: names.map((name) => ({
      ...base,
      name: /^default$/i.test(name) ? "default" : name,
    })),
  }
}

const badArea = (text: string | undefined) =>
  `"${text ?? ""}" is not an area. Use a number such as 0, or 0.0.0.1.`
const badKey = (what: string, max: number) =>
  `The ${what} is up to ${max} characters, with no spaces, quotes, question marks or backslashes.`

function readNetwork(
  tokens: readonly string[]
): { prefix: ReadPrefix; used: number } | { reason: string } {
  const [first, second] = tokens
  if (first.includes("/")) {
    const prefix = readCidr(first)
    return prefix
      ? { prefix, used: 1 }
      : { reason: `"${first}" is not a prefix. Try 10.0.10.0/24.` }
  }
  if (!isValidIPv4(first)) return { reason: `"${first}" is not an address. Try 10.0.10.0/24.` }
  if (second !== undefined && isValidIPv4(second)) {
    // a subnet mask is as clear as a wildcard here, so both are read
    const length = wildcardLength(second) ?? maskLength(second)
    return length === null
      ? { reason: `${second} is neither a wildcard nor a subnet mask. For a /24 write 0.0.0.255.` }
      : { prefix: toPrefix(first, length)!, used: 2 }
  }
  return { prefix: toPrefix(first, 32)!, used: 1 }
}

// passive on every interface but the ones named, the way most networks run
export const allPassive = (lines: readonly IgpLine[]): boolean =>
  lines.some((line) => line.kind === "interface" && line.name === "default")

export const interfacesOf = (lines: readonly IgpLine[]): InterfaceLine[] =>
  lines.filter(
    (line): line is InterfaceLine => line.kind === "interface" && line.name !== "default"
  )

export const networksOf = (lines: readonly IgpLine[]): NetworkLine[] =>
  lines.filter((line): line is NetworkLine => line.kind === "network")
