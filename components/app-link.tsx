"use client"

import { useEffect, useRef, type ComponentProps } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

type AppLinkProps = Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string }

// a pointer crossing a list of links rests on each for less than this
const DWELL_MS = 80

const fetched = new Set<string>()

const isMetered = () => {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string }
  }
  return Boolean(connection?.saveData) || /2g$/.test(connection?.effectiveType ?? "")
}

// next prefetches every link in view; resting on one is intent and still beats the click
export function AppLink({
  href,
  onPointerEnter,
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
    router.prefetch(address)
  }
  const prefetchSoon = () => {
    cancel()
    timer.current = setTimeout(prefetch, DWELL_MS)
  }

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") prefetchSoon()
        onPointerEnter?.(event)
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
        prefetchSoon()
        onFocus?.(event)
      }}
      onBlur={(event) => {
        cancel()
        onBlur?.(event)
      }}
    />
  )
}
