"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  checkHosts,
  needsCheck,
  wildcardProbe,
  type HostCheck,
  type WildcardProbe,
} from "@/lib/net/providers/subdomain-dns"

export type Checks = ReadonlyMap<string, HostCheck>
// written in place, so that it stays with the names it belongs to
export type CheckLog = Map<string, HostCheck>

const NONE: Checks = new Map()

// dns answers arrive by the dozen, so the table is redrawn in steps instead of once per answer
const FLUSH_MS = 120

export function useHostChecks(log: CheckLog | undefined) {
  const [copy, setCopy] = useState<{ of: CheckLog; checks: Checks } | null>(null)
  const checks = copy && copy.of === log ? copy.checks : (log ?? NONE)
  const [checkingAll, setCheckingAll] = useState(false)
  const page = useRef<AbortController | null>(null)
  const all = useRef<AbortController | null>(null)
  const probe = useRef<{ domain: string; ask: WildcardProbe } | null>(null)

  const start = useCallback(
    async (domain: string, names: readonly string[], signal: AbortSignal) => {
      if (!log) return
      let timer: ReturnType<typeof setTimeout> | undefined
      const flush = () => {
        timer = undefined
        if (!signal.aborted) setCopy({ of: log, checks: new Map(log) })
      }
      if (probe.current?.domain !== domain) {
        probe.current = { domain, ask: wildcardProbe(domain) }
      }
      try {
        await checkHosts(names, probe.current.ask, signal, (name, result) => {
          if (signal.aborted) return
          log.set(name, result)
          timer ??= setTimeout(flush, FLUSH_MS)
        })
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        clearTimeout(timer)
        flush()
      }
    },
    [log]
  )

  // the rows in view, replacing the ones that have scrolled out of it
  const checkPage = useCallback(
    (domain: string, names: readonly string[]) => {
      const missing = names.filter((name) => needsCheck(log?.get(name)))
      if (missing.length === 0) return
      page.current?.abort()
      page.current = new AbortController()
      void start(domain, missing, page.current.signal)
    },
    [log, start]
  )

  const checkAll = useCallback(
    async (domain: string, names: readonly string[]) => {
      all.current?.abort()
      const controller = new AbortController()
      all.current = controller
      setCheckingAll(true)
      await start(domain, names, controller.signal)
      if (all.current === controller) setCheckingAll(false)
    },
    [start]
  )

  const stop = useCallback(() => {
    all.current?.abort()
    setCheckingAll(false)
  }, [])

  const reset = useCallback(() => {
    page.current?.abort()
    all.current?.abort()
    probe.current = null
    setCheckingAll(false)
  }, [])

  useEffect(
    () => () => {
      page.current?.abort()
      all.current?.abort()
    },
    [log]
  )

  return { checks, checkingAll, checkPage, checkAll, stop, reset }
}
