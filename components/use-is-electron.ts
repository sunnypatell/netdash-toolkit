"use client"

import { useSyncExternalStore } from "react"
import { isElectron } from "@/lib/electron"

const never = () => () => {}

// false on the server and during hydration, so the static html matches; true once the preload is seen
export function useIsElectron(): boolean {
  return useSyncExternalStore(never, isElectron, () => false)
}
