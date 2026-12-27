"use client"

import { useEffect, useRef, type ComponentProps } from "react"
import Link from "next/link"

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

// next prefetches every link in view; resting on one is intent and still beats the click.
// only through the worker: a click while the router's own prefetch is under way opens an empty page
export function AppLink({
  href,
  onPointerMove,
  onPointerLeave,
  onPointerDown,
  onFocus,
  onBlur,
  ...props
}: AppLinkProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [])

  const prefetch = () => {
    cancel()
    const worker = navigator.serviceWorker?.controller
    const [pathname] = href.split(/[?#]/)
    const route = pathname.replace(/\/$/, "")
    if (!worker || !route || fetched.has(route) || isMetered()) return
    if (route === window.location.pathname.replace(/\/$/, "")) return
    fetched.add(route)
    worker.postMessage({ type: "expected", pathname })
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
        // zero is safari scrolling a link under a still pointer; react's event says it for "unknown" too
        const { movementX, movementY } = event.nativeEvent
        const moved = movementX !== 0 || movementY !== 0
        if (event.pointerType === "mouse" && moved) prefetchAfter(POINTER_REST_MS)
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
