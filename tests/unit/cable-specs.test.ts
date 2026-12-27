import { describe, expect, it } from "vitest"
import fc from "fast-check"
import {
  COPPER_CATEGORIES,
  COPPER_SPECS,
  FIBER_GRADES,
  FIBER_SPECS,
  MAX_CHANNEL_DELAY_NS,
  MAX_CONNECTOR_PAIR_LOSS_DB,
  MAX_PERMANENT_LINK_DELAY_NS,
  MAX_SPLICE_LOSS_DB,
  SPLICE_LOSS_DB,
  computeCopperLink,
  REACH_TABLE,
  SPEEDS,
  answerCables,
  computeFiberLink,
  findCables,
  formatRun,
  opticFor,
  parseRun,
  poeDrop,
  toMetres,
  wavelengthsFor,
  type Need,
} from "@/lib/cable-specs"

describe("fiber attenuation matches the published maxima", () => {
  it("caps multimode at the tia-568.3-e figures", () => {
    // the current edition holds laser-optimised fibre to 3.0 dB/km at 850 nm, and older fibre to 3.5
    for (const grade of ["om1", "om2"] as const) {
      expect(FIBER_SPECS[grade].attenuation[850], grade).toBe(3.5)
    }
    for (const grade of ["om3", "om4", "om5"] as const) {
      expect(FIBER_SPECS[grade].attenuation[850], grade).toBe(3)
    }
    for (const grade of ["om1", "om2", "om3", "om4", "om5"] as const) {
      expect(FIBER_SPECS[grade].attenuation[1300], grade).toBe(1.5)
    }
  })

  it("uses the iso/iec 11801 single-mode class figures", () => {
    expect(FIBER_SPECS.os1.attenuation[1310]).toBe(1.0)
    expect(FIBER_SPECS.os1.attenuation[1550]).toBe(1.0)
    expect(FIBER_SPECS.os2.attenuation[1310]).toBe(0.4)
    expect(FIBER_SPECS.os2.attenuation[1550]).toBe(0.4)
  })

  it("offers only wavelengths the grade is specified at", () => {
    expect(wavelengthsFor("om3")).toEqual([850, 1300])
    expect(wavelengthsFor("os2")).toEqual([1310, 1550])
    for (const grade of FIBER_GRADES) {
      const spec = FIBER_SPECS[grade]
      expect(wavelengthsFor(grade).length).toBeGreaterThan(0)
      expect(spec.attenuationSource).toMatch(/TIA|ISO/)
    }
  })

  it("uses the tia-568.3 connector and splice maxima", () => {
    expect(MAX_CONNECTOR_PAIR_LOSS_DB).toBe(0.75)
    expect(MAX_SPLICE_LOSS_DB).toBe(0.3)
    // a mechanical splice modelled at 0.5 dB was above the standard's own cap
    expect(SPLICE_LOSS_DB.mechanical).toBeLessThanOrEqual(MAX_SPLICE_LOSS_DB)
    expect(SPLICE_LOSS_DB.fusion).toBe(0.1)
  })

  it("records the ieee 802.3 reach for each grade", () => {
    expect(FIBER_SPECS.om1.reach["10GBASE-SR"]).toBe(33)
    expect(FIBER_SPECS.om2.reach["10GBASE-SR"]).toBe(82)
    expect(FIBER_SPECS.om3.reach["10GBASE-SR"]).toBe(300)
    expect(FIBER_SPECS.om4.reach["10GBASE-SR"]).toBe(400)
    expect(FIBER_SPECS.om3.reach["40GBASE-SR4"]).toBe(100)
    expect(FIBER_SPECS.om4.reach["40GBASE-SR4"]).toBe(150)
    expect(FIBER_SPECS.om3.reach["100GBASE-SR4"]).toBe(70)
    expect(FIBER_SPECS.om4.reach["100GBASE-SR4"]).toBe(100)
    expect(FIBER_SPECS.om1.reach["1000BASE-SX"]).toBe(275)
    expect(FIBER_SPECS.om2.reach["1000BASE-SX"]).toBe(550)
    expect(FIBER_SPECS.os2.reach["10GBASE-LR"]).toBe(10000)
    expect(FIBER_SPECS.os2.reach["10GBASE-ER"]).toBe(40000)
  })
})

