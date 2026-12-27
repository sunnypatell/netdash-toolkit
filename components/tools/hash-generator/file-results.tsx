import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatBytes } from "@/lib/format"
import { HASH_ALGORITHMS, unnamedNote, type DigestFormat } from "@/lib/hash"
import { cn } from "@/lib/utils"
import { DigestList, type DigestRow } from "./digest-list"
import type { HashedFile } from "./use-file-hashes"

const SHOWN_EXPECTED = 3

export const percent = (value: number) => `${Math.floor(value * 100)}%`

function verdictOf(file: HashedFile, listed: boolean): { text: string; tone: string } | null {
  if (file.status === "failed") {
    return { text: "Could not be read", tone: "text-destructive" }
  }
  if (file.verdict?.state === "match") {
    return { text: `Matches (${file.verdict.algorithms.join(", ")})`, tone: "text-success" }
  }
  if (file.verdict?.state === "mismatch") {
    return { text: `Does not match (${file.verdict.failed.join(", ")})`, tone: "text-destructive" }
  }
  if (file.status === "stopped") return { text: "Stopped", tone: "text-muted-foreground" }
  if (file.status === "working") {
    return { text: `Hashing, ${percent(file.progress)}`, tone: "text-muted-foreground tabular" }
  }
  if (file.verdict) return { text: "Not compared: a CRC32 has no HMAC", tone: "text-warning" }
  return listed ? { text: "Not in the checksum list", tone: "text-warning" } : null
}

interface FileResultsProps {
  files: readonly HashedFile[]
  format: DigestFormat
  hmac: boolean
  // a checksum list was given, so a file missing from it is worth saying
  listed: boolean
  onRemove: (id: string) => void
}

export function FileResults({ files, format, hmac, listed, onRemove }: FileResultsProps) {
  return (
    <ul className="space-y-6">
      {files.map((file) => {
        const verdict = verdictOf(file, listed)
        const { verdict: outcome } = file
        const unnamed = outcome?.state === "mismatch" && unnamedNote(outcome.expected)
        const matches =
          outcome?.state === "match"
            ? outcome.algorithms
            : outcome?.state === "mismatch"
              ? outcome.matched
              : []
        const rows = file.names.map((name): DigestRow => ({
          name,
          hex: file.digests[name] ?? null,
          waiting:
            file.status === "failed"
              ? "Not available"
              : file.status === "stopped"
                ? "Stopped"
                : "Working",
          note: HASH_ALGORITHMS.find((algorithm) => algorithm.name === name)?.note,
        }))
        return (
          <li key={file.id} className="space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-medium break-all">{file.file.name}</h3>
                <p className="text-sm">
                  <span className="text-muted-foreground">{formatBytes(file.file.size)}</span>
                  {verdict && (
                    <span className={cn("ml-3 font-medium", verdict.tone)}>{verdict.text}</span>
                  )}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove ${file.file.name}`}
                onClick={() => onRemove(file.id)}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
            {outcome?.state === "mismatch" &&
              (outcome.expected.length > SHOWN_EXPECTED ? (
                <p className="text-muted-foreground text-xs">
                  It is none of the {outcome.expected.length} checksums given.
                </p>
              ) : (
                outcome.expected.map(({ hex }) => (
                  <p key={hex} className="text-muted-foreground text-xs">
                    Expected <span className="text-foreground font-mono break-all">{hex}</span>
                  </p>
                ))
              ))}
            {unnamed && <p className="text-muted-foreground text-xs">{unnamed}</p>}
            <DigestList
              rows={rows}
              format={format}
              hmac={hmac}
              matches={matches}
              owner={file.file.name}
            />
          </li>
        )
      })}
    </ul>
  )
}
