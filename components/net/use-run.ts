"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

export interface RunContext<T> {
  signal: AbortSignal
  // shows a partial answer while the rest is still on its way
  update: (partial: T) => void
}

export interface Run<Args extends unknown[], T> {
  // starts, replacing whatever was still running
  run: (...args: Args) => void
  stop: () => void
  reset: () => void
  busy: boolean
  data: T | null
  error: unknown
  // epoch ms of the last answer
  at: number | null
}

interface State<T> {
  busy: boolean
  data: T | null
  error: unknown
  at: number | null
}

const IDLE = { busy: false, data: null, error: null, at: null }

// one lifecycle for anything that asks the network and shows an answer
export function useRun<Args extends unknown[], T>(
  action: (context: RunContext<T>, ...args: Args) => Promise<T>
): Run<Args, T> {
  const [state, setState] = useState<State<T>>(IDLE)
  const current = useRef<AbortController | null>(null)
  const latest = useRef(action)

  useLayoutEffect(() => {
    latest.current = action
  })

  useEffect(() => () => current.current?.abort(), [])

  const run = useCallback((...args: Args) => {
    current.current?.abort()
    const controller = new AbortController()
    const { signal } = controller
    current.current = controller
    setState({ busy: true, data: null, error: null, at: null })

    const update = (data: T) => {
      if (!signal.aborted) setState((prev) => ({ ...prev, data }))
    }
    latest.current({ signal, update }, ...args).then(
      (data) => {
        if (!signal.aborted) setState({ busy: false, data, error: null, at: Date.now() })
      },
      (error: unknown) => {
        // a partial answer is still an answer, so it stays beside the error
        if (!signal.aborted) setState((prev) => ({ ...prev, busy: false, error }))
      }
    )
  }, [])

  const stop = useCallback(() => {
    current.current?.abort()
    setState((prev) => ({ ...prev, busy: false }))
  }, [])

  const reset = useCallback(() => {
    current.current?.abort()
    setState(IDLE)
  }, [])

  return { run, stop, reset, ...state }
}