describe("fiber loss budget", () => {
  const base = {
    grade: "os2",
    wavelengthNm: 1310,
    length: "10",
    lengthUnit: "km",
    connectorPairs: "2",
    spliceCount: "0",
    spliceType: "fusion",
    powerBudget: "10",
  } as const

  it("adds cable, connector and splice loss", () => {
    const { result } = computeFiberLink(base)
    // 10 km * 0.4 = 4 dB cable, 2 * 0.75 = 1.5 dB connectors
    expect(result?.cableLoss).toBe(4)
    expect(result?.connectorLoss).toBe(1.5)
    expect(result?.totalLoss).toBe(5.5)
    expect(result?.margin).toBe(4.5)
    expect(result?.withinBudget).toBe(true)
  })

  it("counts splices at the configured per-splice loss", () => {
    const fusion = computeFiberLink({ ...base, spliceCount: "4" })
    expect(fusion.result?.spliceLoss).toBe(0.4)
    const mechanical = computeFiberLink({ ...base, spliceCount: "4", spliceType: "mechanical" })
    expect(mechanical.result?.spliceLoss).toBeCloseTo(1.2, 9)
  })

  it("converts feet with the international foot", () => {
    expect(toMetres(1, "ft")).toBe(0.3048)
    expect(toMetres(3280.84, "ft")).toBeCloseTo(1000, 2)
    const feet = computeFiberLink({ ...base, length: "3280.84", lengthUnit: "ft" })
    expect(feet.result?.lengthKm).toBeCloseTo(1, 3)
  })

  it("flags a run past the ieee 802.3 reach for the grade", () => {
    const om3 = computeFiberLink({
      ...base,
      grade: "om3",
      wavelengthNm: 850,
      length: "350",
      lengthUnit: "m",
    })
    // 350 m is inside 10GBASE-SR on om3 (300 m is the limit, so it is flagged)
    expect(om3.result?.reachWarnings.join(" ")).toMatch(/10GBASE-SR is specified only to 300 m/)
    expect(om3.result?.reachWarnings.join(" ")).toMatch(/40GBASE-SR4 is specified only to 100 m/)

    const short = computeFiberLink({
      ...base,
      grade: "om4",
      wavelengthNm: 850,
      length: "50",
      lengthUnit: "m",
    })
    expect(short.result?.reachWarnings).toEqual([])
  })

  it("warns when the budget is blown and when the margin is thin", () => {
    const blown = computeFiberLink({ ...base, length: "40", powerBudget: "10" })
    expect(blown.result?.withinBudget).toBe(false)
    expect(blown.result?.warnings.join(" ")).toMatch(/will not come up/)

    const thin = computeFiberLink({ ...base, length: "20", powerBudget: "10" })
    expect(thin.result?.margin).toBeCloseTo(0.5, 9)
    expect(thin.result?.warnings.join(" ")).toMatch(/under 3 dB/)
  })

  it("reports propagation delay from the silica group index", () => {
    // ~4.9 us per km of fibre
    const { result } = computeFiberLink({ ...base, length: "1", lengthUnit: "km" })
    expect(result?.propagationDelayUs).toBeCloseTo(4.898, 2)
  })

  it("rejects nonsense instead of computing with a substituted value", () => {
    expect(computeFiberLink({ ...base, length: "0" }).result).toBeNull()
    expect(computeFiberLink({ ...base, length: "-5" }).result).toBeNull()
    expect(computeFiberLink({ ...base, length: "" }).error).toBe("")
    expect(computeFiberLink({ ...base, powerBudget: "0" }).result).toBeNull()
    expect(computeFiberLink({ ...base, connectorPairs: "1.5" }).result).toBeNull()
    // om grades are not specified at 1310 nm
    expect(computeFiberLink({ ...base, grade: "om3", wavelengthNm: 1310 }).error).toMatch(/1310/)
  })

  it("names the field that is wrong", () => {
    expect(computeFiberLink({ ...base, length: "x" }).field).toBe("length")
    expect(computeFiberLink({ ...base, connectorPairs: "-1" }).field).toBe("connectors")
    expect(computeFiberLink({ ...base, spliceCount: "1.5" }).field).toBe("splices")
    expect(computeFiberLink({ ...base, powerBudget: "" }).field).toBe("budget")
  })

  it("only compares a typed budget with ports at the same wavelength", () => {
    const long = { ...base, grade: "om3", length: "350", lengthUnit: "m" } as const
    const at1300 = computeFiberLink({ ...long, wavelengthNm: 1300 })
    expect(at1300.result?.reachWarnings).toEqual([])
  })
})

