"use client"

import { useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import { Analytics, type BeforeSendEvent } from "@vercel/analytics/react"
import { desktopBridge } from "@/lib/desktop"

const never = () => () => {}

// a do-not-track browser never even downloads the script; neither does the desktop app
function mayCount(): boolean {
  const { globalPrivacyControl } = navigator as Navigator & { globalPrivacyControl?: boolean }
  return desktopBridge() === null && globalPrivacyControl !== true && navigator.doNotTrack !== "1"
}

// tool inputs live in the query, so only the path may leave the device
export function pathOnly(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: event.url.split(/[?#]/, 1)[0] }
}

export function WebAnalytics() {
  const path = usePathname()
  const counted = useSyncExternalStore(never, mayCount, () => false)
  // naming the route turns off the script's own tracking: one event per page, none per url change
  return counted ? <Analytics route={path} path={path} beforeSend={pathOnly} /> : null
}
