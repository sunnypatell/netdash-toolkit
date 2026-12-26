"use client"

import { useCallback, useSyncExternalStore } from "react"
import { PLACES, PRESETS, type PresetId } from "@/lib/net/globalping/locations"

// the places someone picked follow them from tool to tool, on this device only
const STORAGE_KEY = "netdash-places"
const known = new Set(PLACES.map((place) => place.code))
const listeners = new Set<() => void>()

let cachedRaw: string | null = null
let cachedCodes: readonly string[] | null = null

function read(): readonly string[] | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (raw === cachedRaw) return cachedCodes
  cachedRaw = raw
  const codes = (raw ?? "").split(",").filter((code) => known.has(code))
  cachedCodes = codes.length > 0 ? codes : null
  return cachedCodes
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

export function usePlaces(fallback: PresetId = "quick") {
  const chosen = useSyncExternalStore(subscribe, read, () => null)
  const codes = chosen ?? PRESETS[fallback].codes

  const setCodes = useCallback((next: readonly string[] | null) => {
    try {
      if (next && next.length > 0) localStorage.setItem(STORAGE_KEY, next.join(","))
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // storage blocked: the picker falls back to its preset
    }
    listeners.forEach((listener) => listener())
  }, [])

  return { codes, setCodes }
}
