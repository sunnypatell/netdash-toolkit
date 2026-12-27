import { describe, expect, it } from "vitest"
import fc from "fast-check"
import {
  BANDS,
  MCS,
  REGIONS,
  SIGNAL_GUIDE,
  availableWidths,
  bestRate,
  carrierWith,
  carriersFor,
  centreMhz,
  dbmToMw,
  eirpLimit,
  formatWatts,
  freeSpaceLoss,
  gradeFor,
  linkBudget,
  maxStreams,
  mwToDbm,
  overlaps,
  parseDistance,
  parseFrequency,
  parsePower,
  parseSnr,
  rateTable,
  separate,
  supportsBand,
  widestFor,
  widthsIn,
  type ChannelWidth,
  type Region,
  type WirelessBand,
  type WirelessStandard,
} from "@/lib/wireless"

// from ieee 802.11 annex e, fcc 47 cfr 15.247 and 15.407 and etsi en 301 893, not from the tool

const numbers = (band: WirelessBand, width: ChannelWidth, region: Region) =>
  carriersFor(band, width, region)
    .filter((item) => item.allowed)
    .map((item) => item.channel)

describe("channel arithmetic", () => {
  it("numbers centres from each band's starting frequency", () => {
    expect(centreMhz("2.4", 1)).toBe(2412)
    expect(centreMhz("2.4", 13)).toBe(2472)
    // the one channel that breaks the 5 MHz step
    expect(centreMhz("2.4", 14)).toBe(2484)
    expect(centreMhz("5", 36)).toBe(5180)
    expect(centreMhz("5", 165)).toBe(5825)
    expect(centreMhz("6", 1)).toBe(5955)
    expect(centreMhz("6", 233)).toBe(7115)
  })

  it("builds every block from touching 20 MHz channels that fill it exactly", () => {
    for (const band of ["5", "6"] as const) {
      for (const width of widthsIn(band)) {
        for (const item of carriersFor(band, width, "us")) {
          expect(item.members, `${band} ${width} ${item.channel}`).toHaveLength(width / 20)
          expect(centreMhz(band, item.members[0]) - 10).toBe(item.low)
          expect(centreMhz(band, item.members.at(-1)!) + 10).toBe(item.high)
        }
      }
    }
  })

  it("never lists a block that leaves the region's own spectrum", () => {
    for (const region of REGIONS) {
      for (const band of BANDS) {
        for (const width of widthsIn(band)) {
          for (const item of carriersFor(band, width, region).filter((c) => c.allowed)) {
            expect(item.eirp, `${region} ${band} ${item.channel}`).not.toBeNull()
            for (const member of band === "2.4" ? [] : item.members) {
              const single = carriersFor(band, 20, region).find((c) => c.channel === member)
              expect(single?.allowed, `${region} ${item.channel} needs ${member}`).toBe(true)
            }
          }
        }
      }
    }
  })
})

describe("2.4 GHz", () => {
  it("fits 1, 6 and 11 side by side, everywhere", () => {
    for (const region of REGIONS) {
      expect(separate(carriersFor("2.4", 20, region)).map((c) => c.channel)).toEqual([1, 6, 11])
    }
  })

  it("stops at 11 in north america and 13 elsewhere, with 14 in japan alone", () => {
    expect(numbers("2.4", 20, "us").at(-1)).toBe(11)
    expect(numbers("2.4", 20, "ca").at(-1)).toBe(11)
    expect(numbers("2.4", 20, "eu").at(-1)).toBe(13)
    expect(numbers("2.4", 20, "jp").at(-1)).toBe(14)
    const twelve = carriersFor("2.4", 20, "us").find((c) => c.channel === 12)
    expect(twelve?.notes.join(" ")).toMatch(/reduced power/)
  })

  it("leaves room for one 40 MHz channel in the us and two in the eu", () => {
    expect(separate(carriersFor("2.4", 40, "us"))).toHaveLength(1)
    expect(separate(carriersFor("2.4", 40, "eu")).map((c) => c.channel)).toEqual([3, 11])
  })

  it("counts a channel four away as overlapping", () => {
    const all = carriersFor("2.4", 20, "eu")
    expect(overlaps(all[0], all[4])).toBe(true)
    expect(overlaps(all[0], all[5])).toBe(false)
  })
})

