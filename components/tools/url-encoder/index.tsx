"use client"

import { useEffect, useMemo, useState } from "react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { CornerUpLeft, Link2, Scissors, X } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { EmptyResult } from "@/components/net/run-status"
import { Facts, Section, type Fact } from "@/components/net/section"
import { OutputRows, type OutputRow } from "@/components/tools/shared/output-rows"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import {
  URL_MODE_HELP,
  URL_MODE_LABELS,
  decodeLayers,
  decodeUrlText,
  encodeUrlText,
  encodedTwice,
  hasPercent,
  hiddenLinks,
  holdsSecret,
  removeParams,
  takeApart,
  urlFromBuilder,
  type UrlEncodeMode,
  type UrlParts,
} from "@/lib/url-encode"
import { Parameters } from "./parameters"
import { EncodingReference } from "./reference"

const ENCODINGS = ["component", "form", "uri", "rfc3986"] as const
const EXAMPLES = [
  "https://shop.example/find?q=red%20shoes&utm_source=mail&next=%2Fcart%3Fid%3D7",
  "50% off & free",
  "caf%C3%A9+menu",
]
// browsers and servers start to cut addresses off not far past this
const MAX_SHARED = 1_500

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

export function URLEncoder() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links made when encoding, decoding and building were three tabs
      mode: parseAsStringLiteral(["encode", "decode", "build"] as const),
      enc: parseAsStringLiteral(ENCODINGS).withDefault("component"),
      base: parseAsString,
      params: parseAsString,
    },
    { history: "replace" }
  )
  // text that must not reach the address bar lives here instead
  const [local, setLocal] = useState<string | null>(null)
  const [before, setBefore] = useState<string | null>(null)

  const { q, mode, enc, base, params } = query
  const built = mode === "build" || (q === null && (base !== null || params !== null))
  const linked = built
    ? urlFromBuilder(base ?? "https://example.com/path", params ?? "search=hello+world&page=1")
    : (q ?? "")
  // a link opened after the text was typed is the newer of the two
  const held = q === null && !built ? local : null
  const text = held ?? linked

  const change = (next: string, undo: string | null = null) => {
    const keep = next.length > MAX_SHARED || holdsSecret(next)
    setLocal(keep ? next : null)
    setBefore(undo)
    return setQuery({ q: keep || !next ? null : next, mode: null, base: null, params: null })
  }

  const parts = useMemo(() => takeApart(text), [text])
  const secret = useMemo(() => holdsSecret(text), [text])
  // a link can open this page with a secret in it, and the first write of a page can be dropped
  const exposed = useMemo(() => holdsSecret(linked), [linked])
  useEffect(() => {
    if (exposed) void change(linked)
  })
  const encodedText = hasPercent(text)
  const decoding =
    !parts && (mode === "decode" || (mode === null && (encodedText || /^\S+\+\S+$/.test(text))))
  const decoded = decodeUrlText(text, enc)

  const rows = useMemo(() => encodedRows(text, enc), [text, enc])
  const read = useMemo(() => decodedRows(text, enc), [text, enc])
  const error =
    decoding && decoded.error
      ? decoded.error
      : !parts && /^[a-z][a-z0-9+.-]*:\/\//i.test(text.trim())
        ? "Not a complete URL, so it is treated as text. A URL looks like https://example.com/path?q=1 with no spaces."
        : null

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Link2}
        title="URL Encoder and Decoder"
        description="Take a URL apart, change its parameters, remove tracking, and encode or decode any text"
        actions={
          parts && (
            <ExportMenu
              name="url-parameters"
              disabled={parts.params.length === 0}
              formats={[
                csvFormat(() =>
                  toCsv(
                    ["Name", "Value", "Tracking"],
                    parts.params.map(({ key, value, tracker }) => [key, value, tracker ?? ""])
                  )
                ),
                jsonFormat(() => parts.params.map(({ key, value }) => ({ name: key, value }))),
              ]}
            />
          )
        }
      />

      <div className="space-y-2" data-not-in-link={held !== null || undefined}>
        <Field
          label="URL or text"
          error={error}
          hint={
            secret
              ? "This may carry a password or token, so it is kept out of the address of this page."
              : "A whole URL is taken apart. Anything else is encoded and decoded."
          }
        >
          {(control) => (
            <Textarea
              {...control}
              value={text}
              onChange={(event) => void change(event.target.value)}
              placeholder="https://example.com/search?q=red%20shoes"
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="scrollbar-slim max-h-56 min-h-20 overflow-y-auto font-mono break-all md:text-sm"
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          {text ? (
            <>
              <CopyButton value={text} label="the URL or text" variant="outline" size="default">
                Copy
              </CopyButton>
              <Button type="button" variant="ghost" onClick={() => void change("")}>
                <X aria-hidden="true" />
                Clear
              </Button>
              {before !== null && (
                <Button type="button" variant="ghost" onClick={() => void change(before)}>
                  <CornerUpLeft aria-hidden="true" />
                  Put it back
                </Button>
              )}
            </>
          ) : (
            <Examples values={EXAMPLES} onPick={change} className="[&_button]:break-all" />
          )}
        </div>
      </div>

      {!text ? (
        <EmptyResult>
          The host, path and every parameter of a URL, ready to edit. Text comes out encoded for a
          value, a form or a whole URL.
        </EmptyResult>
      ) : (
        <div className="space-y-8">
          {parts ? (
            <TakenApart parts={parts} onChange={change} />
          ) : (
            !error && (
              <TextAnswer
                value={decoding ? decoded.output : encodeUrlText(text, enc).output}
                decoding={decoding}
                enc={enc}
              />
            )
          )}
          {decoding && read.length > 0 && <Decoded rows={read} />}
          <Section
            title="Encoded"
            description={
              encodedText &&
              "This already has percent codes, so encoding it again turns each % into %25."
            }
          >
            <OutputRows rows={rows} />
          </Section>
          {!decoding && read.length > 0 && <Decoded rows={read} />}
        </div>
      )}

      <EncodingReference />
    </div>
  )
}

