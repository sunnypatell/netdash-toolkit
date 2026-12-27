// "culori/fn" on purpose: the main entry does not tree-shake (15.3kB vs 7.2kB gzip). an
// unregistered mode fails silently, so lrgb and lab65 are listed though nothing displays them.

import {
  // aliased: culori's useMode is a mode registry, not a react hook, and
  // react-hooks/rules-of-hooks only looks at the callee name
  useMode as registerMode,
  modeRgb,
  modeLrgb,
  modeHsl,
  modeHwb,
  modeLab,
  modeLab65,
  modeLch,
  modeOklab,
  modeOklch,
  modeP3,
  modeA98,
  modeProphoto,
  modeXyz50,
  modeXyz65,
  formatCss,
  formatHex,
  formatHex8,
  getMode,
  parse,
  wcagContrast,
  differenceCiede2000,
  colorsNamed,
  nearest,
  clampChroma,
} from "culori/fn"
import type { Color, Rgb, Hsl, Oklch } from "culori/fn"

export const toRgb = registerMode(modeRgb)
export const toHsl = registerMode(modeHsl)
export const toHwb = registerMode(modeHwb)
export const toLab = registerMode(modeLab)
export const toLch = registerMode(modeLch)
export const toOklab = registerMode(modeOklab)
export const toOklch = registerMode(modeOklch)
export const toP3 = registerMode(modeP3)
registerMode(modeLrgb)
registerMode(modeLab65)
// more of what css color() takes. rec2020 is left out: css reads it with a 2.4 gamma and culori does not
registerMode(modeA98)
registerMode(modeProphoto)
registerMode(modeXyz50)
registerMode(modeXyz65)

export interface Cmyk {
  c: number
  m: number
  y: number
  k: number
}

export interface ColorStrings {
  hex: string
  hex8: string
  rgb: string
  hsl: string
  hwb: string
  lab: string
  lch: string
  oklab: string
  oklch: string
  p3: string
  cmyk: string
}

export interface ContrastCheck {
  ratio: number
  aaNormal: boolean
  aaaNormal: boolean
  aaLarge: boolean
  aaaLarge: boolean
  uiComponent: boolean
  /** a translucent input was flattened first, so the ratio is of the composite */
  composited: boolean
}

const NAMED = Object.keys(colorsNamed)
const nearestNamed = nearest(NAMED, differenceCiede2000())

function roundTo(value: number, precision: number): number {
  const factor = Math.pow(10, precision)
  return Math.round(value * factor) / factor
}

export function alphaOf(color: Color): number {
  return color.alpha === undefined ? 1 : color.alpha
}

// culori leaves hue undefined for achromatic colours, which serialises as
// "none". fine per css colour 4, confusing in a converter readout.
function hue(value: number | undefined): number {
  return value === undefined ? 0 : value
}

const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

// culori throws on some half-written colors, such as rgb(255px 0 0)
function parseSafely(text: string): Color | undefined {
  try {
    return parse(text)
  } catch {
    return undefined
  }
}

// culori leaves a "none" channel out, and css paints it as 0
function parseCss(input: string): Color | null {
  const text = input.toLowerCase()
  const parsed = parseSafely(text)
  if (!parsed) return null
  const color = { ...parsed } as Color & Record<string, number | undefined>
  for (const channel of getMode(color.mode).channels) {
    if (channel !== "alpha") color[channel] ??= 0
  }
  if (/\/\s*none\s*\)$/.test(text)) color.alpha = 0
  // css clamps these when it reads them, while color(srgb ...) may go past the edge
  if (/^rgba?\(/.test(text)) {
    for (const channel of ["r", "g", "b"]) color[channel] = within(color[channel] ?? 0, 0, 1)
  }
  if (color.mode === "hsl") color.s = Math.max(0, color.s ?? 0)
  // the search for a paintable shade never ends on an infinite channel
  return Object.values(color).some((part) => Math.abs(Number(part)) === Infinity) ? null : color
}

