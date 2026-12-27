// channel plans, rates and radio arithmetic. every table derives from a published allocation

export const BANDS = ["2.4", "5", "6"] as const
export type WirelessBand = (typeof BANDS)[number]
export const WIDTHS = [20, 40, 80, 160, 320] as const
export type ChannelWidth = (typeof WIDTHS)[number]
export const REGIONS = ["us", "ca", "eu", "uk", "jp"] as const
export type Region = (typeof REGIONS)[number]

export const REGION_NAMES: Record<Region, string> = {
  us: "United States",
  ca: "Canada",
  eu: "European Union",
  uk: "United Kingdom",
  jp: "Japan",
}

// the name as it reads in the middle of a sentence
export const regionPhrase = (region: Region): string =>
  region === "ca" || region === "jp" ? REGION_NAMES[region] : `the ${REGION_NAMES[region]}`

// ---- what each regulator allows ----

interface Allowance {
  low: number
  high: number
  // the most an access point may radiate, dBm e.i.r.p., with transmit power control where it applies
  eirp: number
  // some limits are a density, so a narrow channel may use less
  perMhz?: number
  dfs?: boolean
  indoor?: boolean
  note?: string
}

const TDWR = "Shares air with weather radar. Many access points skip it."
const WEATHER = "Weather radar band. The first radar check takes 10 minutes."

// fcc part 15.247 and 15.407, rss-247 issue 4, rss-248, etsi en 300 328, en 301 893, en 300 440,
// ofcom ir 2030, and the ranges the linux wireless-regdb ships for each country
const ALLOWED: Record<Region, Allowance[]> = {
  us: [
    { low: 2400, high: 2472, eirp: 36 },
    { low: 5150, high: 5250, eirp: 36 },
    { low: 5250, high: 5350, eirp: 30, dfs: true },
    { low: 5470, high: 5730, eirp: 30, dfs: true },
    { low: 5730, high: 5850, eirp: 36 },
    { low: 5850, high: 5895, eirp: 36, perMhz: 20, indoor: true },
    { low: 5925, high: 7125, eirp: 30, perMhz: 5, indoor: true },
  ],
  ca: [
    { low: 2400, high: 2472, eirp: 36 },
    { low: 5150, high: 5250, eirp: 23, indoor: true },
    { low: 5250, high: 5350, eirp: 30, dfs: true },
    { low: 5470, high: 5730, eirp: 30, dfs: true },
    { low: 5730, high: 5850, eirp: 36 },
    { low: 5850, high: 5895, eirp: 36, perMhz: 20, indoor: true },
    { low: 5925, high: 7125, eirp: 30, perMhz: 5, indoor: true },
  ],
  eu: [
    { low: 2400, high: 2483.5, eirp: 20 },
    { low: 5150, high: 5250, eirp: 23, indoor: true },
    { low: 5250, high: 5350, eirp: 23, dfs: true, indoor: true },
    { low: 5470, high: 5725, eirp: 30, dfs: true },
    {
      low: 5725,
      high: 5875,
      eirp: 14,
      note: "Short range rules, 25 mW. Some member states add limits.",
    },
    { low: 5945, high: 6425, eirp: 23, indoor: true },
  ],
  uk: [
    { low: 2400, high: 2483.5, eirp: 20 },
    { low: 5150, high: 5250, eirp: 23, indoor: true },
    { low: 5250, high: 5350, eirp: 23, dfs: true, indoor: true },
    { low: 5470, high: 5730, eirp: 30, dfs: true },
    { low: 5730, high: 5850, eirp: 23, indoor: true },
    { low: 5925, high: 6585, eirp: 24, indoor: true },
  ],
  jp: [
    { low: 2400, high: 2483.5, eirp: 20 },
    // outdoors only a registered station may use it
    { low: 5170, high: 5250, eirp: 23, indoor: true },
    { low: 5250, high: 5330, eirp: 23, dfs: true, indoor: true },
    { low: 5490, high: 5730, eirp: 30, dfs: true },
    { low: 5925, high: 6425, eirp: 23, indoor: true },
  ],
}

