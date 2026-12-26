export interface Link {
  // as written, so a result can point back at it
  text: string
  kbps: number
  // microseconds; null when it was left to the usual value for that speed
  delay: number | null
}

export const OSPF_DEFAULT_REFERENCE = 100
const OSPF_COST_MAX = 65535
// ios takes 1 to 4294967 mbps
export const OSPF_REFERENCE_MAX = 4_294_967

const RATE =
  /(?:\bBW\s+(\d+)\s*(?:Kbit|Kb)\w*(?:\/sec)?)|(\d+(?:\.\d+)?)\s*(k|m|g|t)(?:bit|b|e|i|ig|be)?(?:\/s(?:ec)?|ps)?(?![\w.])|\b(t1|e1|t3|e3|ds1|ds3|oc-?3|oc-?12|oc-?48)\b|(?<![\w.])(\d+(?:\.\d+)?)(?![\w.])/gi

const SCALE: Readonly<Record<string, number>> = { k: 1, m: 1000, g: 1_000_000, t: 1_000_000_000 }

// line rates in kbps for the names that never say a speed
const NAMED: Readonly<Record<string, number>> = {
  t1: 1544,
  ds1: 1544,
  e1: 2048,
  e3: 34_368,
  t3: 44_736,
  ds3: 44_736,
  oc3: 155_520,
  oc12: 622_080,
  oc48: 2_488_320,
}

const rateOf = (match: RegExpExecArray): number => {
  const [, shown, number, unit, named, bare] = match
  if (shown) return Number(shown)
  if (number) return Math.round(Number(number) * SCALE[unit.toLowerCase()])
  if (named) return NAMED[named.toLowerCase().replace("-", "")]
  // a plain number is mbps, the way people say it
  return Math.round(Number(bare) * 1000)
}

export interface LinkList {
  links: Link[]
  // the first thing that is not a speed
  bad: string | null
}

// "10G 1G 100M", or one per line
export function readSpeeds(text: string): LinkList {
  const links: Link[] = []
  const rest = text.replace(RATE, (...args) => {
    const match = args as unknown as RegExpExecArray
    const kbps = rateOf(match)
    if (kbps > 0) links.push({ text: match[0].trim(), kbps, delay: null })
    return " "
  })
  const bad = rest.split(/[\s,;+>|/]+/).find((part) => part && !/^(?:then|and)$/i.test(part))
  return { links, bad: bad ?? null }
}

export const formatRate = (kbps: number): string => {
  const [unit, size] =
    kbps >= 1_000_000 ? ["Gbps", 1_000_000] : kbps >= 1000 ? ["Mbps", 1000] : ["Kbps", 1]
  return `${(kbps / Number(size)).toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`
}

export function ospfCost(kbps: number, referenceMbps: number): number {
  const cost = Math.floor((referenceMbps * 1000) / kbps)
  return Math.min(OSPF_COST_MAX, Math.max(1, cost))
}

// the round reference that still tells the fastest link here from the next one down
export function suggestReference(links: readonly Link[]): number {
  const fastest = Math.max(100_000, ...links.map((link) => link.kbps))
  return Math.min(OSPF_REFERENCE_MAX, 10 ** Math.ceil(Math.log10(fastest / 1000)))
}

export interface KValues {
  k1: number
  k2: number
  k3: number
  k4: number
  k5: number
}

export const DEFAULT_K: KValues = { k1: 1, k2: 0, k3: 1, k4: 0, k5: 0 }

export function readKValues(text: string): KValues | null {
  const parts = text.trim().split(/[\s,]+/)
  if (parts.length !== 5 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
    return null
  }
  const [k1, k2, k3, k4, k5] = parts.map(Number)
  return { k1, k2, k3, k4, k5 }
}

// what ios reports for an interface of this speed
const usualDelay = (kbps: number): number =>
  kbps >= 1_000_000 ? 10 : kbps >= 100_000 ? 100 : kbps >= 10_000 ? 1000 : 20_000

export interface EigrpConditions {
  k: KValues
  // 1 to 255, 255 being a link with no errors
  reliability: number
  // 1 to 255, 1 being an idle link
  load: number
}

export interface EigrpMetric {
  classic: bigint
  wide: bigint
  // what the routing table shows in named mode
  rib: bigint
  slowest: number
  // microseconds
  delay: number
  bandwidthTerm: bigint
  delayTerm: bigint
}

const WIDE_SCALE = 65_536n
const RIB_SCALE = 128n
const BANDWIDTH = 10_000_000n
const PICO = 1_000_000n

function combine(
  bandwidth: bigint,
  delay: bigint,
  { k, reliability, load }: EigrpConditions
): bigint {
  const sum =
    BigInt(k.k1) * bandwidth +
    (k.k2 === 0 ? 0n : (BigInt(k.k2) * bandwidth) / BigInt(256 - load)) +
    BigInt(k.k3) * delay
  return k.k5 === 0 ? sum : (sum * BigInt(k.k5)) / BigInt(reliability + k.k4)
}

