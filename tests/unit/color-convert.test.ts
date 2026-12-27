import { describe, expect, it } from "vitest"
import type { Color } from "culori/fn"
import {
  alphaOf,
  cmykToRgb,
  contrastCheck,
  cssPreview,
  isInSrgbGamut,
  nearestNamedColor,
  nearestPassing,
  oklchDisplay,
  paletteOf,
  parseColor,
  rgb255,
  rgbToCmyk,
  toStrings,
} from "@/lib/color-convert"

function parsed(input: string): Color {
  const color = parseColor(input)
  if (!color) throw new Error(`expected ${input} to parse`)
  return color
}

describe("parsing accepts every css colour form", () => {
  it("accepts hex shorthand instead of silently rejecting it", () => {
    expect(rgb255(parsed("#fff"))).toEqual({ r: 255, g: 255, b: 255 })
    expect(rgb255(parsed("fff"))).toEqual({ r: 255, g: 255, b: 255 })
    expect(rgb255(parsed("#0a0"))).toEqual({ r: 0, g: 170, b: 0 })
  })

  it("accepts 4- and 8-digit hex with alpha", () => {
    expect(alphaOf(parsed("#ffff"))).toBe(1)
    expect(alphaOf(parsed("#00000080"))).toBeCloseTo(0.502, 3)
    expect(rgb255(parsed("#3b82f680"))).toEqual({ r: 59, g: 130, b: 246 })
  })

  it("accepts named colours", () => {
    expect(rgb255(parsed("rebeccapurple"))).toEqual({ r: 102, g: 51, b: 153 })
    expect(rgb255(parsed("tomato"))).toEqual({ r: 255, g: 99, b: 71 })
  })

  it.each([
    "rgb(59 130 246)",
    "rgba(59, 130, 246, 0.5)",
    "hsl(217 91% 60%)",
    "hwb(217 23% 4%)",
    "lab(54.6% 8.76 -65.79)",
    "lch(54.6% 66.4 277.6)",
    "oklab(0.623 -0.033 -0.185)",
    "oklch(0.62 0.19 260)",
    "color(display-p3 0.3 0.5 0.93)",
  ])("accepts %s", (input) => {
    expect(parseColor(input)).not.toBeNull()
  })

  it("preserves the authored mode so nothing round-trips through rgb", () => {
    expect(parsed("oklch(0.62 0.19 260)").mode).toBe("oklch")
    expect(parsed("hsl(217 91% 60%)").mode).toBe("hsl")
    expect(parsed("lab(54.6% 8.76 -65.79)").mode).toBe("lab")
  })

  it("rejects nonsense so the ui can show an error", () => {
    for (const input of ["", "  ", "notacolor", "#ff", "#fffff", "rgb(oops)"]) {
      expect(parseColor(input), input).toBeNull()
    }
    // culori throws on these
    for (const input of ["rgb(255px 0 0)", "hsl(120 50px 50%)", "rgb(1e", "rgb(10em"]) {
      expect(parseColor(input), input).toBeNull()
    }
  })
})

