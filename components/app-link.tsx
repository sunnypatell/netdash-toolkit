"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import type { ComponentProps } from "react"

type AppLinkProps = Omit<ComponentProps<typeof Link>, "prefetch" | "href"> & { href: string }

// next prefetches every link in the viewport, which cost a cdn request per tool per page view.
// hovering or focusing a link is intent, and still beats the click by a few hundred ms.
export function AppLink({ href, onPointerEnter, onFocus, ...props }: AppLinkProps) {
  const router = useRouter()
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") router.prefetch(href)
        onPointerEnter?.(event)
      }}
      onFocus={(event) => {
        router.prefetch(href)
        onFocus?.(event)
      }}
    />
  )
}