/** any css colour, plus cmyk(), 0xRRGGBB, a bare hex or rgb triple, and a whole declaration */
export function parseColor(input: string): Color | null {
  const text = input
    .trim()
    .replace(/^--?[\w-]+\s*:|^[a-z-]+\s*:/i, "")
    .replace(/(?:\s*!important)?\s*;?$/i, "")
    .trim()
  if (!text) return null
  if (/^[0-9a-f]{3,8}$/i.test(text)) return parse(`#${text}`) ?? null

  const code = /^0x(?:([0-9a-f]{2}))?([0-9a-f]{6})$/i.exec(text)
  // android and flutter put the opacity first
  if (code) return parse(`#${code[2]}${code[1] ?? ""}`) ?? null

  const triple = /^(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})$/.exec(text)
  if (triple)
    return triple.slice(1).every((part) => Number(part) <= 255)
      ? (parse(`rgb(${triple.slice(1).join(" ")})`) ?? null)
      : null

  const ink =
    /^(?:device-)?cmyk\(\s*([\d.]+%?|none)[\s,]+([\d.]+%?|none)[\s,]+([\d.]+%?|none)[\s,]+([\d.]+%?|none)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i.exec(
      text
    )
  if (ink) {
    const parts = ink.slice(1, 5).map((part) => part.replace(/none/i, "0%"))
    // css writes ink as 0 to 1, print software as 0 to 100, and one color keeps to one of them
    const print = parts.some((part) => !part.endsWith("%") && parseFloat(part) > 1)
    const [c, m, y, k] = parts.map(
      (part) => parseFloat(part) * (part.endsWith("%") || print ? 1 : 100)
    )
    if (Math.max(c, m, y, k) > 100) return null
    const alpha = ink[5] ? Math.min(1, Number(ink[5]) / (ink[6] ? 100 : 1)) : 1
    return cmykToRgb({ c, m, y, k }, alpha)
  }
  return parseCss(text)
}

export function rgbToCmyk(color: Color): Cmyk {
  const { r, g, b } = srgbTriple(color)
  const k = 1 - Math.max(r, g, b)
  const denom = 1 - k
  return {
    c: denom === 0 ? 0 : Math.round(((1 - r - k) / denom) * 100),
    m: denom === 0 ? 0 : Math.round(((1 - g - k) / denom) * 100),
    y: denom === 0 ? 0 : Math.round(((1 - b - k) / denom) * 100),
    k: Math.round(k * 100),
  }
}

export function cmykToRgb(cmyk: Cmyk, alpha = 1): Rgb {
  const c = cmyk.c / 100
  const m = cmyk.m / 100
  const y = cmyk.y / 100
  const k = cmyk.k / 100
  const rgb: Rgb = {
    mode: "rgb",
    r: (1 - c) * (1 - k),
    g: (1 - m) * (1 - k),
    b: (1 - y) * (1 - k),
  }
  return alpha < 1 ? { ...rgb, alpha } : rgb
}

export function rgb255(color: Color): { r: number; g: number; b: number } {
  const { r, g, b } = srgbTriple(color)
  const byte = (n: number) => Math.round(n * 255)
  return { r: byte(r), g: byte(g), b: byte(b) }
}

export function oklchDisplay(color: Color): { l: number; c: number; h: number } {
  const c = toOklch(color) as Oklch
  return {
    l: roundTo(c.l, 4),
    c: roundTo(c.c, 4),
    h: roundTo(hue(c.h), 2),
  }
}

