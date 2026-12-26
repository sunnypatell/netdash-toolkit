"use client"

import { useEffect, useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import type { Color } from "culori/fn"
import { Palette } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import {
  alphaOf,
  contrastCheck,
  cssPreview,
  formatCss,
  isInSrgbGamut,
  nearestNamedColor,
  nearestPassing,
  oklchDisplay,
  paletteOf,
  parseColor,
  toStrings,
  type ColorStrings,
} from "@/lib/color-convert"
import { cn } from "@/lib/utils"

const EXAMPLES = [
  "#3b82f680",
  "rebeccapurple",
  "rgb(20 184 166)",
  "cmyk(0%, 72%, 100%, 0%)",
  "color(display-p3 1 0.2 0)",
]
const FORMATS: Array<[keyof ColorStrings, string]> = [
  ["hex", "HEX"],
  ["rgb", "RGB"],
  ["hsl", "HSL"],
  ["oklch", "OKLCH"],
  ["hwb", "HWB"],
  ["cmyk", "CMYK"],
  ["lab", "LAB"],
  ["lch", "LCH"],
  ["oklab", "OKLAB"],
  ["p3", "Display P3"],
]

export function ColorConverter() {
  const [query, setQuery] = useQueryStates(
    {
      c: parseAsString.withDefault("#3b82f6"),
      bg: parseAsString.withDefault("#0f172a"),
    },
    { history: "replace" }
  )
  const parsed = useMemo(() => parseColor(query.c), [query.c])
  // held so a half-typed "rgb(" does not clear the page
  const [last, setLast] = useState<Color | null>(null)
  useEffect(() => {
    if (parsed) setLast(parsed)
  }, [parsed])
  const color = parsed ?? last
  const setColor = (c: string) => void setQuery({ c })

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Palette}
        title="Color Converter"
        description="Turn any CSS color into HEX, RGB, HSL, OKLCH and CMYK, check its contrast and build a palette from it"
      />

      <div className="space-y-2">
        <Field
          label="Color"
          error={
            query.c.trim() && !parsed
              ? "This is not a color CSS knows. Try #3b82f6, rgb(59 130 246) or tomato."
              : null
          }
          className="max-w-xl"
        >
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                value={query.c}
                onChange={(event) => setColor(event.target.value)}
                placeholder="#3b82f6, rgb(59 130 246) or tomato"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 font-mono md:text-base"
              />
              <input
                type="color"
                aria-label="Pick a color"
                value={color ? toStrings(color).hex : "#000000"}
                onChange={(event) => setColor(event.target.value)}
                className="border-input focus-visible:ring-ring h-10 w-14 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 outline-none focus-visible:ring-2"
              />
            </div>
          )}
        </Field>
        <Examples values={EXAMPLES} onPick={setColor} />
      </div>

      {color && query.c.trim() ? (
        <Result
          color={color}
          background={query.bg}
          onColor={setColor}
          onBackground={(bg) => void setQuery({ bg })}
        />
      ) : (
        <EmptyResult>Type or pick a color.</EmptyResult>
      )}
    </div>
  )
}

function Swatch({ fill, className }: { fill: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block shrink-0 rounded-md border", className)}
      style={{ backgroundColor: fill }}
    />
  )
}

