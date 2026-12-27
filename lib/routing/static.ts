import type { Finding } from "@/lib/findings"
import {
  addressToBigInt,
  contains,
  formatBlock,
  rangeOf,
  type Block,
  type IpVersion,
} from "@/lib/net/cidr"
import { parsePrefixText } from "@/lib/network-utils"
import {
  defaultRoute,
  isAddress,
  isInterfaceWord,
  isLinkLocal,
  joinInterfaceNames,
  looksLikeInterface,
  maskLength,
  readCidr,
  toPrefix,
  wildcardLength,
  type LineProblem,
  type ReadPrefix,
} from "./lines"

export interface StaticRoute {
  line: number
  text: string
  block: Block
  hostBits: boolean
  hop: string | null
  iface: string | null
  // null0, blackhole, discard: matched and thrown away
  drop: boolean
  // null means the default of whatever system it ends up on
  distance: number | null
  // that default on the system the line was written for
  usual: number
  name: string
  track: number | null
  tag: number | null
  permanent: boolean
  vrf: string
}

export interface StaticList {
  routes: StaticRoute[]
  problems: LineProblem[]
}

const HOP = new Set([
  "via",
  "next-hop",
  "nexthop",
  "qualified-next-hop",
  "next-hop-address",
  "gw",
  "gateway",
  "ip-address",
  "ipv6-address",
  "->",
])
const IFACE = new Set(["dev", "interface", "if", "device", "oif"])
const DISTANCE = new Set(["distance", "preference", "ad", "admin-dist", "metric"])
const NAME = new Set(["name", "comment", "description"])
const VRF = new Set(["vrf", "routing-table", "vpn-instance"])
const DROP = new Set([
  "null0",
  "null",
  "blackhole",
  "discard",
  "reject",
  "nullroute",
  "drop",
  "unreachable",
  "prohibit",
])
// said by the system that wrote the line, and true or meaningless on every other one
const NOISE = new Set(["global", "onlink", "unicast", "-net", "-host", "add"])

const REMOVES = /^(?:no|undo|delete|del)\s/i
const CONTEXT =
  /^(?:router static|address-family\b.*|exit(?:-\S+)?|end|next|commit|config.*|conf t|\/ip(?:v6)?[ /]route|ip(?:v6)? routing|ipv6 unicast-routing|\})$/i
const VRF_BLOCK = /^vrf (?:context |definition )?([\w.-]+)$/i

const POWERSHELL: Readonly<Record<string, string>> = {
  "-destinationprefix": "",
  "-nexthop": "via",
  "-interfacealias": "dev",
  "-interfaceindex": "dev",
  "-routemetric": "metric",
}

// new-netroute names every value, and 0.0.0.0 there means there is no next hop
function readPowershell(tokens: readonly string[]): string[] {
  const words: string[] = []
  for (let i = 1; i < tokens.length; i += 2) {
    const key = POWERSHELL[tokens[i].toLowerCase()]
    const value = strip(tokens[i + 1] ?? "")
    if (key === undefined || (key === "via" && /^(?:0\.0\.0\.0|::)$/.test(value))) continue
    words.push(...(key ? [key, value] : [value]))
  }
  return words
}

