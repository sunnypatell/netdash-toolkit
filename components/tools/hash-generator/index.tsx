"use client"

import { useDeferredValue, useMemo, useState, type ReactNode } from "react"
import { parseAsArrayOf, parseAsStringLiteral, useQueryStates } from "nuqs"
import { ChevronRight, FileUp, Hash, RotateCcw, Square, Type, X } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ChoiceRow } from "@/components/tools/shared/choice-row"
import { Choose } from "@/components/tools/shared/choose"
import { OpenFiles, useFileDrop } from "@/components/tools/shared/files"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import { ExportMenu, csvFormat, jsonFormat, type ExportFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { SaveReport } from "@/components/ui/save-report"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { formatBytes } from "@/lib/format"
import {
  HASH_ALGORITHMS,
  HASH_NAMES,
  checksumFile,
  compareDigests,
  digest,
  explainMismatch,
  formatDigest,
  hasHmac,
  mayListChecksums,
  namesNoFile,
  parseExpected,
  parseKey,
  readChecksumFile,
  toHex,
  type DigestFormat,
  type Digests,
  type ExpectedList,
  type HashName,
  type KeyFormat,
} from "@/lib/hash"
import { cn } from "@/lib/utils"
import { DigestList } from "./digest-list"
import { FileResults, percent } from "./file-results"
import { useFileHashes, type FileEntry } from "./use-file-hashes"

const MODES = ["text", "file"] as const
const FORMATS = [
  { value: "hex", label: "Hex" },
  { value: "upper", label: "Upper case hex" },
  { value: "base64", label: "Base64" },
] as const
const KEY_FORMATS: ReadonlyArray<{ value: KeyFormat; label: string }> = [
  { value: "text", label: "Text" },
  { value: "hex", label: "Hex" },
  { value: "base64", label: "Base64" },
]
const DEFAULT_ALGORITHMS: HashName[] = ["SHA-256", "SHA-1", "MD5"]

const bytes = (size: number) => (size < 1024 ? plural(size, "byte") : formatBytes(size))
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`
const short = (digest: string) => (digest.length > 20 ? `${digest.slice(0, 16)}...` : digest)

export function HashGenerator() {
  // the text, the key and the checksum stay out of the url: any of them can be a secret
  const [{ mode, format, algos }, setQuery] = useQueryStates(
    {
      mode: parseAsStringLiteral(MODES).withDefault("text"),
      format: parseAsStringLiteral(FORMATS.map(({ value }) => value)).withDefault("hex"),
      algos: parseAsArrayOf(parseAsStringLiteral(HASH_NAMES)).withDefault(DEFAULT_ALGORITHMS),
    },
    { history: "replace" }
  )
  const [text, setText] = useState("")
  const [files, setFiles] = useState<FileEntry[]>([])
  const [expectedText, setExpectedText] = useState("")
  const [keyText, setKeyText] = useState("")
  const [keyFormat, setKeyFormat] = useState<KeyFormat>("text")

  const parsedKey = useMemo(
    () => (keyText ? parseKey(keyText, keyFormat) : null),
    [keyText, keyFormat]
  )
  const key = parsedKey instanceof Uint8Array ? parsedKey : null
  const keyError = parsedKey && !(parsedKey instanceof Uint8Array) ? parsedKey.error : null
  const expected = useMemo(() => parseExpected(expectedText, key !== null), [expectedText, key])

  const work = useFileHashes(files, algos, expected, key)

  const addFiles = async (added: File[]) => {
    const names = [...files.map(({ file }) => file.name), ...added.map((file) => file.name)]
    const lists = await Promise.all(
      added.map(async (file) =>
        mayListChecksums(file)
          ? readChecksumFile(await file.text().catch(() => ""), file.name, names)
          : null
      )
    )
    const found = lists.filter((list) => list !== null)
    if (found.length > 0) {
      setExpectedText((previous) => [previous.trimEnd(), ...found].filter(Boolean).join("\n"))
    }
    const rest = added.filter((_, i) => lists[i] === null)
    if (rest.length === 0) return
    setFiles((previous) => [
      ...previous,
      ...rest.map((file) => ({ id: crypto.randomUUID(), file })),
    ])
    void setQuery({ mode: "file" })
  }
  const drop = useFileDrop((dropped) => void addFiles(dropped))

  const done = work.hashed.filter((file) => file.status === "done")
  const toTable = () =>
    toCsv(
      ["File", "Bytes", "Algorithm", "Digest", "Verdict"],
      done.flatMap(({ file, names, digests, verdict }) =>
        names.map((name) => [
          file.name,
          file.size,
          name,
          formatDigest(digests[name] ?? "", format),
          verdict?.state ?? "",
        ])
      ),
      // a base64 digest can start with +
      ["Digest"]
    )
  const exports: ExportFormat[] =
    mode === "file"
      ? [
          ...(done.some((file) => file.digests["SHA-256"]) && !key
            ? [
                {
                  label: "Checksum file (SHA-256)",
                  extension: "sha256",
                  mime: "text/plain" as const,
                  build: () =>
                    checksumFile(
                      done.flatMap(({ file, digests }) =>
                        digests["SHA-256"] ? [{ name: file.name, hex: digests["SHA-256"] }] : []
                      )
                    ),
                },
              ]
            : []),
          csvFormat(toTable),
          jsonFormat(() =>
            done.map(({ file, digests, verdict }) => ({
              file: file.name,
              bytes: file.size,
              digests,
              verdict: verdict?.state ?? null,
            }))
          ),
        ]
      : []

  const formats = (
    <ChoiceRow
      label="Write hashes as"
      options={FORMATS}
      value={format}
      onChange={(value) => void setQuery({ format: value })}
    />
  )

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Hash}
        title="Hash Generator"
        description="Hash text or files, and check a download against its published checksum"
        actions={
          exports.length > 0 && (
            <>
              <ExportMenu name="hashes" formats={exports} disabled={done.length === 0} />
              {/* with a key these are signatures, which say little without it */}
              {done.length > 0 && done.length === work.hashed.length && !keyText && (
                <SaveReport
                  name={done.length === 1 ? done[0].file.name : plural(done.length, "file")}
                  summary={summarise(done, expected).sentence}
                  table={toTable}
                />
              )}
            </>
          )
        }
      />

      <div className="space-y-5" {...drop.target}>
        {mode === "text" ? (
          <div className="space-y-2">
            <Field label="Text" hint={`${bytes(new Blob([text]).size)} as UTF-8`}>
              {(control) => (
                <Textarea
                  {...control}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Type or paste text, or drop files here"
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className={cn(
                    "scrollbar-slim max-h-64 min-h-24 overflow-y-auto font-mono md:text-sm",
                    drop.over && "border-ring"
                  )}
                />
              )}
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <OpenFiles label="Hash files" multiple onFiles={(opened) => void addFiles(opened)} />
              {text ? (
                <Button type="button" variant="ghost" onClick={() => setText("")}>
                  <X aria-hidden="true" />
                  Clear
                </Button>
              ) : (
                <Examples values={["hello", "The quick brown fox"]} onPick={setText} />
              )}
            </div>
          </div>
        ) : (
          <div
            className={cn(
              "flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-6 text-center",
              drop.over && "border-ring"
            )}
          >
            <p className="text-sm">
              <FileUp className="text-muted-foreground mr-2 inline size-4" aria-hidden="true" />
              {files.length > 0
                ? `${plural(files.length, "file")}. Drop more here.`
                : "Drop files here. Add the .sha256 file too and they are checked against it."}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <OpenFiles label="Add files" multiple onFiles={(opened) => void addFiles(opened)} />
              {files.length > 0 && (
                <Button type="button" variant="ghost" onClick={() => setFiles([])}>
                  <X aria-hidden="true" />
                  Remove all
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => void setQuery({ mode: null })}>
                <Type aria-hidden="true" />
                Hash text instead
              </Button>
            </div>
          </div>
        )}

        <Field
          label="Compare with"
          error={expectedText.trim() ? expected.problem : null}
          hint="Optional. A checksum, or everything in the .sha256 or SHA256SUMS file. The algorithm is worked out from it."
        >
          {(control) => (
            <Textarea
              {...control}
              value={expectedText}
              onChange={(event) => setExpectedText(event.target.value)}
              placeholder="2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
              rows={1}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="scrollbar-slim max-h-40 min-h-10 overflow-y-auto font-mono break-all md:text-sm"
            />
          )}
        </Field>

        <details className="group">
          <summary className="focus-visible:ring-ring inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-sm text-sm font-medium outline-none focus-visible:ring-2">
            <ChevronRight
              className="text-muted-foreground size-4 transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            Secret key (HMAC)
          </summary>
          <div className="grid gap-4 pt-2 sm:grid-cols-[1fr_12rem]">
            <Field
              label="Key"
              error={keyError}
              hint="With a key, every hash becomes an HMAC. The key stays in this page."
            >
              {(control) => (
                <Input
                  {...control}
                  value={keyText}
                  onChange={(event) => setKeyText(event.target.value)}
                  autoCapitalize="none"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 font-mono"
                />
              )}
            </Field>
            <Choose
              label="Key is written as"
              value={keyFormat}
              options={KEY_FORMATS}
              onChange={setKeyFormat}
            />
          </div>
        </details>
      </div>

      {mode === "text" ? (
        <TextHashes
          text={text}
          hashKey={keyError ? null : key}
          format={format}
          formats={formats}
          expected={expected}
          onText={setText}
        />
      ) : (
        <FileHashes
          work={work}
          algos={algos}
          format={format}
          formats={formats}
          hmac={key !== null}
          expected={expected}
          onAlgos={(next) => void setQuery({ algos: next })}
          onRemove={(id) => setFiles((previous) => previous.filter((file) => file.id !== id))}
        />
      )}
    </div>
  )
}

function judge(
  text: string,
  digests: Digests,
  entries: ExpectedList["entries"],
  key: Uint8Array | null
) {
  if (entries.length === 0) return null
  const outcome = compareDigests(entries, digests)
  const list = (names: readonly HashName[]) => names.map((n) => (key ? `HMAC ${n}` : n)).join(", ")
  if (outcome.state === "match") {
    const { algorithms } = outcome
    return {
      sentence: `This text matches the ${algorithms.length === 1 ? "checksum" : "checksums"} (${list(algorithms)}).`,
      tone: "text-success",
      matches: algorithms,
      hint: null,
    }
  }
  if (outcome.state === "waiting") {
    return {
      sentence: "A CRC32 has no keyed form, so it cannot be compared. Remove the key to check it.",
      tone: "text-warning",
      matches: [],
      hint: null,
    }
  }
  const { matched, failed, expected } = outcome
  const several = failed.length === 1 && expected.length > 1
  return {
    sentence:
      matched.length > 0
        ? `This text matches the ${list(matched)} but not the ${list(failed)}.`
        : several
          ? `This text matches none of the ${expected.length} checksums.`
          : "This text does not match the checksum.",
    tone: "text-destructive",
    matches: matched,
    hint: explainMismatch(text, entries, key),
  }
}

interface TextHashesProps {
  text: string
  hashKey: Uint8Array | null
  format: DigestFormat
  formats: ReactNode
  expected: ReturnType<typeof parseExpected>
  onText: (text: string) => void
}

function TextHashes({ text, hashKey, format, formats, expected, onText }: TextHashesProps) {
  const settled = useDeferredValue(text)
  const digests = useMemo(() => {
    const data = new TextEncoder().encode(settled)
    const found: Digests = {}
    for (const name of HASH_NAMES) {
      if (!hashKey || hasHmac(name)) found[name] = toHex(digest(name, data, hashKey))
    }
    return found
  }, [settled, hashKey])

  const verdict = useMemo(
    () => judge(settled, digests, expected.entries, hashKey),
    [settled, digests, expected.entries, hashKey]
  )

  if (!text) {
    return (
      <EmptyResult>
        Every hash of the text at once: SHA-256, SHA-512, SHA-1, MD5, SHA-3 and CRC32. Drop files
        anywhere above to hash those instead.
      </EmptyResult>
    )
  }

  const kind = hashKey ? "HMAC SHA-256" : "SHA-256"
  const size = bytes(new Blob([settled]).size)
  const main = formatDigest(digests["SHA-256"] ?? "", format)
  const { hint } = verdict ?? {}

  return (
    <div className="space-y-8">
      {verdict ? (
        <Answer spoken={verdict.sentence + (hint ? ` It would match ${hint.label}.` : "")}>
          <span className={cn("font-medium", verdict.tone)}>{verdict.sentence}</span>
          {hint && (
            <span className="mt-1 block text-base">
              It would match {hint.label}.{" "}
              <Button type="button" variant="outline" size="sm" onClick={() => onText(hint.text)}>
                Use that text
              </Button>
            </span>
          )}
        </Answer>
      ) : (
        <Answer spoken={`The ${kind} of ${size} starts with ${main.slice(0, 8)}.`}>
          <span className="font-mono text-base break-all">{main}</span>{" "}
          <CopyButton value={main} label={kind} /> is the {kind} of {size}.
        </Answer>
      )}
      <Section title="Hashes" aside={formats}>
        <DigestList
          rows={HASH_ALGORITHMS.flatMap(({ name, note }) =>
            digests[name] ? [{ name, hex: digests[name], note }] : []
          )}
          format={format}
          hmac={hashKey !== null}
          matches={verdict?.matches ?? []}
        />
      </Section>
    </div>
  )
}

interface FileHashesProps {
  work: ReturnType<typeof useFileHashes>
  algos: readonly HashName[]
  format: DigestFormat
  formats: ReactNode
  hmac: boolean
  expected: ReturnType<typeof parseExpected>
  onAlgos: (algos: HashName[]) => void
  onRemove: (id: string) => void
}

function FileHashes({
  work,
  algos,
  format,
  formats,
  hmac,
  expected,
  onAlgos,
  onRemove,
}: FileHashesProps) {
  const { hashed } = work
  if (hashed.length === 0) {
    return (
      <EmptyResult>
        The hashes of each file, and whether it matches its checksum. Files are read here, a piece
        at a time, so size is no limit.
      </EmptyResult>
    )
  }

  const { sentence, tone, progress } = summarise(hashed, expected)
  const working = hashed.some((file) => file.status === "working")
  const stopped = !working && hashed.some((file) => file.status === "stopped")
  const present = new Set(hashed.map((file) => file.file.name.toLowerCase()))
  const absent = expected.entries.flatMap(({ file }) =>
    file && !present.has(file.toLowerCase()) ? [file] : []
  )

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <Answer spoken={sentence}>
          <span className={cn("break-words", tone)}>{sentence}</span>
        </Answer>
        {(working || stopped) && (
          <div className="flex items-center gap-3">
            <Progress
              value={Math.floor(progress * 100)}
              aria-label="Files hashed"
              className="max-w-sm"
            />
            <span className="tabular text-muted-foreground text-sm">{percent(progress)}</span>
            {working ? (
              <Button type="button" variant="outline" size="sm" onClick={work.stop}>
                <Square aria-hidden="true" />
                Stop
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={work.resume}>
                <RotateCcw aria-hidden="true" />
                Start again
              </Button>
            )}
          </div>
        )}
        {absent.length > 0 && (
          <p className="text-muted-foreground text-sm break-words">
            {plural(absent.length, "file")} in the list {absent.length === 1 ? "was" : "were"} not
            added: {absent.slice(0, 5).join(", ")}
            {absent.length > 5 && " and others"}.
          </p>
        )}
      </div>

      <fieldset>
        <legend className="text-sm font-medium">Algorithms</legend>
        <div className="mt-1 flex flex-wrap gap-x-5">
          {HASH_NAMES.filter((name) => !hmac || hasHmac(name)).map((name) => (
            <div key={name} className="flex min-h-9 items-center gap-2">
              <Checkbox
                id={`hash-${name}`}
                checked={algos.includes(name)}
                onCheckedChange={(checked) =>
                  onAlgos(HASH_NAMES.filter((n) => (n === name ? checked : algos.includes(n))))
                }
              />
              <Label htmlFor={`hash-${name}`} className="font-normal">
                {name}
              </Label>
            </div>
          ))}
        </div>
      </fieldset>

      <Section title={`Files (${hashed.length})`} aside={formats}>
        <FileResults
          files={hashed}
          format={format}
          hmac={hmac}
          listed={expected.entries.length > 0}
          onRemove={onRemove}
        />
      </Section>
    </div>
  )
}

function summarise(
  files: ReturnType<typeof useFileHashes>["hashed"],
  expected: ExpectedList
): { sentence: string; tone?: string; progress: number } {
  const total = files.reduce((sum, { file, names }) => sum + file.size * names.length, 0)
  const progress =
    total === 0
      ? 1
      : files.reduce((sum, f) => sum + f.progress * f.file.size * f.names.length, 0) / total
  const wrong = files.filter((file) => file.verdict?.state === "mismatch")
  const failed = files.filter((file) => file.status === "failed")
  const matched = files.filter((file) => file.verdict?.state === "match")
  const working = files.some((file) => file.status === "working")
  const names = (list: typeof files) =>
    list.length === 1 ? list[0].file.name : plural(list.length, "file")
  // with no names in the list, a file it does not fit is only not the one
  const search = files.length > 1 && namesNoFile(expected)

  // a bad file is worth knowing before the rest are done
  if (wrong.length > 0 && !search) {
    const outcome = wrong.length === 1 ? wrong[0].verdict : null
    const partly = outcome?.state === "mismatch" && outcome.matched.length > 0 ? outcome : null
    const what = partly
      ? `matches the ${partly.matched.join(", ")} but not the ${partly.failed.join(", ")}`
      : `${wrong.length === 1 ? "does" : "do"} not match the checksum`
    return {
      sentence: `${names(wrong)} ${what}. Do not trust ${wrong.length === 1 ? "it" : "them"} until you know why.`,
      tone: "text-destructive font-medium",
      progress,
    }
  }
  if (failed.length > 0) {
    return {
      sentence: `${names(failed)} could not be read. It may have moved or changed since it was added. Add it again.`,
      tone: "text-destructive font-medium",
      progress,
    }
  }
  if (matched.length === files.length) {
    return {
      sentence:
        files.length === 1
          ? `${files[0].file.name} matches the checksum.`
          : `All ${files.length} files match their checksums.`,
      tone: "text-success font-medium",
      progress,
    }
  }
  if (files.some((file) => file.status === "stopped")) return { sentence: "Stopped.", progress }
  if (working) return { sentence: `Hashing ${names(files)}.`, progress }
  if (wrong.length > 0) {
    const others =
      wrong.length === 1 ? "The other file does not." : `The other ${wrong.length} do not.`
    return matched.length > 0
      ? {
          sentence: `${names(matched)} ${matched.length === 1 ? "matches" : "match"} the checksum. ${others}`,
          tone: "text-success font-medium",
          progress,
        }
      : {
          sentence: `None of the ${files.length} files matches the checksum.`,
          tone: "text-destructive font-medium",
          progress,
        }
  }
  if (files.some((file) => file.verdict?.state === "waiting")) {
    return {
      sentence: "A CRC32 has no keyed form, so it cannot be compared. Remove the key to check it.",
      tone: "text-warning font-medium",
      progress,
    }
  }
  if (expected.entries.length > 0) {
    const rest = files.length - matched.length
    const missing =
      matched.length > 0
        ? `${names(matched)} ${matched.length === 1 ? "matches" : "match"} the checksum. ${rest === 1 ? "The other file is" : `The other ${rest} are`} not in the checksum list.`
        : files.length === 1
          ? `${files[0].file.name} is not in the checksum list, so it was not checked.`
          : "None of these files is in the checksum list, so none was checked."
    return { sentence: missing, tone: "text-warning font-medium", progress }
  }
  const only = files.length === 1 ? files[0] : null
  const name = only?.names[0]
  if (only && name) {
    return {
      sentence: `The ${name} of ${only.file.name} is ${short(only.digests[name] ?? "")}`,
      progress,
    }
  }
  return {
    sentence: files[0].names.length === 0 ? "Choose an algorithm." : `${names(files)} hashed.`,
    progress,
  }
}
