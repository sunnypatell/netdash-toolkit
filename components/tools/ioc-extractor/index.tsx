"use client"

import { useMemo, useState } from "react"
import { parseAsBoolean, parseAsString, useQueryStates } from "nuqs"
import { Copy, Crosshair } from "lucide-react"
import { toast } from "sonner"
import { EmptyResult, LoadingRows } from "@/components/net/run-status"
import { TextSource, type SourceText } from "@/components/tools/shared/text-source"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Label } from "@/components/ui/label"
import { SaveReport } from "@/components/ui/save-report"
import { ToolHeader } from "@/components/ui/tool-header"
import { copyText } from "@/lib/clipboard"
import { IOC_TYPES, defangText, inSlices, refangText, type Indicator } from "@/lib/ioc"
import {
  fitsStix,
  indicatorsToCsv,
  indicatorsToJson,
  indicatorsToText,
  stixBundle,
} from "@/lib/ioc-export"
import { withoutSecrets } from "@/lib/projects/without-secrets"
import { EXAMPLES } from "./examples"
import { IndicatorList } from "./indicator-list"
import { useIndicators } from "./use-indicators"

interface Group {
  id: string
  title: string
  description?: string
  items: Indicator[]
  // "3 IPv4 addresses", for the answer
  phrase: string
}

const count = (value: number) => value.toLocaleString("en-US")

// a project can be shared, and a link in a pasted mail may still sign its reader in
function toKeep(shown: readonly Indicator[], defang: boolean) {
  const cut = (item: Indicator) =>
    item.type === "url" ? { ...item, value: withoutSecrets(item.value) } : item
  return {
    table: () => indicatorsToCsv(shown.map(cut), defang),
    text: () => {
      const hidden = shown.filter((item) => cut(item).value !== item.value).length
      if (!hidden) return ""
      return hidden === 1
        ? "1 link held a key or token, so only its host was kept."
        : `${count(hidden)} links held a key or token, so only their hosts were kept.`
    },
  }
}