const SOURCES: Record<Region, string> = {
  us: "FCC 47 CFR 15.247 and 15.407",
  ca: "ISED RSS-247 Issue 4 and RSS-248",
  eu: "ETSI EN 300 328, EN 301 893, EN 300 440 and EU 2021/1067",
  uk: "Ofcom IR 2030, October 2026",
  jp: "MIC radio equipment rules, ARIB STD-T66 and T71",
}
export const regionSource = (region: Region): string => SOURCES[region]

// ---- channels ----

export interface Carrier {
  // the number of the whole block's centre, which is the channel number itself at 20 MHz
  channel: number
  band: WirelessBand
  width: ChannelWidth
  centre: number
  low: number
  high: number
  // the 20 MHz channels it is made of
  members: number[]
  allowed: boolean
  dfs: boolean
  indoor: boolean
  eirp: number | null
  notes: string[]
  // a preferred scanning channel sits inside, so 6 GHz clients find it quickly
  psc: number | null
}

const steps = (from: number, to: number, by: number) =>
  Array.from({ length: Math.floor((to - from) / by) + 1 }, (_, i) => from + i * by)

// centre numbers per width, from ieee 802.11 annex e global operating classes
const CENTRES: Record<WirelessBand, Partial<Record<ChannelWidth, number[]>>> = {
  "2.4": { 20: steps(1, 14, 1), 40: steps(3, 11, 1) },
  "5": {
    20: [...steps(36, 64, 4), ...steps(100, 144, 4), ...steps(149, 177, 4)],
    40: [...steps(38, 62, 8), ...steps(102, 142, 8), ...steps(151, 175, 8)],
    80: [42, 58, 106, 122, 138, 155, 171],
    160: [50, 114, 163],
  },
  "6": {
    20: steps(1, 233, 4),
    40: steps(3, 227, 8),
    80: steps(7, 215, 16),
    160: steps(15, 207, 32),
    // the two overlapping 320 MHz sets of 802.11be
    320: [31, 63, 95, 127, 159, 191],
  },
}

const START: Record<WirelessBand, number> = { "2.4": 2407, "5": 5000, "6": 5950 }

export const centreMhz = (band: WirelessBand, channel: number): number =>
  band === "2.4" && channel === 14 ? 2484 : START[band] + 5 * channel

function allowances(region: Region, low: number, high: number): Allowance[] | null {
  const touching = ALLOWED[region].filter((rule) => rule.low < high && rule.high > low)
  const covered = touching.reduce(
    (sum, rule) => sum + Math.min(rule.high, high) - Math.max(rule.low, low),
    0
  )
  // eu 5725 MHz divides two standards, and no channel may straddle it
  const split = region === "eu" && low < 5725 && high > 5725
  return covered >= high - low && !split ? touching : null
}

const eirpOf = (rule: Allowance, width: number) =>
  Math.min(rule.eirp, rule.perMhz === undefined ? rule.eirp : rule.perMhz + 10 * Math.log10(width))

function carrier(
  band: WirelessBand,
  width: ChannelWidth,
  region: Region,
  channel: number
): Carrier {
  const centre = centreMhz(band, channel)
  const low = centre - width / 2
  const high = centre + width / 2
  const rules = allowances(region, low, high)
  const members =
    band === "2.4"
      ? width === 20
        ? [channel]
        : [channel - 2, channel + 2]
      : steps(channel - (width - 20) / 10, channel + (width - 20) / 10, 4)
  const notes = [...new Set(rules?.flatMap((rule) => rule.note ?? []) ?? [])]
  let allowed = rules !== null

  if (band === "2.4" && members.some((member) => member > 11)) {
    if (channel === 14 && width === 20) {
      allowed = region === "jp"
      if (allowed) notes.push("802.11b only.")
      else notes.push("Japan only.")
    } else if (region === "us" || region === "ca") {
      allowed = false
      notes.push("Needs reduced power here, so most equipment turns it off.")
    }
  }
  if (allowed && band === "5" && low < 5650 && high > 5600) {
    if (region === "us") notes.push(TDWR)
    else if (region !== "jp") notes.push(WEATHER)
  }
  return {
    channel,
    band,
    width,
    centre,
    low,
    high,
    members,
    allowed,
    dfs: allowed && (rules?.some((rule) => rule.dfs) ?? false),
    indoor: allowed && (rules?.some((rule) => rule.indoor) ?? false),
    eirp:
      allowed && rules && rules.length > 0
        ? Math.round(Math.min(...rules.map((rule) => eirpOf(rule, width))))
        : allowed
          ? 20
          : null,
    notes,
    psc: band === "6" ? (members.find((member) => member % 16 === 5) ?? null) : null,
  }
}

