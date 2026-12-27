export const SPEEDS = ["1", "2.5", "5", "10", "25", "40", "100", "200", "400"] as const
export type Speed = (typeof SPEEDS)[number]

export const FIBER_GRADES = ["om1", "om2", "om3", "om4", "om5", "os1", "os2"] as const
export type FiberGrade = (typeof FIBER_GRADES)[number]

const FOOT = 0.3048
const MILE = 1609.344

export interface Run {
  metres: number
  // answers come back in the unit the reader typed
  imperial: boolean
}

// "80", "80 m", "260 ft", "2 km", "1.5 mi"
export function parseRun(text: string): Run | null {
  const match = /^(\d+(?:\.\d+)?|\.\d+)\s*([a-z']*)\.?$/i.exec(
    text.trim().replace(/,(?=\d{3}(?!\d))/g, "")
  )
  if (!match) return null
  const unit = match[2].toLowerCase()
  const scale = /^(?:|m|met(?:er|re)s?)$/.test(unit)
    ? 1
    : /^(?:km|kms|kilomet(?:er|re)s?)$/.test(unit)
      ? 1000
      : /^(?:ft|feet|foot|')$/.test(unit)
        ? FOOT
        : /^(?:mi|miles?)$/.test(unit)
          ? MILE
          : null
  if (scale === null) return null
  const metres = Number(match[1]) * scale
  return metres <= 1e6 ? { metres, imperial: scale === FOOT || scale === MILE } : null
}

const text = (value: number) => value.toLocaleString("en-US")

export function formatRun(metres: number, imperial = false): string {
  if (imperial) {
    // 260 ft comes back from metres as 259.999...
    if (metres < MILE) return `${text(Math.floor(metres / FOOT + 1e-6))} ft`
    return `${text(Number((metres / MILE).toPrecision(3)))} mi`
  }
  if (metres < 1000) return `${text(Number(metres.toFixed(metres < 10 ? 1 : 0)))} m`
  return `${text(Number((metres / 1000).toPrecision(3)))} km`
}

export interface Optic {
  port: string
  speed: Speed
  wavelengthNm: number
  connector: string
  // supported distance in metres per fibre grade
  reach: Partial<Record<FiberGrade, number>>
  // highest channel insertion loss in dB per grade; absent for vendor designs
  loss?: Partial<Record<FiberGrade, number>>
  // below this many metres the light can overload the receiver
  strong?: number
}

const optic = (
  port: string,
  speed: Speed,
  wavelengthNm: number,
  connector: string,
  limits: Partial<Record<FiberGrade, readonly [metres: number, db: number]>>,
  strong?: number
): Optic => ({
  port,
  speed,
  wavelengthNm,
  connector,
  reach: Object.fromEntries(Object.entries(limits).map(([grade, [metres]]) => [grade, metres])),
  loss: Object.fromEntries(Object.entries(limits).map(([grade, [, db]]) => [grade, db])),
  ...(strong && { strong }),
})

const single = (metres: number, db: number) =>
  ({ os1: [metres, db], os2: [metres, db] }) satisfies Partial<Record<FiberGrade, [number, number]>>

const LC = "LC duplex"

// ieee 802.3 port tables, plus the msa ports that are sold everywhere
export const OPTICS: readonly Optic[] = [
  optic("1000BASE-SX", "1", 850, LC, {
    om1: [275, 2.6],
    om2: [550, 3.56],
    om3: [550, 3.56],
    om4: [550, 3.56],
    om5: [550, 3.56],
  }),
  optic("1000BASE-LX", "1", 1310, LC, single(5000, 4.57)),
  optic("1000BASE-LX10", "1", 1310, LC, single(10000, 6)),
  {
    port: "1000BASE-ZX",
    speed: "1",
    wavelengthNm: 1550,
    connector: LC,
    reach: { os2: 70000 },
  },
  optic("10GBASE-SR", "10", 850, LC, {
    om1: [33, 2.5],
    om2: [82, 2.3],
    om3: [300, 2.6],
    om4: [400, 2.9],
    om5: [400, 2.9],
  }),
  optic("10GBASE-LRM", "10", 1300, LC, { om1: [220, 1.9], om2: [220, 1.9], om3: [220, 1.9] }),
  optic("10GBASE-LR", "10", 1310, LC, single(10000, 6.2)),
  // cisco asks for an attenuator below 20 km
  optic("10GBASE-ER", "10", 1550, LC, single(40000, 10.9), 20000),
  {
    port: "10GBASE-ZR",
    speed: "10",
    wavelengthNm: 1550,
    connector: LC,
    reach: { os2: 80000 },
  },
  optic("25GBASE-SR", "25", 850, LC, { om3: [70, 1.8], om4: [100, 1.9], om5: [100, 1.9] }),
  optic("25GBASE-LR", "25", 1310, LC, single(10000, 6.3)),
  // the port asks for 10 dB of loss, and good fibre takes 0.32 dB/km. 40 gigabit asks for 9 dB
  optic("25GBASE-ER", "25", 1310, LC, single(40000, 18), 30000),
  optic("40GBASE-SR4", "40", 850, "MPO-12", {
    om3: [100, 1.9],
    om4: [150, 1.5],
    om5: [150, 1.5],
  }),
  optic("40GBASE-LR4", "40", 1310, LC, single(10000, 6.7)),
  optic("40GBASE-ER4", "40", 1310, LC, single(40000, 18.5), 28000),
  optic("100GBASE-SR4", "100", 850, "MPO-12", {
    om3: [70, 1.8],
    om4: [100, 1.9],
    om5: [100, 1.9],
  }),
  optic("100GBASE-DR", "100", 1310, LC, single(500, 3)),
  optic("100G PSM4", "100", 1310, "MPO-12", single(500, 3.3)),
  optic("100GBASE-FR1", "100", 1310, LC, single(2000, 4)),
  optic("100G CWDM4", "100", 1310, LC, single(2000, 5)),
  optic("100GBASE-LR4", "100", 1310, LC, single(10000, 6.3)),
  // huawei asks for an attenuator below 25 km
  optic("100GBASE-ER4", "100", 1310, LC, single(40000, 18), 25000),
  optic("200GBASE-SR4", "200", 850, "MPO-12", {
    om3: [70, 1.8],
    om4: [100, 1.9],
    om5: [100, 1.9],
  }),
  optic("200GBASE-DR4", "200", 1310, "MPO-12", single(500, 3)),
  optic("200GBASE-FR4", "200", 1310, LC, single(2000, 4)),
  optic("200GBASE-LR4", "200", 1310, LC, single(10000, 6.3)),
  optic("400GBASE-SR8", "400", 850, "MPO-16", {
    om3: [70, 1.8],
    om4: [100, 1.9],
    om5: [100, 1.9],
  }),
  optic("400GBASE-DR4", "400", 1310, "MPO-12", single(500, 3)),
  optic("400GBASE-FR4", "400", 1310, LC, single(2000, 4)),
  optic("400GBASE-LR8", "400", 1310, LC, single(10000, 6.3)),
]

export const LOSS_PORTS = OPTICS.filter((item) => item.loss !== undefined)
export const opticFor = (port: string): Optic | null =>
  LOSS_PORTS.find((item) => item.port === port) ?? null
export const gradesFor = (item: Optic): FiberGrade[] =>
  FIBER_GRADES.filter((grade) => item.reach[grade] !== undefined)

// passive copper with the plugs fixed on, in metres
const DAC_REACH: Partial<Record<Speed, readonly [port: string, metres: number]>> = {
  "10": ["10G SFP+ passive", 7],
  "25": ["25GBASE-CR", 5],
  "40": ["40GBASE-CR4", 7],
  "100": ["100GBASE-CR4", 5],
  "200": ["200GBASE-CR4", 3],
  "400": ["400GBASE-CR4", 2],
}

export interface FiberGradeSpec {
  name: string
  core: string
  multimode: boolean
  // wavelength in nm -> maximum cable attenuation in dB/km
  attenuation: Record<number, number>
  attenuationSource: string
  // supported distance in metres for the ports people meet most
  reach: Record<string, number>
}

// the grade mostly sets modal bandwidth; tia-568.3-e also holds om3 and up to 3.0 dB/km at 850 nm
const OLD_MULTIMODE = { 850: 3.5, 1300: 1.5 }
const LASER_MULTIMODE = { 850: 3, 1300: 1.5 }
const MULTIMODE_SOURCE = "TIA-568.3-E (IEC 60793-2-10)"

const USUAL_PORTS = [
  "1000BASE-SX",
  "1000BASE-LX",
  "10GBASE-SR",
  "10GBASE-LR",
  "10GBASE-ER",
  "40GBASE-SR4",
  "100GBASE-SR4",
]

const usualReach = (grade: FiberGrade): Record<string, number> =>
  Object.fromEntries(
    OPTICS.flatMap((item) => {
      const metres = item.reach[grade]
      return metres !== undefined && USUAL_PORTS.includes(item.port) ? [[item.port, metres]] : []
    })
  )

export const FIBER_SPECS: Record<FiberGrade, FiberGradeSpec> = {
  om1: {
    name: "OM1 multimode",
    core: "62.5/125 um, 200 MHz-km @850 nm",
    multimode: true,
    attenuation: OLD_MULTIMODE,
    attenuationSource: MULTIMODE_SOURCE,
    reach: usualReach("om1"),
  },
  om2: {
    name: "OM2 multimode",
    core: "50/125 um, 500 MHz-km @850 nm",
    multimode: true,
    attenuation: OLD_MULTIMODE,
    attenuationSource: MULTIMODE_SOURCE,
    reach: usualReach("om2"),
  },
  om3: {
    name: "OM3 multimode",
    core: "50/125 um, 2000 MHz-km @850 nm",
    multimode: true,
    attenuation: LASER_MULTIMODE,
    attenuationSource: MULTIMODE_SOURCE,
    reach: usualReach("om3"),
  },
  om4: {
    name: "OM4 multimode",
    core: "50/125 um, 4700 MHz-km @850 nm",
    multimode: true,
    attenuation: LASER_MULTIMODE,
    attenuationSource: MULTIMODE_SOURCE,
    reach: usualReach("om4"),
  },
  om5: {
    name: "OM5 wideband multimode",
    core: "50/125 um, 4700 MHz-km @850 nm, SWDM to 953 nm",
    multimode: true,
    attenuation: LASER_MULTIMODE,
    attenuationSource: MULTIMODE_SOURCE,
    reach: usualReach("om5"),
  },
  os1: {
    name: "OS1 single-mode",
    core: "9/125 um, tight-buffered indoor",
    multimode: false,
    attenuation: { 1310: 1.0, 1550: 1.0 },
    attenuationSource: "ISO/IEC 11801-1 Class OS1 (TIA-568.3-E inside plant: 1.0 dB/km)",
    reach: usualReach("os1"),
  },
  os2: {
    name: "OS2 single-mode",
    core: "9/125 um, loose-tube low water peak",
    multimode: false,
    attenuation: { 1310: 0.4, 1550: 0.4 },
    attenuationSource: "ISO/IEC 11801-1 Class OS2 (TIA-568.3-E outside plant: 0.5 dB/km)",
    reach: usualReach("os2"),
  },
}

export function wavelengthsFor(grade: FiberGrade): number[] {
  return Object.keys(FIBER_SPECS[grade].attenuation)
    .map(Number)
    .sort((a, b) => a - b)
}

// tia-568.3 maximum insertion loss for a mated connector pair, and for a splice
export const MAX_CONNECTOR_PAIR_LOSS_DB = 0.75
export const LOW_CONNECTOR_PAIR_LOSS_DB = 0.35
export const MAX_SPLICE_LOSS_DB = 0.3

export const SPLICE_TYPES = ["fusion", "mechanical"] as const
export type SpliceType = (typeof SPLICE_TYPES)[number]

// typical field values; tia-568.3 caps either method at 0.3 dB
export const SPLICE_LOSS_DB: Record<SpliceType, number> = { fusion: 0.1, mechanical: 0.3 }

// group index of a g.652 silica core, so light travels ~204 m/us in fibre
const FIBER_GROUP_INDEX = 1.4682
export const SPEED_OF_LIGHT_M_PER_S = 299792458

export type FiberField = "wavelength" | "length" | "connectors" | "splices" | "budget"

export interface FiberLinkResult {
  metres: number
  lengthKm: number
  lossPerKm: number
  cableLoss: number
  connectorLoss: number
  spliceLoss: number
  totalLoss: number
  powerBudget: number
  margin: number
  withinBudget: boolean
  // the port's distance limit on this fibre, null for a budget of your own
  reachM: number | null
  works: boolean
  propagationDelayUs: number
  reachWarnings: string[]
  warnings: string[]
}

export const LENGTH_UNITS = ["m", "ft", "km"] as const
export type LengthUnit = (typeof LENGTH_UNITS)[number]

// international foot, exactly 0.3048 m
const LENGTH_TO_METRES: Record<LengthUnit, number> = { m: 1, ft: FOOT, km: 1000 }

export function toMetres(length: number, unit: LengthUnit): number {
  return length * LENGTH_TO_METRES[unit]
}

// om4 and om5 are om3 and better, so a run that om3 can do gets the om3 limit as well
const allowedLoss = ({ loss, reach }: Optic, grade: FiberGrade, metres: number) =>
  (grade === "om4" || grade === "om5") && loss?.[grade] && metres <= (reach.om3 ?? 0)
    ? Math.max(loss[grade], loss.om3 ?? 0)
    : loss?.[grade]

const thousandths = (value: number) => Math.round(value * 1000) / 1000

export function computeFiberLink(input: {
  grade: FiberGrade
  wavelengthNm: number
  length: string
  lengthUnit: LengthUnit
  connectorPairs: string
  pairLossDb?: number
  spliceCount: string
  spliceType: SpliceType
  powerBudget: string
  // a known port brings its own wavelength, loss limit and distance limit
  port?: Optic | null
}): { result: FiberLinkResult | null; error: string; field: FiberField | null } {
  const fail = (field: FiberField, error: string) => ({ result: null, error, field })
  const spec = FIBER_SPECS[input.grade]
  const port = input.port ?? null
  // 1300 and 1310 nm are the same window, named after the fibre
  const wavelengthNm = port
    ? wavelengthsFor(input.grade).reduce((best, nm) =>
        Math.abs(nm - port.wavelengthNm) < Math.abs(best - port.wavelengthNm) ? nm : best
      )
    : input.wavelengthNm
  const lossPerKm = spec.attenuation[wavelengthNm]
  if (lossPerKm === undefined) {
    return fail("wavelength", `${spec.name} is not specified at ${wavelengthNm} nm.`)
  }

  const rawLength = Number(input.length)
  if (!input.length.trim()) return { result: null, error: "", field: null }
  if (!Number.isFinite(rawLength) || rawLength <= 0) {
    return fail("length", "Enter a length above 0, such as 500 m, 1,600 ft or 2 km.")
  }

  const connectorPairs = Number(input.connectorPairs || "0")
  const spliceCount = Number(input.spliceCount || "0")
  const metres = toMetres(rawLength, input.lengthUnit)
  const portLoss = port ? allowedLoss(port, input.grade, metres) : undefined
  const powerBudget = portLoss ?? Number(input.powerBudget)

  if (!Number.isInteger(connectorPairs) || connectorPairs < 0) {
    return fail("connectors", "Enter a whole number, 0 or more.")
  }
  if (!Number.isInteger(spliceCount) || spliceCount < 0) {
    return fail("splices", "Enter a whole number, 0 or more.")
  }
  if (!Number.isFinite(powerBudget) || powerBudget <= 0) {
    return fail("budget", "Enter a number of dB above 0, such as 6.2.")
  }

  const lengthKm = metres / 1000

  const cableLoss = lengthKm * lossPerKm
  const connectorLoss = connectorPairs * (input.pairLossDb ?? MAX_CONNECTOR_PAIR_LOSS_DB)
  const spliceLoss = spliceCount * SPLICE_LOSS_DB[input.spliceType]
  const totalLoss = thousandths(cableLoss + connectorLoss + spliceLoss)
  const margin = thousandths(powerBudget - totalLoss)

  const reachM = port?.reach[input.grade] ?? null
  const limits = port
    ? [[port.port, reachM ?? 0] as const]
    : Object.entries(spec.reach).filter(([name]) => {
        const nm = OPTICS.find((item) => item.port === name)?.wavelengthNm
        return nm === wavelengthNm
      })
  const reachWarnings = limits
    .filter(([, limit]) => metres > limit)
    .map(([name, limit]) => `${name} is specified only to ${limit} m on ${spec.name}.`)

  const warnings: string[] = []
  if (margin < 0) {
    warnings.push("The loss is over the budget, so the link will not come up reliably.")
  } else if (!port && margin < 3) {
    // a port's own loss limit already sets aside room for ageing and penalties
    warnings.push("A margin under 3 dB leaves no room for ageing, repairs or dirty connectors.")
  }
  if (input.spliceType === "mechanical" && spliceCount > 0) {
    warnings.push(
      `TIA-568.3 caps any splice at ${MAX_SPLICE_LOSS_DB} dB. Measure mechanical splices to confirm it.`
    )
  }

  return {
    result: {
      metres,
      lengthKm: thousandths(lengthKm),
      lossPerKm,
      cableLoss: thousandths(cableLoss),
      connectorLoss: thousandths(connectorLoss),
      spliceLoss: thousandths(spliceLoss),
      totalLoss,
      powerBudget,
      margin,
      withinBudget: margin >= 0,
      reachM,
      works: margin >= 0 && (reachM === null || metres <= reachM),
      propagationDelayUs: thousandths((metres * FIBER_GROUP_INDEX) / SPEED_OF_LIGHT_M_PER_S / 1e-6),
      reachWarnings,
      warnings,
    },
    error: "",
    field: null,
  }
}

export const COPPER_CATEGORIES = ["cat5e", "cat6", "cat6a", "cat7", "cat8"] as const
export type CopperCategory = (typeof COPPER_CATEGORIES)[number]

export interface CopperCategorySpec {
  name: string
  class: string
  bandwidthMhz: number
  maxChannelM: number
  maxPermanentLinkM: number
  // highest ieee 802.3 baset rate reachable over a full-length channel
  fullLengthBaseT: string
  // 10gbase-t reach in metres; 0 when the category does not support it
  tenGigMaxM: number
  // channel length in metres each rate is good for
  reach: Partial<Record<Speed, number>>
  // the conductor most cable of this category is made with
  awg: Awg
  source: string
  notes: string[]
}

export const COPPER_SPECS: Record<CopperCategory, CopperCategorySpec> = {
  cat5e: {
    name: "Cat5e",
    class: "Class D",
    bandwidthMhz: 100,
    maxChannelM: 100,
    maxPermanentLinkM: 90,
    fullLengthBaseT: "2.5GBASE-T",
    tenGigMaxM: 0,
    reach: { "1": 100, "2.5": 100, "5": 100 },
    awg: "24",
    source: "TIA-568.2-D; IEEE 802.3 Clause 126",
    notes: ["2.5GBASE-T reaches 100 m on Cat5e per IEEE 802.3 Clause 126 (802.3bz)"],
  },
  cat6: {
    name: "Cat6",
    class: "Class E",
    bandwidthMhz: 250,
    maxChannelM: 100,
    maxPermanentLinkM: 90,
    fullLengthBaseT: "5GBASE-T",
    tenGigMaxM: 55,
    reach: { "1": 100, "2.5": 100, "5": 100, "10": 55 },
    awg: "23",
    source: "TIA-568.2-D; IEEE 802.3 Clause 55 and 126; TIA TSB-155-A",
    notes: [
      "5GBASE-T reaches 100 m on Cat6 per IEEE 802.3 Clause 126",
      "10GBASE-T is limited to 55 m, and to 37 m where alien crosstalk is not mitigated (TSB-155-A)",
    ],
  },
  cat6a: {
    name: "Cat6A",
    class: "Class EA",
    bandwidthMhz: 500,
    maxChannelM: 100,
    maxPermanentLinkM: 90,
    fullLengthBaseT: "10GBASE-T",
    tenGigMaxM: 100,
    reach: { "1": 100, "2.5": 100, "5": 100, "10": 100 },
    awg: "23",
    source: "TIA-568.2-D; IEEE 802.3 Clause 55",
    notes: ["10GBASE-T reaches the full 100 m channel on Cat6A"],
  },
  cat7: {
    name: "Cat7 / Class F",
    class: "Class F",
    bandwidthMhz: 600,
    maxChannelM: 100,
    maxPermanentLinkM: 90,
    fullLengthBaseT: "10GBASE-T",
    tenGigMaxM: 100,
    reach: { "1": 100, "2.5": 100, "5": 100, "10": 100 },
    awg: "23",
    source: "ISO/IEC 11801-1 Class F (not recognised by TIA-568)",
    notes: [
      "Class F is an ISO/IEC cabling class; TIA-568 has no Category 7",
      "Needs GG45 or TERA connectors to reach the full 600 MHz",
    ],
  },
  cat8: {
    name: "Cat8",
    class: "Class I / II",
    bandwidthMhz: 2000,
    maxChannelM: 30,
    maxPermanentLinkM: 24,
    fullLengthBaseT: "40GBASE-T",
    tenGigMaxM: 100,
    reach: { "1": 100, "2.5": 100, "5": 100, "10": 100, "25": 30, "40": 30 },
    awg: "22",
    source: "TIA-568.2-D Category 8; IEEE 802.3 Clause 113",
    notes: [
      "25GBASE-T and 40GBASE-T reach 30 m over a 2-connector channel",
      "At 10 Gbit/s and below it covers the same 100 m as Cat6A",
    ],
  },
}

const COPPER_MAX_CHANNEL_M = 100
const COPPER_MAX_LINK_M = 90
// tia-568.2-d propagation delay limits at 10 MHz
export const MAX_CHANNEL_DELAY_NS = 555
export const MAX_PERMANENT_LINK_DELAY_NS = 498
export const MAX_PATCH_CORD_TOTAL_M = 10

export const baseT = (speed: Speed): string => (speed === "1" ? "1000BASE-T" : `${speed}GBASE-T`)

export type CopperField = "permanentLink" | "patchCord" | "nvp"

export interface CopperLinkResult {
  permanentLinkM: number
  patchCordM: number
  channelM: number
  // length, cords and delay all inside the standard
  withinSpec: boolean
  tooLong: boolean
  supports10G: boolean
  // fastest rate specified at this length, null when it is too long for any
  best: Speed | null
  nvp: number
  channelDelayNs: number
  permanentLinkDelayNs: number
  imperial: boolean
  // outside the standard
  warnings: string[]
  // true of the category, not a fault
  notes: string[]
}

export function computeCopperLink(input: {
  category: CopperCategory
  permanentLink: string
  patchCord: string
  nvp: string
}): { result: CopperLinkResult | null; error: string; field: CopperField | null } {
  const fail = (field: CopperField, error: string) => ({ result: null, error, field })
  const spec = COPPER_SPECS[input.category]

  if (!input.permanentLink.trim()) return { result: null, error: "", field: null }

  const link = parseRun(input.permanentLink)
  const cords =
    input.patchCord.trim() === "" ? { metres: 0, imperial: false } : parseRun(input.patchCord)
  const nvpText = input.nvp.trim().replace(/%$/, "")
  const nvp = nvpText === "" ? 0.65 : Number(nvpText) / (Number(nvpText) > 1.5 ? 100 : 1)

  if (!link || link.metres <= 0) {
    return fail("permanentLink", "Enter a length above 0, such as 90 m or 295 ft.")
  }
  if (!cords) return fail("patchCord", "Enter a length such as 10 m or 33 ft, or 0.")
  if (!Number.isFinite(nvp) || nvp <= 0 || nvp > 1) {
    return fail("nvp", "Enter a fraction such as 0.65, or a percentage such as 65%.")
  }

  const permanentLinkM = link.metres
  const patchCordM = cords.metres
  const { imperial } = link
  // feet do not add up to round metres
  const channelM = Math.round((permanentLinkM + patchCordM) * 100) / 100
  const velocity = nvp * SPEED_OF_LIGHT_M_PER_S
  const delay = (metres: number) => Math.round((metres / velocity / 1e-9) * 10) / 10
  const show = (metres: number) => formatRun(metres, imperial)

  // a cat8 run past its short 25 and 40 gigabit channel is judged as cat6a is
  const short = spec.maxChannelM < COPPER_MAX_CHANNEL_M
  const isShort = short && channelM <= spec.maxChannelM && permanentLinkM <= spec.maxPermanentLinkM
  const carries = (speed: Speed) =>
    channelM <= (spec.reach[speed] ?? 0) &&
    (Number(speed) <= 10 || isShort) &&
    !(input.category === "cat5e" && speed === "5")
  const best = [...SPEEDS].reverse().find(carries) ?? null

  const warnings: string[] = []
  const tooLong = channelM > COPPER_MAX_CHANNEL_M
  if (tooLong) {
    warnings.push(`Channel exceeds the ${show(COPPER_MAX_CHANNEL_M)} maximum for ${spec.name}.`)
  }
  if (permanentLinkM > COPPER_MAX_LINK_M) {
    warnings.push(`Permanent link exceeds the ${show(COPPER_MAX_LINK_M)} maximum.`)
  }
  if (patchCordM > MAX_PATCH_CORD_TOTAL_M) {
    warnings.push(
      `Total cord length in a channel should not exceed ${show(MAX_PATCH_CORD_TOTAL_M)}. Cords lose more than the cable in the wall.`
    )
  }

  const channelDelayNs = delay(channelM)
  const permanentLinkDelayNs = delay(permanentLinkM)
  if (channelDelayNs > MAX_CHANNEL_DELAY_NS) {
    warnings.push(
      `Channel propagation delay exceeds the TIA-568.2-D limit of ${MAX_CHANNEL_DELAY_NS} ns.`
    )
  }
  if (permanentLinkDelayNs > MAX_PERMANENT_LINK_DELAY_NS) {
    warnings.push(
      `Permanent link delay exceeds the TIA-568.2-D limit of ${MAX_PERMANENT_LINK_DELAY_NS} ns.`
    )
  }

  const notes: string[] = []
  if (spec.tenGigMaxM === 0) notes.push(`${spec.name} does not support 10GBASE-T at any length.`)
  else if (channelM > spec.tenGigMaxM) {
    notes.push(`10GBASE-T is specified only to ${show(spec.tenGigMaxM)} on ${spec.name}.`)
  }
  if (input.category === "cat6" && channelM > 37 && channelM <= 55) {
    notes.push(
      `Past ${show(37)}, Cat6 cables bundled together can disturb each other at 10 Gbit/s. Space them out or use Cat6A.`
    )
  }
  if (short && !isShort && !tooLong) {
    notes.push(
      `25GBASE-T and 40GBASE-T need a channel of ${show(spec.maxChannelM)} or less, with at most ${show(spec.maxPermanentLinkM)} of it in the wall.`
    )
  }

  return {
    result: {
      permanentLinkM,
      patchCordM,
      channelM,
      withinSpec: warnings.length === 0,
      tooLong,
      supports10G: spec.tenGigMaxM > 0 && channelM <= spec.tenGigMaxM,
      best,
      nvp,
      channelDelayNs,
      permanentLinkDelayNs,
      imperial,
      warnings,
      notes,
    },
    error: "",
    field: null,
  }
}

export const POE_TYPES = ["af", "at", "bt3", "bt4"] as const
export type PoeType = (typeof POE_TYPES)[number]

export interface PoeSpec {
  name: string
  standard: string
  // watts out of the switch, and watts the device may draw at 100 m
  source: number
  device: number
  pairs: 2 | 4
  // lowest voltage the switch may send, and the lowest the device must accept
  volts: number
  minimum: number
}

export const POE_SPECS: Record<PoeType, PoeSpec> = {
  af: {
    name: "PoE",
    standard: "802.3af, type 1",
    source: 15.4,
    device: 12.95,
    pairs: 2,
    volts: 44,
    minimum: 37,
  },
  at: {
    name: "PoE+",
    standard: "802.3at, type 2",
    source: 30,
    device: 25.5,
    pairs: 2,
    volts: 50,
    minimum: 42.5,
  },
  bt3: {
    name: "PoE++ 60 W",
    standard: "802.3bt, type 3",
    source: 60,
    device: 51,
    pairs: 4,
    volts: 50,
    minimum: 42.5,
  },
  bt4: {
    name: "PoE++ 90 W",
    standard: "802.3bt, type 4",
    source: 90,
    device: 71.3,
    pairs: 4,
    volts: 52,
    minimum: 41.1,
  },
}

export const AWGS = ["22", "23", "24", "26", "28"] as const
export type Awg = (typeof AWGS)[number]

// ohms per kilometre of one solid copper conductor at 20 C
const OHMS_PER_KM: Record<Awg, number> = { 22: 52.96, 23: 66.8, 24: 84.2, 26: 133.9, 28: 212.9 }
const COPPER_TEMP_COEFFICIENT = 0.00393
// copper-clad aluminium against the same size in solid copper
const CCA_RESISTANCE = 1.6
export const POE_CELSIUS = 45

export interface PoeResult {
  ohms: number
  amps: number
  // at the device; null when the cable cannot carry the load at all
  volts: number | null
  lostWatts: number
  works: boolean
}

// worst case: the lowest voltage a switch may send, into a device drawing its full share
export function poeDrop(input: {
  type: PoeType
  metres: number
  awg: Awg
  cca?: boolean
}): PoeResult {
  const spec = POE_SPECS[input.type]
  const conductor =
    (OHMS_PER_KM[input.awg] / 1000) *
    (1 + COPPER_TEMP_COEFFICIENT * (POE_CELSIUS - 20)) *
    (input.cca ? CCA_RESISTANCE : 1)
  // each leg is one pair in parallel, or two pairs when all four carry power
  const ohms = conductor * input.metres * (spec.pairs === 2 ? 1 : 0.5)
  const discriminant = spec.volts ** 2 - 4 * ohms * spec.device
  if (discriminant < 0) return { ohms, amps: 0, volts: null, lostWatts: 0, works: false }
  const volts = (spec.volts + Math.sqrt(discriminant)) / 2
  const amps = spec.device / volts
  return { ohms, amps, volts, lostWatts: amps ** 2 * ohms, works: volts >= spec.minimum }
}

export const PLACES = ["office", "rack", "outside", "noisy"] as const
export type Place = (typeof PLACES)[number]

export interface Need {
  speed: Speed
  metres: number
  place: Place
  poe: PoeType | null
  imperial?: boolean
}

export type Kind = "copper" | "dac" | "multimode" | "singlemode"

export interface CableOption {
  id: string
  kind: Kind
  cable: string
  port: string
  reach: number
  spare: number
  verdict: "works" | "check" | "no"
  // why not, what to check, or what else to know
  note: string
  grade?: FiberGrade
}

// speeds without optics of their own ride on 10 gigabit ones
const fiberSpeed = (speed: Speed): Speed => (speed === "2.5" || speed === "5" ? "10" : speed)

const COPPER_ORDER: readonly CopperCategory[] = ["cat5e", "cat6", "cat6a", "cat8", "cat7"]
const GRADE_ORDER: readonly FiberGrade[] = ["om4", "om3", "om5", "om2", "om1", "os2"]

function kindOrder({ speed, place }: Need): readonly Kind[] {
  const fast = Number(speed) >= 25
  if (place === "outside") return ["singlemode", "multimode", "copper", "dac"]
  if (fast) return ["dac", "multimode", "singlemode", "copper"]
  if (place === "rack" && speed === "10") return ["dac", "multimode", "copper", "singlemode"]
  return ["copper", "dac", "multimode", "singlemode"]
}

const shortName = (category: CopperCategory) => COPPER_SPECS[category].name.split(" ")[0]

function copperOption(category: CopperCategory, need: Need): CableOption {
  const reach = COPPER_SPECS[category].reach[need.speed] ?? 0
  const name = shortName(category)
  const show = (metres: number) => formatRun(metres, need.imperial)
  const strong = category !== "cat5e" && category !== "cat6"
  const judged = ((): Pick<CableOption, "verdict" | "note"> => {
    if (reach === 0) {
      return { verdict: "no", note: `Not specified for ${need.speed} Gbit/s at any length.` }
    }
    if (need.metres > reach) return { verdict: "no", note: `Stops at ${show(reach)}.` }
    if (need.poe && Number(need.speed) > 10) {
      return { verdict: "no", note: "Power over Ethernet stops at 10 Gbit/s." }
    }
    if (Number(need.speed) > 10) {
      return {
        verdict: "check",
        note: `Almost no equipment has a ${baseT(need.speed)} port. Check yours before you buy.`,
      }
    }
    if (need.place === "outside") {
      return {
        verdict: "check",
        note: "Between buildings, copper can carry lightning surges and ground differences into the equipment. Use outdoor cable with a surge protector at each end, or fibre.",
      }
    }
    if (need.place === "noisy" && !strong) {
      return { verdict: "check", note: "Mostly sold unshielded, which picks up noise." }
    }
    if (category === "cat5e" && need.speed === "5") {
      return {
        verdict: "check",
        note: "The standard asks for Cat6. Installed Cat5e often carries it, so test it first.",
      }
    }
    if (category === "cat6" && need.speed === "10" && need.metres > 37) {
      return {
        verdict: "check",
        note: `Past ${show(37)}, cables bundled together disturb each other. Space them out or use Cat6A.`,
      }
    }
    if (category === "cat7") {
      return { verdict: "works", note: "With RJ45 plugs it does no more than Cat6A." }
    }
    if (need.place === "noisy") {
      return { verdict: "works", note: "Buy the shielded type and ground the shield at the panel." }
    }
    return { verdict: "works", note: "" }
  })()
  return {
    id: category,
    kind: "copper",
    cable: need.place === "noisy" && strong ? `Shielded ${name}` : name,
    port: baseT(need.speed),
    reach,
    spare: reach - need.metres,
    ...judged,
  }
}

function dacOptions(need: Need): CableOption[] {
  const dac = DAC_REACH[fiberSpeed(need.speed)]
  if (!dac || Number(need.speed) < 10) return []
  const [port, reach] = dac
  const judged: Pick<CableOption, "verdict" | "note"> = need.poe
    ? { verdict: "no", note: "Carries no power." }
    : need.metres > reach
      ? { verdict: "no", note: `Stops at ${formatRun(reach, need.imperial)}.` }
      : need.place === "outside"
        ? { verdict: "no", note: "Made for one rack or the next, not for outdoors." }
        : { verdict: "works", note: "One piece with both plugs on it, for SFP or QSFP ports." }
  return [
    {
      id: "dac",
      kind: "dac",
      cable: "Direct attach copper",
      port,
      reach,
      spare: reach - need.metres,
      ...judged,
    },
  ]
}

export const TOO_STRONG =
  "Made for long runs. On a shorter one it needs an attenuator, or it can overload the receiver."
export const tooStrong = ({ strong = 0 }: Optic, metres: number): boolean => metres < strong

// ieee 802.3 lets an er link past this only where the fibre loses less than its worst case
const ENGINEERED_M = 30000

function fiberOption(item: Optic, grade: FiberGrade, reach: number, need: Need): CableOption {
  const old = grade === "om1" || grade === "om2"
  const judged = ((): Pick<CableOption, "verdict" | "note"> => {
    if (need.metres > reach) {
      return { verdict: "no", note: `Stops at ${formatRun(reach, need.imperial)}.` }
    }
    if (!item.loss) {
      return {
        verdict: "check",
        note: "A vendor design with no common standard. Take the reach and loss from its data sheet.",
      }
    }
    if (tooStrong(item, need.metres)) return { verdict: "check", note: TOO_STRONG }
    // the same sum as the fibre loss tab, so the two never disagree
    const { result } = computeFiberLink({
      grade,
      wavelengthNm: item.wavelengthNm,
      length: String(need.metres),
      lengthUnit: "m",
      connectorPairs: "2",
      spliceCount: "0",
      spliceType: "fusion",
      powerBudget: "",
      port: item,
    })
    if (result && (!result.withinBudget || need.metres > ENGINEERED_M)) {
      return {
        verdict: "check",
        note: `This far out it works only if the whole link loses less than the ${result.powerBudget} dB this optic allows, so measure the fibre first.`,
      }
    }
    const notes = [
      old && "Fine if it is already in the wall. Do not buy it new.",
      item.speed !== need.speed && `Runs at 10 Gbit/s. Optics for ${need.speed} Gbit/s are rare.`,
      need.place === "outside" && "Use outdoor-rated cable.",
    ]
    return { verdict: "works", note: notes.filter(Boolean).join(" ") }
  })()
  return {
    id: `${item.port}-${grade}`,
    kind: FIBER_SPECS[grade].multimode ? "multimode" : "singlemode",
    cable: FIBER_SPECS[grade].name.replace(" wideband", ""),
    port: item.port,
    reach,
    spare: reach - need.metres,
    grade,
    ...judged,
  }
}

// one row says it for every grade and optic
const NO_POWER: CableOption = {
  id: "fibre",
  kind: "multimode",
  cable: "Any fibre",
  port: "Any optic",
  reach: 0,
  spare: 0,
  verdict: "no",
  note: "Glass carries no power.",
}

const VERDICT_ORDER = ["works", "check", "no"] as const

// every cable for this speed, best answer first
export function findCables(need: Need): CableOption[] {
  const optics = OPTICS.filter((item) => item.speed === fiberSpeed(need.speed))
  const all = [
    ...COPPER_ORDER.map((category) => copperOption(category, need)),
    ...dacOptions(need),
    ...(need.poe
      ? [NO_POWER]
      : GRADE_ORDER.flatMap((grade) =>
          optics.flatMap((item) => {
            const reach = item.reach[grade]
            return reach === undefined ? [] : [fiberOption(item, grade, reach, need)]
          })
        )),
  ]
  const kinds = kindOrder(need)
  // sort is stable, so each kind keeps the order it was listed in
  return all.sort(
    (a, b) =>
      VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict) ||
      kinds.indexOf(a.kind) - kinds.indexOf(b.kind)
  )
}

export interface CableAnswer {
  pick: CableOption | null
  sentence: string
  // what to do next, when there is something to say
  next: string
}

export function answerCables(need: Need, options: readonly CableOption[]): CableAnswer {
  const distance = formatRun(need.metres, need.imperial)
  const load = `${need.speed} Gbit/s${need.poe ? ` and ${POE_SPECS[need.poe].name}` : ""}`
  const pick = options.find((option) => option.verdict !== "no") ?? null

  if (!pick) {
    if (need.poe && Number(need.speed) > 10) {
      return {
        pick,
        sentence: `Nothing carries ${need.speed} Gbit/s and power on one cable.`,
        next: "Power over Ethernet stops at 10 Gbit/s. Run fibre for the data and power the device where it stands.",
      }
    }
    if (need.poe) {
      const limit = Math.max(...options.map((o) => (o.kind === "copper" ? o.reach : 0)))
      return {
        pick,
        sentence: `Nothing carries ${load} over ${distance} in one run.`,
        next: `Copper stops at ${formatRun(limit, need.imperial)}. Put a switch or a PoE extender part way, or run fibre and power the device where it stands.`,
      }
    }
    return {
      pick,
      sentence: `No common port carries ${need.speed} Gbit/s over ${distance}.`,
      next: "That distance takes coherent or amplified optics, or equipment part way along.",
    }
  }

  const what =
    pick.grade === undefined
      ? pick.kind === "dac"
        ? "A direct attach copper cable"
        : pick.cable
      : `${pick.cable} fibre with ${pick.port} optics`
  if (pick.verdict === "check") {
    return { pick, sentence: `${what} can carry ${load} over ${distance}.`, next: pick.note }
  }
  const spare =
    pick.spare < 1 ? "right at its limit" : `with ${formatRun(pick.spare, need.imperial)} to spare`
  const thin = pick.id === "cat5e" || pick.id === "cat6"
  return {
    pick,
    sentence: `${what} carries ${load} over ${distance}, ${spare}.`,
    next: thin
      ? "Use what is already in the wall. For new cable, pull Cat6A."
      : pick.kind === "copper" && need.place === "noisy"
        ? "Ground the shield at the panel. Fibre is the other way out: it ignores electrical noise."
        : pick.note,
  }
}

export interface ReachRow {
  cable: string
  detail: string
  reach: Partial<Record<Speed, number>>
}

// the longest standard distance for each cable at each speed
export const REACH_TABLE: readonly ReachRow[] = [
  ...COPPER_CATEGORIES.map((category) => ({
    cable: shortName(category),
    detail: `${COPPER_SPECS[category].bandwidthMhz} MHz`,
    // 802.3bz asks for cat6 at 5 gigabit, however often cat5e manages it
    reach: { ...COPPER_SPECS[category].reach, ...(category === "cat5e" && { "5": undefined }) },
  })),
  {
    cable: "Direct attach copper",
    detail: "Plugs fixed on",
    reach: Object.fromEntries(
      Object.entries(DAC_REACH).map(([speed, [, metres]]) => [speed, metres])
    ),
  },
  ...FIBER_GRADES.filter((grade) => grade !== "os1").map((grade) => {
    const reach: Partial<Record<Speed, number>> = {}
    for (const item of LOSS_PORTS) {
      const metres = item.reach[grade]
      if (metres !== undefined) reach[item.speed] = Math.max(reach[item.speed] ?? 0, metres)
    }
    return {
      cable: grade.toUpperCase(),
      detail: FIBER_SPECS[grade].core.split(",")[0].replace("um", "µm"),
      reach,
    }
  }),
]
