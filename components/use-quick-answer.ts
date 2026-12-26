"use client"

import { useEffect, useMemo, useState } from "react"
import type { QuickAnswer } from "@/lib/quick-answer"

type QuickEngine = typeof import("@/lib/quick-answer")

let loaded: QuickEngine | null = null
let loading: Promise<QuickEngine> | null = null

// the recognisers read certificates, packets and cron lines, so they arrive when someone reaches for the box
export function loadQuickAnswer(): Promise<QuickEngine> {
  loading ??= import("@/lib/quick-answer").then(
    (engine) => (loaded = engine),
    (error: unknown) => {
      loading = null
      throw error
    }
  )
  return loading
}

// null until the first call has loaded it; from then on every answer lands in the same render as the text
export function useQuickEngine(wanted: boolean): QuickEngine | null {
  const [engine, setEngine] = useState(loaded)
  useEffect(() => {
    if (!wanted || engine) return
    let live = true
    loadQuickAnswer().then(
      (module) => live && setEngine(module),
      () => {}
    )
    return () => {
      live = false
    }
  }, [wanted, engine])
  return engine
}

export function useQuickAnswer(query: string): QuickAnswer | null {
  const text = query.trim()
  const engine = useQuickEngine(text !== "")
  return useMemo(() => (engine && text ? engine.quickAnswer(text) : null), [engine, text])
}
