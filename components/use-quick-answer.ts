"use client"

import { useEffect, useState } from "react"
import type { QuickAnswer } from "@/lib/quick-answer"

// the recogniser pulls in cron and mac parsing, so it loads on the first keystroke, not with the page
export function useQuickAnswer(query: string): QuickAnswer | null {
  const [answer, setAnswer] = useState<{ query: string; value: QuickAnswer | null } | null>(null)
  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let live = true
    void import("@/lib/quick-answer").then((m) => {
      if (live) setAnswer({ query: q, value: m.quickAnswer(q) })
    })
    return () => {
      live = false
    }
  }, [query])
  // stale until the import resolves for this exact query, so an old answer never shows under new text
  return answer && answer.query === query.trim() ? answer.value : null
}
