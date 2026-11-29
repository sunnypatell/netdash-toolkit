"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

export interface AsyncActionHandlers<Result> {
  onSuccess?: (result: Result) => void
  onError?: (error: Error) => void
}

export interface AsyncAction<Args extends unknown[]> {
  /** starts the action unless one is already in flight, in which case the call is dropped */
  run: (...args: Args) => Promise<void>
  busy: boolean
  /** what the latest call threw, cleared when the next one starts */
  error: Error | null
  /** abandons the call in flight: its signal aborts and nothing it returns is applied */
  cancel: () => void
}

function toError(caught: unknown): Error {
  return caught instanceof Error ? caught : new Error(String(caught))
}

// the signal aborts on cancel or unmount, so an update made mid-run checks it first
export function useAsyncAction<Args extends unknown[], Result>(
  action: (signal: AbortSignal, ...args: Args) => Promise<Result>,
  handlers: AsyncActionHandlers<Result> = {}
): AsyncAction<Args> {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  // a ref, not the busy state: two submits in one tick would both read the state as false
  const inFlight = useRef<AbortController | null>(null)
  const latest = useRef({ action, handlers })

  // layout, not passive: a submit straight after a render has to see that render's closures
  useLayoutEffect(() => {
    latest.current = { action, handlers }
  })

  useEffect(
    () => () => {
      inFlight.current?.abort()
      inFlight.current = null
    },
    []
  )

  const run = useCallback(async (...args: Args) => {
    if (inFlight.current) return
    const controller = new AbortController()
    inFlight.current = controller
    const { action: call, handlers: on } = latest.current
    setBusy(true)
    setError(null)

    try {
      const result = await call(controller.signal, ...args)
      if (!controller.signal.aborted) on.onSuccess?.(result)
    } catch (caught) {
      if (controller.signal.aborted) return
      const failure = toError(caught)
      setError(failure)
      on.onError?.(failure)
    } finally {
      // a cancel or unmount already released the guard, and a newer call may own it now
      if (inFlight.current === controller) {
        inFlight.current = null
        setBusy(false)
      }
    }
  }, [])

  const cancel = useCallback(() => {
    const controller = inFlight.current
    if (!controller) return
    inFlight.current = null
    controller.abort()
    setBusy(false)
  }, [])

  return { run, busy, error, cancel }
}