describe("a named optic", () => {
  const base = {
    grade: "om4",
    wavelengthNm: 850,
    length: "150",
    lengthUnit: "m",
    connectorPairs: "2",
    spliceCount: "0",
    spliceType: "fusion",
    powerBudget: "99",
  } as const

  it("uses the ieee channel insertion loss, not the typed budget", () => {
    const { result } = computeFiberLink({ ...base, port: opticFor("40GBASE-SR4") })
    // 0.15 km at 3.0 is 0.45 dB, and two 0.75 dB joins are 1.5: over the 1.5 dB allowed
    expect(result?.totalLoss).toBe(1.95)
    expect(result?.powerBudget).toBe(1.5)
    expect(result?.margin).toBe(-0.45)
    expect(result?.works).toBe(false)
  })

  it("fits the same link with the low loss connectors that distance assumes", () => {
    const port = opticFor("40GBASE-SR4")
    const { result } = computeFiberLink({ ...base, pairLossDb: 0.35, port })
    expect(result?.totalLoss).toBe(1.15)
    expect(result?.works).toBe(true)
  })

  it("fails on distance even when the loss fits", () => {
    const port = opticFor("10GBASE-SR")
    const { result } = computeFiberLink({ ...base, length: "450", connectorPairs: "0", port })
    expect(result?.withinBudget).toBe(true)
    expect(result?.reachM).toBe(400)
    expect(result?.works).toBe(false)
    expect(result?.reachWarnings.join(" ")).toMatch(/10GBASE-SR is specified only to 400 m/)
  })

  it("does not ask for 3 dB on top of a limit that already includes the penalties", () => {
    const { result } = computeFiberLink({ ...base, port: opticFor("10GBASE-SR") })
    expect(result?.margin).toBeLessThan(3)
    expect(result?.warnings).toEqual([])
  })

  it("reads the 1310 nm port on a 1300 nm multimode figure and the other way round", () => {
    const lrm = computeFiberLink({ ...base, grade: "om1", port: opticFor("10GBASE-LRM") })
    expect(lrm.result?.lossPerKm).toBe(1.5)
    const lr = computeFiberLink({ ...base, grade: "os2", port: opticFor("10GBASE-LR") })
    expect(lr.result?.lossPerKm).toBe(0.4)
  })
})