export const notesOf = ({ indoor, notes }: Carrier): string =>
  [indoor ? "Indoor use." : "", ...notes].filter(Boolean).join(" ")

export const widthsIn = (band: WirelessBand): ChannelWidth[] =>
  WIDTHS.filter((width) => CENTRES[band][width] !== undefined)

// the whole plan for one width, with what the region forbids still listed as not allowed
export const carriersFor = (band: WirelessBand, width: ChannelWidth, region: Region): Carrier[] =>
  (CENTRES[band][width] ?? []).map((channel) => carrier(band, width, region, channel))

// the block a radio lands on when its primary channel is this one
export const carrierWith = (carriers: readonly Carrier[], channel: number): Carrier | null => {
  const holding = carriers.filter((item) => item.members.includes(channel))
  return holding.find((item) => item.allowed) ?? holding[0] ?? null
}

// 802.11b/g masks reach past 20 MHz, so 2.4 GHz needs 25 MHz between centres
export const overlaps = (a: Carrier, b: Carrier): boolean =>
  a.band === "2.4" && a.width === 20 && b.width === 20
    ? Math.abs(a.centre - b.centre) < 25
    : a.low < b.high && b.low < a.high

// the most channels that can run side by side: always take the one that ends first
export function separate(carriers: readonly Carrier[]): Carrier[] {
  const chosen: Carrier[] = []
  for (const item of [...carriers].filter((c) => c.allowed).sort((a, b) => a.high - b.high)) {
    if (!chosen.some((other) => overlaps(item, other))) chosen.push(item)
  }
  return chosen
}

// the widest block this 20 MHz channel can join in the region
export const widestFor = (
  band: WirelessBand,
  region: Region,
  channel: number
): ChannelWidth | null =>
  widthsIn(band).findLast(
    (width) => carrierWith(carriersFor(band, width, region), channel)?.allowed
  ) ?? null

export function eirpLimit(region: Region, mhz: number, width = 20): number | null {
  const rules = ALLOWED[region].filter((rule) => rule.low <= mhz && rule.high >= mhz)
  return rules.length > 0 ? Math.round(Math.max(...rules.map((rule) => eirpOf(rule, width)))) : null
}

// ---- rates ----

export const STANDARDS = ["802.11n", "802.11ac", "802.11ax", "802.11be"] as const
export type WirelessStandard = (typeof STANDARDS)[number]

export const STANDARD_NAMES: Record<WirelessStandard, string> = {
  "802.11n": "Wi-Fi 4",
  "802.11ac": "Wi-Fi 5",
  "802.11ax": "Wi-Fi 6 and 6E",
  "802.11be": "Wi-Fi 7",
}

interface Phy {
  bands: WirelessBand[]
  // data subcarriers per width
  tones: Partial<Record<ChannelWidth, number>>
  // useful symbol plus the shortest guard interval, in microseconds
  symbol: number
  topMcs: number
  maxStreams: number
}

