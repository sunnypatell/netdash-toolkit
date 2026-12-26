"use client"

import { useEffect, useRef } from "react"
import { usePathname } from "next/navigation"
import { desktopBridge } from "@/lib/desktop"

// everything the page has loaded so far; on a first visit that happened before the worker existed
function loadedAssets(): string[] {
  return performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name))
    .filter((url) => url.origin === window.location.origin)
    .map((url) => url.pathname)
}

async function register(build: string) {
  if (process.env.NODE_ENV !== "production") {
    // a production build served on this port earlier would keep answering for the dev server
    const old = await navigator.serviceWorker.getRegistrations()
    await Promise.all(old.map((registration) => registration.unregister()))
    return
  }
  // "all" lets the http cache answer update checks; a new build has a new url and is seen at once
  await navigator.serviceWorker.register(`/sw.js?v=${build}`, { updateViaCache: "all" })
}

// keeps every opened page usable without a connection. the worker itself is public/sw.js
export function OfflinePages({ build = "dev" }: { build?: string }) {
  const pathname = usePathname()
  const landed = useRef(true)

  useEffect(() => {
    if (!("serviceWorker" in navigator) || desktopBridge()) return
    // refused in private windows and with storage blocked, where the site works as before
    const start = () => void register(build).catch(() => {})
    if (document.readyState === "complete") start()
    else window.addEventListener("load", start, { once: true })
    return () => window.removeEventListener("load", start)
  }, [build])

  useEffect(() => {
    if (!("serviceWorker" in navigator) || desktopBridge()) return
    const fromDocument = landed.current
    landed.current = false
    let live = true
    void navigator.serviceWorker.ready.then(({ active }) => {
      if (live)
        active?.postMessage({ type: "opened", pathname, fromDocument, assets: loadedAssets() })
    })
    return () => {
      live = false
    }
  }, [pathname])

  return null
}