export function IOCExtractor() {
  const [query, setQuery] = useQueryStates(
    {
      // read from a link, never written back: pasted text can be private and has no place in a url
      q: parseAsString,
      defang: parseAsBoolean.withDefault(false),
      noise: parseAsBoolean.withDefault(false),
    },
    { history: "replace" }
  )
  const [pasted, setPasted] = useState<SourceText | null>(null)
  // a link opened after the paste is the newer of the two
  const source = (query.q === null ? pasted : null) ?? { text: query.q ?? "" }
  const { items, progress } = useIndicators(source.text)

  const groups = useMemo(() => groupIndicators(items), [items])
  const noise = useMemo(() => items.filter((item) => item.noise), [items])
  const shown = useMemo(
    () => (query.noise ? items : items.filter((item) => !item.noise)),
    [items, query.noise]
  )
  const stix = useMemo(() => shown.filter(fitsStix), [shown])

  const setSource = (next: SourceText) => {
    setPasted(next)
    if (query.q !== null) void setQuery({ q: null })
  }

  const copyWhole = async (rewrite: (chunk: string) => string, done: string) => {
    const parts: string[] = []
    await inSlices(source.text, (chunk) => parts.push(rewrite(chunk)))
    if (await copyText(parts.join(""))) toast.success(done)
    else
      toast.error("Could not copy", { description: "Your browser refused access to the clipboard" })
  }

  const phrases = groups.map((group) => group.phrase)
  const hidden = query.noise ? 0 : noise.length
  const sentence = phrases.length
    ? `Found ${joinPhrases(phrases)}.`
    : noise.length
      ? "Nothing here looks like a real indicator."
      : "There are no indicators in this text."
  const hiddenSentence = hidden
    ? ` ${count(hidden)} likely false ${hidden === 1 ? "positive is" : "positives are"} hidden.`
    : ""

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Crosshair}
        title="Indicator Extractor"
        description="Pull addresses, domains, links, hashes and CVEs out of any text, then defang or export them"
        actions={
          <>
            <ExportMenu
              name="indicators"
              disabled={shown.length === 0}
              formats={[
                csvFormat(() => indicatorsToCsv(shown, query.defang)),
                jsonFormat(() => indicatorsToJson(shown)),
                ...(stix.length > 0
                  ? [
                      {
                        ...jsonFormat(() => stixBundle(stix)),
                        label:
                          stix.length === shown.length
                            ? "STIX 2.1 bundle"
                            : `STIX 2.1 bundle (${count(stix.length)} of ${count(shown.length)} fit)`,
                        extension: "stix.json",
                      },
                    ]
                  : []),
                {
                  label: "Plain text",
                  extension: "txt",
                  mime: "text/plain",
                  build: () => indicatorsToText(shown, query.defang),
                },
              ]}
            />
            {shown.length > 0 && progress === null && (
              <SaveReport
                name={
                  source.name ??
                  `${count(shown.length)} ${shown.length === 1 ? "indicator" : "indicators"}`
                }
                summary={sentence}
                {...toKeep(shown, query.defang)}
                // a link may have brought the text, and it stays out of the project too
                query={{ q: "" }}
              />
            )}
          </>
        }
      />

      <TextSource
        label="Text to read"
        value={source}
        onChange={setSource}
        placeholder="Paste a report, a log, an email or defanged indicators such as hxxps://evil[.]example"
        binaryHelp="Export it as text first, or copy the text and paste it here."
        examples={EXAMPLES}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void copyWhole(defangText, "Copied the text with its addresses defanged")
              }
            >
              <Copy aria-hidden="true" />
              Copy defanged
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copyWhole(refangText, "Copied the text with real addresses")}
            >
              <Copy aria-hidden="true" />
              Copy refanged
            </Button>
          </>
        }
      />

      {!source.text.trim() ? (
        <EmptyResult>
          Every address, domain, link, hash, CVE, ATT&amp;CK id, file path, registry key and wallet
          in the text appears here once, with a count.
        </EmptyResult>
      ) : progress !== null ? (
        <LoadingRows label={`Reading, ${Math.round(progress * 100)}% done`} />
      ) : (
        <div className="space-y-6">
          <div className="space-y-3">
            <Answer spoken={sentence + hiddenSentence}>
              {groups.length > 0 ? (
                <>
                  Found{" "}
                  {groups.map((group, index) => (
                    <span key={group.id}>
                      {index > 0 && (index === groups.length - 1 ? " and " : ", ")}
                      <a
                        href={`#${group.id}`}
                        className="focus-visible:ring-ring rounded-sm font-medium whitespace-nowrap underline decoration-dotted underline-offset-4 outline-none hover:decoration-solid focus-visible:ring-2"
                      >
                        {group.phrase}
                      </a>
                    </span>
                  ))}
                  .
                </>
              ) : (
                sentence
              )}
              {hiddenSentence && <span className="text-muted-foreground">{hiddenSentence}</span>}
            </Answer>
            {items.length > 0 && (
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Toggle
                  id="ioc-defang"
                  label="Defang the list, copies, CSV and text"
                  checked={query.defang}
                  onChange={(defang) => void setQuery({ defang: defang || null })}
                />
                {noise.length > 0 && (
                  <Toggle
                    id="ioc-noise"
                    label={`Include ${count(noise.length)} likely false ${noise.length === 1 ? "positive" : "positives"}`}
                    checked={query.noise}
                    onChange={(on) => void setQuery({ noise: on || null })}
                  />
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            {groups.map((group) => (
              <IndicatorList
                key={group.id}
                id={group.id}
                title={group.title}
                description={group.description}
                items={group.items}
                defang={query.defang}
              />
            ))}
            {query.noise && noise.length > 0 && (
              <IndicatorList
                id="ioc-likely-noise"
                title="Likely false positives"
                description="Each one says why it was set aside. Anything written defanged is never put here."
                items={noise}
                defang={query.defang}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Toggle({
  id,
  label,
  checked,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex min-h-6 items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(state) => onChange(state === true)} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  )
}

const joinPhrases = (phrases: readonly string[]) =>
  phrases.length < 2 ? phrases[0] : `${phrases.slice(0, -1).join(", ")} and ${phrases.at(-1)}`

function groupIndicators(items: readonly Indicator[]): Group[] {
  const real = items.filter((item) => !item.noise)
  const groups: Group[] = IOC_TYPES.flatMap(({ type, title, one, many }) => {
    const own = real.filter((item) => item.type === type && !item.scope)
    const phrase = `${count(own.length)} ${own.length === 1 ? one : many}`
    return own.length ? [{ id: `ioc-${type}`, title, items: own, phrase }] : []
  })
  const inside = real.filter((item) => item.scope)
  if (inside.length > 0) {
    groups.push({
      id: "ioc-internal",
      title: "Private and reserved",
      description: "Real, but they mean nothing outside the network they were written in.",
      items: inside,
      phrase: `${count(inside.length)} private or reserved`,
    })
  }
  return groups
}
