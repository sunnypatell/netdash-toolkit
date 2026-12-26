"use client"

import { useEffect } from "react"
import { ErrorScreen, type ErrorScreenProps } from "@/components/error-screen"
import "./globals.css"

// replaces the root layout, so the theme it would have applied has to be read back here
function useSavedTheme() {
  useEffect(() => {
    let saved: string | null = null
    try {
      saved = localStorage.getItem("theme")
    } catch {
      // the system setting decides when storage is blocked
    }
    const system = window.matchMedia("(prefers-color-scheme: dark)").matches
    const dark = saved === "dark" || (saved !== "light" && system)
    document.documentElement.classList.toggle("dark", dark)
  }, [])
}

export default function GlobalError(props: ErrorScreenProps) {
  useSavedTheme()
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <title>Something went wrong | NetDash Toolkit</title>
        <main className="mx-auto px-4 py-6 sm:px-6">
          <ErrorScreen {...props} />
        </main>
      </body>
    </html>
  )
}
