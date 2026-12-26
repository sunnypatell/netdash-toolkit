"use client"

import { useSyncExternalStore } from "react"
import { desktopBridge } from "@/lib/desktop"

const never = () => () => {}
const inDesktop = () => desktopBridge() !== null

// false on the server and during hydration, so the static html matches; true once the bridge is seen
export function useIsElectron(): boolean {
  return useSyncExternalStore(never, inDesktop, () => false)
}