describe("copper category limits", () => {
  it("uses the tia-568.2-d channel and permanent link model", () => {
    for (const category of ["cat5e", "cat6", "cat6a", "cat7"] as const) {
      expect(COPPER_SPECS[category].maxChannelM, category).toBe(100)
      expect(COPPER_SPECS[category].maxPermanentLinkM, category).toBe(90)
    }
    // category 8 is a 30 m, 2-connector channel
    expect(COPPER_SPECS.cat8.maxChannelM).toBe(30)
    expect(COPPER_SPECS.cat8.maxPermanentLinkM).toBe(24)
  })

  it("credits cat5e and cat6 with the ieee 802.3 clause 126 rates", () => {
    // 2.5GBASE-T reaches 100 m on cat5e, so "1 Gbps max" understated it
    expect(COPPER_SPECS.cat5e.fullLengthBaseT).toBe("2.5GBASE-T")
    expect(COPPER_SPECS.cat6.fullLengthBaseT).toBe("5GBASE-T")
    expect(COPPER_SPECS.cat6a.fullLengthBaseT).toBe("10GBASE-T")
    expect(COPPER_SPECS.cat8.fullLengthBaseT).toBe("40GBASE-T")
  })

  it("records 10gbase-t reach per category", () => {
    expect(COPPER_SPECS.cat5e.tenGigMaxM).toBe(0)
    expect(COPPER_SPECS.cat6.tenGigMaxM).toBe(55)
    expect(COPPER_SPECS.cat6a.tenGigMaxM).toBe(100)
    expect(COPPER_SPECS.cat6.notes.join(" ")).toMatch(/37 m/)
    // past its 30 m channel, cat8 runs the 10 gigabit reach of cat6a
    expect(COPPER_SPECS.cat8.tenGigMaxM).toBe(100)
  })

  it("attributes cat7 to iso/iec, which is the only standard that defines it", () => {
    expect(COPPER_SPECS.cat7.source).toMatch(/ISO\/IEC 11801/)
    expect(COPPER_SPECS.cat7.notes.join(" ")).toMatch(/TIA-568 has no Category 7/)
  })
})

describe("copper channel calculation", () => {
  const base = { category: "cat6a", permanentLink: "90", patchCord: "10", nvp: "0.65" } as const

  it("sums the permanent link and cords into the channel", () => {
    const { result } = computeCopperLink(base)
    expect(result?.channelM).toBe(100)
    expect(result?.withinSpec).toBe(true)
    expect(result?.supports10G).toBe(true)
    expect(result?.warnings).toEqual([])
  })

  it("flags an over-length channel and permanent link", () => {
    const { result } = computeCopperLink({ ...base, permanentLink: "95", patchCord: "12" })
    expect(result?.withinSpec).toBe(false)
    expect(result?.warnings.join(" ")).toMatch(/Channel exceeds the 100 m maximum/)
    expect(result?.warnings.join(" ")).toMatch(/Permanent link exceeds the 90 m maximum/)
    expect(result?.warnings.join(" ")).toMatch(/cord length in a channel should not exceed 10 m/)
  })

  it("knows cat6 loses 10gbase-t past 55 m", () => {
    const short = computeCopperLink({
      ...base,
      category: "cat6",
      permanentLink: "45",
      patchCord: "5",
    })
    expect(short.result?.supports10G).toBe(true)

    const long = computeCopperLink({ ...base, category: "cat6" })
    expect(long.result?.supports10G).toBe(false)
    expect(long.result?.notes.join(" ")).toMatch(/10GBASE-T is specified only to 55 m/)
    expect(long.result?.best).toBe("5")
  })

  it("says plainly that cat5e never carries 10gbase-t", () => {
    const { result } = computeCopperLink({ ...base, category: "cat5e", permanentLink: "20" })
    expect(result?.supports10G).toBe(false)
    expect(result?.notes.join(" ")).toMatch(/does not support 10GBASE-T at any length/)
    expect(result?.best).toBe("2.5")
  })

  it("computes propagation delay and compares it to tia-568.2-d", () => {
    const { result } = computeCopperLink(base)
    // 100 m at 0.65c is about 513 ns, inside the 555 ns channel limit
    expect(result?.channelDelayNs).toBeCloseTo(513, 0)
    expect(result?.channelDelayNs).toBeLessThan(MAX_CHANNEL_DELAY_NS)
    expect(result?.permanentLinkDelayNs).toBeCloseTo(461.6, 0)
    expect(result?.permanentLinkDelayNs).toBeLessThan(MAX_PERMANENT_LINK_DELAY_NS)

    // a slow cable breaches the limit before it breaches the length limit
    const slow = computeCopperLink({ ...base, nvp: "0.55" })
    expect(slow.result?.channelDelayNs).toBeGreaterThan(MAX_CHANNEL_DELAY_NS)
    expect(slow.result?.withinSpec).toBe(false)
    expect(slow.result?.warnings.join(" ")).toMatch(/exceeds the TIA-568.2-D limit of 555 ns/)
  })

  it("rejects an impossible velocity factor", () => {
    expect(computeCopperLink({ ...base, nvp: "1.5" }).result).toBeNull()
    expect(computeCopperLink({ ...base, nvp: "0" }).result).toBeNull()
    expect(computeCopperLink({ ...base, permanentLink: "0" }).result).toBeNull()
    expect(computeCopperLink({ ...base, permanentLink: "" }).error).toBe("")
  })

  it("does not call a channel compliant when only its cords are over", () => {
    const { result } = computeCopperLink({ ...base, permanentLink: "70", patchCord: "20" })
    expect(result?.tooLong).toBe(false)
    expect(result?.withinSpec).toBe(false)
  })

  it("gives cat8 its 40 gigabit rate only inside the 30 m channel", () => {
    const cat8 = { ...base, category: "cat8" } as const
    const short = computeCopperLink({ ...cat8, permanentLink: "24", patchCord: "6" })
    expect(short.result?.best).toBe("40")
    expect(short.result?.withinSpec).toBe(true)
    const wall = computeCopperLink({ ...cat8, permanentLink: "28", patchCord: "2" })
    expect(wall.result?.best).toBe("10")
    const long = computeCopperLink({ ...cat8, permanentLink: "80", patchCord: "10" })
    expect(long.result?.best).toBe("10")
    expect(long.result?.withinSpec).toBe(true)
    expect(long.result?.notes.join(" ")).toMatch(/need a channel of 30 m or less/)
  })

  it("takes feet, and a velocity as a percentage", () => {
    const { result } = computeCopperLink({ ...base, permanentLink: "295 ft", nvp: "65%" })
    expect(result?.permanentLinkM).toBeCloseTo(89.916, 6)
    expect(result?.imperial).toBe(true)
    expect(result?.nvp).toBe(0.65)
  })
})

