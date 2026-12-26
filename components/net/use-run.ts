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
  // shows the kept answer to the same question, and asks only when there is none
  open: (...args: Args) => void
  stop: () => void
  // clears the page and forgets the answer that was on it
  reset: () => void
  busy: boolean
  data: T | null
  error: unknown
  // epoch ms of the last answer
  at: number | null
  // what the answer on the page, or the one on its way, was asked with
  asked: Args | null
}

export interface Keep<Args extends unknown[], T> {
  // the slug of the tool, by which its reset finds them, and which of its runs this is
  name: `${string}/${string}`
  // what the page would ask as it stands, or null when that is nothing
  input: Args | null
  // what tells two questions apart, if not every argument does; null is never kept
  by?: (...args: Args) => unknown
  // false for a finished answer that is only made of failures
  worth?: (data: T) => boolean
}

type State<Args extends unknown[], T> = Pick<
  Run<Args, T>,
  "busy" | "data" | "error" | "at" | "asked"
>

interface Kept {
  asked: unknown[]
  data: unknown
  at: number
  // epoch ms of when it was last on a page
  seen: number
  scroll: number
}

const IDLE = { busy: false, data: null, error: null, at: null, asked: null }

const LIMIT = 20
// long enough to follow a link and come back, too short to pass an old answer for a new one
const FRESH_MS = 15 * 60_000
// lives as long as the page does and is never written to storage
const kept = new Map<string, Kept>()

export const runKey = (name: string, input: unknown) => `${name} ${JSON.stringify(input)}`

export function forgetRuns(start: string) {
  for (const key of kept.keys()) if (key.startsWith(start)) kept.delete(key)
}

function keyOf<Args extends unknown[], T>(
  keep: Keep<Args, T> | undefined,
  args: Args | null
): string | null {
  if (!keep || !args) return null
  const input = keep.by ? keep.by(...args) : args
  return input === null ? null : runKey(keep.name, input)
}

function recall<Args extends unknown[], T>(key: string | null): State<Args, T> | null {
  const found = key === null ? undefined : kept.get(key)
  if (!found || Date.now() - found.seen > FRESH_MS) return null
  const { data, at, asked } = found
  return { ...IDLE, data: data as T, at, asked: asked as Args }
}

// typing replaces the entry it is in, while back, forward and links move to another one
const historyEntry = () => window.navigation?.currentEntry?.key

// the shell scrolls inside itself, which no browser puts back
const scroller = () => document.getElementById("main-content")?.parentElement

// one lifecycle for anything that asks the network and shows an answer
export function useRun<Args extends unknown[], T>(
  action: (context: RunContext<T>, ...args: Args) => Promise<T>,
  keep?: Keep<Args, T>
): Run<Args, T> {
  const key = keyOf(keep, keep?.input ?? null)
  const [state, setState] = useState<State<Args, T>>(() => recall(key) ?? IDLE)
  const current = useRef<AbortController | null>(null)
  const latest = useRef({ action, keep })
  // the key of the answer on the page, and the history entry it was asked in
  const shown = useRef(state.at === null ? null : key)
  const home = useRef<string | undefined>(undefined)
  const last = useRef(key)

  const show = useCallback((key: string | null) => {
    current.current?.abort()
    const left = kept.get(shown.current ?? "")
    if (left) left.seen = Date.now()
    const found = recall<Args, T>(key)
    shown.current = found ? key : null
    home.current = historyEntry()
    setState(found ?? IDLE)
    return found !== null
  }, [])

  useLayoutEffect(() => {
    home.current = historyEntry()
    const pane = scroller()
    const found = kept.get(shown.current ?? "")
    if (pane && found) pane.scrollTop = found.scroll
    return () => {
      const left = kept.get(shown.current ?? "")
      if (!left) return
      left.seen = Date.now()
      if (pane) left.scroll = pane.scrollTop
    }
  }, [])

  useEffect(() => {
    // a jump within the page starts an entry too, with the same input in it
    const onJump = ({ oldURL, newURL }: HashChangeEvent) => {
      if (oldURL.split("#")[0] === newURL.split("#")[0]) home.current = historyEntry()
    }
    window.addEventListener("hashchange", onJump)
    return () => window.removeEventListener("hashchange", onJump)
  }, [])

  useLayoutEffect(() => {
    latest.current = { action, keep }
    const changed = key !== last.current && key !== shown.current
    last.current = key
    // the page moved to another input, and what stands here is about the one before
    if (changed && historyEntry() !== home.current) show(key)
  })

  useEffect(() => () => current.current?.abort(), [])

  const run = useCallback((...args: Args) => {
    current.current?.abort()
    const controller = new AbortController()
    const { signal } = controller
    const { action, keep } = latest.current
    const key = keyOf(keep, args)
    current.current = controller
    shown.current = key
    home.current = historyEntry()
    setState({ ...IDLE, busy: true, asked: args })

    const update = (data: T) => {
      if (!signal.aborted) setState((prev) => ({ ...prev, data }))
    }
    action({ signal, update }, ...args).then(
      (data) => {
        if (signal.aborted) return
        const at = Date.now()
        if (key !== null) {
          kept.delete(key)
          if (keep?.worth?.(data) ?? true) {
            kept.set(key, { asked: args, data, at, seen: at, scroll: 0 })
          }
          if (kept.size > LIMIT) kept.delete(kept.keys().next().value as string)
        }
        setState({ ...IDLE, data, at, asked: args })
      },
      (error: unknown) => {
        if (signal.aborted) return
        // the newest thing known is that it failed
        if (key !== null) kept.delete(key)
        // a partial answer is still an answer, so it stays beside the error
        setState((prev) => ({ ...prev, busy: false, error }))
      }
    )
  }, [])

  const open = useCallback(
    (...args: Args) => {
      const key = keyOf(latest.current.keep, args)
      const live = key !== null && key === shown.current && !current.current?.signal.aborted
      if (!live && !show(key)) run(...args)
    },
    [run, show]
  )

  const stop = useCallback(() => {
    current.current?.abort()
    setState((prev) => ({ ...prev, busy: false }))
  }, [])

  const reset = useCallback(() => {
    current.current?.abort()
    if (shown.current !== null) kept.delete(shown.current)
    shown.current = null
    setState(IDLE)
  }, [])

  return { run, open, stop, reset, ...state }
}
