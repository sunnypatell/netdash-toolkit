"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

export type SourceState<T> =
  | { status: "loading" }
  | { status: "ok"; data: T; at: number }
  | { status: "failed"; error: unknown }

export type Source<T> = SourceState<T> & { retry: () => void }

// each part of the report asks on its own, so a slow or broken service only holds up its own section
export function useSource<T>(load: (signal: AbortSignal) => Promise<T>): Source<T> {
  const [state, setState] = useState<SourceState<T>>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(load)

  useLayoutEffect(() => {
    latest.current = load
  })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    latest.current(signal).then(
      (data) => {
        if (!signal.aborted) setState({ status: "ok", data, at: Date.now() })
      },
      (error: unknown) => {
        if (!signal.aborted) setState({ status: "failed", error })
      }
    )
    return () => controller.abort()
  }, [attempt])

  const retry = useCallback(() => {
    setState({ status: "loading" })
    setAttempt((count) => count + 1)
  }, [])

  return { ...state, retry }
}

export const dataOf = <T>(source: Source<T>): T | undefined =>
  source.status === "ok" ? source.data : undefined