describe("colours as people paste them", () => {
  it.each([
    ["0x3b82f6", "#3b82f6ff"],
    ["0x803B82F6", "#3b82f680"],
    ["59, 130, 246", "#3b82f6ff"],
    ["59 130 246", "#3b82f6ff"],
    ["color: #3b82f6;", "#3b82f6ff"],
    ["--brand: rgb(59 130 246 / 0.5) !important;", "#3b82f680"],
    ["background-color:tomato", "#ff6347ff"],
    ["cmyk(0%, 100%, 100%, 0%)", "#ff0000ff"],
    ["cmyk(0, 100, 100, 0)", "#ff0000ff"],
    ["device-cmyk(0 1 1 0 / 50%)", "#ff000080"],
    // one scale for the whole color: 1 beside 95 is 1%, not all of it
    ["cmyk(95, 12, 1, 0)", "#0de0fcff"],
    ["cmyk(100 0 1 0)", "#00fffcff"],
  ])("reads %s", (input, hex8) => {
    expect(toStrings(parsed(input)).hex8).toBe(hex8)
  })

  // from the matrices and curves in css color 4 section 10
  it.each([
    ["color(xyz 0.9505 1 1.089)", "#ffffff"],
    ["color(xyz-d50 0.9643 1 0.8251)", "#ffffff"],
    ["color(a98-rgb 0.5 0.5 0.5)", "#818181"],
    ["color(prophoto-rgb 1 1 1)", "#ffffff"],
  ])("reads %s", (input, hex) => {
    expect(toStrings(parsed(input)).hex).toBe(hex)
  })

  // css color 4, 4.4: a missing channel is painted as 0
  it("reads none as 0 in every notation", () => {
    const hex = (text: string) => toStrings(parseColor(text)!).hex8
    expect(hex("rgb(none 100 200)")).toBe("#0064c8ff")
    expect(hex("rgb(none none none)")).toBe("#000000ff")
    expect(hex("color(srgb none 0.4 0.8)")).toBe("#0066ccff")
    expect(hex("hsl(120 none 50%)")).toBe("#808080ff")
    expect(hex("oklch(0.6 none 50)")).toBe("#808080ff")
    expect(hex("rgb(1 2 3 / none)")).toBe("#01020300")
    expect(contrastCheck("rgb(none 100 200)", "#fff").ratio).toBeCloseTo(5.74, 2)
    expect(contrastCheck("rgb(none 100 200)", "#000").ratio).toBeCloseTo(3.66, 2)
  })

  // css color 4, 5.1 and 7
  it("clamps rgb() and a negative saturation as css does, and leaves color() alone", () => {
    const rgb = (text: string) => toStrings(parseColor(text)!).rgb
    expect(rgb("rgb(300 0 0)")).toBe("rgb(255 0 0)")
    expect(rgb("rgba(300, -5, 20, 0.5)")).toBe("rgb(255 0 20 / 0.5)")
    expect(rgb("rgb(-20% 150% 30%)")).toBe("rgb(0 255 77)")
    expect(rgb("hsl(120 -50% 50%)")).toBe("rgb(128 128 128)")
    expect(isInSrgbGamut(parseColor("color(srgb 1.2 0 0)")!)).toBe(false)
  })

  it("reads capitals, and refuses a channel too large to be a number", () => {
    expect(toStrings(parseColor("RGB(255, 0, 0)")!).hex).toBe("#ff0000")
    expect(parseColor("oklch(0.6 1e999 50)")).toBeNull()
  })

  it("rejects numbers that are out of range", () => {
    for (const input of ["300, 0, 0", "cmyk(120%, 0%, 0%, 0%)", "0x3b82f", "1 2"]) {
      expect(parseColor(input), input).toBeNull()
    }
  })

  it("reads back its own cmyk", () => {
    const [start, back] = [parsed("#3b82f6"), parsed(toStrings(parsed("#3b82f6")).cmyk)]
    expect(Math.abs(rgb255(start).r - rgb255(back).r)).toBeLessThanOrEqual(3)
  })
})

describe("hue survives extremes when hsl is authoritative", () => {
  // the round-trip bug: hsl -> rounded rgb -> hsl loses hue whenever s=0
  it("keeps hue at zero saturation", () => {
    expect(toStrings({ mode: "hsl", h: 217, s: 0, l: 0.5 }).hsl).toBe("hsl(217 0% 50%)")
  })

  it("keeps hue at l=0 and l=100", () => {
    expect(toStrings({ mode: "hsl", h: 300, s: 0.9, l: 0 }).hsl).toBe("hsl(300 90% 0%)")
    expect(toStrings({ mode: "hsl", h: 300, s: 0.9, l: 1 }).hsl).toBe("hsl(300 90% 100%)")
  })

  it("reports hue 0 rather than NaN for an achromatic rgb colour", () => {
    expect(toStrings(parsed("#808080")).hsl).toBe("hsl(0 0% 50.2%)")
    expect(oklchDisplay(parsed("#808080")).h).toBe(0)
  })
})