// above 1 gbps ios works the delay out from the speed, because every such port reports 10
const picoseconds = (link: Link): bigint =>
  link.kbps > 1_000_000 && (link.delay === null || link.delay === 10)
    ? (BANDWIDTH * PICO) / BigInt(link.kbps)
    : BigInt(link.delay ?? usualDelay(link.kbps)) * PICO

// rfc 7868 section 5.6, with integer division at every step as the router does it
function eigrpMetric(links: readonly Link[], conditions: EigrpConditions): EigrpMetric {
  const slowest = Math.min(...links.map((link) => link.kbps))
  const delay = links.reduce((sum, link) => sum + (link.delay ?? usualDelay(link.kbps)), 0)
  const bandwidthTerm = BANDWIDTH / BigInt(slowest)
  const delayTerm = BigInt(Math.floor(delay / 10))
  const classic = combine(bandwidthTerm * 256n, delayTerm * 256n, conditions)
  const throughput = (BANDWIDTH * WIDE_SCALE) / BigInt(slowest)
  const latency = links.reduce((sum, link) => sum + (picoseconds(link) * WIDE_SCALE) / PICO, 0n)
  const wide = combine(throughput, latency, conditions)
  return {
    classic,
    wide,
    rib: wide / RIB_SCALE,
    slowest,
    delay,
    bandwidthTerm,
    delayTerm,
  }
}

export interface EigrpPath {
  // the line it starts on
  line: number
  links: Link[]
  metric: EigrpMetric
  // what the first router along the path would advertise; null when it is the destination
  reported: EigrpMetric | null
  verdict: "best" | "equal" | "backup" | "refused"
  // the smallest variance that puts this path to work
  variance: number
}

export type EigrpMode = "classic" | "named"

// named mode compares the 64-bit metric, classic mode the 32-bit one
const compared = (metric: EigrpMetric, mode: EigrpMode): bigint =>
  mode === "named" ? metric.wide : metric.classic

export interface PathList {
  paths: EigrpPath[]
  problem: string | null
}

// one link per line as speed and delay, and an empty line before the next path
export function readPaths(
  text: string,
  conditions: EigrpConditions,
  mode: EigrpMode = "classic"
): PathList {
  const groups: Array<{ line: number; links: Link[] }> = []
  let open = false
  for (const [index, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const line = raw.replace(/#.*$/, "").trim()
    if (!line) {
      open = false
      continue
    }
    const link = readLink(line)
    if (typeof link === "string") return { paths: [], problem: `Line ${index + 1}: ${link}` }
    if (!open) groups.push({ line: index + 1, links: [] })
    open = true
    groups.at(-1)!.links.push(link)
  }
  if (groups.length === 0) return { paths: [], problem: null }

  const measured = groups.map((group) => ({
    ...group,
    metric: eigrpMetric(group.links, conditions),
    reported: group.links.length > 1 ? eigrpMetric(group.links.slice(1), conditions) : null,
  }))
  const lowest = measured
    .map((path) => compared(path.metric, mode))
    .reduce((low, value) => (value < low ? value : low))
  const best = measured.find((path) => compared(path.metric, mode) === lowest)
  return {
    problem: null,
    paths: measured.map((path) => {
      const own = compared(path.metric, mode)
      const reported = path.reported ? compared(path.reported, mode) : 0n
      return {
        ...path,
        verdict:
          path === best
            ? "best"
            : own === lowest
              ? "equal"
              : reported < lowest
                ? "backup"
                : "refused",
        // a path is used when its metric is below variance times the best one
        variance: own === lowest || lowest === 0n ? 1 : Number(own / lowest) + 1,
      }
    }),
  }
}

function readLink(line: string): Link | string {
  const pasted = /\bBW\s+(\d+)\s*Kb\w*(?:\/sec)?,\s*DLY\s+(\d+)\s*usec/i.exec(line)
  if (pasted) {
    return Number(pasted[1]) > 0
      ? { text: line, kbps: Number(pasted[1]), delay: Number(pasted[2]) }
      : "a bandwidth of 0 has no metric."
  }
  const [, speed = line, delayText] =
    /^(.*?\S)(?:[\s,]+(?:delay\s+)?(\d+)\s*(?:us|usec|µs|microseconds)?)?$/i.exec(line) ?? []
  const { links, bad } = readSpeeds(speed)
  if (bad !== null || links.length !== 1) {
    return `write one link as a speed and a delay in microseconds, such as 1G 10.`
  }
  const delay = delayText === undefined ? null : Number(delayText)
  if (delay !== null && (delay < 1 || delay > 167_772_150)) {
    return "the delay is in microseconds, from 1 to 167,772,150."
  }
  return { text: links[0].text, kbps: links[0].kbps, delay }
}