const strip = (token: string) => token.replace(/^(["'])(.*)\1$/, "$2")

interface Head {
  words: string[]
  version: IpVersion | null
  vrf: string
  // "ip route add 10.0.0.5" on linux means that one host
  bareHost: boolean
  // the asa puts the interface name first
  iface: string | null
  usual: number
}

// whatever vendor wrote the line, what is left starts at the destination
function readHead(written: string[]): Head {
  const tokens = /^sudo$/i.test(written[0] ?? "") ? written.slice(1) : written
  const low = tokens.map((token) => token.toLowerCase())
  const head: Omit<Head, "words"> = {
    version: null,
    vrf: "",
    bareHost: false,
    iface: null,
    usual: 1,
  }

  if (low[0] === "set") {
    const at = low.findIndex((word) => /^(?:route6?|static-route)$/.test(word))
    const named = low[at] === "static-route"
    const vrfAt = low.findIndex((word) =>
      /^(?:routing-instances|virtual-router|logical-router)$/.test(word)
    )
    const vrf =
      vrfAt !== -1 ? tokens[vrfAt + 1] : low[1] === "vrf" && low[2] === "name" ? tokens[3] : ""
    return {
      ...head,
      usual: named ? 10 : /^routing-/.test(low[1]) ? 5 : 1,
      vrf: vrf === "default" ? "" : vrf,
      words:
        at === -1
          ? tokens.slice(1)
          : named
            ? ["name", tokens[at + 1], ...tokens.slice(at + 2).filter((w) => w !== "destination")]
            : tokens.slice(at + 1),
    }
  }

  if (low[0] === "new-netroute") return { ...head, usual: 256, words: readPowershell(tokens) }

  // routeros writes key=value, and leaves the destination out of a default route
  if (tokens.some((token) => /^(?:dst-address|gateway)=/i.test(token))) {
    const pairs = tokens
      .filter((token) => token.includes("=") || DROP.has(token.toLowerCase()))
      .flatMap((token) => {
        const at = token.indexOf("=")
        if (at === -1) return [token]
        const key = token.slice(0, at).toLowerCase()
        const value = strip(token.slice(at + 1))
        if (key === "disabled" || key === "scope" || key === "target-scope") return []
        return key === "dst-address" || key === "type" ? [value] : [key, value]
      })
    const stated = tokens.some((token) => /^dst-address=/i.test(token))
    return { ...head, words: stated ? pairs : ["default", ...pairs] }
  }

  let at = 0
  if (low[0] === "ip" || low[0] === "ipv6" || low[0] === "/ip" || low[0] === "/ipv6") {
    if (low[0].endsWith("6")) head.version = 6
    at = 1
    for (; low[at] === "-6" || low[at] === "-4"; at++) head.version = low[at] === "-6" ? 6 : 4
    if (low[at] === "route-static") head.usual = 60
    if (/^route(?:-static)?$/.test(low[at] ?? "")) at++
    if (/^(?:add|replace|append|change|prepend)$/.test(low[at] ?? "")) {
      head.bareHost = true
      head.usual = head.version === 6 ? 1024 : 0
      at++
    }
    // the asa names the interface before an ipv6 prefix too
    const zoned = low[0] === "ipv6" && !head.bareHost && /^[a-z][\w-]*$/i.test(tokens[at] ?? "")
    if (zoned && tokens[at + 1]?.includes("/") && !VRF.has(low[at])) {
      head.iface = tokens[at]
      at++
    }
  } else if (low[0] === "route") {
    at = 1
    while (/^(?:-p|-4|-6|-a|add|-net|-host|-inet6?)$/i.test(low[at] ?? "")) {
      if (/6$/.test(low[at])) head.version = 6
      at++
    }
    if (at > 1) head.bareHost = true
    else if (tokens[1] !== undefined && !isAddress(tokens[1])) {
      if (DROP.has(low[1])) return { ...head, words: [...tokens.slice(2), tokens[1]] }
      head.iface = tokens[1]
      at = 2
      // the asa takes 0 0 for 0.0.0.0 0.0.0.0
      if (tokens[2] === "0" && tokens[3] === "0") {
        return { ...head, words: ["default", ...tokens.slice(4)] }
      }
    }
  }
  return { ...head, words: tokens.slice(at) }
}

type Draft = Omit<StaticRoute, "line" | "text" | "block" | "hostBits">

const whole = (text: string | undefined, max: number): number | null =>
  text !== undefined && /^\d{1,10}$/.test(text) && Number(text) <= max ? Number(text) : null

const OF_255 = "is not a distance. Use a whole number from 1 to 255, such as distance 200."

// one route from one line, or the reason there is none
export function readStaticRoute(
  line: string,
  number = 1,
  blockVrf = ""
): StaticRoute | { reason: string } {
  const text = line.trim()
  if (REMOVES.test(`${text} `)) {
    return { reason: "This line removes a route, so there is nothing to write." }
  }
  const [body, note] = splitNote(text)
  const tokens = body.match(/[\w-]+=(?:"[^"]*"|\S+)|"[^"]*"|'[^']*'|\S+/g) ?? []
  const head = readHead(joinInterfaceNames(tokens))
  const words = head.words.map((token) => strip(token).replace(/[,;]$/, "")).filter(Boolean)

  if (head.iface !== null && !isInterfaceWord(head.iface)) {
    return { reason: `"${head.iface}" is not an interface name, such as outside.` }
  }
  if (!/^[\w.-]*$/.test(head.vrf)) return { reason: `"${head.vrf}" is not a VRF name.` }

  const draft: Draft = {
    hop: null,
    iface: head.iface,
    drop: false,
    distance: null,
    usual: head.usual,
    name: note,
    track: null,
    tag: null,
    permanent: false,
    vrf: head.vrf || blockVrf,
  }
  let prefix: ReadPrefix | null = null
  let isDefault = false
  const setHop = (value: string): string | null => {
    const [address, zone] = value.split("%")
    if (!isAddress(address)) return `"${value}" is not a next hop address, such as 192.0.2.1.`
    if (draft.hop !== null) return "Two next hops on one line. Give each its own line."
    draft.hop = address
    if (zone) draft.iface = zone
    return null
  }

  for (let i = 0; i < words.length; i++) {
    const token = words[i]
    const low = token.toLowerCase()
    const next = words[i + 1]
    let wrong: string | null = null

    if (low === "default" && !prefix && !isDefault) {
      isDefault = true
    } else if (HOP.has(low)) {
      if (next === undefined) return { reason: `Nothing follows "${token}". Add an address.` }
      if (HOP.has(next.toLowerCase()) || DROP.has(next.toLowerCase())) continue
      if (IFACE.has(next.toLowerCase())) continue
      if (!isAddress(next.split("%")[0]) && looksLikeInterface(next)) draft.iface = next
      else wrong = setHop(next)
      i++
    } else if (IFACE.has(low)) {
      if (next === undefined || !isInterfaceWord(strip(next))) {
        // aos-cx ports are 1/1/1, and a windows interface can be a number
        if (whole(next, 9999) === null && !/^\d+(?:\/\d+)+$/.test(next ?? "")) {
          return { reason: `"${next ?? ""}" is not an interface name, such as Gi0/1 or eth0.` }
        }
      }
      draft.iface = next
      i++
    } else if (DISTANCE.has(low)) {
      const value = whole(next, low === "metric" ? 9999 : 255)
      if (value === null || value < 1) return { reason: `"${next ?? ""}" ${OF_255}` }
      // palo alto writes a metric and a distance, and only the distance compares protocols
      if (low !== "metric" || !words.some((w) => /^admin-dist$/i.test(w))) draft.distance = value
      i++
    } else if (NAME.has(low)) {
      if (next === undefined) return { reason: `Nothing follows "${token}".` }
      draft.name = next
      i++
    } else if (low === "track" || low === "tag") {
      const value = whole(next, low === "track" ? 1000 : 4294967295)
      if (value === null || value < 1) {
        return {
          reason: `"${next ?? ""}" is not a ${low} number, such as ${low} ${low === "track" ? 10 : 100}.`,
        }
      }
      draft[low] = value
      i++
    } else if (VRF.has(low)) {
      if (next === undefined || !/^[\w.-]+$/.test(next)) {
        return { reason: `"${next ?? ""}" is not a VRF name.` }
      }
      draft.vrf = /^(?:default|main|global)$/i.test(next) ? "" : next
      i++
    } else if (DROP.has(low)) {
      draft.drop = true
    } else if (low === "permanent") {
      draft.permanent = true
    } else if (NOISE.has(low)) {
      continue
    } else if (low === "proto" || low === "scope") {
      i++
    } else if (!prefix && !isDefault) {
      const read = readDestination(token, words.slice(i + 1), head.bareHost)
      if ("reason" in read) return read
      prefix = read.prefix
      i += read.used - 1
    } else if (isAddress(token.split("%")[0])) {
      wrong = setHop(token)
    } else if (draft.distance === null && /^\d+$/.test(token)) {
      const value = whole(token, 255)
      if (value === null || value < 1) return { reason: `${token} ${OF_255}` }
      draft.distance = value
    } else if (draft.iface === null && looksLikeInterface(token)) {
      draft.iface = token
    } else {
      return {
        reason: /^[A-Za-z][\w-]*$/.test(token)
          ? `"${token}" is not understood. Write dev ${token} if it is an interface.`
          : `"${token}" is not an address, an interface or a distance.`,
      }
    }
    if (wrong) return { reason: wrong }
  }

  if (isDefault) {
    const six = draft.hop !== null ? draft.hop.includes(":") : head.version === 6
    prefix = { block: defaultRoute(six ? 6 : 4), hostBits: false }
  }
  if (!prefix) return { reason: "No destination here. Start with a prefix such as 10.0.0.0/8." }
  const { block } = prefix
  if (draft.hop !== null && addressToBigInt(draft.hop)!.version !== block.version) {
    return { reason: `The next hop is not IPv${block.version}, but the destination is.` }
  }
  return { line: number, text, ...prefix, ...draft }
}

function splitNote(text: string): [body: string, note: string] {
  const at = text.search(/\s#/)
  return at === -1 ? [text, ""] : [text.slice(0, at), text.slice(at + 2).trim()]
}

function readDestination(
  token: string,
  rest: readonly string[],
  bareHost: boolean
): { prefix: ReadPrefix; used: number } | { reason: string } {
  if (token.includes("/")) {
    const prefix = readCidr(token)
    return prefix
      ? { prefix, used: 1 }
      : { reason: `"${token}" is not a prefix. Try 10.0.0.0/8 or 2001:db8::/32.` }
  }
  if (!isAddress(token)) {
    return { reason: `"${token}" is not a prefix. Try 10.0.0.0/8 or 2001:db8::/32.` }
  }
  const worded = /^(?:mask|netmask)$/i.test(rest[0] ?? "")
  const second = worded ? rest[1] : rest[0]
  const mask = maskLength(second)
  if (mask !== null) return { prefix: toPrefix(token, mask)!, used: worded ? 3 : 2 }
  const wildcard = wildcardLength(second)
  if (wildcard !== null && !worded && second !== "0.0.0.0") {
    return {
      reason: `${second} is a wildcard. A route takes a subnet mask or ${token}/${wildcard}.`,
    }
  }
  // huawei writes the length as its own word
  const length = second !== undefined && rest.length > 1 ? parsePrefixText(second, 128) : null
  const after = rest[1] ?? ""
  const follows = looksLikeInterface(after) || DROP.has(after.toLowerCase()) || isAddress(after)
  if (length !== null && follows && (token.includes(":") || length <= 32)) {
    return { prefix: toPrefix(token, length)!, used: 2 }
  }
  if (!bareHost) return { reason: `${token} needs a length, such as ${token}/24.` }
  return { prefix: toPrefix(token, token.includes(":") ? 128 : 32)!, used: 1 }
}

interface Statement {
  line: number
  // indentation kept, because it closes a vrf block
  raw: string
  usual?: number
}

const VYOS = /^set (?:vrf name \S+ )?protocols static /i
const PANOS =
  /^\s*(set network (?:virtual|logical)-router .*?\bstatic-route ("[^"]+"|\S+))\s+(\S.*)$/i
const PANOS_PART = /^(?:destination|nexthop|interface|admin-dist|metric)\b/i

// pan-os and fortios spread one route over several lines, and junos puts several hops on one
function readStatements(text: string): Statement[] {
  const statements: Statement[] = []
  const panos = new Map<string, Statement>()
  let edit = null as Statement | null
  let parts: string[] = []

  text.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = index + 1
    const set = PANOS.exec(raw)
    if (set) {
      const known = panos.get(set[1].toLowerCase())
      if (!PANOS_PART.test(set[3])) return
      if (known) known.raw += ` ${set[3]}`
      else {
        const statement = { line, raw: `${set[1]} ${set[3]}` }
        panos.set(set[1].toLowerCase(), statement)
        statements.push(statement)
      }
      return
    }
    if (/^\s*edit \d+\s*$/i.test(raw)) {
      edit = { line, raw: "", usual: 10 }
      parts = []
      statements.push(edit)
      return
    }
    const field = edit && /^\s*set (\S+) (.+)$/i.exec(raw)
    if (edit && field) {
      parts.push(fortiField(field[1].toLowerCase(), field[2].trim()))
      const target = parts.find((part) => /^[\d:]/.test(part)) ?? "default"
      edit.raw = parts.includes("off")
        ? ""
        : [target, ...parts.filter((part) => part && part !== target)].join(" ")
      return
    }
    edit = null
    const several = /^(.*\snext-hop )\[\s*(.+?)\s*\](.*)$/i.exec(raw)
    if (several) {
      for (const hop of several[2].split(/\s+/)) {
        statements.push({ line, raw: `${several[1]}${hop}${several[3]}` })
      }
      return
    }
    // linux names every path of one route on its line
    const [head, ...paths] = /^\s*(?:sudo\s+)?ip\s/i.test(raw) ? raw.split(/\s+nexthop\s+/i) : [raw]
    if (paths.length > 0) {
      for (const path of paths) {
        statements.push({ line, raw: `${head} ${path.replace(/\s*\bweight\s+\d+/i, "")}` })
      }
      return
    }
    statements.push({ line, raw })
  })
  return statements
}

function fortiField(key: string, value: string): string {
  if (key === "dst") return value
  if (key === "gateway" || key === "device" || key === "distance" || key === "comment") {
    return `${key} ${value}`
  }
  if (key === "blackhole" && /^enable$/i.test(value)) return "blackhole"
  return key === "status" && /^disable$/i.test(value) ? "off" : ""
}

export function parseStaticRoutes(text: string): StaticList {
  const routes: StaticRoute[] = []
  const problems: LineProblem[] = []
  let block: { vrf: string; indent: number } | null = null

  for (const { line: number, raw, usual } of readStatements(text)) {
    const line = raw.trim()
    if (!line || /^[!#]/.test(line)) continue
    const indent = raw.length - raw.trimStart().length
    if (block && indent <= block.indent) block = null
    const vrf = VRF_BLOCK.exec(line)
    if (vrf) {
      block = { vrf: vrf[1], indent }
      continue
    }
    if (CONTEXT.test(line)) continue
    const read = readStaticRoute(line, number, block?.vrf)
    if ("reason" in read) {
      problems.push({ line: number, text: line, reason: read.reason })
      continue
    }
    if (usual !== undefined) read.usual = usual
    // vyos sets the interface and the distance of one next hop on lines of their own
    const same = VYOS.test(line)
      ? routes.find((route) => route.hop === read.hop && sameDestination(route, read))
      : undefined
    if (same && read.hop !== null) {
      same.iface ??= read.iface
      same.distance ??= read.distance
      continue
    }
    if (read.hop === null && read.iface === null && !read.drop) {
      // junos gives a route its preference and tag on lines of their own
      const same = routes.filter((route) => sameDestination(route, read))
      if (same.length > 0 && (read.distance !== null || read.tag !== null)) {
        for (const route of same) {
          route.distance ??= read.distance
          route.tag ??= read.tag
        }
        continue
      }
      problems.push({
        line: number,
        text: line,
        reason: "No next hop. Add via 192.0.2.1, an interface, or discard.",
      })
      continue
    }
    routes.push(read)
  }
  return { routes, problems }
}

export const distanceOf = (route: Pick<StaticRoute, "distance" | "usual">): number =>
  route.distance ?? route.usual

export const destinationKey = ({ vrf, block }: Pick<StaticRoute, "block" | "vrf">): string =>
  `${vrf} ${block.version} ${block.base}/${block.prefix}`

export const sameDestination = (
  a: Pick<StaticRoute, "block" | "vrf">,
  b: Pick<StaticRoute, "block" | "vrf">
): boolean =>
  a.vrf === b.vrf &&
  a.block.version === b.block.version &&
  a.block.base === b.block.base &&
  a.block.prefix === b.block.prefix

const POINT_TO_POINT = /^(?:tu|se|di|ppp|pppoe|tun|wg|vti|gre|cellular|st0|lt-|si-|virtual-ppp)/i

const exitOf = (route: StaticRoute): string =>
  route.drop ? "discard" : [route.hop, route.iface].filter(Boolean).join(" on ")

export function reviewStatic(routes: readonly StaticRoute[]): Finding[] {
  const findings: Finding[] = []
  const add = (
    route: StaticRoute,
    id: string,
    severity: Finding["severity"],
    title: string,
    why?: string
  ) => findings.push({ id: `${id}-${route.line}`, severity, title, why, evidence: route.text })

  for (const route of routes) {
    const target = formatBlock(route.block)
    if (route.hostBits) {
      add(
        route,
        "host-bits",
        "info",
        `Line ${route.line} is written as ${target}, the network its address is in.`
      )
    }
    if (route.hop !== null) {
      const hop = addressToBigInt(route.hop)!
      const inside = contains(rangeOf(route.block), {
        version: hop.version,
        start: hop.value,
        end: hop.value,
      })
      if (isLinkLocal(route.hop) && route.iface === null) {
        add(
          route,
          "link-local",
          "broken",
          `Line ${route.line} needs an interface next to ${route.hop}.`,
          "A link-local address exists on every link, so the router cannot tell which one you mean."
        )
      } else if (inside && route.block.prefix > 0 && route.iface === null) {
        add(
          route,
          "recursive",
          "risk",
          `Line ${route.line}: the next hop ${route.hop} is inside ${target} itself.`,
          "The router leaves the route out unless a more specific route leads to that address."
        )
      }
    } else if (!route.drop && route.iface !== null && !POINT_TO_POINT.test(route.iface)) {
      add(
        route,
        "interface-only",
        "improve",
        `Line ${route.line} has an interface and no next hop.`,
        "On Ethernet the router then asks for every destination with ARP. Add the next hop unless this is a tunnel or a serial link."
      )
    }
    if (route.distance === 255) {
      add(
        route,
        "unusable",
        "broken",
        `Line ${route.line} is never used with distance 255.`,
        "255 means the source is not believed. Use 254 or lower."
      )
    }
    if (route.permanent && route.track !== null) {
      add(
        route,
        "permanent-track",
        "improve",
        `Line ${route.line} asks for both permanent and track.`,
        "One keeps the route whatever happens and the other removes it on a failure. Leave in only the one you want."
      )
    }
  }

  const before = new Map<string, StaticRoute[]>()
  for (const route of routes) {
    const key = destinationKey(route)
    const earlier = before.get(key) ?? []
    before.set(key, [...earlier, route])
    const twin = earlier.find((other) => exitOf(other) === exitOf(route))
    const equal = earlier.find((other) => distanceOf(other) === distanceOf(route))
    if (twin) {
      add(route, "twice", "improve", `Lines ${twin.line} and ${route.line} are the same route.`)
    } else if (equal && equal.drop !== route.drop) {
      add(
        route,
        "equal",
        "risk",
        `Lines ${equal.line} and ${route.line} have the same distance, and one of them discards the traffic.`,
        "Give the discard route a higher distance if it is only there for when the other one fails."
      )
    } else if (equal) {
      add(
        route,
        "equal",
        "info",
        equal.line === route.line
          ? `Line ${route.line} names more than one next hop, so they share the traffic to ${formatBlock(route.block)}.`
          : `Lines ${equal.line} and ${route.line} have the same distance, so they share the traffic to ${formatBlock(route.block)}.`,
        "Give the second one a higher distance if it is meant as a backup."
      )
    }
  }
  return findings
}