describe("5 GHz", () => {
  it("makes radar checks a property of the whole block", () => {
    const wide = carriersFor("5", 160, "us")
    // 36 to 64 includes 52 to 64, so channel 36 at 160 MHz does need them
    expect(carrierWith(wide, 36)).toMatchObject({ channel: 50, dfs: true })
    expect(carrierWith(carriersFor("5", 80, "us"), 36)).toMatchObject({ channel: 42, dfs: false })
  })

  it("has 42, 155 and the 5.9 GHz block free of radar checks at 80 MHz in the us", () => {
    const calm = carriersFor("5", 80, "us").filter((c) => !c.dfs)
    expect(separate(calm).map((c) => c.channel)).toEqual([42, 155, 171])
  })

  it("marks exactly 52 to 144 as needing radar checks", () => {
    expect(
      carriersFor("5", 20, "us")
        .filter((c) => c.dfs)
        .map((c) => c.channel)
    ).toEqual([52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144])
  })

  it("adds the 5.9 GHz channels where they are open", () => {
    expect(numbers("5", 20, "us")).toEqual(expect.arrayContaining([169, 173, 177]))
    expect(numbers("5", 160, "us")).toEqual([50, 114, 163])
    expect(widestFor("5", "us", 165)).toBe(160)
    expect(widestFor("5", "uk", 165)).toBe(20)
    expect(widestFor("5", "jp", 149)).toBeNull()
  })

  it("gives canada the 5.9 GHz limits of rss-247 issue 4", () => {
    // 36 dBm and 20 dBm/MHz for an indoor access point, s7.3.5.3
    for (const [channel, width, eirp] of [
      [169, 20, 33],
      [167, 40, 36],
      [171, 80, 36],
      [163, 160, 36],
    ] as const) {
      const found = carriersFor("5", width, "ca").find((item) => item.channel === channel)
      expect(found, `${channel}`).toMatchObject({ allowed: true, indoor: true, eirp })
    }
  })

  it("keeps channels 36 to 64 indoors in japan, and 100 to 144 free of that", () => {
    // mic slide on 5.2 GHz use, main_content/001003572.pdf
    const indoor = carriersFor("5", 20, "jp").filter((item) => item.indoor)
    expect(indoor.map((item) => item.channel)).toEqual([36, 40, 44, 48, 52, 56, 60, 64])
    expect(carrierWith(carriersFor("5", 80, "jp"), 36)).toMatchObject({ indoor: true, dfs: false })
  })

  it("keeps channel 144 out of the eu, where the band ends at 5725 MHz", () => {
    expect(numbers("5", 20, "eu")).not.toContain(144)
    expect(numbers("5", 80, "eu")).toEqual([42, 58, 106, 122, 155])
    expect(numbers("5", 20, "uk")).toContain(144)
  })

  it("notes weather radar on every block that touches 5600 to 5650 MHz", () => {
    const touched = carriersFor("5", 20, "us").filter((c) => c.notes.join(" ").includes("weather"))
    expect(touched.map((c) => c.channel)).toEqual([120, 124, 128])
    expect(carrierWith(carriersFor("5", 80, "eu"), 116)?.notes.join(" ")).toMatch(/10 minutes/)
  })
})

