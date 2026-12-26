"use client"

import { useEffect, useSyncExternalStore } from "react"
import { NAV_BOOT_STYLE, NAV_DEFAULT, navState, subscribeNav, type NavState } from "@/lib/nav-state"

export const useNavState = (): NavState =>
  useSyncExternalStore(subscribeNav, navState, () => NAV_DEFAULT)

const never = () => () => {}

// the pre-paint style stands in for state the static page could not know; react has it from here on
export function useNavHandover() {
  const ready = useSyncExternalStore(
    never,
    () => true,
    () => false
  )
  useEffect(() => {
    if (ready) document.getElementById(NAV_BOOT_STYLE)?.remove()
  }, [ready])
}
