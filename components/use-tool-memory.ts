"use client"

import { useMemo, useSyncExternalStore } from "react"
import { readPins, readRecents, subscribeToolMemory, toolMemorySnapshot } from "@/lib/tool-memory"

const EMPTY = { recents: [], pins: [] } as const

// empty on the server and during hydration, so the static html and the first client render agree
export function useToolMemory() {
  const snapshot = useSyncExternalStore(subscribeToolMemory, toolMemorySnapshot, () => "")
  return useMemo(
    () => (snapshot ? { recents: readRecents(), pins: readPins() } : EMPTY),
    [snapshot]
  )
}