function encodedRows(text: string, first: UrlEncodeMode): OutputRow[] {
  const order = [first, ...ENCODINGS.filter((mode) => mode !== first)]
  return order.map((mode) => {
    const { output, error } = encodeUrlText(text, mode)
    return { label: URL_MODE_LABELS[mode], value: output, note: error ?? URL_MODE_HELP[mode] }
  })
}

function decodedRows(text: string, first: UrlEncodeMode): OutputRow[] {
  if (!hasPercent(text) && !text.includes("+")) return []
  const value = decodeUrlText(text, "component")
  const form = decodeUrlText(text, "form")
  if (value.error !== null || form.error !== null) return []
  const layers = decodeLayers(text)
  const plain: OutputRow = { label: "As a value", value: value.output }
  const spaced: OutputRow = {
    label: "As form data",
    value: form.output,
    note: "Every + is read as a space.",
  }
  const both = value.output === form.output ? [plain] : [plain, spaced]
  return [
    ...(first === "form" ? both.reverse() : both),
    ...layers.slice(1).map((layer, i) => ({
      label: `Decoded ${i + 2} times`,
      value: layer,
      note:
        i > 0
          ? undefined
          : encodedTwice(layers[0]) === null
            ? "This also decodes the parts inside it, which have codes of their own."
            : "It was encoded more than once.",
    })),
  ].filter((row) => row.value !== text)
}

function Decoded({ rows }: { rows: readonly OutputRow[] }) {
  return (
    <Section title="Decoded">
      <OutputRows rows={rows} />
    </Section>
  )
}

interface TextAnswerProps {
  value: string
  decoding: boolean
  enc: UrlEncodeMode
}

function TextAnswer({ value, decoding, enc }: TextAnswerProps) {
  const label = decoding ? "decoded text" : "encoded text"
  const shown = value.length > 400 ? `${value.slice(0, 400)}...` : value
  return (
    <Answer spoken={`${decoding ? "Decoded" : "Encoded"}: ${shown}`}>
      <span className="font-mono text-base break-all whitespace-pre-wrap">{shown}</span>{" "}
      <CopyButton value={value} label={label} />
      <span className="text-muted-foreground block text-sm">
        {decoding ? "Decoded as" : "Encoded as"} {URL_MODE_LABELS[enc].toLowerCase()}.
      </span>
    </Answer>
  )
}

interface TakenApartProps {
  parts: UrlParts
  onChange: (text: string, undo?: string) => void
}

function TakenApart({ parts, onChange }: TakenApartProps) {
  const tracking = parts.params.filter((param) => param.tracker).length
  const links = useMemo(() => hiddenLinks(parts), [parts])
  const sentence = describe(parts, tracking)
  const facts: Fact[] = [
    { label: "Scheme", value: parts.scheme, mono: true },
    { label: "Host", value: parts.host && <Entity value={parts.host} /> },
    { label: "Host in its own letters", value: parts.hostUnicode },
    { label: "Port", value: parts.port, mono: true },
    { label: "User name", value: parts.username, mono: true },
    { label: "Password", value: parts.password, mono: true },
    { label: parts.scheme === "mailto" ? "Address" : "Path", value: parts.path, mono: true },
    {
      label: "Fragment, never sent to the server",
      value: parts.fragment && (decodeLayers(parts.fragment)[0] ?? parts.fragment),
      mono: true,
    },
  ].filter((fact) => fact.value)

  return (
    <>
      <Answer
        spoken={
          sentence + links.map((link) => ` It leads on to ${takeApart(link.url)?.host}.`).join("")
        }
      >
        <span className="break-words">{sentence}</span>
        {tracking > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="align-middle max-sm:mt-2 max-sm:flex sm:ml-3"
            onClick={() =>
              onChange(
                removeParams(parts, (param) => param.tracker !== null),
                parts.text
              )
            }
          >
            <Scissors aria-hidden="true" />
            Remove tracking
          </Button>
        )}
        {links.map((link) => (
          <span key={link.from} className="mt-2 flex flex-wrap items-center gap-2 text-base">
            <span className="min-w-0 break-all">
              It leads on to <span className="font-mono">{link.url}</span> ({link.from}).
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(link.url, parts.text)}
            >
              Take that apart
            </Button>
          </span>
        ))}
      </Answer>
      <Parameters parts={parts} onChange={onChange} />
      {facts.length > 0 && (
        <Section title="Parts">
          <Facts items={facts} />
        </Section>
      )}
    </>
  )
}

function describe(parts: UrlParts, tracking: number): string {
  const { length } = parts.params
  const what =
    parts.kind === "url"
      ? parts.host
        ? `A link to ${parts.hostUnicode ?? parts.host}`
        : `A ${parts.scheme} link${parts.path && ` to ${parts.path}`}`
      : parts.kind === "path"
        ? "A path on some site"
        : "A query with no address"
  const count = length === 0 ? "no parameters" : plural(length, "parameter")
  const tracked =
    tracking === 0
      ? ""
      : tracking === length
        ? `, ${length === 1 ? "and it is" : "all of them"} tracking`
        : `, ${tracking} of them tracking`
  const assumed = parts.assumed ? ` No scheme was given, so ${parts.scheme} is assumed.` : ""
  return `${what} with ${count}${tracked}.${assumed}`
}
