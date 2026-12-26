"use client"

import { useEffect } from "react"
import { useTheme } from "next-themes"
import { THEME_COLORS } from "@/lib/site"

// the meta tags follow the system setting, so a theme picked in the header has to be written over them
export function ThemeColor() {
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    if (resolvedTheme !== "light" && resolvedTheme !== "dark") return
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.setAttribute("content", THEME_COLORS[resolvedTheme])
    }
  }, [resolvedTheme])

  return null
}
