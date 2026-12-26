"use client"

import { useEffect, useMemo, useState } from "react"
import { isMetered } from "@/components/app-link"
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

let keeping = false

// the worker saves what passes through it, so once the page is quiet this makes the box work offline too
export function keepQuickAnswer() {
  const worker = navigator.serviceWorker
  if (keeping || !worker || isMetered()) return
  keeping = true
  const load = () => void loadQuickAnswer().catch(() => {})
  const whenQuiet = () => {
    // safari has no idle callback
    if ("requestIdleCallback" in window) requestIdleCallback(load)
    else setTimeout(load, 2000)
  }
  if (!worker.controller) worker.addEventListener("controllerchange", whenQuiet, { once: true })
  else if (document.readyState === "complete") whenQuiet()
  else window.addEventListener("load", whenQuiet, { once: true })
}

interface QuickEngineState {
  // null until the first call has loaded it; from then on every answer lands in the same render as the text
  engine: QuickEngine | null
  failed: boolean
}

export function useQuickEngine(text: string): QuickEngineState {
  const [engine, setEngine] = useState(loaded)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!text || engine) return
    let live = true
    const load = () =>
      void loadQuickAnswer().then(
        (module) => live && setEngine(module),
        () => live && setFailed(true)
      )
    load()
    window.addEventListener("online", load)
    return () => {
      live = false
      window.removeEventListener("online", load)
    }
  }, [text, engine])
  return { engine, failed: failed && !engine }
}

export function useQuickAnswer(query: string): QuickAnswer | null {
  const text = query.trim()
  const { engine } = useQuickEngine(text)
  return useMemo(() => (engine && text ? engine.quickAnswer(text) : null), [engine, text])
}