describe("reading and writing distances", () => {
  it.each([
    ["80", 80],
    ["80 m", 80],
    ["80 metres", 80],
    ["1.2km", 1200],
    ["260 ft", 79.248],
    ["1,600 ft", 487.68],
    ["2 mi", 3218.688],
  ])("reads %s", (text, metres) => {
    expect(parseRun(text)?.metres).toBeCloseTo(metres, 6)
  })

  it.each(["", "far", "80 parsecs", "-5 m", "1 2 m"])("refuses %j", (text) => {
    expect(parseRun(text)).toBeNull()
  })

  it("gives back any whole number of feet as typed", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5279 }), (feet) => {
        const run = parseRun(`${feet} ft`)
        expect(run && formatRun(run.metres, run.imperial)).toBe(
          `${feet.toLocaleString("en-US")} ft`
        )
      })
    )
  })

  it("switches to kilometres past a thousand metres", () => {
    expect(formatRun(999)).toBe("999 m")
    expect(formatRun(4920)).toBe("4.92 km")
  })
})

describe("power over ethernet voltage drop", () => {
  it("lands on the standard's own minimum at the worst cable it allows", () => {
    // 802.3at: 50 V into 12.5 ohms feeding 25.5 W leaves 42.5 V
    const metres = 12.5 / poeDrop({ type: "at", metres: 1, awg: "24" }).ohms
    const { volts, amps } = poeDrop({ type: "at", metres, awg: "24" })
    expect(volts).toBeCloseTo(42.5, 6)
    expect(amps).toBeCloseTo(0.6, 6)
  })

  it("does the same for the 90 watt type over four pairs", () => {
    const metres = 6.25 / poeDrop({ type: "bt4", metres: 1, awg: "24" }).ohms
    expect(poeDrop({ type: "bt4", metres, awg: "24" }).volts).toBeCloseTo(41.1, 0)
  })

  it("halves the loop when all four pairs carry power", () => {
    const two = poeDrop({ type: "at", metres: 100, awg: "24" })
    const four = poeDrop({ type: "bt3", metres: 100, awg: "24" })
    expect(four.ohms).toBeCloseTo(two.ohms / 2, 9)
  })

  it("passes solid 24 awg at 100 m, and fails thin or aluminium cable", () => {
    expect(poeDrop({ type: "at", metres: 100, awg: "24" }).works).toBe(true)
    expect(poeDrop({ type: "at", metres: 100, awg: "28" }).works).toBe(false)
    expect(poeDrop({ type: "at", metres: 100, awg: "24", cca: true }).works).toBe(false)
  })

  it("says so when the cable cannot carry the load at all", () => {
    expect(poeDrop({ type: "bt4", metres: 500, awg: "28" })).toMatchObject({
      volts: null,
      works: false,
    })
  })

  it("never gains voltage with length", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), (metres) => {
        const near = poeDrop({ type: "bt3", metres, awg: "23" }).volts ?? 0
        const far = poeDrop({ type: "bt3", metres: metres + 1, awg: "23" }).volts ?? 0
        expect(far).toBeLessThan(near)
      })
    )
  })
})