describe("cmyk is bidirectional", () => {
  it("converts rgb to cmyk", () => {
    expect(rgbToCmyk(parsed("#3b82f6"))).toEqual({ c: 76, m: 47, y: 0, k: 4 })
    expect(rgbToCmyk(parsed("#000000"))).toEqual({ c: 0, m: 0, y: 0, k: 100 })
    expect(rgbToCmyk(parsed("#ffffff"))).toEqual({ c: 0, m: 0, y: 0, k: 0 })
  })

  it("converts cmyk back to rgb", () => {
    expect(rgb255(cmykToRgb({ c: 0, m: 100, y: 100, k: 0 }))).toEqual({ r: 255, g: 0, b: 0 })
    expect(rgb255(cmykToRgb({ c: 0, m: 0, y: 0, k: 100 }))).toEqual({ r: 0, g: 0, b: 0 })
    expect(rgb255(cmykToRgb({ c: 100, m: 0, y: 100, k: 0 }))).toEqual({ r: 0, g: 255, b: 0 })
  })

  it("round-trips within rounding tolerance", () => {
    const start = parsed("#3b82f6")
    const back = rgb255(cmykToRgb(rgbToCmyk(start)))
    const original = rgb255(start)
    for (const channel of ["r", "g", "b"] as const) {
      expect(Math.abs(back[channel] - original[channel])).toBeLessThanOrEqual(3)
    }
  })

  it("carries alpha through", () => {
    expect(alphaOf(cmykToRgb({ c: 0, m: 0, y: 0, k: 0 }, 0.4))).toBe(0.4)
  })
})

