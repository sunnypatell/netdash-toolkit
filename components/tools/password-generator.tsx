"use client"

import { useEffect, useMemo, useState } from "react"
import {
  parseAsBoolean,
  parseAsInteger,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs"
import { Eye, EyeOff, Key, RefreshCw } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { ChoiceRow } from "@/components/tools/shared/choice-row"
import { Choose } from "@/components/tools/shared/choose"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { IntegerInput } from "@/components/ui/integer-input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  ATTACKS,
  CHARS,
  buildCharset,
  crackTime,
  generatePassphrase,
  generatePassword,
  generatePin,
  passphraseBits,
  passwordBits,
  strengthOf,
  type PassphraseOptions,
  type PasswordOptions,
  type Strength,
} from "@/lib/password-gen"
import { cn } from "@/lib/utils"

const KINDS = [
  { value: "password", label: "Password" },
  { value: "passphrase", label: "Passphrase" },
  { value: "wifi", label: "Wi-Fi key" },
  { value: "pin", label: "PIN" },
] as const

const CLASSES = [
  { key: "upper", label: "Upper case, A to Z" },
  { key: "lower", label: "Lower case, a to z" },
  { key: "digits", label: "Numbers, 0 to 9" },
  { key: "symbols", label: "Symbols" },
] as const

const SEPARATORS = [
  { value: "hyphen", label: "Hyphen", text: "-" },
  { value: "space", label: "Space", text: " " },
  { value: "dot", label: "Full stop", text: "." },
  { value: "underscore", label: "Underscore", text: "_" },
  { value: "none", label: "Nothing", text: "" },
] as const

const MAX_LENGTH = 128
const MAX_COUNT = 100