const PHY: Record<WirelessStandard, Phy> = {
  "802.11n": {
    bands: ["2.4", "5"],
    tones: { 20: 52, 40: 108 },
    symbol: 3.6,
    topMcs: 7,
    maxStreams: 4,
  },
  "802.11ac": {
    bands: ["5"],
    tones: { 20: 52, 40: 108, 80: 234, 160: 468 },
    symbol: 3.6,
    topMcs: 9,
    maxStreams: 8,
  },
  "802.11ax": {
    bands: ["2.4", "5", "6"],
    tones: { 20: 234, 40: 468, 80: 980, 160: 1960 },
    symbol: 13.6,
    topMcs: 11,
    maxStreams: 8,
  },
  "802.11be": {
    bands: ["2.4", "5", "6"],
    tones: { 20: 234, 40: 468, 80: 980, 160: 1960, 320: 3920 },
    symbol: 13.6,
    topMcs: 13,
    maxStreams: 8,
  },
}

export const maxStreams = (standard: WirelessStandard): number => PHY[standard].maxStreams

interface Mcs {
  index: number
  modulation: string
  coding: string
  // coded bits per tone times the coding rate
  bits: number
  // rule of thumb signal over noise for about 10% packet loss
  snr: number
}

const mcs = (
  index: number,
  modulation: string,
  bits: number,
  over: number,
  under: number,
  snr: number
): Mcs => ({ index, modulation, coding: `${over}/${under}`, bits: (bits * over) / under, snr })

export const MCS: readonly Mcs[] = [
  mcs(0, "BPSK", 1, 1, 2, 2),
  mcs(1, "QPSK", 2, 1, 2, 5),
  mcs(2, "QPSK", 2, 3, 4, 9),
  mcs(3, "16-QAM", 4, 1, 2, 11),
  mcs(4, "16-QAM", 4, 3, 4, 15),
  mcs(5, "64-QAM", 6, 2, 3, 18),
  mcs(6, "64-QAM", 6, 3, 4, 20),
  mcs(7, "64-QAM", 6, 5, 6, 25),
  mcs(8, "256-QAM", 8, 3, 4, 29),
  mcs(9, "256-QAM", 8, 5, 6, 31),
  mcs(10, "1024-QAM", 10, 3, 4, 34),
  mcs(11, "1024-QAM", 10, 5, 6, 37),
  mcs(12, "4096-QAM", 12, 3, 4, 40),
  mcs(13, "4096-QAM", 12, 5, 6, 43),
]

// combinations 802.11ac leaves out because the bits do not divide evenly among encoders
function missingFromAc(width: ChannelWidth, index: number, streams: number): boolean {
  if (width === 20) return index === 9 && streams !== 3 && streams !== 6
  if (width === 80) {
    return (index === 6 && (streams === 3 || streams === 7)) || (index === 9 && streams === 6)
  }
  return width === 160 && index === 9 && streams === 3
}

export const supportsBand = (standard: WirelessStandard, band: WirelessBand): boolean =>
  PHY[standard].bands.includes(band)

export const availableWidths = (standard: WirelessStandard, band: WirelessBand): ChannelWidth[] =>
  supportsBand(standard, band)
    ? widthsIn(band).filter((width) => PHY[standard].tones[width] !== undefined)
    : []

export interface RateRow extends Mcs {
  mbps: number
  reachable: boolean
}

export interface RateInput {
  standard: WirelessStandard
  band: WirelessBand
  width: ChannelWidth
  streams: number
  // null means a signal strong enough for anything
  snr: number | null
}

export function rateTable({ standard, band, width, streams, snr }: RateInput): RateRow[] {
  const phy = PHY[standard]
  const tones = phy.tones[width]
  if (tones === undefined || !availableWidths(standard, band).includes(width)) return []
  const used = Math.min(Math.max(1, streams), phy.maxStreams)
  return MCS.filter(
    (row) =>
      row.index <= phy.topMcs && !(standard === "802.11ac" && missingFromAc(width, row.index, used))
  ).map((row) => ({
    ...row,
    mbps: Math.round(((tones * row.bits * used) / phy.symbol) * 10) / 10,
    reachable: snr === null || snr >= row.snr,
  }))
}