function Result({
  color,
  background,
  onColor,
  onBackground,
}: {
  color: Color
  background: string
  onColor: (value: string) => void
  onBackground: (value: string) => void
}) {
  const strings = useMemo(() => toStrings(color), [color])
  const alpha = alphaOf(color)
  const inside = isInSrgbGamut(color)
  const named = nearestNamedColor(color)
  const main = alpha < 1 ? strings.hex8 : strings.hex
  const rest = inside
    ? named.exact
      ? `is the CSS color ${named.name}`
      : `is closest to the CSS color ${named.name}`
    : "is the nearest color sRGB can show"

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-4">
        <Swatch fill={cssPreview(color)} className="size-14" />
        <div className="min-w-0 space-y-1">
          <Answer spoken={`${main} ${rest}`}>
            <strong className="tabular font-mono break-all">{main}</strong> {rest}
          </Answer>
          {!inside && (
            <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
              <Swatch fill={formatCss(color)} className="size-5" />
              Yours is outside sRGB. This is how your own screen shows it.
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-[3fr_2fr]">
        <Section
          title="Formats"
          description={
            inside
              ? undefined
              : "HEX, RGB, HSL, HWB and CMYK are of the nearest sRGB color. The others keep the original."
          }
        >
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {FORMATS.map(([key, label]) => {
              const value = key === "hex" ? main : strings[key]
              return (
                <li key={key} className="flex min-w-0 items-center gap-2 border-b py-1">
                  <span className="text-muted-foreground w-16 shrink-0 text-xs">{label}</span>
                  <code className="tabular min-w-0 flex-1 font-mono text-xs break-words">
                    {value}
                  </code>
                  <CopyButton value={value} label={`${label} value`} />
                </li>
              )
            })}
          </ul>
          <p className="text-muted-foreground text-sm">
            CMYK is worked out from RGB without a print profile, so a printer may show it
            differently.
          </p>
        </Section>
        <Adjust color={color} onColor={onColor} />
      </div>

      <Contrast
        color={color}
        background={background}
        onColor={onColor}
        onBackground={onBackground}
      />
      <Steps color={color} onColor={onColor} />
    </div>
  )
}

function Adjust({ color, onColor }: { color: Color; onColor: (value: string) => void }) {
  const { l, c, h } = oklchDisplay(color)
  const alpha = Math.round(alphaOf(color) * 100)
  const set = (next: { l?: number; c?: number; h?: number; alpha?: number }) => {
    const to = { l, c, h, alpha, ...next }
    onColor(`oklch(${to.l} ${to.c} ${to.h}${to.alpha < 100 ? ` / ${to.alpha / 100}` : ""})`)
  }
  const rows = [
    {
      label: "Lightness",
      shown: `${Math.round(l * 100)}%`,
      value: Math.round(l * 100),
      max: 100,
      step: 1,
      set: (value: number) => set({ l: value / 100 }),
    },
    {
      label: "Chroma",
      shown: String(Math.round(c * 1000) / 1000),
      value: c,
      max: 0.37,
      step: 0.005,
      set: (value: number) => set({ c: value }),
    },
    {
      label: "Hue",
      shown: `${Math.round(h)}°`,
      value: Math.round(h),
      max: 360,
      step: 1,
      set: (value: number) => set({ h: value }),
    },
    {
      label: "Opacity",
      shown: `${alpha}%`,
      value: alpha,
      max: 100,
      step: 1,
      set: (value: number) => set({ alpha: value }),
    },
  ]
  return (
    <Section title="Adjust">
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="flex justify-between text-sm">
              <span className="font-medium">{row.label}</span>
              <span className="tabular text-muted-foreground">{row.shown}</span>
            </div>
            <Slider
              aria-label={row.label}
              min={0}
              max={row.max}
              step={row.step}
              value={[row.value]}
              onValueChange={([value]) => row.set(value)}
            />
          </div>
        ))}
      </div>
    </Section>
  )
}

function Verdict({ ratio, aa, aaa }: { ratio: number; aa: number; aaa?: number }) {
  if (ratio < aa) return <Badge variant="destructive">Fail</Badge>
  if (!aaa) return <Badge variant="success">Pass</Badge>
  return <Badge variant="success">{ratio >= aaa ? "Pass AAA" : "Pass AA"}</Badge>
}

