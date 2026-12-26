"use client"

import { useSyncExternalStore } from "react"
import { HISTORY_MAX, parseHistory, type SpeedRecord } from "@/lib/net/speed"

const STORAGE_KEY = "netdash-speed-runs"
const NONE: readonly SpeedRecord[] = []
const listeners = new Set<() => void>()

let cachedRaw: string | null = null
let cachedRuns = NONE

function read(): readonly SpeedRecord[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return NONE
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedRuns = parseHistory(raw)
  }
  return cachedRuns
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

export function saveHistory(runs: readonly SpeedRecord[]) {
  try {
    if (runs.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(runs.slice(0, HISTORY_MAX)))
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // storage blocked: the result is still on the page
  }
  listeners.forEach((listener) => listener())
}

export const addToHistory = (record: SpeedRecord) => saveHistory([record, ...read()])

export function useHistory(): readonly SpeedRecord[] {
  return useSyncExternalStore(subscribe, read, () => NONE)
}