export const bestRate = (rows: readonly RateRow[]): RateRow | null =>
  rows.findLast((row) => row.reachable) ?? null

// about what airtime overhead leaves for payload; a rule of thumb, not a figure from the standard
export const REAL_WORLD_FACTOR = 0.6

// "28", "28 dB", "-62 / -95" (signal, then noise floor)
export function parseSnr(
  text: string
): { ok: true; snr: number | null } | { ok: false; error: string } {
  if (!text.trim()) return { ok: true, snr: null }
  const numbers =
    text
      .replace(/\u2212/g, "-")
      .match(/-?\d+(?:\.\d+)?/g)
      ?.map(Number) ?? []
  const error = "Enter an SNR such as 28, or the signal and noise such as -62 / -95."
  if (/[^-\d\s./,dbm\u2212]/i.test(text)) return { ok: false, error }
  if (numbers.length === 1) {
    if (numbers[0] < 0) {
      return { ok: false, error: "A negative number is a signal level. Add the noise: -62 / -95." }
    }
    return numbers[0] <= 100 ? { ok: true, snr: numbers[0] } : { ok: false, error }
  }
  if (numbers.length === 2 && numbers[0] < 0 && numbers[1] < 0) {
    return { ok: true, snr: Math.round((numbers[0] - numbers[1]) * 10) / 10 }
  }
  return { ok: false, error }
}

// ---- power ----

export const dbmToMw = (dbm: number): number => 10 ** (dbm / 10)
export const mwToDbm = (mw: number): number => 10 * Math.log10(mw)

const MW: Record<string, number> = { kw: 1e6, w: 1000, mw: 1, uw: 1e-3, nw: 1e-6, pw: 1e-9 }

