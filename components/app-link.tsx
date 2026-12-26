"use client"

import { useEffect, useRef, type ComponentProps } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

type AppLinkProps = Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string }

// a pointer crossing a list of links rests on each for less than this
const POINTER_REST_MS = 80
const FOCUS_REST_MS = 300

const fetched = new Set<string>()

export const isMetered = () => {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string }
  }
  return Boolean(connection?.saveData) || /2g$/.test(connection?.effectiveType ?? "")
}

// one request through the worker, which keeps the page for offline use as well; the router alone needs three
function fetchAhead(address: string, prefetch: (href: string) => void) {
  const worker = navigator.serviceWorker?.controller
  if (worker) worker.postMessage({ type: "expected", pathname: address.split("?")[0] })
  else prefetch(address)
}

// next prefetches every link in view; resting on one is intent and still beats the click
export function AppLink({
  href,
  onPointerMove,
  onPointerLeave,
  onPointerDown,
  onFocus,
  onBlur,
  ...props
}: AppLinkProps) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [])

  const prefetch = () => {
    cancel()
    const [address] = href.split("#")
    const route = address.split("?")[0].replace(/\/$/, "")
    if (!route || fetched.has(route) || isMetered()) return
    if (route === window.location.pathname.replace(/\/$/, "")) return
    fetched.add(route)
    fetchAhead(address, router.prefetch)
  }
  const prefetchAfter = (rest: number) => {
    cancel()
    timer.current = setTimeout(prefetch, rest)
  }

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      // not enter: a page scrolling under a still pointer enters every link it passes
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") prefetchAfter(POINTER_REST_MS)
        onPointerMove?.(event)
      }}
      onPointerLeave={(event) => {
        cancel()
        onPointerLeave?.(event)
      }}
      onPointerDown={(event) => {
        prefetch()
        onPointerDown?.(event)
      }}
      // tabbing through a list is the same sweep as a pointer crossing it
      onFocus={(event) => {
        prefetchAfter(FOCUS_REST_MS)
        onFocus?.(event)
      }}
      onBlur={(event) => {
        cancel()
        onBlur?.(event)
      }}
    />
  )
}