describe("output strings", () => {
  it("emits every space", () => {
    const strings = toStrings(parsed("#3b82f6"))
    expect(strings.hex).toBe("#3b82f6")
    expect(strings.hex8).toBe("#3b82f6ff")
    expect(strings.rgb).toBe("rgb(59 130 246)")
    // 2dp, not integers: see the round-trip fidelity test below
    expect(strings.hsl).toBe("hsl(217.22 91.22% 59.8%)")
    expect(strings.hwb).toMatch(/^hwb\(/)
    expect(strings.lab).toMatch(/^lab\(/)
    expect(strings.lch).toMatch(/^lch\(/)
    expect(strings.oklab).toMatch(/^oklab\(/)
    expect(strings.oklch).toMatch(/^oklch\(/)
    expect(strings.p3).toMatch(/^color\(display-p3 /)
    expect(strings.cmyk).toBe("cmyk(76%, 47%, 0%, 4%)")
  })

  it("includes alpha in every notation when it is below 1", () => {
    const strings = toStrings(parsed("#3b82f680"))
    expect(strings.rgb).toMatch(/\/ 0\.502\)$/)
    expect(strings.hsl).toMatch(/\/ 0\.502\)$/)
    expect(strings.oklch).toMatch(/\/ 0\.502\)$/)
    expect(strings.hex8).toBe("#3b82f680")
  })

  it("round-trips its own output", () => {
    const original = parsed("#3b82f6")
    const strings = toStrings(original)
    for (const value of [strings.hex, strings.rgb, strings.hsl, strings.oklch, strings.lab]) {
      const back = parseColor(value)
      expect(back, value).not.toBeNull()
      const rgb = rgb255(back!)
      const expected = rgb255(original)
      for (const channel of ["r", "g", "b"] as const) {
        expect(
          Math.abs(rgb[channel] - expected[channel]),
          `${value} ${channel}`
        ).toBeLessThanOrEqual(2)
      }
    }
  })

  it("gives css a concrete sRGB value even for wide-gamut input", () => {
    expect(cssPreview(parsed("#3b82f6"))).toBe("rgb(59, 130, 246)")
    expect(cssPreview(parsed("#3b82f680"))).toMatch(/^rgba\(59, 130, 246, 0\.502\)$/)
    expect(cssPreview(parsed("oklch(0.7 0.35 150)"))).toMatch(/^rgb\(\d+, \d+, \d+\)$/)
  })
})

describe("wcag contrast", () => {
  it("black on white is 21:1 and passes everything", () => {
    const check = contrastCheck("#000000", "#ffffff")
    expect(check.ratio).toBeCloseTo(21, 5)
    expect(check).toMatchObject({
      aaNormal: true,
      aaaNormal: true,
      aaLarge: true,
      aaaLarge: true,
      uiComponent: true,
    })
  })

  it("identical colours are 1:1 and fail everything", () => {
    const check = contrastCheck("#3b82f6", "#3b82f6")
    expect(check.ratio).toBeCloseTo(1, 5)
    expect(check.aaLarge).toBe(false)
  })

  it("catches the classic mid-blue-on-white failure", () => {
    const check = contrastCheck("#3b82f6", "#ffffff")
    expect(check.ratio).toBeCloseTo(3.68, 2)
    expect(check.aaNormal).toBe(false)
    expect(check.aaLarge).toBe(true)
    expect(check.aaaLarge).toBe(false)
  })

  it("applies the thresholds at their exact boundaries", () => {
    const at = (ratio: number) => ({
      aaNormal: ratio >= 4.5,
      aaaNormal: ratio >= 7,
      aaLarge: ratio >= 3,
    })
    // sanity check of the threshold table itself against known pairs
    expect(at(4.5)).toEqual({ aaNormal: true, aaaNormal: false, aaLarge: true })
    const grey = contrastCheck("#767676", "#ffffff")
    expect(grey.ratio).toBeGreaterThanOrEqual(4.5)
    expect(grey.aaNormal).toBe(true)
    expect(grey.aaaNormal).toBe(false)
  })

  it("is symmetric", () => {
    expect(contrastCheck("#123456", "#fedcba").ratio).toBeCloseTo(
      contrastCheck("#fedcba", "#123456").ratio,
      10
    )
  })

  // 1.4.3 measures text as rendered: ignoring alpha reported 50% black on white as 21:1
  it("composites a translucent foreground instead of reading it as opaque", () => {
    const half = contrastCheck("rgb(0 0 0 / 0.5)", "#ffffff")
    expect(half.composited).toBe(true)
    // 50% black over white is #808080, which is a little under 4:1
    expect(half.ratio).toBeCloseTo(contrastCheck("#808080", "#ffffff").ratio, 1)
    expect(half.ratio).toBeLessThan(5)
    expect(half.aaNormal).toBe(false)
  })

  it("treats a fully transparent foreground as the background, not as black", () => {
    expect(contrastCheck("#00000000", "#ffffff").ratio).toBeCloseTo(1, 5)
  })

  it("flattens a translucent background over white rather than ignoring its alpha", () => {
    const check = contrastCheck("#000000", "rgb(255 255 255 / 0.5)")
    expect(check.composited).toBe(true)
    expect(check.ratio).toBeCloseTo(21, 5)
  })

  it("marks an opaque pair as not composited", () => {
    expect(contrastCheck("#000000", "#ffffff").composited).toBe(false)
  })

  // it used to throw a TypeError out of culori on anything unparsable
  it("returns NaN and fails every threshold for input it cannot parse", () => {
    for (const bad of ["notacolour", "", "#ff", "rgb(", "oklch(nope)"]) {
      const check = contrastCheck(bad, "#ffffff")
      expect(Number.isNaN(check.ratio)).toBe(true)
      expect(check.aaNormal).toBe(false)
      expect(check.aaLarge).toBe(false)
      expect(check.uiComponent).toBe(false)
    }
  })

  // the ratio has to describe the painted swatch, and a wide-gamut colour is painted gamut-mapped
  it("gamut-maps a wide-gamut colour before measuring it", () => {
    const check = contrastCheck("oklch(0.7 0.35 150)", "#ffffff")
    expect(Number.isFinite(check.ratio)).toBe(true)
    expect(check.ratio).toBeGreaterThan(1)
  })
})

describe("hsl output fidelity", () => {
  // integer hsl() has ~4.9e5 states against 16.7M sRGB, so a copy re-parsed up to 5/255 away
  it("round-trips a copied hsl string to within one 8-bit step", () => {
    let worst = 0
    let worstCase = ""
    for (let r = 0; r < 256; r += 7) {
      for (let g = 0; g < 256; g += 7) {
        for (let b = 0; b < 256; b += 7) {
          const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`
          const back = parsed(toStrings(parsed(hex)).hsl)
          const backHex = toStrings(back).hex
          const channels = [1, 3, 5].map((i) => Number.parseInt(backHex.slice(i, i + 2), 16))
          const error = Math.max(
            Math.abs(channels[0] - r),
            Math.abs(channels[1] - g),
            Math.abs(channels[2] - b)
          )
          if (error > worst) {
            worst = error
            worstCase = `${hex} -> ${toStrings(parsed(hex)).hsl} -> ${backHex}`
          }
        }
      }
    }
    expect(worst, worstCase).toBeLessThanOrEqual(1)
  })
})

describe("gamut and naming", () => {
  it("detects out-of-sRGB colours", () => {
    expect(isInSrgbGamut(parsed("#3b82f6"))).toBe(true)
    expect(isInSrgbGamut(parsed("oklch(0.7 0.35 150)"))).toBe(false)
  })

  it("names exact and nearest css colours", () => {
    expect(nearestNamedColor(parsed("#663399"))).toEqual({ name: "rebeccapurple", exact: true })
    expect(nearestNamedColor(parsed("#ffffff"))).toEqual({ name: "white", exact: true })
    const near = nearestNamedColor(parsed("#3b82f6"))
    expect(near.exact).toBe(false)
    expect(near.name).toBe("dodgerblue")
  })

  it("does not call a wide-gamut colour by an srgb name", () => {
    const red = parsed("color(display-p3 1 0 0)")
    expect(isInSrgbGamut(red)).toBe(false)
    expect(nearestNamedColor(red).exact).toBe(false)
    expect(nearestNamedColor(parsed("#fffffe")).exact).toBe(false)
  })

  it("gives every srgb notation the same gamut-mapped colour", () => {
    const strings = toStrings(parsed("oklch(0.7 0.35 150)"))
    for (const value of [strings.rgb, strings.hsl, strings.hwb]) {
      const { r, g, b } = rgb255(parsed(value))
      const own = rgb255(parsed(strings.hex))
      expect(Math.max(Math.abs(r - own.r), Math.abs(g - own.g), Math.abs(b - own.b))).toBeLessThan(
        2
      )
    }
    // clipping the channels instead would give a brighter, different green
    expect(strings.hsl).not.toMatch(/ -|1\d\d\.\d+%/)
    expect(strings.oklch).toBe("oklch(0.7 0.35 150)")
  })

  it("treats a colour that only rounds past the edge as inside", () => {
    for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#ffff00"]) {
      expect(isInSrgbGamut(parsed(toStrings(parsed(hex)).oklch)), hex).toBe(true)
    }
  })
})

describe("a shade that can be read", () => {
  it("suggests a nearby shade that passes", () => {
    for (const [color, background] of [
      ["#3b82f6", "#ffffff"],
      ["#eab308", "#ffffff"],
      ["#1e3a8a", "#000000"],
      ["#6b7280", "#0f172a"],
    ]) {
      const hex = nearestPassing(parsed(color), parsed(background))
      expect(contrastCheck(hex!, background).ratio, color).toBeGreaterThanOrEqual(4.5)
      expect(contrastCheck(hex!, background).ratio, color).toBeLessThan(5)
    }
  })

  it("says so when no shade can", () => {
    expect(nearestPassing(parsed("#808080"), parsed("#777777"), 7)).toBeNull()
  })
})

describe("palette", () => {
  it("passes through the colour and only gets darker", () => {
    for (const hex of ["#3b82f6", "#fde047", "#ffffff", "#000000", "#14532d", "#808080"]) {
      const steps = paletteOf(parsed(hex))
      expect(steps).toHaveLength(11)
      expect(steps.filter((step) => step.own).map((step) => step.hex)).toEqual([hex])
      const light = steps.map((step) => oklchDisplay(parsed(step.hex)).l)
      for (let i = 1; i < light.length; i++)
        expect(light[i], `${hex} ${i}`).toBeLessThanOrEqual(light[i - 1])
    }
  })
})
