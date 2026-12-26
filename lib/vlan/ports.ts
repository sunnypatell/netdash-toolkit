import type { PortRun } from "./model"

// what a port is, whichever vendor's name it arrived under; every number counts from 1
interface Place {
  kind: "port" | "lag"
  speed: "1g" | "10g" | "25g" | "40g" | "100g" | "any"
  member: number
  module: number
  port: number
}

export type PortStyle =
  "ios" | "nxos" | "eos" | "junos" | "cx" | "aos-s" | "routeros" | "linux" | "unifi"

const IOS_TYPES: ReadonlyArray<[match: RegExp, name: string, speed: Place["speed"]]> = [
  [/^(fa|fas|fastethernet)$/, "FastEthernet", "1g"],
  [/^(gi|gig|gigabitethernet)$/, "GigabitEthernet", "1g"],
  [/^(tw|twogigabitethernet)$/, "TwoGigabitEthernet", "1g"],
  [/^(fi|fivegigabitethernet)$/, "FiveGigabitEthernet", "1g"],
  [/^(te|ten|tengig|tengigabitethernet)$/, "TenGigabitEthernet", "10g"],
  [/^(twe|twentyfivegige|twentyfivegigabitethernet)$/, "TwentyFiveGigE", "25g"],
  [/^(fo|fortygigabitethernet)$/, "FortyGigabitEthernet", "40g"],
  [/^(hu|hundredgige|hundredgigabitethernet)$/, "HundredGigE", "100g"],
]
const JUNOS_SPEED: Readonly<Record<string, Place["speed"]>> = {
  "ge-": "1g",
  "mge-": "1g",
  "xe-": "10g",
  "et-": "100g",
}

const split = (stem: string) => {
  const match = /^([A-Za-z-]*)((?:\d+\/)*)$/.exec(stem)
  if (!match) return null
  return {
    letters: match[1],
    path: match[2].split("/").filter(Boolean).map(Number),
  }
}

// which vendor's spelling this already is, so a name that fits is left alone
function styleOf(stem: string): PortStyle | "ambiguous" | null {
  const parts = split(stem)
  if (!parts) return null
  const { letters, path } = parts
  const lower = letters.toLowerCase()
  if (IOS_TYPES.some(([match]) => match.test(lower))) return "ios"
  if (/^(po|port-channel)$/.test(lower)) return "ambiguous"
  if (letters === "eth" && path.length === 0) return "linux"
  if (/^(et|eth|ethernet)$/.test(lower)) return path.length > 0 ? "nxos" : "eos"
  if (JUNOS_SPEED[lower] || lower === "ae") return "junos"
  if (/^(ether|sfp-sfpplus|sfp|bonding)$/.test(lower)) return "routeros"
  if (/^(swp|ens|eno|bond)$/.test(lower)) return "linux"
  if (lower === "trk") return "aos-s"
  if (letters === "") return path.length === 2 ? "cx" : "aos-s"
  return null
}

function placeOf(run: PortRun, number: number): Place | null {
  const parts = split(run.stem)
  if (!parts || run.from === null) return null
  const lower = parts.letters.toLowerCase()
  const [a, b] = parts.path
  const lag = { kind: "lag", speed: "any", member: 1, module: 0, port: number } as const
  if (/^(po|port-channel|lag|ae|trk|bond|bonding)$/.test(lower)) return lag
  const ios = IOS_TYPES.find(([match]) => match.test(lower))
  if (ios) {
    return {
      kind: "port",
      speed: ios[2],
      member: b === undefined ? 1 : a,
      module: b ?? 0,
      port: number,
    }
  }
  if (JUNOS_SPEED[lower] && parts.path.length === 2) {
    return { kind: "port", speed: JUNOS_SPEED[lower], member: a + 1, module: b, port: number + 1 }
  }
  const plain = (port: number, speed: Place["speed"] = "any", module = 0): Place => ({
    kind: "port",
    speed,
    member: 1,
    module,
    port,
  })
  if (parts.letters === "eth" && parts.path.length === 0) return plain(number + 1)
  if (/^(et|eth|ethernet)$/.test(lower)) return { ...plain(number), member: a ?? 1 }
  if (lower === "ether" || lower === "swp") return plain(number)
  if (lower === "sfp-sfpplus" || lower === "sfp") return plain(number, "10g", 1)
  if (parts.letters === "") {
    if (parts.path.length === 2) return { ...plain(number), member: a, module: Math.max(0, b - 1) }
    return { ...plain(number), member: a ?? 1 }
  }
  return null
}