function Contrast({
  color,
  background,
  onColor,
  onBackground,
}: {
  color: Color
  background: string
  onColor: (value: string) => void
  onBackground: (value: string) => void
}) {
  const chosen = useMemo(() => parseColor(background), [background])
  const alpha = alphaOf(color)
  const rows = useMemo(() => {
    const on = [
      { name: "White", fill: "#ffffff" },
      { name: "Black", fill: "#000000" },
      ...(chosen ? [{ name: background.trim(), fill: cssPreview(chosen) }] : []),
    ]
    return on.map(({ name, fill }) => {
      const under = parseColor(fill)!
      const { ratio } = contrastCheck(color, under)
      return { name, fill, ratio, better: ratio < 4.5 ? nearestPassing(color, under) : null }
    })
  }, [color, chosen, background])

  return (
    <Section
      title="Contrast"
      description="Your color as text on each background. Body text needs 4.5 to 1 for AA and 7 for AAA. Large text, from 24 px or 19 px bold, needs 3 and 4.5. Icons and borders need 3."
    >
      <Field
        label="Background"
        error={
          background.trim() && !chosen
            ? "This background is not a color CSS knows. Try #0f172a, rgb(15 23 42) or navy."
            : null
        }
        className="max-w-xs"
      >
        {(control) => (
          <Input
            {...control}
            value={background}
            onChange={(event) => onBackground(event.target.value)}
            placeholder="#0f172a"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono"
          />
        )}
      </Field>
      {alpha < 1 && (
        <p className="text-sm">
          Your color is {Math.round(alpha * 100)}% opaque, so each ratio is of the blend you would
          see.
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">On</TableHead>
            <TableHead scope="col">Ratio</TableHead>
            <TableHead scope="col">Body text</TableHead>
            <TableHead scope="col">Large text</TableHead>
            <TableHead scope="col">Icons and borders</TableHead>
            <TableHead scope="col">Nearest shade for body text</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              <TableCell>
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="rounded-md border px-2 py-1 text-sm font-medium"
                    style={{ backgroundColor: row.fill, color: cssPreview(color) }}
                  >
                    Text
                  </span>
                  {row.name}
                </span>
              </TableCell>
              <TableCell className="tabular font-mono">
                {/* rounded down, or 4.499 would read as a pass */}
                {(Math.floor(row.ratio * 100) / 100).toFixed(2)}:1
              </TableCell>
              <TableCell>
                <Verdict ratio={row.ratio} aa={4.5} aaa={7} />
              </TableCell>
              <TableCell>
                <Verdict ratio={row.ratio} aa={3} aaa={4.5} />
              </TableCell>
              <TableCell>
                <Verdict ratio={row.ratio} aa={3} />
              </TableCell>
              <TableCell>
                {row.better ? (
                  <button
                    type="button"
                    className="text-link focus-visible:ring-ring inline-flex min-h-6 items-center gap-2 rounded-sm font-mono text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                    onClick={() => onColor(row.better!)}
                  >
                    <Swatch fill={row.better} className="size-4" />
                    {row.better}
                  </button>
                ) : (
                  <span className="text-muted-foreground">
                    {row.ratio < 4.5 ? "None" : "Not needed"}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Steps({ color, onColor }: { color: Color; onColor: (value: string) => void }) {
  const steps = useMemo(() => paletteOf(color), [color])
  const own = steps.find((step) => step.own)
  return (
    <Section
      title="Palette"
      description={`Light to dark in OKLCH, with your color as step ${own?.step}. Choose a step to use it.`}
      aside={
        <CopyButton
          value={steps.map(({ step, hex }) => `--color-${step}: ${hex};`).join("\n")}
          label="palette as CSS variables"
          className="-my-2"
        >
          Copy as CSS
        </CopyButton>
      }
    >
      <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-11">
        {steps.map(({ step, hex, own }) => (
          <li key={step} className="min-w-0">
            <button
              type="button"
              className="focus-visible:ring-ring w-full rounded-md text-left outline-none focus-visible:ring-2"
              onClick={() => onColor(hex)}
            >
              <Swatch fill={hex} className="block h-12 w-full" />
              <span className="mt-1 block text-xs font-medium">
                {step}
                {own && " (yours)"}
              </span>
              <span className="text-muted-foreground block truncate font-mono text-xs">{hex}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  )
}