describe("6 GHz", () => {
  it("counts 59, 29, 14, 7 and 3 channels in the us", () => {
    const counts = widthsIn("6").map((width) => separate(carriersFor("6", width, "us")).length)
    expect(counts).toEqual([59, 29, 14, 7, 3])
  })

  it("covers channels 193 to 221 at 320 MHz through block 191", () => {
    const wide = carriersFor("6", 320, "us")
    expect(wide.map((c) => c.channel)).toEqual([31, 63, 95, 127, 159, 191])
    expect(carrierWith(wide, 221)).toMatchObject({ channel: 191, low: 6745, high: 7065 })
    expect(carrierWith(wide, 225)).toBeNull()
  })

  it("opens the uk up to 6585 MHz, which makes room for a second 320 MHz channel", () => {
    expect(numbers("6", 20, "uk").at(-1)).toBe(125)
    expect(separate(carriersFor("6", 160, "uk")).map((c) => c.channel)).toEqual([15, 47, 79, 111])
    expect(separate(carriersFor("6", 320, "uk")).map((c) => c.channel)).toEqual([31, 95])
  })

  it("opens only the lower part in the eu and japan", () => {
    for (const region of ["eu", "jp"] as const) {
      expect(numbers("6", 20, region)).toHaveLength(24)
      expect(numbers("6", 20, region).at(-1)).toBe(93)
      expect(separate(carriersFor("6", 320, region))).toHaveLength(1)
    }
  })

  it("has fifteen preferred scanning channels, every sixteenth from 5", () => {
    const psc = carriersFor("6", 20, "us").flatMap((c) => c.psc ?? [])
    expect(psc).toHaveLength(15)
    expect([psc[0], psc[1], psc.at(-1)]).toEqual([5, 21, 229])
  })

  it("applies the us density limit, so power grows with width up to 30 dBm", () => {
    const limits = widthsIn("6").map((width) => carriersFor("6", width, "us")[0].eirp)
    expect(limits).toEqual([18, 21, 24, 27, 30])
  })
})

describe("rates", () => {
  const top = (
    standard: WirelessStandard,
    band: WirelessBand,
    width: ChannelWidth,
    streams: number,
    snr: number | null = null
  ) => bestRate(rateTable({ standard, band, width, streams, snr }))?.mbps

  it("matches the published tables", () => {
    expect(top("802.11n", "2.4", 20, 1)).toBe(72.2)
    expect(top("802.11n", "5", 40, 4)).toBe(600)
    // 20 MHz 802.11ac has no MCS 9 at two streams
    expect(top("802.11ac", "5", 20, 2)).toBe(173.3)
    expect(top("802.11ac", "5", 80, 2)).toBe(866.7)
    expect(top("802.11ac", "5", 160, 8)).toBe(6933.3)
    expect(top("802.11ax", "5", 80, 2)).toBe(1201)
    expect(top("802.11ax", "6", 160, 8)).toBe(9607.8)
    expect(top("802.11be", "6", 320, 2)).toBe(5764.7)
    expect(top("802.11be", "6", 320, 8)).toBe(23058.8)
  })

  it("never offers more streams, widths or bands than a generation has", () => {
    expect(maxStreams("802.11n")).toBe(4)
    expect(availableWidths("802.11n", "2.4")).toEqual([20, 40])
    expect(availableWidths("802.11ac", "5")).toEqual([20, 40, 80, 160])
    expect(availableWidths("802.11ac", "6")).toEqual([])
    expect(availableWidths("802.11be", "6")).toEqual([20, 40, 80, 160, 320])
    expect(supportsBand("802.11ac", "2.4")).toBe(false)
    expect(rateTable({ standard: "802.11be", band: "5", width: 320, streams: 2, snr: 40 })).toEqual(
      []
    )
  })

  it("asks for more signal at every step up, and never pays less for it", () => {
    for (let i = 1; i < MCS.length; i++) {
      expect(MCS[i].snr).toBeGreaterThan(MCS[i - 1].snr)
      expect(MCS[i].bits).toBeGreaterThan(MCS[i - 1].bits)
    }
  })

  it("picks the highest rate the signal supports", () => {
    expect(top("802.11ax", "5", 80, 2, 28)).toBe(720.6)
    expect(top("802.11ax", "5", 80, 2, 1)).toBeUndefined()
  })

  it("reads an snr, or a signal and a noise floor", () => {
    expect(parseSnr("28 dB")).toEqual({ ok: true, snr: 28 })
    expect(parseSnr("-62 / -95")).toEqual({ ok: true, snr: 33 })
    expect(parseSnr("-62 dBm, -95 dBm")).toEqual({ ok: true, snr: 33 })
    expect(parseSnr("")).toEqual({ ok: true, snr: null })
    for (const text of ["-62", "abc", "500", "10 20"]) expect(parseSnr(text).ok, text).toBe(false)
  })
})