/** srgb notations describe the nearest srgb colour, the others the colour itself */
export function toStrings(color: Color): ColorStrings {
  const a = alphaOf(color)
  const srgb = srgbFallback(color)
  const painted: Rgb = { mode: "rgb", ...srgbTriple(color), alpha: a }
  const { r, g, b } = rgb255(color)
  // 2dp, not the integers the sliders show: an integer hsl() string re-parses up
  // to 5/255 away from the colour it was copied from
  const hslRaw = toHsl(srgb) as Hsl
  const hsl = {
    h: roundTo(hue(hslRaw.h), 2),
    s: roundTo(hslRaw.s * 100, 2),
    l: roundTo(hslRaw.l * 100, 2),
  }
  const hwb = toHwb(srgb)
  const lab = toLab(color)
  const lch = toLch(color)
  const oklab = toOklab(color)
  const oklch = oklchDisplay(color)
  const p3 = toP3(color)
  const cmyk = rgbToCmyk(color)
  const suffix = a < 1 ? ` / ${roundTo(a, 3)}` : ""

  return {
    hex: formatHex(painted) ?? "#000000",
    hex8: formatHex8(painted) ?? "#000000ff",
    rgb: a < 1 ? `rgb(${r} ${g} ${b} / ${roundTo(a, 3)})` : `rgb(${r} ${g} ${b})`,
    hsl: `hsl(${hsl.h} ${hsl.s}% ${hsl.l}%${suffix})`,
    hwb: `hwb(${roundTo(hue(hwb.h), 2)} ${roundTo(hwb.w * 100, 2)}% ${roundTo(hwb.b * 100, 2)}%${suffix})`,
    lab: `lab(${roundTo(lab.l, 2)}% ${roundTo(lab.a, 2)} ${roundTo(lab.b, 2)}${suffix})`,
    lch: `lch(${roundTo(lch.l, 2)}% ${roundTo(lch.c, 2)} ${roundTo(hue(lch.h), 2)}${suffix})`,
    oklab: `oklab(${roundTo(oklab.l, 4)} ${roundTo(oklab.a, 4)} ${roundTo(oklab.b, 4)}${suffix})`,
    oklch: `oklch(${oklch.l} ${oklch.c} ${oklch.h}${suffix})`,
    p3: `color(display-p3 ${roundTo(p3.r, 4)} ${roundTo(p3.g, 4)} ${roundTo(p3.b, 4)}${suffix})`,
    cmyk: `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`,
  }
}

type Triple = { r: number; g: number; b: number }

const WHITE: Triple = { r: 1, g: 1, b: 1 }

function srgbTriple(color: Color): Triple {
  const c = toRgb(srgbFallback(color)) as Rgb
  const clamp = (n: number) => Math.min(1, Math.max(0, n))
  return { r: clamp(c.r), g: clamp(c.g), b: clamp(c.b) }
}

// source-over in gamma-encoded srgb, which is what the compositor actually does
function flatten(over: Color, under: Triple): Rgb {
  const a = alphaOf(over)
  const c = srgbTriple(over)
  if (a >= 1) return { mode: "rgb", r: c.r, g: c.g, b: c.b }
  return {
    mode: "rgb",
    r: c.r * a + under.r * (1 - a),
    g: c.g * a + under.g * (1 - a),
    b: c.b * a + under.b * (1 - a),
  }
}

const UNKNOWN_CONTRAST: ContrastCheck = {
  ratio: NaN,
  aaNormal: false,
  aaaNormal: false,
  aaLarge: false,
  aaaLarge: false,
  uiComponent: false,
  composited: false,
}

// WCAG 2.2 1.4.3 measures text as rendered, so alpha is composited first (50% black on white is
// 3.98:1, not 21:1) and out-of-sRGB input is gamut-mapped to the swatch actually painted
export function contrastCheck(
  foreground: Color | string,
  background: Color | string
): ContrastCheck {
  const fg = typeof foreground === "string" ? parseColor(foreground) : foreground
  const bg = typeof background === "string" ? parseColor(background) : background
  if (!fg || !bg) return UNKNOWN_CONTRAST

  const backdrop = flatten(bg, WHITE)
  const ratio = wcagContrast(flatten(fg, backdrop), backdrop)
  if (!Number.isFinite(ratio)) return UNKNOWN_CONTRAST

  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaaNormal: ratio >= 7,
    aaLarge: ratio >= 3,
    aaaLarge: ratio >= 4.5,
    uiComponent: ratio >= 3,
    composited: alphaOf(fg) < 1 || alphaOf(bg) < 1,
  }
}