const IOS_NAME: Record<Place["speed"], string> = {
  any: "GigabitEthernet",
  "1g": "GigabitEthernet",
  "10g": "TenGigabitEthernet",
  "25g": "TwentyFiveGigE",
  "40g": "FortyGigabitEthernet",
  "100g": "HundredGigE",
}
const JUNOS_NAME: Record<Place["speed"], string> = {
  any: "ge",
  "1g": "ge",
  "10g": "xe",
  "25g": "et",
  "40g": "et",
  "100g": "et",
}

// the stem and number a vendor gives that place
function nameFor(style: PortStyle, place: Place): { stem: string; number: number } {
  const { member, module, port, speed } = place
  if (place.kind === "lag") {
    const stem = {
      ios: "Port-channel",
      nxos: "port-channel",
      eos: "Port-Channel",
      junos: "ae",
      cx: "lag ",
      "aos-s": "Trk",
      routeros: "bonding",
      linux: "bond",
      unifi: "aggregate ",
    }[style]
    return { stem, number: port }
  }
  switch (style) {
    case "ios":
      return { stem: `${IOS_NAME[speed]}${member}/${module}/`, number: port }
    case "nxos":
      return { stem: `Ethernet${member}/`, number: port }
    case "eos":
      return { stem: member > 1 ? `Ethernet${member}/` : "Ethernet", number: port }
    case "junos":
      return { stem: `${JUNOS_NAME[speed]}-${member - 1}/${module}/`, number: port - 1 }
    case "cx":
      return { stem: `${member}/${module + 1}/`, number: port }
    case "aos-s":
      return { stem: member > 1 ? `${member}/` : "", number: port }
    case "routeros":
      return speed === "10g"
        ? { stem: "sfp-sfpplus", number: port }
        : { stem: "ether", number: port }
    case "linux":
      return { stem: "eth", number: port }
    case "unifi":
      return { stem: member > 1 ? `switch ${member} port ` : "port ", number: port }
  }
}

export interface NamedRun {
  stem: string
  from: number | null
  to: number
  // true when the name had to be translated
  changed: boolean
}

// long ios spellings, because that is what a running config shows
function canonical(run: PortRun, style: PortStyle): string {
  const parts = split(run.stem)
  if (!parts) return run.stem
  const lower = parts.letters.toLowerCase()
  const path = run.stem.slice(parts.letters.length)
  const ios = IOS_TYPES.find(([match]) => match.test(lower))
  if (style === "ios" && ios) return ios[1] + path
  if ((style === "nxos" || style === "eos") && /^(et|eth|ethernet)$/.test(lower)) {
    return `Ethernet${path}`
  }
  return run.stem
}

export function nameRun(run: PortRun, style: PortStyle): NamedRun {
  const own = styleOf(run.stem)
  const place = own === null ? null : placeOf(run, run.from ?? 0)
  if (run.from === null || own === style || place === null) {
    return { stem: canonical(run, style), from: run.from, to: run.to, changed: false }
  }
  const { stem, number } = nameFor(style, place)
  return {
    stem,
    from: number,
    to: number + (run.to - run.from),
    // port-channel1 and Port-channel1 are one name in two capitals
    changed: own !== "ambiguous",
  }
}

export const runNames = (run: Pick<NamedRun, "stem" | "from" | "to">): string[] =>
  run.from === null
    ? [run.stem]
    : Array.from({ length: run.to - run.from + 1 }, (_, i) => `${run.stem}${run.from! + i}`)

export const portNames = (runs: readonly PortRun[], style: PortStyle): string[] =>
  runs.flatMap((run) => runNames(nameRun(run, style)))

export const countPorts = (runs: readonly PortRun[]): number =>
  runs.reduce((sum, run) => sum + (run.from === null ? 1 : run.to - run.from + 1), 0)