describe("choosing a cable", () => {
  const need = (next: Partial<Need>): Need => ({
    speed: "1",
    metres: 80,
    place: "office",
    poe: null,
    ...next,
  })
  const answer = (next: Partial<Need>) => answerCables(need(next), findCables(need(next)))
  const verdict = (id: string, next: Partial<Need>) =>
    findCables(need(next)).find((option) => option.id === id)?.verdict

  it("starts with the cheapest copper indoors", () => {
    const { sentence, next } = answer({})
    expect(sentence).toBe("Cat5e carries 1 Gbit/s over 80 m, with 20 m to spare.")
    expect(next).toMatch(/pull Cat6A/)
  })

  it("knows where cat6 stops at 10 gigabit", () => {
    expect(verdict("cat6", { speed: "10", metres: 30 })).toBe("works")
    expect(verdict("cat6", { speed: "10", metres: 50 })).toBe("check")
    expect(verdict("cat6", { speed: "10", metres: 56 })).toBe("no")
    expect(verdict("cat5e", { speed: "10", metres: 1 })).toBe("no")
    expect(answer({ speed: "10", metres: 50 }).pick?.id).toBe("cat6a")
    expect(answer({ speed: "10", metres: 100 }).sentence).toMatch(/right at its limit/)
  })

  it("moves to fibre past 100 m, and to single-mode past multimode", () => {
    expect(answer({ speed: "10", metres: 250 }).pick?.id).toBe("10GBASE-SR-om4")
    expect(answer({ speed: "10", metres: 2000 }).pick?.id).toBe("10GBASE-LR-os2")
    expect(answer({ speed: "10", metres: 30000 }).pick?.id).toBe("10GBASE-ER-os2")
  })

  it("offers a direct attach cable in a rack, and never for power", () => {
    expect(answer({ speed: "25", metres: 2, place: "rack" }).pick?.id).toBe("dac")
    expect(verdict("dac", { speed: "10", metres: 2, poe: "at" })).toBe("no")
  })

  it("prefers fibre between buildings and warns about copper there", () => {
    expect(answer({ place: "outside", metres: 60 }).pick?.kind).toBe("singlemode")
    expect(verdict("cat6a", { place: "outside", metres: 60 })).toBe("check")
  })

  it("asks for shielded cable near electrical noise", () => {
    expect(answer({ place: "noisy" }).sentence).toMatch(/^Shielded Cat6A carries/)
  })

  it("never sends power down fibre", () => {
    const options = findCables(need({ poe: "at", metres: 60 }))
    expect(options.filter((option) => option.grade)).toEqual([])
    expect(options.find((option) => option.id === "fibre")?.verdict).toBe("no")
    expect(answer({ poe: "at", metres: 60 }).sentence).toMatch(/1 Gbit\/s and PoE\+ over 60 m/)
  })

  it("says what to do when nothing fits", () => {
    const far = answer({ poe: "at", metres: 150 })
    expect(far.pick).toBeNull()
    expect(far.next).toMatch(/Copper stops at 100 m/)
    expect(answer({ poe: "at", speed: "25", metres: 5 }).next).toMatch(/stops at 10 Gbit/)
    expect(answer({ speed: "400", metres: 50000 }).sentence).toMatch(/No common port/)
  })

  it.each([
    ["10", 35000, "10GBASE-ER-os2", "10.9 dB"],
    ["10", 25000, "10GBASE-ER-os2", "10.9 dB"],
    ["100", 35000, "100GBASE-ER4-os2", "18 dB"],
    ["40", 150, "40GBASE-SR4-om4", "1.5 dB"],
  ] as const)("asks for the loss of a %s gigabit run of %i m", (speed, metres, id, allowed) => {
    const { pick, sentence, next } = answer({ speed, metres, place: "outside" })
    const option = findCables(need({ speed, metres })).find((item) => item.id === id)
    expect(option?.verdict).toBe("check")
    expect(option?.note).toContain(allowed)
    if (metres > 1000) {
      expect(pick?.id).toBe(id)
      expect(sentence).not.toMatch(/to spare/)
      expect(next).toMatch(/measure the fibre first/)
    }
  })

  it("never says a fibre run works where the loss tab says it fails", () => {
    for (const speed of SPEEDS) {
      for (const metres of [5, 50, 100, 101, 150, 300, 400, 2000, 10000, 20000, 29000, 40000]) {
        for (const option of findCables(need({ speed, metres }))) {
          const port = opticFor(option.port)
          if (!port || option.verdict !== "works") continue
          const { result } = computeFiberLink({
            grade: option.grade!,
            wavelengthNm: port.wavelengthNm,
            length: String(metres),
            lengthUnit: "m",
            connectorPairs: "2",
            spliceCount: "0",
            spliceType: "fusion",
            powerBudget: "",
            port,
          })
          expect(result?.works, `${option.id} at ${metres} m`).toBe(true)
        }
      }
    }
  })

  it("does not hold om4 to a tighter loss than om3 on the same short run", () => {
    expect(verdict("40GBASE-SR4-om4", { speed: "40", metres: 100 })).toBe("works")
    expect(verdict("40GBASE-SR4-om3", { speed: "40", metres: 100 })).toBe("works")
  })

  it.each([
    ["10GBASE-ER", "10", 20000],
    ["25GBASE-ER", "25", 30000],
    ["40GBASE-ER4", "40", 28000],
    ["100GBASE-ER4", "100", 25000],
  ] as const)(
    "asks for an attenuator on %s until the fibre takes enough light away",
    (port, speed, enough) => {
      const at = (metres: number) =>
        findCables(need({ speed, metres })).find((option) => option.port === port)
      expect(at(enough - 1)).toMatchObject({
        verdict: "check",
        note: expect.stringMatching(/attenuator/),
      })
      expect(at(enough)?.verdict).toBe("works")
    }
  )

  it("does not promise a vendor design or a 40 gigabit copper port outright", () => {
    expect(answer({ speed: "10", metres: 70000 }).pick?.verdict).toBe("check")
    expect(verdict("cat8", { speed: "40", metres: 20 })).toBe("check")
  })

  it("never calls a cable usable past its reach", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SPEEDS),
        fc.integer({ min: 1, max: 120000 }),
        fc.constantFrom("office", "rack", "outside", "noisy"),
        (speed, metres, place) => {
          for (const option of findCables(need({ speed, metres, place }))) {
            if (option.verdict !== "no") expect(option.spare).toBeGreaterThanOrEqual(0)
            else expect(option.note).not.toBe("")
          }
        }
      )
    )
  })

  it("prints a reach table that agrees with the category data", () => {
    expect(REACH_TABLE.slice(0, 5).map((row) => row.reach["10"])).toEqual(
      COPPER_CATEGORIES.map((category) => COPPER_SPECS[category].tenGigMaxM || undefined)
    )
    expect(REACH_TABLE[0].reach).toEqual({ "1": 100, "2.5": 100, "5": undefined })
    expect(REACH_TABLE.find((row) => row.cable === "OS2")?.reach["10"]).toBe(40000)
  })
})