describe("power", () => {
  it("converts the figures everyone knows", () => {
    expect(dbmToMw(0)).toBe(1)
    expect(dbmToMw(20)).toBeCloseTo(100, 9)
    expect(mwToDbm(1000)).toBeCloseTo(30, 9)
    expect(formatWatts(36)).toBe("3.98 W")
    expect(formatWatts(-67)).toBe("200 pW")
  })

  it("accepts any unit and rejects what has no logarithm", () => {
    expect(parsePower("100 mW")).toMatchObject({ dbm: 20 })
    expect(parsePower("1W")).toMatchObject({ dbm: 30 })
    expect(parsePower("-67")).toMatchObject({ dbm: -67 })
    expect(parsePower("\u221267 dBm")).toMatchObject({ dbm: -67 })
    for (const text of ["0 mW", "", "loud", "-5 W"]) expect(parsePower(text).ok, text).toBe(false)
  })

  it("round trips dBm through milliwatts", () => {
    fc.assert(
      fc.property(fc.double({ min: -120, max: 60, noNaN: true }), (dbm) => {
        expect(mwToDbm(dbmToMw(dbm))).toBeCloseTo(dbm, 6)
      })
    )
  })

  it("puts every level in exactly one grade", () => {
    expect(gradeFor(-67).name).toBe("Good")
    expect(gradeFor(-67.1).name).toBe("Fair")
    expect(gradeFor(-200).name).toBe(SIGNAL_GUIDE.at(-1)?.name)
  })
})

describe("link budget", () => {
  const base = {
    txDbm: 20,
    txGain: 16,
    txLoss: 1,
    rxGain: 16,
    rxLoss: 1,
    extraLoss: 0,
    sensitivity: -70,
    metres: 1000,
    mhz: 5800,
  }

  it("matches the textbook free space loss", () => {
    // 32.44 + 20 log km + 20 log MHz
    expect(freeSpaceLoss(1000, 2400)).toBeCloseTo(100.05, 1)
    expect(freeSpaceLoss(1000, 5800)).toBeCloseTo(107.72, 1)
    expect(freeSpaceLoss(2000, 5800) - freeSpaceLoss(1000, 5800)).toBeCloseTo(6.02, 2)
  })

  it("adds up gains and losses to the margin", () => {
    const result = linkBudget(base)
    expect(result.eirp).toBe(35)
    expect(result.received).toBeCloseTo(20 + 16 - 1 + 16 - 1 - result.pathLoss, 9)
    expect(result.margin).toBeCloseTo(result.received + 70, 9)
  })

  it("gives the fresnel radius and earth bulge the usual formulas do", () => {
    const result = linkBudget({ ...base, metres: 10_000 })
    // 8.657 * sqrt(km / GHz) and km squared / 68 metres
    expect(result.fresnel).toBeCloseTo(8.657 * Math.sqrt(10 / 5.8), 1)
    expect(result.earthBulge).toBeCloseTo(1.47, 1)
  })

  it("says how far the same radios reach with 10 dB in hand", () => {
    const { reach } = linkBudget(base)
    expect(linkBudget({ ...base, metres: reach }).margin).toBeCloseTo(10, 6)
  })

  it("reads distances and frequencies in the units people use", () => {
    expect(parseDistance("850")).toBe(850)
    expect(parseDistance("1.2 km")).toBe(1200)
    expect(parseDistance("1,500 m")).toBe(1500)
    expect(parseDistance("0.5 miles")).toBeCloseTo(804.7, 1)
    expect(parseDistance("300 ft")).toBeCloseTo(91.44, 2)
    for (const text of ["", "0", "far", "10 parsecs"]) expect(parseDistance(text), text).toBeNull()
    expect(parseFrequency("5.8 GHz")).toBe(5800)
    expect(parseFrequency("5500")).toBe(5500)
    expect(parseFrequency("2.4")).toBe(2400)
    expect(parseFrequency("fast")).toBeNull()
  })

  it("knows the limit that applies to a frequency", () => {
    expect(eirpLimit("us", 5800)).toBe(36)
    expect(eirpLimit("us", 5500)).toBe(30)
    expect(eirpLimit("eu", 2437)).toBe(20)
    expect(eirpLimit("jp", 5800)).toBeNull()
  })
})