/** closest css named colour plus whether it is an exact match */
export function nearestNamedColor(color: Color): { name: string; exact: boolean } {
  const hex = toStrings(color).hex
  const name = nearestNamed(hex)[0] ?? "black"
  return { name, exact: isInSrgbGamut(color) && formatHex(name) === hex }
}

// half an 8-bit step, so a colour that only rounds past the edge still counts as inside
const SLACK = 0.5 / 255

export function isInSrgbGamut(color: Color): boolean {
  const { r, g, b } = toRgb(color) as Rgb
  return [r, g, b].every((channel) => channel >= -SLACK && channel <= 1 + SLACK)
}

/** oklch/lab can describe colours sRGB cannot; this is the sRGB-safe stand-in */
export function srgbFallback(color: Color): Color {
  return isInSrgbGamut(color) ? color : clampChroma(color, "oklch")
}

// css needs a concrete value for style props; formatCss on a wide-gamut mode
// would hand the browser something older engines drop entirely
export function cssPreview(color: Color): string {
  const { r, g, b } = rgb255(color)
  const a = alphaOf(color)
  return a < 1 ? `rgba(${r}, ${g}, ${b}, ${roundTo(a, 3)})` : `rgb(${r}, ${g}, ${b})`
}

const oklchHex = (l: number, c: number, h: number) =>
  toStrings({ mode: "oklch", l: Math.min(1, Math.max(0, l)), c, h }).hex

/** the closest shade of the same colour that reaches a contrast ratio, or null if none does */
export function nearestPassing(color: Color, background: Color, ratio = 4.5): string | null {
  const { l, c, h } = oklchDisplay(color)
  for (let step = 0.005; step <= 1; step += 0.005) {
    for (const next of [l - step, l + step]) {
      if (next < 0 || next > 1) continue
      const hex = oklchHex(next, c, h)
      if (contrastCheck(hex, background).ratio >= ratio) return hex
    }
  }
  return null
}

export const PALETTE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const
// how light each step is, and how much of the strongest colour it keeps
const LIGHTNESS = [0.975, 0.94, 0.885, 0.81, 0.71, 0.63, 0.55, 0.485, 0.42, 0.37, 0.27]
const STRENGTH = [0.07, 0.15, 0.28, 0.48, 0.75, 0.93, 1, 0.97, 0.83, 0.68, 0.45]

export interface PaletteStep {
  step: number
  hex: string
  // the colour the palette was made from
  own: boolean
}

/** eleven steps from light to dark that pass through the colour itself */
export function paletteOf(color: Color): PaletteStep[] {
  const { l, c, h } = oklchDisplay(srgbFallback(color))
  const own = LIGHTNESS.reduce(
    (best, value, i) => (Math.abs(value - l) < Math.abs(LIGHTNESS[best] - l) ? i : best),
    0
  )
  const last = LIGHTNESS.length - 1
  return PALETTE_STEPS.map((step, i) => {
    if (i === own) return { step, hex: toStrings(color).hex, own: true }
    // stretch the light side or the dark side so the steps stay in order
    const end = i < own ? 0 : last
    const limit = i < own ? Math.max(LIGHTNESS[0], (l + 1) / 2) : Math.min(LIGHTNESS[last], l / 2)
    const along = (LIGHTNESS[i] - LIGHTNESS[own]) / (LIGHTNESS[end] - LIGHTNESS[own])
    const strength = (c * STRENGTH[i]) / STRENGTH[own]
    return { step, hex: oklchHex(l + (limit - l) * along, Math.min(strength, 0.37), h), own: false }
  })
}

export { formatCss }