const TONE: Record<Strength["tone"], string> = {
  weak: "text-destructive",
  fair: "text-warning",
  strong: "text-success",
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
const plainSymbols = [...CHARS.symbols].filter((c) => !CHARS.ambiguous.includes(c)).join("")

interface Recipe {
  bits: number
  // what it was drawn from, in words
  from: string
  draw: () => string
}

export function PasswordGenerator() {
  // options go in the url; a password never does: urls land in history, referer and proxy logs
  const [query, setQuery] = useQueryStates(
    {
      kind: parseAsStringLiteral(KINDS.map(({ value }) => value)).withDefault("password"),
      length: parseAsInteger.withDefault(16),
      upper: parseAsBoolean.withDefault(true),
      lower: parseAsBoolean.withDefault(true),
      digits: parseAsBoolean.withDefault(true),
      symbols: parseAsBoolean.withDefault(true),
      sym: parseAsString,
      noAmbiguous: parseAsBoolean.withDefault(false),
      noSimilar: parseAsBoolean.withDefault(false),
      words: parseAsInteger.withDefault(6),
      sep: parseAsStringLiteral(SEPARATORS.map(({ value }) => value)).withDefault("hyphen"),
      caps: parseAsBoolean.withDefault(false),
      num: parseAsBoolean.withDefault(false),
      wifi: parseAsInteger.withDefault(20),
      pin: parseAsInteger.withDefault(6),
      count: parseAsInteger.withDefault(1),
    },
    { history: "replace" }
  )
  const { kind, upper, lower, digits, symbols, noSimilar, caps, num } = query
  const length = clamp(query.length, 4, MAX_LENGTH)
  const words = clamp(query.words, 3, 12)
  const wifi = clamp(query.wifi, 8, 63)
  const pin = clamp(query.pin, 4, 12)
  const count = clamp(query.count, 1, MAX_COUNT)
  const separator = SEPARATORS.find(({ value }) => value === query.sep)!.text
  const symbolSet = query.sym ?? (query.noAmbiguous ? plainSymbols : CHARS.symbols)

  const [hidden, setHidden] = useState(false)
  const [round, setRound] = useState(1)
  const [made, setMade] = useState<string[]>([])
  const [list, setList] = useState<readonly string[] | "failed" | null>(null)

  useEffect(() => {
    if (kind !== "passphrase" || Array.isArray(list)) return
    let current = true
    import("@/lib/eff-words").then(
      ({ EFF_WORDS }) => current && setList(EFF_WORDS.split(" ")),
      () => current && setList("failed")
    )
    return () => {
      current = false
    }
    // a failed download is tried again with the next draw
  }, [kind, list, round])

  const recipe = useMemo<Recipe | null>(() => {
    if (kind === "pin") {
      return {
        bits: pin * Math.log2(10),
        from: `${pin} digits, leaving out years, repeats and runs such as 1234`,
        draw: () => generatePin(pin),
      }
    }
    if (kind === "passphrase") {
      if (!Array.isArray(list)) return null
      const options: PassphraseOptions = { words, separator, capitalize: caps, digit: num }
      return {
        bits: passphraseBits(list.length, options),
        from: `${words} words from a list of ${list.length.toLocaleString("en-US")}`,
        draw: () => generatePassphrase(list, options),
      }
    }
    const options: PasswordOptions =
      kind === "wifi"
        ? {
            length: wifi,
            uppercase: false,
            lowercase: true,
            numbers: true,
            symbols: false,
            excludeAmbiguous: false,
            excludeSimilar: true,
          }
        : {
            length,
            uppercase: upper,
            lowercase: lower,
            numbers: digits,
            symbols,
            symbolSet,
            excludeAmbiguous: false,
            excludeSimilar: noSimilar,
          }
    const { length: size } = buildCharset(options)
    if (size === 0) return null
    return {
      bits: passwordBits(options),
      from: `${options.length} characters drawn from ${size}`,
      draw: () => generatePassword(options),
    }
  }, [
    kind,
    pin,
    list,
    words,
    separator,
    caps,
    num,
    wifi,
    length,
    upper,
    lower,
    digits,
    symbols,
    symbolSet,
    noSimilar,
  ])

  // drawn after mount: the page is prerendered, and everyone would get the same one
  useEffect(() => {
    setMade(recipe ? Array.from({ length: count }, recipe.draw) : [])
  }, [recipe, count, round])

  const noun = KINDS.find(({ value }) => value === kind)!.label
  const strength = recipe && strengthOf(recipe.bits)
  const noCharacters = kind === "password" && !recipe
  const shown = hidden ? made.map((value) => "•".repeat(value.length)) : made
  const attacks = kind === "wifi" ? ATTACKS.filter(({ label }) => label.includes("Wi-Fi")) : ATTACKS

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Key}
        title="Password Generator"
        description="Make passwords, passphrases, Wi-Fi keys and PINs, and see how long each would hold"
        actions={
          <ExportMenu
            name="passwords"
            disabled={made.length === 0}
            formats={[
              {
                label: "Text, one a line",
                extension: "txt",
                mime: "text/plain",
                build: () => made.join("\n") + "\n",
              },
              csvFormat(() =>
                toCsv(
                  [noun],
                  made.map((value) => [value]),
                  [noun]
                )
              ),
            ]}
          />
        }
      />

      <div className="space-y-4">
        <ChoiceRow
          label="What to make"
          options={KINDS}
          value={kind}
          onChange={(value) => void setQuery({ kind: value })}
        />

        <div className="space-y-2">
          <Textarea
            readOnly
            aria-label={made.length > 1 ? "Generated passwords" : "Generated password"}
            value={shown.join("\n")}
            onFocus={(event) => event.target.select()}
            rows={1}
            spellCheck={false}
            className="scrollbar-slim max-h-80 min-h-14 resize-none overflow-y-auto py-3.5 font-mono text-lg leading-6 break-all md:text-lg"
          />
          <div className="flex flex-wrap gap-2">
            <CopyButton
              value={made.join("\n")}
              label={noun}
              variant="default"
              size="default"
              disabled={made.length === 0}
            >
              {made.length > 1 ? `Copy all ${made.length}` : "Copy"}
            </CopyButton>
            <Button type="button" variant="outline" onClick={() => setRound(round + 1)}>
              <RefreshCw aria-hidden="true" />
              New {kind === "wifi" || kind === "pin" ? noun : noun.toLowerCase()}
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={hidden}
              onClick={() => setHidden(!hidden)}
            >
              {hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
              Hide
            </Button>
          </div>
        </div>

        {strength && (
          <Answer
            spoken={
              made.length > 0
                ? `${noun} ${round} is ready. ${strength.label}, ${Math.floor(recipe.bits)} bits.`
                : ""
            }
          >
            <span className={cn("font-semibold", TONE[strength.tone])}>{strength.label}</span>,{" "}
            {Math.floor(recipe.bits)} bits: {recipe.from}.{" "}
            <span className="text-muted-foreground">
              {kind === "pin"
                ? "Safe only where a few wrong tries lock the device or card."
                : strength.advice}
            </span>
          </Answer>
        )}
        {kind === "passphrase" && list === "failed" && (
          <p role="alert" className="text-destructive text-sm">
            The word list did not arrive. Check the connection and press New passphrase.
          </p>
        )}
      </div>

      <Section title="Options">
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
          {kind === "password" && (
            <>
              <Amount
                label="Length"
                value={length}
                min={4}
                max={MAX_LENGTH}
                sliderMax={64}
                onChange={(value) => void setQuery({ length: value })}
              />
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">Characters</legend>
                <div className="grid sm:grid-cols-2">
                  {CLASSES.map((item) => (
                    <Tick
                      key={item.key}
                      label={item.label}
                      checked={query[item.key]}
                      errorId={noCharacters ? "password-characters-error" : undefined}
                      onChange={(checked) => void setQuery({ [item.key]: checked })}
                    />
                  ))}
                  <Tick
                    label="No look-alikes: i l 1 L o 0 O"
                    checked={noSimilar}
                    onChange={(checked) => void setQuery({ noSimilar: checked })}
                  />
                </div>
                {noCharacters && (
                  <p
                    id="password-characters-error"
                    role="status"
                    className="text-destructive text-sm"
                  >
                    Nothing is left to choose from. Tick at least one kind of character.
                  </p>
                )}
              </fieldset>
              {symbols && (
                <Field
                  label="Symbols to use"
                  hint={
                    symbolSet
                      ? "Some sites take only a few. Remove the ones yours refuses."
                      : "None are left, so the password has no symbols in it."
                  }
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={symbolSet}
                      onChange={(event) =>
                        void setQuery({ sym: event.target.value, noAmbiguous: null })
                      }
                      autoCapitalize="none"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="h-10 font-mono"
                    />
                  )}
                </Field>
              )}
            </>
          )}

          {kind === "passphrase" && (
            <>
              <Amount
                label="Words"
                value={words}
                min={3}
                max={12}
                onChange={(value) => void setQuery({ words: value })}
              />
              <Choose
                label="Between words"
                value={query.sep}
                options={SEPARATORS}
                onChange={(sep) => void setQuery({ sep })}
              />
              <div className="grid sm:grid-cols-2">
                <Tick
                  label="Capital letters"
                  checked={caps}
                  onChange={(checked) => void setQuery({ caps: checked })}
                />
                <Tick
                  label="Add a digit"
                  checked={num}
                  onChange={(checked) => void setQuery({ num: checked })}
                />
              </div>
            </>
          )}

          {kind === "wifi" && (
            <Amount
              label="Length"
              value={wifi}
              min={8}
              max={63}
              hint="Lower case letters and numbers with no look-alikes, so it can be read out and typed on a TV."
              onChange={(value) => void setQuery({ wifi: value })}
            />
          )}

          {kind === "pin" && (
            <Amount
              label="Digits"
              value={pin}
              min={4}
              max={12}
              onChange={(value) => void setQuery({ pin: value })}
            />
          )}

          <Field label="How many" hint={`Up to ${MAX_COUNT} at a time.`}>
            {(control) => (
              <IntegerInput
                {...control}
                value={count}
                min={1}
                max={MAX_COUNT}
                onChange={(value) => void setQuery({ count: value })}
                className="h-10 max-w-32"
              />
            )}
          </Field>
        </div>
      </Section>

      {recipe && (
        <Section
          title="Time to guess it"
          description={
            kind === "pin"
              ? "Estimates for someone who tries every PIN, on average. A PIN leans on the lock-out, not on its length."
              : "Estimates: the average time to find it by trying everything these options can make, at each speed. The faster speeds are about eight high-end graphics cards, and more hardware shortens them in proportion."
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Attack</TableHead>
                <TableHead>Average time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {attacks.map((attack) => (
                <TableRow key={attack.label}>
                  <TableCell className="whitespace-normal">{attack.label}</TableCell>
                  <TableCell className="font-medium whitespace-normal">
                    {crackTime(recipe.bits, attack.rate)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
        {kind === "wifi" && (
          <>
            Guests can scan it instead:{" "}
            <AppLink
              href="/tools/wifi-qr/"
              className="text-link underline-offset-4 hover:underline"
            >
              make a Wi-Fi QR code
            </AppLink>
            .{" "}
          </>
        )}
        {kind === "passphrase" && (
          <>
            Word list:{" "}
            <a
              href="https://www.eff.org/dice"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link underline-offset-4 hover:underline"
            >
              EFF large word list<span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            by Joseph Bonneau, CC BY 3.0 US.{" "}
          </>
        )}
        Made in this page with your browser&apos;s random number source. Nothing is sent or saved,
        so copy it before you leave.
        {(kind === "password" || kind === "pin") && (
          <>
            {" "}
            Exported files hold each {kind === "pin" ? "PIN" : "password"} exactly as shown. In a
            spreadsheet, set the column to text first.
          </>
        )}
      </p>
    </div>
  )
}

interface AmountProps {
  label: string
  value: number
  min: number
  max: number
  // the slider covers the useful part, the box takes the rest
  sliderMax?: number
  hint?: string
  onChange: (value: number) => void
}

function Amount({ label, value, min, max, sliderMax = max, hint, onChange }: AmountProps) {
  return (
    <Field label={label} hint={hint}>
      {(control) => (
        <div className="flex items-center gap-4">
          <IntegerInput
            {...control}
            value={value}
            min={min}
            max={max}
            onChange={onChange}
            className="tabular h-10 w-20"
          />
          <Slider
            aria-label={`${label} slider`}
            value={[Math.min(value, sliderMax)]}
            min={min}
            max={sliderMax}
            onValueChange={([next]) => onChange(next)}
          />
        </div>
      )}
    </Field>
  )
}

interface TickProps {
  label: string
  checked: boolean
  // set while this box is part of what is wrong
  errorId?: string
  onChange: (checked: boolean) => void
}

function Tick({ label, checked, errorId, onChange }: TickProps) {
  const id = `password-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
  return (
    <div className="flex min-h-10 items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
      />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  )
}