// "20 dBm", "100 mW", "1 W"; a bare number is dBm
export function parsePower(text: string): { ok: true; dbm: number } | { ok: false; error: string } {
  const match = /^([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(dbm|dbw|kw|w|mw|uw|nw|pw)?$/i.exec(
    text
      .trim()
      .replace(/\u2212/g, "-")
      .replace(/[\u00b5\u03bc]/g, "u")
  )
  const error = "Enter a power such as 20 dBm or 100 mW."
  if (!match) return { ok: false, error }
  const value = Number(match[1])
  const unit = (match[2] ?? "dbm").toLowerCase()
  if (unit === "dbm" || unit === "dbw") {
    const dbm = unit === "dbw" ? value + 30 : value
    return Math.abs(dbm) <= 200 ? { ok: true, dbm } : { ok: false, error }
  }
  if (value <= 0) return { ok: false, error: "A power in watts must be more than zero." }
  return { ok: true, dbm: mwToDbm(value * MW[unit]) }
}

const UNITS: Array<[string, number]> = [
  ["W", 1e3],
  ["mW", 1],
  ["\u00b5W", 1e-3],
  ["nW", 1e-6],
  ["pW", 1e-9],
]

export function formatWatts(dbm: number): string {
  const mw = dbmToMw(dbm)
  const [unit, size] = UNITS.find(([, value]) => mw >= value * 0.9995) ?? UNITS[UNITS.length - 1]
  return `${Number((mw / size).toPrecision(3)).toLocaleString("en-US")} ${unit}`
}

export interface SignalGrade {
  // the weakest signal that still earns this grade
  from: number
  name: string
  good: string
}

// common survey targets, with -67 dBm the usual voice and roaming figure
export const SIGNAL_GUIDE: readonly SignalGrade[] = [
  {
    from: -30,
    name: "Too close",
    good: "Next to the access point. Very strong signals can distort.",
  },
  { from: -50, name: "Excellent", good: "Everything, at the fastest rates the hardware has." },
  { from: -60, name: "Strong", good: "Everything, including 4K video and large file copies." },
  { from: -67, name: "Good", good: "Voice and video calls, and roaming between access points." },
  { from: -70, name: "Fair", good: "Web, email and streaming. Calls may drop out." },
  { from: -80, name: "Weak", good: "Stays connected, slowly and with retries." },
  { from: -90, name: "Barely there", good: "Beacons may be seen, but little gets through." },
  {
    from: -Infinity,
    name: "Lost in the noise",
    good: "Nothing. The noise floor is about -95 dBm.",
  },
]

export const gradeFor = (dbm: number): SignalGrade =>
  SIGNAL_GUIDE.find((grade) => dbm >= grade.from) ?? SIGNAL_GUIDE[SIGNAL_GUIDE.length - 1]

// ---- link budget ----

const METRES: Record<string, number> = { m: 1, km: 1000, ft: 0.3048, mi: 1609.344 }
const DISTANCE_UNITS: Array<[RegExp, string]> = [
  [/^(?:km|kilomet(?:er|re)s?)$/i, "km"],
  [/^(?:m|met(?:er|re)s?)?$/i, "m"],
  [/^(?:ft|feet|foot|')$/i, "ft"],
  [/^(?:mi|miles?)$/i, "mi"],
]

// "850 m", "1.2 km", "0.5 mi", "300 ft"; a bare number is metres
export function parseDistance(text: string): number | null {
  const match = /^(\d*\.?\d+)\s*([a-z']*)$/i.exec(text.trim().replace(/,(?=\d{3})/g, ""))
  const unit = match && DISTANCE_UNITS.find(([pattern]) => pattern.test(match[2]))?.[1]
  if (!match || !unit) return null
  const metres = Number(match[1]) * METRES[unit]
  return metres > 0 && metres <= 1e6 ? metres : null
}

export const formatMetres = (metres: number): string =>
  metres >= 1000
    ? `${Number((metres / 1000).toPrecision(3)).toLocaleString("en-US")} km`
    : `${Number(metres.toPrecision(3)).toLocaleString("en-US")} m`

// "5.8 GHz", "5500 MHz", "5500"
export function parseFrequency(text: string): number | null {
  const match = /^(\d*\.?\d+)\s*(ghz|mhz)?$/i.exec(text.trim())
  if (!match) return null
  const value = Number(match[1])
  const unit = match[2]?.toLowerCase() ?? (value < 100 ? "ghz" : "mhz")
  const mhz = unit === "ghz" ? value * 1000 : value
  return mhz >= 100 && mhz <= 100_000 ? mhz : null
}

const LIGHT = 299_792_458

export const freeSpaceLoss = (metres: number, mhz: number): number =>
  20 * Math.log10((4 * Math.PI * metres * mhz * 1e6) / LIGHT)

export interface LinkInput {
  txDbm: number
  txGain: number
  txLoss: number
  rxGain: number
  rxLoss: number
  // walls, trees, rain
  extraLoss: number
  sensitivity: number
  metres: number
  mhz: number
}

export interface LinkResult {
  eirp: number
  pathLoss: number
  received: number
  margin: number
  // radius of the first fresnel zone half way along
  fresnel: number
  earthBulge: number
  // antenna height over the ground, or over anything in the way, at mid path
  clearance: number
  // how far the same radios reach with 10 dB in hand
  reach: number
}

export const GOOD_MARGIN = 10

export function linkBudget(input: LinkInput): LinkResult {
  const eirp = input.txDbm + input.txGain - input.txLoss
  const pathLoss = freeSpaceLoss(input.metres, input.mhz)
  const received = eirp - pathLoss - input.extraLoss + input.rxGain - input.rxLoss
  const margin = received - input.sensitivity
  const wavelength = LIGHT / (input.mhz * 1e6)
  const fresnel = Math.sqrt(wavelength * input.metres) / 2
  // standard refraction treats the earth as 4/3 its size
  const earthBulge = input.metres ** 2 / (8 * (4 / 3) * 6_371_000)
  return {
    eirp,
    pathLoss,
    received,
    margin,
    fresnel,
    earthBulge,
    clearance: 0.6 * fresnel + earthBulge,
    reach: input.metres * 10 ** ((margin - GOOD_MARGIN) / 20),
  }
}
