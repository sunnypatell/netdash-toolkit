import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import {
  compareDigests,
  expectedFor,
  hasHmac,
  HASH_NAMES,
  namesToTry,
  toHex,
  type Digests,
  type ExpectedHash,
  type ExpectedList,
  type HashName,
  type Verdict,
} from "@/lib/hash"
import { HashQueue, type HashJob } from "./queue"

export interface FileEntry {
  id: string
  file: File
}

export interface HashedFile extends FileEntry {
  names: HashName[]
  digests: Digests
  expected: ExpectedHash[]
  verdict: Verdict | null
  status: "working" | "stopped" | "failed" | "done"
  // 0 to 1 over every algorithm
  progress: number
}

export function useFileHashes(
  files: readonly FileEntry[],
  chosen: readonly HashName[],
  expected: ExpectedList,
  key: Uint8Array | null
) {
  const [queue] = useState(() => new HashQueue())
  const states = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot)
  const keyId = key ? toHex(key) : ""

  const hashed = useMemo(
    () =>
      files.map((entry): HashedFile => {
        const jobId = (name: HashName) => `${entry.id}|${name}|${keyId}`
        const digests: Digests = {}
        for (const name of HASH_NAMES) {
          const state = states[jobId(name)]
          if (state?.status === "done") digests[name] = state.hex
        }
        const lines = expectedFor(expected, entry.file.name)
        const wanted = namesToTry(lines, digests)
        const names = HASH_NAMES.filter(
          (name) => (chosen.includes(name) || wanted.includes(name)) && (!key || hasHmac(name))
        )
        const current = names.map((name) => states[jobId(name)])
        const verdict = lines.length > 0 ? compareDigests(lines, digests) : null
        const bytes = current.reduce((sum, state) => sum + (state?.bytes ?? 0), 0)
        const all = current.every((state) => state?.status === "done")
        return {
          ...entry,
          names,
          digests,
          expected: lines,
          verdict,
          status: current.some((state) => state?.status === "failed")
            ? "failed"
            : all
              ? "done"
              : current.some((state) => state?.status === "stopped")
                ? "stopped"
                : "working",
          progress: all ? 1 : bytes / Math.max(entry.file.size * names.length, 1),
        }
      }),
    [files, chosen, expected, states, key, keyId]
  )

  const jobs = useMemo(
    () =>
      hashed.flatMap(({ id, file, names }) =>
        names.map((name): HashJob => ({ id: `${id}|${name}|${keyId}`, file, name, key }))
      ),
    [hashed, key, keyId]
  )

  useEffect(() => queue.sync(jobs), [queue, jobs])

  return { hashed, stop: () => queue.stop(), resume: () => queue.resume(jobs) }
}
